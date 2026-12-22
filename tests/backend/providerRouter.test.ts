import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { AIProvider, CompletionRequest, ProviderStreamError, StreamChunk } from "../../backend/src/ai/AIProvider.js";
import { getProviderCircuit, routeWithFallback, resetProviderCircuitsForTests } from "../../backend/src/ai/providerRouter.js";
import { createProviderStreamError } from "../../backend/src/ai/providerErrors.js";
import { automaticProviderOrder, initProviders, listAvailableProviders } from "../../backend/src/ai/registry.js";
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
  it("uses the configured Gemini, OpenRouter, Groq, Cloudflare priority", () => {
    expect(automaticProviderOrder).toEqual(["gemini", "openrouter", "groq", "cloudflare"]);
  });

  it("times out a slow Gemini attempt and falls back without another Gemini call", async () => {
    const geminiStream = vi.fn(async function* (): AsyncGenerator<StreamChunk> {
      await new Promise((resolve) => setTimeout(resolve, 50));
      yield { type: "delta", text: "too late" };
      yield { type: "done", finishReason: "stop" };
    });
    const groqStream = vi.fn(async function* (): AsyncGenerator<StreamChunk> {
      yield { type: "delta", text: "Groq rapide" };
      yield { type: "done", finishReason: "stop" };
    });
    const events: Array<{ providerId: string; outcome: string; stage?: string; elapsedMs?: number }> = [];
    const chunks = await collect({
      gemini: provider("gemini", geminiStream),
      groq: provider("groq", groqStream),
    }, {
      timeouts: { connectMs: 10, firstTokenMs: 10, idleMs: 10 },
      onEvent: (event) => events.push(event),
    });
    expect(chunks.map((item) => item.chunk.type)).toEqual(["delta", "done"]);
    expect(chunks.at(-1)?.providerId).toBe("groq");
    expect(geminiStream).toHaveBeenCalledOnce();
    expect(groqStream).toHaveBeenCalledOnce();
    expect(events.some((event) => event.providerId === "gemini" && event.outcome === "failure" && event.stage === "failed")).toBe(true);
  });

  it("falls back immediately on Gemini 429 and records quota metadata", async () => {
    const events: Array<{ providerId: string; outcome: string; error?: ProviderStreamError; stage?: string }> = [];
    const chunks = await collect({
      gemini: provider("gemini", failure("gemini", 429)),
      groq: provider("groq", success("Groq")),
    }, { onEvent: (event) => events.push(event) });
    expect(events.some((event) => event.providerId === "gemini" && event.error?.category === "rate_limit")).toBe(true);
    expect(events.some((event) => event.providerId === "groq" && event.stage === "fallback_triggered")).toBe(true);
    expect(chunks.at(-1)?.providerId).toBe("groq");
  });

  it("falls back on Gemini 500 and then stops after one attempt per provider", async () => {
    const geminiStream = vi.fn(failure("gemini", 500));
    const groqStream = vi.fn(async function* (): AsyncGenerator<StreamChunk> {
      await new Promise((resolve) => setTimeout(resolve, 20));
      yield { type: "delta", text: "Groq" };
      yield { type: "done", finishReason: "stop" };
    });
    const chunks = await collect({
      gemini: provider("gemini", geminiStream),
      groq: provider("groq", groqStream),
    });
    expect(geminiStream).toHaveBeenCalledOnce();
    expect(groqStream).toHaveBeenCalledOnce();
    expect(chunks.at(-1)?.providerId).toBe("groq");
    expect(getProviderCircuit("gemini").state).toBe("open");
  });

  it.each(["error chunk", "thrown exception"] as const)(
    "does not open the shared Gemini circuit for an invalid request returned as a %s",
    async (failureMode) => {
      let geminiAttempts = 0;
      const geminiStream = async function* (): AsyncGenerator<StreamChunk> {
        geminiAttempts += 1;
        if (geminiAttempts === 1) {
          const error = createProviderStreamError(
            "gemini",
            Object.assign(new Error("HTTP 400"), { status: 400 }),
            "request",
          );
          if (failureMode === "thrown exception") throw error;
          yield { type: "error", error };
          return;
        }
        yield { type: "delta", text: "Gemini remains available" };
        yield { type: "done", finishReason: "stop" };
      };
      const groqStream = vi.fn(success("Groq"));
      const events: Array<{ providerId: string; outcome: string; error?: ProviderStreamError }> = [];
      const providers = {
        gemini: provider("gemini", geminiStream),
        groq: provider("groq", groqStream),
      };

      const invalidRequest = await collect(providers, {
        onEvent: (event) => events.push(event),
      });

      expect(invalidRequest.at(-1)?.chunk).toMatchObject({
        type: "error",
        error: { category: "invalid_request" },
      });
      expect(getProviderCircuit("gemini")).toMatchObject({ state: "closed", failures: 0 });
      expect(db.prepare("SELECT 1 FROM provider_circuits WHERE provider_id = 'gemini'").get()).toBeUndefined();
      expect(events.some((event) => event.outcome === "failure" && event.error?.category === "invalid_request")).toBe(true);
      expect(events.some((event) => event.outcome === "circuit_open")).toBe(false);

      const nextUserRequest = await collect(providers);
      expect(nextUserRequest.map((item) => item.providerId)).toEqual(["gemini", "gemini"]);
      expect(geminiAttempts).toBe(2);
      expect(groqStream).not.toHaveBeenCalled();
    },
  );

  it("treats a 4xx availability-probe failure as provider configuration and opens the circuit", async () => {
    let now = 10_000;
    await collect({
      gemini: provider("gemini", failure("gemini", 429)),
      groq: provider("groq", success("Groq")),
    }, { now: () => now });

    now += 30_001;
    const probe = vi.fn(async () => {
      throw Object.assign(new Error("HTTP 400"), { status: 400 });
    });
    const geminiStream = vi.fn(success("Gemini should not start"));
    const events: Array<{ providerId: string; outcome: string; error?: ProviderStreamError }> = [];
    const chunks = await collect({
      gemini: provider("gemini", geminiStream, probe),
      groq: provider("groq", success("Groq fallback")),
    }, {
      now: () => now,
      onEvent: (event) => events.push(event),
    });

    expect(probe).toHaveBeenCalledOnce();
    expect(geminiStream).not.toHaveBeenCalled();
    expect(chunks[0]?.providerId).toBe("groq");
    expect(getProviderCircuit("gemini", now)).toMatchObject({ state: "open", failures: 2 });
    expect(events.some((event) => event.outcome === "failure" && event.error?.category === "configuration")).toBe(true);
    expect(events.some((event) => event.outcome === "circuit_open")).toBe(true);
  });

  it("treats a 4xx model-catalog failure as provider configuration and falls back", async () => {
    const geminiStream = vi.fn(success("Gemini should not start"));
    const gemini: AIProvider = {
      ...provider("gemini", geminiStream),
      getModelCandidates: vi.fn(async () => {
        throw Object.assign(new Error("HTTP 400"), { status: 400 });
      }),
    };
    const events: Array<{ providerId: string; outcome: string; error?: ProviderStreamError }> = [];
    const chunks = await collect({
      gemini,
      groq: provider("groq", success("Groq fallback")),
    }, { onEvent: (event) => events.push(event) });

    expect(geminiStream).not.toHaveBeenCalled();
    expect(chunks[0]?.providerId).toBe("groq");
    expect(getProviderCircuit("gemini")).toMatchObject({ state: "open", failures: 1 });
    expect(events.some((event) => event.outcome === "failure" && event.error?.category === "configuration")).toBe(true);
    expect(events.some((event) => event.outcome === "circuit_open")).toBe(true);
  });

  it("does not start parallel generations when all fallback providers fail", async () => {
    const streams = {
      gemini: vi.fn(failure("gemini", 503)),
      groq: vi.fn(failure("groq", 503)),
      openrouter: vi.fn(failure("openrouter", 503)),
      cloudflare: vi.fn(failure("cloudflare", 503)),
    };
    const chunks = await collect({
      gemini: provider("gemini", streams.gemini),
      groq: provider("groq", streams.groq),
      openrouter: provider("openrouter", streams.openrouter),
      cloudflare: provider("cloudflare", streams.cloudflare),
    });
    expect(chunks.at(-1)?.chunk.type).toBe("error");
    expect(streams.gemini).toHaveBeenCalledOnce();
    expect(streams.groq).toHaveBeenCalledOnce();
    expect(streams.openrouter).toHaveBeenCalledOnce();
    expect(streams.cloudflare).toHaveBeenCalledOnce();
  });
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
    expect(chunks.map((item) => item.providerId)).toEqual(["openrouter", "openrouter"]);
  });

  it("falls back after a provider reports that its model was not found", async () => {
    const events: Array<{ providerId: string; outcome: string; error?: ProviderStreamError }> = [];
    const chunks = await collect({
      gemini: provider("gemini", failure("gemini", 404)),
      groq: provider("groq", success("Groq fallback")),
    }, { onEvent: (event) => events.push(event) });

    expect(events.some((event) => event.providerId === "gemini" && event.error?.category === "not_found")).toBe(true);
    expect(chunks.map((item) => item.providerId)).toEqual(["groq", "groq"]);
  });

  it("tries OpenRouter before Groq and Cloudflare last", async () => {
    const groqStream = vi.fn(success("Groq"));
    const openRouter = await collect({
      gemini: provider("gemini", failure("gemini", 429)),
      openrouter: provider("openrouter", success("OpenRouter")),
      groq: provider("groq", groqStream),
      cloudflare: provider("cloudflare", success("CF")),
    });
    expect(openRouter.map((item) => item.providerId)).toEqual(["openrouter", "openrouter"]);
    expect(groqStream).not.toHaveBeenCalled();

    resetProviderCircuitsForTests(); db.exec("DELETE FROM provider_circuits");
    const cloudflare = await collect({
      gemini: provider("gemini", failure("gemini", 429)),
      openrouter: provider("openrouter", failure("openrouter", 503)),
      groq: provider("groq", failure("groq", 503)),
      cloudflare: provider("cloudflare", success("Cloudflare")),
    });
    expect(cloudflare.map((item) => item.providerId)).toEqual(["cloudflare", "cloudflare"]);
    expect(cloudflare[0].modelId).toBe(SAFE_MODELS.cloudflare);
  });

  it("preserves the same system instructions and conversation history across provider fallback", async () => {
    const seen: Array<{ providerId: string; request: CompletionRequest }> = [];

    const messages: CompletionRequest["messages"] = [
      { role: "user", content: "Je prépare une boutique en ligne." },
      { role: "assistant", content: "Nous pouvons calculer une commission." },
      { role: "user", content: "Et si le taux est de 12 % ?" },
    ];

    const systemPrompt = "Réponds en français et respecte les consignes de calcul.";

    const makeProvider = (
      id: typeof ids[number],
      unavailable = false,
    ): AIProvider => ({
      id,
      supportsVision: () => true,
      checkAvailability: vi.fn(async () => undefined),
      streamCompletion: async function* (completionRequest) {
        seen.push({ providerId: id, request: completionRequest });

        if (unavailable) {
          yield {
            type: "error",
            error: createProviderStreamError(
              id,
              Object.assign(new Error("HTTP 503"), { status: 503 }),
              "request",
            ),
          };
          return;
        }

        yield {
          type: "delta",
          text: "Le taux de 12 % est pris en compte.",
        };
        yield { type: "done", finishReason: "stop" };
      },
    });

    const chunks: Array<{ providerId: string; chunk: StreamChunk }> = [];

    for await (const routed of routeWithFallback(
      {
        ...request,
        systemPrompt,
        messages,
      },
      {
        providers: {
          gemini: makeProvider("gemini", true),
          openrouter: makeProvider("openrouter", true),
          groq: makeProvider("groq", true),
          cloudflare: makeProvider("cloudflare"),
        },
      },
    )) {
      chunks.push({
        providerId: routed.providerId,
        chunk: routed.chunk,
      });
    }

    expect(seen.map((attempt) => attempt.providerId)).toEqual([
      "gemini",
      "openrouter",
      "groq",
      "cloudflare",
    ]);

    for (const attempt of seen) {
      expect(attempt.request.systemPrompt).toBe(systemPrompt);
      expect(attempt.request.messages).toEqual(messages);
    }

    expect(chunks[0]).toEqual({
      providerId: "cloudflare",
      chunk: {
        type: "delta",
        text: "Le taux de 12 % est pris en compte.",
      },
    });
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
    expect(getProviderCircuit("gemini", now).state).toBe("closed");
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
    expect(SAFE_MODELS).toEqual({ groq: "openai/gpt-oss-20b", openrouter: "nvidia/nemotron-3.5-super-vl:free", cloudflare: "@cf/zai-org/glm-4.7-flash" });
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
