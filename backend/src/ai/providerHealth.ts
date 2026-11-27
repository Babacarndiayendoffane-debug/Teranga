import type { AIProvider } from "./AIProvider.js";

export type ProviderHealthStatus = "reachable" | "unavailable";

export interface ProviderHealthResult {
  status: ProviderHealthStatus;
  checkedAt: string;
  latencyMs: number;
  reason: "timeout" | "connectivity_check_failed" | null;
}

interface CacheEntry {
  expiresAt: number;
  result: ProviderHealthResult;
}

const CACHE_TTL_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 4_000;
const cache = new Map<string, CacheEntry>();

export async function checkProviderHealth(
  provider: AIProvider,
  options: { force?: boolean; timeoutMs?: number } = {},
): Promise<ProviderHealthResult> {
  const cached = cache.get(provider.id);

  if (!options.force && cached && cached.expiresAt > Date.now()) {
    return cached.result;
  }

  const controller = new AbortController();
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;

  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        timedOut = true;
        controller.abort();
        reject(new Error("Provider availability check timed out."));
      }, timeoutMs);
    });

    await Promise.race([
      provider.checkAvailability(controller.signal),
      timeoutPromise,
    ]);

    const result: ProviderHealthResult = {
      status: "reachable",
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      reason: null,
    };

    cache.set(provider.id, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      result,
    });

    return result;
  } catch {
    const result: ProviderHealthResult = {
      status: "unavailable",
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      reason: timedOut ? "timeout" : "connectivity_check_failed",
    };

    cache.set(provider.id, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      result,
    });

    return result;
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }
}
