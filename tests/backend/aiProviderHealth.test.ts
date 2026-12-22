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
    expect(result.reason).toBe("unknown");
    expect(result.diagnostic).toBe("Simulated network failure");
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
    expect(result.reason).toBe("timeout");
    expect(result.errorCode).toBe("ETIMEDOUT");
  });

  it.each([
    { status: 401, reason: "authentication", diagnostic: "API key rejected (HTTP 401)." },
    { status: 403, reason: "authentication", diagnostic: "Provider denied the request (HTTP 403)." },
    { status: 429, reason: "rate_limit", diagnostic: "Provider rate limit reached (HTTP 429)." },
    { status: 500, reason: "upstream", diagnostic: "Provider server error (HTTP 500)." },
  ] as const)("retains HTTP $status health failures as $reason", async ({ status, reason, diagnostic }) => {
    const provider = makeProvider(`health-http-${status}`, async () => {
      throw Object.assign(new Error("response body omitted"), { status });
    });
    const result = await checkProviderHealth(provider, { force: true });
    expect(result).toMatchObject({ status: "unavailable", reason, statusCode: status, diagnostic });
  });

  it.each([
    { code: "ENOTFOUND", reason: "dns", diagnostic: "DNS resolution failed (ENOTFOUND)." },
    { code: "ERR_TLS_CERT_ALTNAME_INVALID", reason: "tls", diagnostic: "TLS connection failed (ERR_TLS_CERT_ALTNAME_INVALID)." },
  ] as const)("retains nested $reason transport errors", async ({ code, reason, diagnostic }) => {
    const provider = makeProvider(`health-${reason}`, async () => {
      throw new TypeError("fetch failed", { cause: Object.assign(new Error("details omitted"), { code }) });
    });
    const result = await checkProviderHealth(provider, { force: true });
    expect(result).toMatchObject({ status: "unavailable", reason, errorCode: code, diagnostic });
  });
});
