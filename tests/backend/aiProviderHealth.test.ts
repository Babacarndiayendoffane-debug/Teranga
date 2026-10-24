import { describe, expect, it, vi } from "vitest";
import type {
  AIProvider,
  CompletionRequest,
  StreamChunk,
} from "../../backend/src/ai/AIProvider.js";
import { checkProviderHealth } from "../../backend/src/ai/providerHealth.js";

function makeProvider(
  id: string,
  checkAvailability: (signal: AbortSignal) => Promise<void>,
): AIProvider {
  return {
    id,
    supportsVision: () => false,
    checkAvailability,
    async *streamCompletion(
      _request: CompletionRequest,
    ): AsyncGenerator<StreamChunk> {
      yield { type: "done", finishReason: "stop" };
    },
  };
}

describe("AI provider availability checks", () => {
  it("reports a provider as reachable after a successful check", async () => {
    const probe = vi.fn(async (_signal: AbortSignal) => undefined);
    const provider = makeProvider("health-test-success", probe);

    const result = await checkProviderHealth(provider, { force: true });

    expect(result.status).toBe("reachable");
    expect(result.latencyMs).toBeGreaterThanOrEqual(0);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("reports a provider as unavailable when its check fails", async () => {
    const probe = vi.fn(async (_signal: AbortSignal) => {
      throw new Error("Simulated network failure");
    });
    const provider = makeProvider("health-test-failure", probe);

    const result = await checkProviderHealth(provider, { force: true });

    expect(result.status).toBe("unavailable");
    expect(result).not.toHaveProperty("error");
  });

  it("reuses a recent result instead of checking the same provider again", async () => {
    const probe = vi.fn(async (_signal: AbortSignal) => undefined);
    const provider = makeProvider("health-test-cache", probe);

    await checkProviderHealth(provider, { force: true });
    const cachedResult = await checkProviderHealth(provider);

    expect(cachedResult.status).toBe("reachable");
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it("aborts a check that exceeds its timeout", async () => {
    let receivedSignal: AbortSignal | undefined;

    const provider = makeProvider("health-test-timeout", (signal) => {
      receivedSignal = signal;
      return new Promise<void>(() => {});
    });

    const result = await checkProviderHealth(provider, {
      force: true,
      timeoutMs: 20,
    });

    expect(result.status).toBe("unavailable");
    expect(receivedSignal?.aborted).toBe(true);
  });
});
