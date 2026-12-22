import { describe, expect, it, vi } from "vitest";
import type { AIProvider, CompletionRequest, StreamChunk } from "../../backend/src/ai/AIProvider.js";
import { clearSemanticRelevanceCacheForTests, findSemanticallyRelevantChunkIds, withSemanticRelevanceDeadline } from "../../backend/src/ai/semanticDocumentRelevance.js";
import { beforeEach } from "vitest";
import type { RetrievedChunkCandidate } from "../../backend/src/ai/documentRetrieval.js";

const candidates = [
  { id: "chunk-1", fileId: "file-1", chunkIndex: 0, originalName: "guide.txt", content: "Informations utiles.", score: 4 },
  { id: "chunk-2", fileId: "file-2", chunkIndex: 1, originalName: "other.txt", content: "Autre passage.", score: 3 },
] as RetrievedChunkCandidate[];

function mockProvider(id: "gemini" | "groq", attempts: Array<Array<StreamChunk>>): AIProvider & { streamCompletion: ReturnType<typeof vi.fn> } {
  const streamCompletion = vi.fn(async function* (_request: CompletionRequest) {
    const chunks = attempts.shift() ?? [];
    for (const chunk of chunks) yield chunk;
  });
  return {
    id,
    supportsVision: () => false,
    checkAvailability: async () => undefined,
    streamCompletion,
  };
}

function answer(text: string, finishReason = "stop"): StreamChunk[] {
  return [{ type: "delta", text }, { type: "done", finishReason }];
}

describe("semantic document relevance structured responses", () => {
  beforeEach(() => {
    clearSemanticRelevanceCacheForTests();
  });

  it("returns a cached result for repeated equivalent evaluation", async () => {
    const provider = mockProvider("gemini", [answer('{"relevantIds":["chunk-1"]}')]);
    const first = await findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates);
    const second = await findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates);
    expect(first).toEqual(new Set(["chunk-1"]));
    expect(second).toEqual(new Set(["chunk-1"]));
    expect(provider.streamCompletion).toHaveBeenCalledOnce();
  });
  it("aborts a stalled semantic gate at its deadline", async () => {
    let aborted = false;
    const startedAt = performance.now();
    await expect(withSemanticRelevanceDeadline((signal) => new Promise<never>((_resolve, reject) => {
      signal.addEventListener("abort", () => {
        aborted = true;
        reject(signal.reason);
      }, { once: true });
    }), 25)).rejects.toThrow("Semantic relevance check timed out.");
    expect(aborted).toBe(true);
    expect(performance.now() - startedAt).toBeLessThan(500);
  });

  it.each(["gemini", "groq"] as const)("accepts strict candidate IDs from %s", async (id) => {
    const provider = mockProvider(id, [answer('{"relevantIds":["chunk-1"]}')]);
    await expect(findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates))
      .resolves.toEqual(new Set(["chunk-1"]));
    expect(provider.streamCompletion).toHaveBeenCalledOnce();
  });

  it("retries when the provider surrounds its JSON with commentary or markdown", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const provider = mockProvider("gemini", [
        answer('Voici le résultat : ```json\n{"relevantIds":["chunk-2"]}\n```'),
        answer('{"relevantIds":["chunk-2"]}'),
      ]);
      await expect(findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates))
        .resolves.toEqual(new Set(["chunk-2"]));
      expect(provider.streamCompletion).toHaveBeenCalledTimes(2);
      expect(warning).toHaveBeenCalledWith(expect.stringContaining("semantic_relevance_format_retry"));
      expect(warning.mock.calls[0][0]).not.toContain("chunk-2");
    } finally { warning.mockRestore(); }
  });

  it("does not accept wrapped JSON when the provider repeats the invalid format after retry", async () => {
    const wrapped = 'Here is the answer: {"relevantIds":["chunk-1"]}';
    const provider = mockProvider("groq", [answer(wrapped), answer(wrapped)]);
    await expect(findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates))
      .rejects.toMatchObject({ code: "invalid_json", attempt: 2 });
    expect(provider.streamCompletion).toHaveBeenCalledTimes(2);
  });

  it("retries malformed JSON once with a stricter prompt, then accepts valid JSON", async () => {
    const warning = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    try {
      const provider = mockProvider("groq", [answer("{relevantIds: ["), answer('{"relevantIds":[]}')]);
      await expect(findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates))
        .resolves.toEqual(new Set());
      expect(provider.streamCompletion).toHaveBeenCalledTimes(2);
      expect(provider.streamCompletion.mock.calls[1][0]).toMatchObject({ maxTokens: 768 });
      expect(provider.streamCompletion.mock.calls[1][0].systemPrompt).toContain("FORMAT RECOVERY");
      expect(warning).toHaveBeenCalledWith(expect.stringContaining("semantic_relevance_format_retry"));
      expect(warning.mock.calls[0][0]).not.toContain("relevantIds: [");
    } finally { warning.mockRestore(); }
  });

  it("retries a truncated completion rather than interpreting it as a valid empty result", async () => {
    const provider = mockProvider("gemini", [answer('{"relevantIds":[]}', "length"), answer('{"relevantIds":["chunk-1"]}')]);
    await expect(findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates))
      .resolves.toEqual(new Set(["chunk-1"]));
    expect(provider.streamCompletion).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid schema and unknown candidate IDs after the bounded retry", async () => {
    const provider = mockProvider("groq", [answer('{"relevantIds":["not-a-candidate"]}'), answer('{"relevantIds":["not-a-candidate"]}')]);
    await expect(findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates))
      .rejects.toMatchObject({ code: "invalid_shape", attempt: 2 });
    expect(provider.streamCompletion).toHaveBeenCalledTimes(2);
  });

  it("does not accept a malformed provider response as an evaluation and limits retries to one", async () => {
    const provider = mockProvider("gemini", [answer("raw-private-document-derived-output"), answer("still not json")]);
    let caught: unknown;
    try { await findSemanticallyRelevantChunkIds(provider, "test-model", "question", [], candidates); }
    catch (error) { caught = error; }
    expect(caught).toMatchObject({ code: "invalid_json", attempt: 2, responseChars: 14 });
    expect((caught as Error).message).not.toContain("raw-private-document-derived-output");
    expect(provider.streamCompletion).toHaveBeenCalledTimes(2);
  });
});
