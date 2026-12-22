import { afterEach, describe, expect, it, vi } from "vitest";
import type { CompletionRequest, StreamChunk } from "../../backend/src/ai/AIProvider.js";
import { OpenRouterModelCatalog } from "../../backend/src/ai/openRouterCatalog.js";
import { OpenRouterProvider } from "../../backend/src/ai/providers/OpenRouterProvider.js";

const nemotronId = "nvidia/nemotron-3.5-super-vl:free";

function rawModel(overrides: Record<string, unknown> = {}) {
  return {
    id: "z-ai/glm-4.7-flash:free",
    name: "GLM Flash",
    description: "General reasoning and coding assistant",
    context_length: 128_000,
    architecture: { input_modalities: ["text"], output_modalities: ["text"] },
    endpoints: ["/api/v1/chat/completions"],
    supported_parameters: ["max_tokens", "tools"],
    pricing: { prompt: "0", completion: "0", request: "0" },
    ...overrides,
  };
}

function response(data: unknown[], status = 200) {
  return new Response(JSON.stringify({ data }), { status, headers: { "content-type": "application/json" } });
}

function newCatalog(fetcher: typeof fetch, options: { ttlMs?: number; now?: () => number } = {}) {
  return new OpenRouterModelCatalog({ fetcher, apiKey: "unit-test-key", ttlMs: options.ttlMs, now: options.now });
}

const request: CompletionRequest = { model: "ignored-model", messages: [{ role: "user", content: "Hello" }] };

afterEach(() => vi.unstubAllGlobals());

describe("OpenRouter free model catalog", () => {
  it("initializes OpenRouter with a normal key and does not confuse account tier with model cost", async () => {
    const provider = new OpenRouterProvider("unit-test-key", newCatalog(async () => response([rawModel()])));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: { is_free_tier: false, limit_remaining: 0 } }))));
    await expect(provider.checkAvailability(new AbortController().signal)).resolves.toBeUndefined();
    expect(() => new OpenRouterProvider(undefined)).toThrow("OPENROUTER_API_KEY manquant.");
  });

  it("discovers and catalogs only validated free chat models", async () => {
    const fetcher = vi.fn(async () => response([
      rawModel({ id: nemotronId, name: "Nemotron VL", description: "Vision reasoning and programming model", architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } }),
      rawModel(),
      rawModel({ id: "paid/model:free", pricing: { prompt: "0.0001", completion: "0" } }),
      rawModel({ id: "missing-cost/model:free", pricing: { completion: "0" } }),
      rawModel({ id: "unknown-rate/model:free", pricing: { prompt: "unknown", completion: "0" } }),
      rawModel({ id: "extra-fee/model:free", pricing: { prompt: "0", completion: "0", image: "0.01" } }),
      rawModel({ id: "unknown-fee/model:free", pricing: { prompt: "0", completion: "0", surprise: "0" } }),
      rawModel({ id: "paid/model", name: "A model whose name says free", pricing: { prompt: "0", completion: "0" } }),
      rawModel({ id: "no-chat/model:free", endpoints: ["/api/v1/embeddings"] }),
    ]));
    const catalog = newCatalog(fetcher);
    const models = await catalog.getModels();
    expect(models.map((model) => model.id)).toEqual([nemotronId, "z-ai/glm-4.7-flash:free"]);
    expect(catalog.snapshot().freeModelCount).toBe(2);
    expect(fetcher).toHaveBeenCalledWith("https://openrouter.ai/api/v1/models", expect.objectContaining({ headers: { Authorization: "Bearer unit-test-key" } }));
  });

  it("detects vision, tools, reasoning and programming only from model metadata", async () => {
    const catalog = newCatalog(async () => response([
      rawModel({ id: nemotronId, description: "Visual reasoning and programming model for document analysis", architecture: { input_modalities: ["text", "image", "file"], output_modalities: ["text"] }, supported_parameters: ["tools"] }),
    ]));
    const [model] = await catalog.getModels("vision", { requireVision: true });
    expect(model.capabilities).toEqual(expect.arrayContaining(["vision", "reasoning", "programming", "documents", "tools"]));
    expect(model.supportsVision).toBe(true);
    expect(model.supportsTools).toBe(true);
  });

  it("uses deterministic preference with Nemotron first and task metadata as ranking", async () => {
    const catalog = newCatalog(async () => response([
      rawModel({ id: "z-ai/coding:free", name: "Coding", description: "Programming assistant" }),
      rawModel({ id: nemotronId, name: "Nemotron", description: "General assistant" }),
      rawModel({ id: "a-ai/general:free", name: "General", description: "Assistant" }),
    ]));
    expect((await catalog.getModels("programming")).map((model) => model.id)).toEqual([
      "z-ai/coding:free", nemotronId, "a-ai/general:free",
    ]);
    expect(await catalog.getModels("tools", { allowTools: false })).toEqual([]);
  });

  it("shares concurrent discovery and reuses the cache until its TTL expires", async () => {
    let now = 10_000;
    const fetcher = vi.fn(async () => response([rawModel()]));
    const catalog = newCatalog(fetcher, { ttlMs: 500, now: () => now });
    await Promise.all([catalog.getModels(), catalog.getModels(), catalog.getModels()]);
    expect(fetcher).toHaveBeenCalledOnce();
    now += 499;
    await catalog.getModels();
    expect(fetcher).toHaveBeenCalledOnce();
    now += 1;
    await catalog.getModels();
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it("keeps the last validated allowlist when refresh fails", async () => {
    let shouldFail = false;
    const catalog = newCatalog(async () => shouldFail ? response([], 503) : response([rawModel()]));
    await catalog.getModels();
    const first = catalog.snapshot();
    shouldFail = true;
    await catalog.refresh();
    expect(catalog.snapshot().models.map((model) => model.id)).toEqual(first.models.map((model) => model.id));
    expect(catalog.snapshot().refreshedAt).toBe(first.refreshedAt);
    expect(catalog.snapshot().lastError).toContain("503");
  });

  it("removes stale candidates after a successful catalog response no longer validates them", async () => {
    let paid = false;
    const catalog = newCatalog(async () => response([rawModel({ pricing: paid ? { prompt: "0.01", completion: "0" } : { prompt: "0", completion: "0" } })]));
    await catalog.getModels();
    expect(catalog.snapshot().freeModelCount).toBe(1);
    paid = true;
    await catalog.refresh();
    expect(catalog.snapshot().freeModelCount).toBe(0);
    expect(await catalog.getModels()).toEqual([]);
  });

  it("sends the selected model ID in the actual OpenRouter POST body", async () => {
    const catalog = newCatalog(async () => response([rawModel({ id: nemotronId, name: "Nemotron", description: "Vision assistant", architecture: { input_modalities: ["text", "image"], output_modalities: ["text"] } })]));
    let body: Record<string, unknown> | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
    }));
    const provider = new OpenRouterProvider("unit-test-key", catalog);
    const chunks: StreamChunk[] = [];
    for await (const chunk of provider.streamCompletion(request)) chunks.push(chunk);
    expect(body?.model).toBe(nemotronId);
    expect(chunks.at(-1)).toMatchObject({ type: "done", modelId: nemotronId });
  });

  it("falls back only to another validated free model after an early failure", async () => {
    const catalog = newCatalog(async () => response([
      rawModel({ id: nemotronId, name: "Nemotron", description: "Assistant" }),
      rawModel({ id: "z-ai/next:free", name: "Next", description: "Assistant" }),
    ]));
    const sentModels: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      const model = (JSON.parse(String(init.body)) as { model: string }).model;
      sentModels.push(model);
      if (sentModels.length === 1) return new Response("upstream unavailable", { status: 503 });
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
    }));
    const provider = new OpenRouterProvider("unit-test-key", catalog);
    const chunks: StreamChunk[] = [];
    for await (const chunk of provider.streamCompletion(request)) chunks.push(chunk);
    expect(sentModels).toEqual([nemotronId, "z-ai/next:free"]);
    expect(chunks.at(-1)).toMatchObject({ type: "done", modelId: "z-ai/next:free" });
  });
});
