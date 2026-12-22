import type { AIProvider, ProviderErrorCategory } from "./AIProvider.js";
import { createProviderStreamError } from "./providerErrors.js";

export type ProviderHealthStatus = "reachable" | "unavailable";

export interface ProviderHealthResult {
  status: ProviderHealthStatus;
  checkedAt: string;
  latencyMs: number;
  reason: ProviderErrorCategory | null;
  diagnostic: string | null;
  statusCode: number | null;
  errorCode: string | number | null;
}

interface CacheEntry {
  expiresAt: number;
  result: ProviderHealthResult;
}

const CACHE_TTL_MS = 60_000;
const FAILED_CACHE_TTL_MS = 5_000;
const DEFAULT_TIMEOUT_MS = 10_000;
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
  try {
    const timeoutPromise = new Promise<never>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        controller.abort();
        reject(Object.assign(new Error("Provider availability check timed out."), { status: 408, code: "ETIMEDOUT" }));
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
      diagnostic: null,
      statusCode: null,
      errorCode: null,
    };

    cache.set(provider.id, {
      expiresAt: Date.now() + CACHE_TTL_MS,
      result,
    });

    return result;
  } catch (cause) {
    const error = createProviderStreamError(provider.id, cause, "request");
    const result: ProviderHealthResult = {
      status: "unavailable",
      checkedAt: new Date().toISOString(),
      latencyMs: Date.now() - startedAt,
      reason: error.category,
      diagnostic: error.message,
      statusCode: error.status ?? null,
      errorCode: error.code ?? null,
    };

    cache.set(provider.id, {
      expiresAt: Date.now() + FAILED_CACHE_TTL_MS,
      result,
    });

    return result;
  } finally {
    if (timeoutHandle !== undefined) {
      clearTimeout(timeoutHandle);
    }
  }
}
