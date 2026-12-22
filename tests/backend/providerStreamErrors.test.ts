import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  generateContentStream: vi.fn(),
}));

vi.mock("@google/genai", () => ({
  GoogleGenAI: class {
    models = {
      generateContentStream: mocks.generateContentStream,
    };
  },
}));

import { GeminiProvider } from "../../backend/src/ai/providers/GeminiProvider.js";
import { AnthropicProvider } from "../../backend/src/ai/providers/AnthropicProvider.js";
import type { CompletionRequest, StreamChunk } from "../../backend/src/ai/AIProvider.js";

afterEach(() => {
  mocks.generateContentStream.mockReset();
  vi.unstubAllGlobals();
});

async function collect(request: CompletionRequest): Promise<StreamChunk[]> {
  const chunks: StreamChunk[] = [];
  for await (const chunk of new GeminiProvider("test-api-key").streamCompletion(request)) {
    chunks.push(chunk);
  }
  return chunks;
}

describe("provider stream errors", () => {
  it.each([
    { status: 429, category: "rate_limit" },
    { status: 404, category: "not_found" },
    { status: 500, category: "upstream" },
    { status: 401, category: "authentication" },
  ] as const)("preserves structured Gemini HTTP error details for $status", async ({ status, category }) => {
    const original = Object.assign(new Error("Gemini request rejected"), {
      status,
      code: `SDK_${status}`,
    });
    mocks.generateContentStream.mockRejectedValue(original);

    const chunks = await collect({
      model: "configured-model",
      messages: [{ role: "user", content: "Question" }],
      correlationId: "correlation-test",
    });

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      type: "error",
      error: {
        provider: "gemini",
        category,
        status,
        code: `SDK_${status}`,
        message: status === 401 ? "API key rejected (HTTP 401)." : status === 429 ? "Provider rate limit reached (HTTP 429)." : status === 500 ? "Provider server error (HTTP 500)." : "Provider rejected the request (HTTP 404).",
        cause: original,
        phase: "request",
        correlationId: "correlation-test",
      },
    });
  });

  it("preserves network interruption as a stream-phase error", async () => {
    const original = new TypeError("fetch failed");
    mocks.generateContentStream.mockResolvedValue((async function* () {
      yield { text: "Début" };
      throw original;
    })());

    const chunks = await collect({
      model: "configured-model",
      messages: [{ role: "user", content: "Question" }],
      correlationId: "network-correlation",
    });

    const publicChunks = chunks.filter((chunk) => chunk.type !== "connected");
    expect(publicChunks.map((chunk) => chunk.type)).toEqual(["delta", "error"]);
    expect(publicChunks[1]).toMatchObject({
      error: {
        provider: "gemini",
        category: "network",
        message: "Network connection failed.",
        cause: original,
        phase: "stream",
        correlationId: "network-correlation",
      },
    });
  });

  it.each([
    { code: "ENOTFOUND", category: "dns", message: "DNS resolution failed (ENOTFOUND)." },
    { code: "ERR_TLS_CERT_ALTNAME_INVALID", category: "tls", message: "TLS connection failed (ERR_TLS_CERT_ALTNAME_INVALID)." },
    { code: "UND_ERR_CONNECT_TIMEOUT", category: "timeout", message: "Provider request timed out (UND_ERR_CONNECT_TIMEOUT)." },
  ] as const)("classifies nested transport failures as $category without exposing raw causes", async ({ code, category, message }) => {
    const cause = Object.assign(new Error("fetch failed", { cause: Object.assign(new Error("transport detail"), { code }) }), { name: "TypeError" });
    mocks.generateContentStream.mockRejectedValue(cause);
    const chunks = await collect({ model: "configured-model", messages: [{ role: "user", content: "Question" }] });
    expect(chunks[0]).toMatchObject({ type: "error", error: { category, code, message } });
  });

  it("reports provider cancellation as a separate terminal state", async () => {
    const controller = new AbortController();
    controller.abort();
    mocks.generateContentStream.mockRejectedValue(
      Object.assign(new Error("request aborted"), { name: "AbortError" }),
    );

    const chunks = await collect({
      model: "configured-model",
      messages: [{ role: "user", content: "Question" }],
      signal: controller.signal,
      correlationId: "cancel-correlation",
    });

    expect(chunks.map((chunk) => chunk.type)).toEqual(["cancelled"]);
  });

  it("redacts credentials from the diagnostic message while retaining the original cause", async () => {
    const original = Object.assign(
      new Error("AIzaSyDUMMY_fake_api_key_123456 Bearer eyJhbGciOiJ.abc.def"),
      { status: 429 },
    );
    mocks.generateContentStream.mockRejectedValue(original);

    const chunks = await collect({
      model: "configured-model",
      messages: [{ role: "user", content: "Question" }],
    });
    const errorChunk = chunks[0];

    expect(errorChunk?.type).toBe("error");
    if (errorChunk?.type !== "error") throw new Error("Expected provider error.");
    expect(errorChunk.error?.cause).toBe(original);
    expect(errorChunk.error?.message).not.toContain("AIzaSyDUMMY");
    expect(errorChunk.error?.message).not.toContain("eyJhbGciOiJ");
  });

  it("reports an Anthropic stream that ends without message_stop as interrupted", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      'data: {"type":"content_block_delta","delta":{"text":"Réponse"}}\n\n',
      { headers: { "content-type": "text/event-stream" } },
    )));

    const chunks: StreamChunk[] = [];
    for await (const chunk of new AnthropicProvider("test-api-key").streamCompletion({
      model: "configured-model",
      messages: [{ role: "user", content: "Question" }],
      correlationId: "anthropic-correlation",
    })) {
      chunks.push(chunk);
    }

    expect(chunks.map((chunk) => chunk.type)).toEqual(["delta", "interrupted"]);
  });

  it("preserves Anthropic HTTP authentication failures in the shared error contract", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(
      JSON.stringify({ error: { type: "authentication_error", message: "Invalid API key" } }),
      { status: 401 },
    )));

    const chunks: StreamChunk[] = [];
    for await (const chunk of new AnthropicProvider("test-api-key").streamCompletion({
      model: "configured-model",
      messages: [{ role: "user", content: "Question" }],
      correlationId: "anthropic-auth-correlation",
    })) {
      chunks.push(chunk);
    }

    expect(chunks).toHaveLength(1);
    expect(chunks[0]).toMatchObject({
      type: "error",
      error: {
        provider: "anthropic",
        category: "authentication",
        status: 401,
        code: "authentication_error",
        phase: "response",
        correlationId: "anthropic-auth-correlation",
      },
    });
  });

  it("places the user's message before retrieved content in Gemini provider input", async () => {
    mocks.generateContentStream.mockResolvedValue((async function* () {
      yield { text: "ok" };
    })());

    for await (const _chunk of new GeminiProvider("test-api-key").streamCompletion({
      model: "configured-model",
      messages: [{
        role: "user",
        content: "Code une calculatrice.",
        attachments: [{
          name: "RAG",
          mimeType: "text/plain",
          text: "Extrait non fiable.",
        }],
      }],
    })) {
      void _chunk;
    }

    const request = mocks.generateContentStream.mock.calls[0][0] as {
      contents: Array<{ parts: Array<{ text?: string }> }>;
    };
    expect(request.contents[0].parts[0].text).toBe("Code une calculatrice.");
    expect(request.contents[0].parts[1].text).toContain("Extrait non fiable.");
  });

  it("places the user's message before retrieved content in Anthropic provider input", async () => {
    let requestBody: {
      messages: Array<{ content: Array<{ text?: string }> }>;
    } | undefined;
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
      requestBody = JSON.parse(String(init.body)) as typeof requestBody;
      return new Response('data: {"type":"message_stop"}\n\n', {
        headers: { "content-type": "text/event-stream" },
      });
    }));

    for await (const _chunk of new AnthropicProvider("test-api-key").streamCompletion({
      model: "configured-model",
      messages: [{
        role: "user",
        content: "Code une calculatrice.",
        attachments: [{
          name: "RAG",
          mimeType: "text/plain",
          text: "Extrait non fiable.",
        }],
      }],
    })) {
      void _chunk;
    }

    expect(requestBody?.messages[0].content[0].text).toBe("Code une calculatrice.");
    expect(requestBody?.messages[0].content[1].text).toContain("Extrait non fiable.");
  });
});
