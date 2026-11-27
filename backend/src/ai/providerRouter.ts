import { randomUUID } from "node:crypto";
import type { AIProvider, CompletionRequest, ProviderQuotaMetadata, ProviderStreamError, StreamChunk } from "./AIProvider.js";
import { getProvider } from "./registry.js";
import { createProviderStreamError, isProviderStreamError } from "./providerErrors.js";
import { loadProviderCircuit, persistProviderCircuit } from "./providerEvents.js";

export interface ProviderRouterEvent {
  providerId: string;
  outcome: "success" | "failure" | "fallback" | "circuit_open" | "circuit_closed" | "skipped";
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
  providers?: Partial<Record<"gemini" | "groq" | "openrouter" | "cloudflare", AIProvider>>;
}
interface Circuit { openUntil: number; failures: number }
const circuits = new Map<string, Circuit>();
const BASE_COOLDOWN_MS = 30_000;
const MAX_COOLDOWN_MS = 15 * 60_000;
const AUTH_COOLDOWN_MS = 30 * 60_000;
const PROVIDER_ORDER = ["gemini", "groq", "openrouter", "cloudflare"] as const;
const MODEL_IDS: Record<string, string> = {
  gemini: "gemini-3.6-flash",
  groq: "openai/gpt-oss-20b",
  openrouter: "openrouter/free",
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
function markFailure(providerId: string, error: ProviderStreamError, options: RouterOptions, now: number) {
  const previous = circuits.get(providerId);
  const failures = (previous?.failures ?? 0) + 1;
  const openUntil = now + retryCooldown(error, failures);
  circuits.set(providerId, { openUntil, failures });
  persistProviderCircuit(providerId, { openUntil, failures });
  event(options, { providerId, outcome: "failure", error, correlationId: error.correlationId });
  event(options, { providerId, outcome: "circuit_open", error, correlationId: error.correlationId, openUntil });
}

export async function* routeWithFallback(
  request: CompletionRequest,
  options: RouterOptions = {},
): AsyncGenerator<RoutedChunk> {
  const now = options.now ?? Date.now;
  const providerFor = (id: string) => {
    const injected = options.providers?.[id as keyof typeof options.providers];
    if (injected) return injected;
    try { return getProvider(id); } catch { return undefined; }
  };
  const eligible = PROVIDER_ORDER.filter((id) => providerFor(id));
  let attempted = false;
  let lastError: ProviderStreamError | undefined;
  let priorFailure: string | undefined;

  for (const providerId of eligible) {
    if (request.signal?.aborted) {
      yield { providerId, modelId: modelFor(providerId, request), chunk: { type: "cancelled", finishReason: "aborted" } };
      return;
    }
    const provider = providerFor(providerId);
    if (!provider || provider.id !== providerId) continue;
    const modelId = modelFor(providerId, request);
    if (request.messages.some((message) => message.attachments?.some((attachment) => attachment.mimeType.startsWith("image/"))) && !provider.supportsVision()) {
      event(options, { providerId, modelId, outcome: "skipped" });
      continue;
    }

    const circuit = circuits.get(providerId) ?? loadProviderCircuit(providerId);
    if (circuit) circuits.set(providerId, circuit);
    if (circuit && circuit.openUntil > now()) {
      event(options, { providerId, modelId, outcome: "skipped" });
      priorFailure = providerId;
      continue;
    }
    if (circuit) {
      try {
        await provider.checkAvailability(request.signal ?? new AbortController().signal);
        circuits.delete(providerId);
        persistProviderCircuit(providerId, null);
        event(options, { providerId, modelId, outcome: "circuit_closed" });
      } catch (error) {
        const probeError = normalizeError(providerId, error, request.correlationId);
        markFailure(providerId, probeError, options, now());
        lastError = probeError;
        continue;
      }
    }

    if (options.beforeAttempt && !await options.beforeAttempt(providerId, modelId, request)) {
      event(options, { providerId, modelId, outcome: "skipped" });
      continue;
    }
    if (priorFailure) event(options, { providerId, modelId, outcome: "fallback" });
    attempted = true;
    const started = now();
    let emittedText = false;
    let succeeded = false;
    let stream: AsyncGenerator<StreamChunk>;
    try { stream = provider.streamCompletion({ ...request, model: modelId }); }
    catch (error) {
      const providerError = normalizeError(providerId, error, request.correlationId);
      markFailure(providerId, providerError, options, now());
      lastError = providerError;
      priorFailure = providerId;
      if (providerError.category === "invalid_request") break;
      continue;
    }

    try {
      for await (const chunk of stream) {
        if (chunk.type === "delta" && chunk.text) emittedText = true;
        if (chunk.type === "done") {
          if (!emittedText) {
            const error = createProviderStreamError(providerId, new Error("Provider completed without response content."), "response", request.correlationId);
            markFailure(providerId, error, options, now());
            lastError = error;
            priorFailure = providerId;
            break;
          }
          circuits.delete(providerId);
          persistProviderCircuit(providerId, null);
          event(options, { providerId, modelId, outcome: "success", latencyMs: now() - started, usage: chunk.usage, quota: chunk.quota, correlationId: request.correlationId });
          succeeded = true;
          yield { providerId, modelId, chunk };
          return;
        }
        if (chunk.type === "error") {
          const error = normalizeError(providerId, chunk.error, request.correlationId);
          markFailure(providerId, error, options, now());
          lastError = error;
          priorFailure = providerId;
          if (emittedText || error.category === "invalid_request") {
            yield { providerId, modelId, chunk: { type: "error", error } };
            return;
          }
          break;
        }
        if (chunk.type === "interrupted") {
          const error = createProviderStreamError(providerId, new Error("Provider stream ended before completion."), "stream", request.correlationId);
          markFailure(providerId, error, options, now());
          lastError = error;
          priorFailure = providerId;
          if (emittedText) { yield { providerId, modelId, chunk }; return; }
          break;
        }
        if (chunk.type === "cancelled") {
          yield { providerId, modelId, chunk };
          return;
        }
        yield { providerId, modelId, chunk };
      }
    } catch (error) {
      const providerError = normalizeError(providerId, error, request.correlationId);
      markFailure(providerId, providerError, options, now());
      lastError = providerError;
      priorFailure = providerId;
      if (emittedText || providerError.category === "invalid_request") {
        yield { providerId, modelId, chunk: { type: "error", error: providerError } };
        return;
      }
    }
    if (succeeded) return;
    if (emittedText) {
      const interrupted = createProviderStreamError(providerId, new Error("Provider stream ended before completion."), "stream", request.correlationId);
      markFailure(providerId, interrupted, options, now());
      yield { providerId, modelId, chunk: { type: "interrupted" } };
      return;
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
