import { randomUUID } from "node:crypto";
import type { CompletionRequest } from "./AIProvider.js";
import { db } from "../db/client.js";

const DAILY_FREE_NEURONS = 10_000;
const APPLICATION_CEILING = 9_000;
const INPUT_NEURONS_PER_TOKEN = 5_500 / 1_000_000;
const OUTPUT_NEURONS_PER_TOKEN = 36_400 / 1_000_000;

function utcDate(): string { return new Date().toISOString().slice(0, 10); }
function estimateInputCharacters(request: CompletionRequest): number {
  return (request.systemPrompt?.length ?? 0) + request.messages.reduce((total, message) => {
    const attachments = (message.attachments ?? []).reduce((sum, attachment) => sum + (attachment.text?.length ?? 0) + attachment.name.length, 0);
    return total + message.content.length + attachments + 256;
  }, 0);
}

export function reserveCloudflareFreeUsage(request: CompletionRequest): { allowed: boolean; reservationId?: string; estimatedNeurons: number; remainingNeurons: number } {
  const inputTokenUpperBound = Math.ceil(estimateInputCharacters(request) * 1.5);
  const outputTokenUpperBound = Math.min(request.maxTokens ?? 128, 128);
  const worstCase = Math.ceil((inputTokenUpperBound * INPUT_NEURONS_PER_TOKEN + outputTokenUpperBound * OUTPUT_NEURONS_PER_TOKEN) * 1.3);
  const day = utcDate();
  const reservationId = randomUUID();
  return db.transaction(() => {
    const row = db.prepare("SELECT COALESCE(SUM(reserved_neurons), 0) AS used FROM provider_budget_reservations WHERE provider_id = 'cloudflare' AND utc_date = ?").get(day) as { used: number };
    const used = Number(row.used);
    const remaining = Math.max(0, Math.min(DAILY_FREE_NEURONS, APPLICATION_CEILING) - used);
    if (worstCase > remaining) return { allowed: false, estimatedNeurons: worstCase, remainingNeurons: remaining };
    db.prepare("INSERT INTO provider_budget_reservations (id, provider_id, utc_date, reserved_neurons) VALUES (?, 'cloudflare', ?, ?)").run(reservationId, day, worstCase);
    return { allowed: true, reservationId, estimatedNeurons: worstCase, remainingNeurons: remaining - worstCase };
  })();
}

export function settleCloudflareFreeUsage(reservationId: string, usage?: { inputTokens: number; outputTokens: number }) {
  if (!usage) return;
  const actual = Math.ceil(usage.inputTokens * INPUT_NEURONS_PER_TOKEN + usage.outputTokens * OUTPUT_NEURONS_PER_TOKEN);
  db.prepare("UPDATE provider_budget_reservations SET reserved_neurons = MAX(reserved_neurons, ?) WHERE id = ?").run(actual, reservationId);
}

export function cloudflareFreeUsage() {
  const day = utcDate();
  const row = db.prepare("SELECT COALESCE(SUM(reserved_neurons), 0) AS used FROM provider_budget_reservations WHERE provider_id = 'cloudflare' AND utc_date = ?").get(day) as { used: number };
  const used = Number(row.used);
  return { model: "@cf/zai-org/glm-4.7-flash", usedNeurons: used, dailyFreeNeurons: DAILY_FREE_NEURONS, applicationCeiling: APPLICATION_CEILING, remainingNeurons: Math.max(0, APPLICATION_CEILING - used), resetAt: new Date(Date.now() + (Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate() + 1) - Date.now())).toISOString() };
}
