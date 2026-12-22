import { randomUUID } from "node:crypto";
import type { ProviderRouterEvent } from "./providerRouter.js";
import { db } from "../db/client.js";

export function persistProviderEvent(event: ProviderRouterEvent, correlationId?: string) {
  const error = event.error;
  db.prepare(`INSERT INTO provider_events (
    id, provider_id, outcome, category, status_code, error_message, model_id, latency_ms,
    retry_after_ms, input_tokens, output_tokens, quota_json, conversation_id, correlation_id
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(
    randomUUID(), event.providerId, event.outcome, error?.category ?? null,
    error?.status ?? null, error?.message ?? null, event.modelId ?? null, event.latencyMs ?? null,
    error?.retryAfterMs ?? null, event.usage?.inputTokens ?? null,
    event.usage?.outputTokens ?? null, event.quota ? JSON.stringify(event.quota) : null,
    event.conversationId ?? null, event.correlationId ?? correlationId ?? null,
  );
}

export function loadProviderCircuit(providerId: string): { openUntil: number; failures: number } | undefined {
  try {
    const row = db.prepare("SELECT open_until AS openUntil, failures FROM provider_circuits WHERE provider_id = ?").get(providerId) as { openUntil: number; failures: number } | undefined;
    return row ? { openUntil: Number(row.openUntil), failures: Number(row.failures) } : undefined;
  } catch {
    return undefined;
  }
}

export function persistProviderCircuit(providerId: string, circuit: { openUntil: number; failures: number } | null) {
  try {
    if (!circuit) {
      db.prepare("DELETE FROM provider_circuits WHERE provider_id = ?").run(providerId);
      return;
    }
    db.prepare(`INSERT INTO provider_circuits (provider_id, open_until, failures, updated_at)
      VALUES (?, ?, ?, datetime('now'))
      ON CONFLICT(provider_id) DO UPDATE SET open_until = excluded.open_until, failures = excluded.failures, updated_at = excluded.updated_at`)
      .run(providerId, circuit.openUntil, circuit.failures);
  } catch {
    // The router remains operational if an older database has not applied migration 010 yet.
  }
}
