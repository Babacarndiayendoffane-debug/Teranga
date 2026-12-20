import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import type { AIProvider, CompletionRequest, ProviderQuotaMetadata, ProviderStreamError, StreamChunk } from "./AIProvider.js";
import { getProvider } from "./registry.js";
import { createProviderStreamError, isProviderStreamError } from "./providerErrors.js";
import { loadProviderCircuit, persistProviderCircuit } from "./providerEvents.js";

export interface ProviderRouterEvent {
  providerId: string;
  outcome: "success" | "failure" | "fallback" | "circuit_open" | "circuit_closed" | "skipped" | "attempt";
  stage?: "started" | "connected" | "first_token" | "completed" | "failed" | "fallback_triggered";
  attemptId?: string;
  elapsedMs?: number;
  fallbackFrom?: string;
  modelId?: string;
  latencyMs?: number;
  error?: ProviderStreamError;
  usage?: { inputTokens: number; outputTokens: number };
  quota?: ProviderQuotaMetadata;
  conversationId?: string;
  correlationId?: string;
  openUntil?: number;
}
export interface RoutedChunk { providerId: string; modelId: string; chunk: StreamChunk }
export interface RouterOptions {
  conversationId?: string;
  onEvent?: (event: ProviderRouterEvent) => void;
  beforeAttempt?: (providerId: string, modelId: string, request: CompletionRequest) => Promise<boolean>;
  now?: () => number;
  timeouts?: Partial<ProviderAttemptTimeouts>;
  providers?: Partial<Record<"gemini" | "groq" | "openrouter" | "cloudflare", AIProvider>>;
}
export interface ProviderAttemptTimeouts {
  connectMs: number;
  firstTokenMs: number;
  idleMs: number;
}
interface Circuit { openUntil: number; failures: number }
const circuits = new Map<string, Circuit>();
const BASE_COOLDOWN_MS = 30_000;
const MAX_COOLDOWN_MS = 15 * 60_000;
const AUTH_COOLDOWN_MS = 30 * 60_000;
const DEFAULT_ATTEMPT_TIMEOUTS: ProviderAttemptTimeouts = {
  connectMs: 8_000,
  firstTokenMs: 12_000,
  idleMs: 20_000,
};
const PROVIDER_ORDER = ["gemini", "groq", "openrouter", "cloudflare"] as const;
const MODEL_IDS: Record<string, string> = {
  gemini: "gemini-3.6-flash",
  groq: "openai/gpt-oss-20b",
  openrouter: "nvidia/nemotron-3.5-super-vl:free",
  cloudflare: "@cf/zai-org/glm-4.7-flash",
};

function event(options: RouterOptions, value: ProviderRouterEvent) {
  try { options.onEvent?.({ ...value, conversationId: options.conversationId }); } catch { /* monitoring must not break generation */ }
}
function modelFor(providerId: string, request: CompletionRequest): string {
  return MODEL_IDS[providerId] ?? request.model;
}
function retryCooldown(error: ProviderStreamError, failures: number): number {
  if (error.category === "authentication") return AUTH_COOLDOWN_MS;
  if (error.retryAfterMs !== undefined) return Math.max(BASE_COOLDOWN_MS, error.retryAfterMs);
  return Math.min(MAX_COOLDOWN_MS, BASE_COOLDOWN_MS * Math.pow(2, Math.min(failures - 1, 5)));
}
function normalizeError(providerId: string, error: unknown, correlationId?: string): ProviderStreamError {
  return isProviderStreamError(error)
    ? error
    : createProviderStreamError(providerId, error ?? new Error("Provider request failed."), "stream", correlationId);
}
function normalizeProviderOperationError(providerId: string, error: unknown, correlationId?: string): ProviderStreamError {
  const normalized = normalizeError(providerId, error, correlationId);
  return normalized.category === "invalid_request"
    ? { ...normalized, category: "configuration" }
    : normalized;
}
function markFailure(
  providerId: string,
  error: ProviderStreamError,
  options: RouterOptions,
  now: number,
  attemptId?: string,
  latencyMs?: number,
  failureScope: "provider" | "request" = "provider",
) {
  const failureEvent: ProviderRouterEvent = {
    providerId,
    outcome: "failure",
    error,
    correlationId: error.correlationId,
    attemptId,
    latencyMs,
    stage: "failed",
  };
  if (failureScope === "request") {
    event(options, failureEvent);
    return;
  }

  const previous = circuits.get(providerId);
  const failures = (previous?.failures ?? 0) + 1;
  const openUntil = now + retryCooldown(error, failures);
  circuits.set(providerId, { openUntil, failures });
  persistProviderCircuit(providerId, { openUntil, failures });
  event(options, failureEvent);
  event(options, { providerId, outcome: "circuit_open", error, correlationId: error.correlationId, openUntil });
}

function timeoutError(providerId: string, phase: "request" | "stream", correlationId?: string) {
  const cause = Object.assign(
    new Error(phase === "request" ? "Provider connection timed out." : "Provider response timed out."),
    { status: 408, code: "ETIMEDOUT" },
  );
  return createProviderStreamError(providerId, cause, phase, correlationId, 408, "ETIMEDOUT");
}

export async function* routeWithFallback(
  request: CompletionRequest,
  options: RouterOptions = {},
): AsyncGenerator<RoutedChunk> {
  const now = options.now ?? Date.now;
  const timeouts = { ...DEFAULT_ATTEMPT_TIMEOUTS, ...options.timeouts };
  const providerFor = (id: string) => {
    const injected = options.providers?.[id as keyof typeof options.providers];
    if (injected) return injected;
    try { return getProvider(id); } catch { return undefined; }
  };
  const eligible = PROVIDER_ORDER.filter((id) => providerFor(id));
  let attempted = false;
  let lastError: ProviderStreamError | undefined;
  let priorFailure: string | undefined;

  providerLoop: for (const providerId of eligible) {
    if (request.signal?.aborted) {
      yield { providerId, modelId: modelFor(providerId, request), chunk: { type: "cancelled", finishReason: "aborted" } };
      return;
    }
    const provider = providerFor(providerId);
    if (!provider || provider.id !== providerId) continue;
    const circuit = circuits.get(providerId) ?? loadProviderCircuit(providerId);
    if (circuit) circuits.set(providerId, circuit);
    if (circuit && circuit.openUntil > now()) {
      event(options, { providerId, modelId: modelFor(providerId, request), outcome: "skipped" });
      priorFailure = providerId;
      continue;
    }
    if (circuit) {
      try {
        await provider.checkAvailability(request.signal ?? new AbortController().signal);
        circuits.delete(providerId);
        persistProviderCircuit(providerId, null);
        event(options, { providerId, modelId: modelFor(providerId, request), outcome: "circuit_closed" });
      } catch (error) {
        const probeError = normalizeProviderOperationError(providerId, error, request.correlationId);
        markFailure(providerId, probeError, options, now());
        lastError = probeError;
        priorFailure = providerId;
        continue;
      }
    }

    let candidateModels: string[] | undefined;
    if (provider.getModelCandidates) {
      try { candidateModels = await provider.getModelCandidates(request); }
      catch (error) {
        const catalogError = normalizeProviderOperationError(providerId, error, request.correlationId);
        markFailure(providerId, catalogError, options, now());
        lastError = catalogError;
        priorFailure = providerId;
        continue;
      }
      if (!candidateModels.length) {
        event(options, { providerId, modelId: modelFor(providerId, request), outcome: "skipped" });
        continue;
      }
    }
    const modelId = candidateModels?.[0] ?? modelFor(providerId, request);
    if (request.messages.some((message) => message.attachments?.some((attachment) => attachment.mimeType.startsWith("image/"))) && !provider.supportsVision()) {
      event(options, { providerId, modelId, outcome: "skipped" });
      continue;
    }

    if (options.beforeAttempt && !await options.beforeAttempt(providerId, modelId, request)) {
      event(options, { providerId, modelId, outcome: "skipped" });
      continue;
    }
    const attemptId = randomUUID();
    if (priorFailure) {
      event(options, { providerId, modelId, outcome: "fallback", stage: "fallback_triggered", attemptId, fallbackFrom: priorFailure });
    }
    attempted = true;
    const attemptStartedAt = performance.now();
    const elapsed = () => performance.now() - attemptStartedAt;
    event(options, { providerId, modelId, outcome: "attempt", stage: "started", attemptId, elapsedMs: 0 });
    let emittedText = false;
    let connected = false;
    let attemptController: AbortController | undefined;
    let iterator: AsyncGenerator<StreamChunk> | undefined;
    let streamCompleted = false;
    let onAbort: (() => void) | undefined;
    try {
      attemptController = new AbortController();
      onAbort = () => attemptController?.abort(request.signal?.reason);
      if (request.signal?.aborted) attemptController.abort(request.signal.reason);
      else request.signal?.addEventListener("abort", onAbort, { once: true });
      const stream = provider.streamCompletion({ ...request, model: modelId, signal: attemptController.signal });
      iterator = stream[Symbol.asyncIterator]();
      let timeoutPhase: "request" | "stream" = "request";

      while (true) {
        if (request.signal?.aborted) {
          yield { providerId, modelId, chunk: { type: "cancelled", finishReason: "aborted" } };
          return;
        }

        const timeoutMs = emittedText
          ? timeouts.idleMs
          : connected ? timeouts.firstTokenMs : timeouts.connectMs;
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        let next: IteratorResult<StreamChunk>;
        try {
          next = await Promise.race([
            iterator.next(),
            new Promise<never>((_resolve, reject) => {
              timeoutHandle = setTimeout(() => {
                timeoutPhase = connected ? "stream" : "request";
                reject(timeoutError(providerId, timeoutPhase, request.correlationId));
              }, Math.max(1, timeoutMs));
            }),
          ]);
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        }

        if (next.done) {
          streamCompleted = true;
          break;
        }

        const chunk = next.value;
        const actualModelId = chunk.modelId ?? modelId;
        if (chunk.type === "connected") {
          if (!connected) {
            connected = true;
            event(options, { providerId, modelId: actualModelId, outcome: "attempt", stage: "connected", attemptId, elapsedMs: elapsed() });
          }
          continue;
        }
        if (chunk.type === "delta" && chunk.text) {
          if (!connected) {
            connected = true;
            event(options, { providerId, modelId: actualModelId, outcome: "attempt", stage: "connected", attemptId, elapsedMs: elapsed() });
          }
          if (!emittedText) {
            event(options, { providerId, modelId: actualModelId, outcome: "attempt", stage: "first_token", attemptId, elapsedMs: elapsed() });
          }
          emittedText = true;
          yield { providerId, modelId: actualModelId, chunk };
          continue;
        }
        if (chunk.type === "done") {
          if (!emittedText) {
            const error = createProviderStreamError(providerId, new Error("Provider completed without response content."), "response", request.correlationId);
            markFailure(providerId, error, options, now(), attemptId, elapsed());
            lastError = error;
            priorFailure = providerId;
            break;
          }
          circuits.delete(providerId);
          persistProviderCircuit(providerId, null);
          if (circuit) event(options, { providerId, modelId: actualModelId, outcome: "circuit_closed" });
          event(options, { providerId, modelId: actualModelId, outcome: "success", latencyMs: elapsed(), stage: "completed", attemptId, usage: chunk.usage, quota: chunk.quota, correlationId: request.correlationId });
          streamCompleted = true;
          yield { providerId, modelId: actualModelId, chunk };
          return;
        }
        if (chunk.type === "error") {
          const error = normalizeError(providerId, chunk.error, request.correlationId);
          markFailure(
            providerId,
            error,
            options,
            now(),
            attemptId,
            elapsed(),
            error.category === "invalid_request" ? "request" : "provider",
          );
          lastError = error;
          priorFailure = providerId;
          if (emittedText || error.category === "invalid_request") {
            yield { providerId, modelId: actualModelId, chunk: { type: "error", error } };
            return;
          }
          break;
        }
        if (chunk.type === "interrupted") {
          const error = createProviderStreamError(providerId, new Error("Provider stream ended before completion."), "stream", request.correlationId);
          markFailure(providerId, error, options, now(), attemptId, elapsed());
          lastError = error;
          priorFailure = providerId;
          if (emittedText) { yield { providerId, modelId: actualModelId, chunk }; return; }
          break;
        }
        if (chunk.type === "cancelled") {
          yield { providerId, modelId: actualModelId, chunk };
          return;
        }
      }
    }
    catch (error) {
      if (request.signal?.aborted) {
        attemptController?.abort(request.signal.reason);
        yield { providerId, modelId, chunk: { type: "cancelled", finishReason: "aborted" } };
        return;
      }
      const providerError = normalizeError(providerId, error, request.correlationId);
      attemptController?.abort(providerError);
      if (iterator && !streamCompleted) void iterator.return?.(undefined).catch(() => undefined);
      markFailure(
        providerId,
        providerError,
        options,
        now(),
        attemptId,
        elapsed(),
        providerError.category === "invalid_request" ? "request" : "provider",
      );
      lastError = providerError;
      priorFailure = providerId;
      if (emittedText || providerError.category === "invalid_request") {
        yield { providerId, modelId, chunk: { type: "error", error: providerError } };
        return;
      }
    } finally {
      if (onAbort) request.signal?.removeEventListener("abort", onAbort);
      if (iterator && !streamCompleted) {
        attemptController?.abort();
        void iterator.return?.(undefined).catch(() => undefined);
      }
    }
    if (emittedText) {
      const interrupted = createProviderStreamError(providerId, new Error("Provider stream ended before completion."), "stream", request.correlationId);
      markFailure(providerId, interrupted, options, now(), attemptId, elapsed());
      yield { providerId, modelId, chunk: { type: "interrupted" } };
      return;
    }
    if (streamCompleted && !lastError) {
      const error = createProviderStreamError(providerId, new Error("Provider stream ended without a completed response."), "stream", request.correlationId);
      markFailure(providerId, error, options, now(), attemptId, elapsed());
      lastError = error;
      priorFailure = providerId;
    }
  }

  const providerId = priorFailure ?? "gemini";
  const finalError = lastError ?? createProviderStreamError(
    providerId,
    new Error(attempted ? "Tous les fournisseurs configurés sont indisponibles." : "Aucun fournisseur gratuit et compatible n'est configuré ou disponible."),
    "request",
    request.correlationId ?? randomUUID(),
    503,
  );
  yield { providerId, modelId: MODEL_IDS[providerId] ?? request.model, chunk: { type: "error", error: finalError } };
}

export function getProviderCircuit(providerId: string, at = Date.now()): { state: "closed" | "open"; openUntil: string | null; failures: number } {
  const circuit = circuits.get(providerId) ?? loadProviderCircuit(providerId);
  if (circuit) circuits.set(providerId, circuit);
  return circuit && circuit.openUntil > at
    ? { state: "open", openUntil: new Date(circuit.openUntil).toISOString(), failures: circuit.failures }
    : { state: "closed", openUntil: null, failures: circuit?.failures ?? 0 };
}
export function resetProviderCircuitsForTests() { circuits.clear(); }
