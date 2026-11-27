import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIProvider, CompletionRequest, ProviderStreamError, StreamChunk } from "../../backend/src/ai/AIProvider.js";
import { routeWithFallback, resetProviderCircuitsForTests } from "../../backend/src/ai/providerRouter.js";
import { createProviderStreamError } from "../../backend/src/ai/providerErrors.js";
import { initProviders, listAvailableProviders } from "../../backend/src/ai/registry.js";
import { SAFE_MODELS } from "../../backend/src/ai/providers/OpenAICompatibleProvider.js";
import { db } from "../../backend/src/db/client.js";
import { reserveCloudflareFreeUsage } from "../../backend/src/ai/providerBudget.js";

const ids = ["gemini", "groq", "openrouter", "cloudflare"] as const;
const request: CompletionRequest = { model: "gemini-3.6-flash", messages: [{ role: "user", content: "Bonjour" }] };

function provider(id: typeof ids[number], stream: () => AsyncGenerator<StreamChunk>, probe = vi.fn(async () => undefined)): AIProvider {
  return { id, supportsVision: () => id === "openrouter" || id === "gemini", checkAvailability: probe, streamCompletion: stream };
}
function success(text: string) {
  return async function* (): AsyncGenerator<StreamChunk> {
    yield { type: "delta", text };
    yield { type: "done", finishReason: "stop", usage: { inputTokens: 2, outputTokens: 1 } };
  };
}
function failure(id: string, status: number) {
  return async function* (): AsyncGenerator<StreamChunk> {
    yield { type: "error", error: createProviderStreamError(id, Object.assign(new Error(`HTTP ${status}`), { status }), "request") };
  };
}
async function collect(providers: Partial<Record<typeof ids[number], AIProvider>>, opts: Parameters<typeof routeWithFallback>[1] = {}) {
  const chunks: Array<{ providerId: string; modelId: string; chunk: StreamChunk }> = [];
  for await (const item of routeWithFallback(request, { providers, ...opts })) chunks.push(item);
  return chunks;
}

beforeAll(async () => { await import("../../backend/src/db/migrate.js"); });
beforeEach(() => {
  resetProviderCircuitsForTests();
  db.exec("DELETE FROM provider_circuits");
  db.exec("DELETE FROM provider_budget_reservations");
});
afterEach(() => vi.unstubAllGlobals());

describe("automatic provider routing", () => {
  it("keeps Gemini first when it succeeds", async () => {
    const chunks = await collect({
      gemini: provider("gemini", success("Gemini")),
      groq: provider("groq", success("Groq")), openrouter: provider("openrouter", success("OR")), cloudflare: provider("cloudflare", success("CF")),
    });
    expect(chunks.map((item) => item.providerId)).toEqual(["gemini", "gemini"]);
    expect(chunks[0].modelId).toBe("gemini-3.6-flash");
    expect(chunks[0].chunk).toEqual({ type: "delta", text: "Gemini" });
  });

  it("falls through the strict sequence after Gemini quota exhaustion", async () => {
    const chunks = await collect({
      gemini: provider("gemini", failure("gemini", 429)),
      groq: provider("groq", success("Groq")), openrouter: provider("openrouter", success("OR")), cloudflare: provider("cloudflare", success("CF")),
    });
    expect(chunks.map((item) => item.providerId)).toEqual(["groq", "groq"]);
  });

  it("tries OpenRouter after Groq fails and Cloudflare after OpenRouter fails", async () => {
    const openRouter = await collect({
      gemini: provider("gemini", failure("gemini", 429)), groq: provider("groq", failure("groq", 503)),
      openrouter: provider("openrouter", success("OpenRouter")), cloudflare: provider("cloudflare", success("CF")),
    });
    expect(openRouter.map((item) => item.providerId)).toEqual(["openrouter", "openrouter"]);

    resetProviderCircuitsForTests(); db.exec("DELETE FROM provider_circuits");
    const cloudflare = await collect({
      gemini: provider("gemini", failure("gemini", 429)), groq: provider("groq", failure("groq", 503)),
      openrouter: provider("openrouter", failure("openrouter", 503)), cloudflare: provider("cloudflare", success("Cloudflare")),
    });
    expect(cloudflare.map((item) => item.providerId)).toEqual(["cloudflare", "cloudflare"]);
    expect(cloudflare[0].modelId).toBe(SAFE_MODELS.cloudflare);
  });

  it("probes and restores Gemini after its cooldown", async () => {
    let now = 10_000;
    const probe = vi.fn(async () => undefined);
    const providers = {
      gemini: provider("gemini", failure("gemini", 429), probe),
      groq: provider("groq", success("Groq")), openrouter: provider("openrouter", success("OR")), cloudflare: provider("cloudflare", success("CF")),
    };
    await collect(providers, { now: () => now });
    now += 30_001;
    providers.gemini = provider("gemini", success("Gemini restored"), probe);
    const recovered = await collect(providers, { now: () => now });
    expect(probe).toHaveBeenCalledOnce();
    expect(recovered.map((item) => item.providerId)).toEqual(["gemini", "gemini"]);
  });

  it("skips unconfigured providers and keeps an invalid key out of retry loops", async () => {
    initProviders({});
    expect(listAvailableProviders()).toEqual([]);
    const badKeyStream = vi.fn(failure("gemini", 401));
    const badKey = provider("gemini", badKeyStream);
    const groq = provider("groq", success("Fallback"));
    const first = await collect({ gemini: badKey, groq });
    const second = await collect({ gemini: badKey, groq });
    expect(first[0].providerId).toBe("groq");
    expect(second[0].providerId).toBe("groq");
    expect(badKeyStream).toHaveBeenCalledOnce();
  });

  it("does not switch providers after response text has started", async () => {
    const stream = async function* (): AsyncGenerator<StreamChunk> {
      yield { type: "delta", text: "partiel" };
      yield { type: "error", error: createProviderStreamError("gemini", new Error("socket closed"), "stream") };
    };
    const groqStream = vi.fn(success("must not appear"));
    const chunks = await collect({ gemini: provider("gemini", stream), groq: provider("groq", groqStream) });
    expect(chunks.map((item) => item.chunk.type)).toEqual(["delta", "error"]);
    expect(groqStream).not.toHaveBeenCalled();
  });

  it("persists sanitized provider errors and circuit state", async () => {
    const events: Array<{ providerId: string; outcome: string; error?: ProviderStreamError }> = [];
    await collect({ gemini: provider("gemini", failure("gemini", 401)), groq: provider("groq", success("ok")) }, { onEvent: (event) => events.push(event) });
    expect(events.some((event) => event.outcome === "failure" && event.error?.category === "authentication")).toBe(true);
    expect(db.prepare("SELECT open_until, failures FROM provider_circuits WHERE provider_id = 'gemini'").get()).toMatchObject({ failures: 1 });
  });

  it("does not automatically select a paid model and respects the Cloudflare output cap", async () => {
    expect(SAFE_MODELS).toEqual({ groq: "openai/gpt-oss-20b", openrouter: "openrouter/free", cloudflare: "@cf/zai-org/glm-4.7-flash" });
    let body: Record<string, unknown> | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      body = JSON.parse(String(init.body)) as Record<string, unknown>;
      return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: {"choices":[{"finish_reason":"stop"}]}\n\ndata: {"usage":{"prompt_tokens":3,"completion_tokens":2}}\n\ndata: [DONE]\n\n', { headers: { "content-type": "text/event-stream" } });
    }));
    const { GroqProvider } = await import("../../backend/src/ai/providers/GroqProvider.js");
    const provider = new GroqProvider("unit-test-key");
    const chunks: StreamChunk[] = [];
    for await (const chunk of provider.streamCompletion({ ...request, model: SAFE_MODELS.groq, maxTokens: 99_999 })) chunks.push(chunk);
    expect(body?.model).toBe(SAFE_MODELS.groq);
    expect(body?.max_tokens).toBe(2048);
    expect(chunks.at(-1)).toMatchObject({ type: "done", usage: { inputTokens: 3, outputTokens: 2 } });

    const { CloudflareWorkersAIProvider } = await import("../../backend/src/ai/providers/CloudflareWorkersAIProvider.js");
    const cloudflare = new CloudflareWorkersAIProvider("test-account", "unit-test-token");
    for await (const _chunk of cloudflare.streamCompletion({ ...request, maxTokens: 99_999 })) { /* consume mocked stream */ }
    expect(body?.model).toBe(SAFE_MODELS.cloudflare);
    expect(body?.max_tokens).toBe(128);
  });

  it("stops Cloudflare before its free daily allocation is exceeded", () => {
    const today = new Date().toISOString().slice(0, 10);
    db.prepare("INSERT INTO provider_budget_reservations (id, provider_id, utc_date, reserved_neurons) VALUES ('cap-test', 'cloudflare', ?, 9000)").run(today);
    expect(reserveCloudflareFreeUsage(request)).toMatchObject({ allowed: false, remainingNeurons: 0 });
  });

  it("refuses Groq when its catalogue does not confirm the fixed free model", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify({ data: [] }), { status: 200 })));
    const { GroqProvider } = await import("../../backend/src/ai/providers/GroqProvider.js");
    await expect(new GroqProvider("unit-test-key").checkAvailability(new AbortController().signal))
      .rejects.toMatchObject({ status: 404 });
  });
});
