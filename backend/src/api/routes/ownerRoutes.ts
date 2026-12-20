import { Router } from "express";
import { requireAuth, requireOwner, type AuthedRequest } from "../../middleware/requireAuth.js";
import { userRepo } from "../../db/repositories/userRepo.js";
import { db } from "../../db/client.js";
import { getProvider, listAvailableProviders } from "../../ai/registry.js";
import { checkProviderHealth } from "../../ai/providerHealth.js";
import { getProviderCircuit } from "../../ai/providerRouter.js";
import { cloudflareFreeUsage } from "../../ai/providerBudget.js";
import { sanitizeProviderMessage } from "../../ai/providerErrors.js";
import { openRouterModelCatalog } from "../../ai/openRouterCatalog.js";
import { getSelectedOpenRouterModelId } from "../../ai/providers/OpenRouterProvider.js";

export const ownerRoutes = Router();
function countRows(query: string, ...params: unknown[]): number { return Number((db.prepare(query).get(...params) as { count: number }).count); }
function readDashboardSection<T>(errors: Record<string, string>, key: string, read: () => T): T | null {
  try { return read(); }
  catch (error) {
    errors[key] = "Cette section est indisponible.";
    console.error(JSON.stringify({
      category: "owner_dashboard_section",
      section: key,
      diagnostic: "Dashboard section query failed.",
      message: error instanceof Error ? sanitizeProviderMessage(error.message) : "Unknown database error.",
    }));
    return null;
  }
}
const providerOrder = ["gemini", "groq", "openrouter", "cloudflare"] as const;
const providerNames: Record<string, string> = { gemini: "Gemini", groq: "Groq", openrouter: "OpenRouter", cloudflare: "Cloudflare Workers AI", anthropic: "Anthropic" };

ownerRoutes.get("/me", requireAuth, requireOwner, (req: AuthedRequest, res) => {
  const user = userRepo.findById(req.userId!);
  if (!user || user.role !== "owner") return res.status(403).json({ error: "Access restricted to the TERANGA owner." });
  return res.json({ owner: { id: user.id, displayName: user.display_name, email: user.email, role: user.role } });
});

ownerRoutes.get("/dashboard", requireAuth, requireOwner, async (req: AuthedRequest, res) => {
  try {
    db.prepare("SELECT 1 AS ok").get();
    const owner = userRepo.findById(req.userId!);
    if (!owner || owner.role !== "owner") return res.status(403).json({ error: "Access restricted to the TERANGA owner." });
    const sectionErrors: Record<string, string> = {};
    const configuredIds = listAvailableProviders();
    const providerHealth = await Promise.all(configuredIds.map(async (id) => {
      try { return { id, name: providerNames[id] ?? id, configured: true, ...await checkProviderHealth(getProvider(id)) }; }
      catch { return { id, name: providerNames[id] ?? id, configured: true, status: "unavailable" as const, checkedAt: new Date().toISOString(), latencyMs: 0, reason: "unknown" as const, diagnostic: "Provider health check failed before an HTTP result was received.", statusCode: null, errorCode: null }; }
    }));
    const allProviderIds = [...providerOrder, ...configuredIds.filter((id) => !providerOrder.includes(id as typeof providerOrder[number]))];
    const providerMonitoring = readDashboardSection(sectionErrors, "providerMonitoring", () => Object.fromEntries(allProviderIds.map((id) => {
      const lastEvent = db.prepare("SELECT outcome, category, status_code AS statusCode, error_message AS errorMessage, occurred_at AS occurredAt, quota_json AS quotaJson FROM provider_events WHERE provider_id = ? AND outcome IN ('success', 'failure', 'circuit_open', 'circuit_closed') AND category IS NOT 'invalid_request' ORDER BY occurred_at DESC LIMIT 1").get(id) as { outcome: string; category: string | null; statusCode: number | null; errorMessage: string | null; occurredAt: string; quotaJson: string | null } | undefined;
      const lastUsedAt = (db.prepare("SELECT MAX(created_at) AS value FROM usage WHERE provider_id = ?").get(id) as { value: string | null }).value;
      const fallbackCount = countRows("SELECT COUNT(*) AS count FROM provider_events WHERE provider_id = ? AND outcome = 'fallback'", id);
      let quota: unknown = null;
      try { quota = lastEvent?.quotaJson ? JSON.parse(lastEvent.quotaJson) : null; } catch { quota = null; }
      const circuit = getProviderCircuit(id);
      const lastError = lastEvent?.outcome === "failure" || lastEvent?.outcome === "circuit_open" ? { category: lastEvent.category, statusCode: lastEvent.statusCode, message: lastEvent.errorMessage, occurredAt: lastEvent.occurredAt } : null;
      return [id, { lastUsedAt, fallbackCount, quota, circuit, lastError }];
    })));
    const lastUsedProvider = readDashboardSection(sectionErrors, "providerUsage", () => {
      const row = db.prepare("SELECT COALESCE(u.provider_id, mc.provider) AS provider FROM usage u LEFT JOIN model_configs mc ON mc.model_name = u.model_name ORDER BY u.created_at DESC LIMIT 1").get() as { provider: string } | undefined;
      return row?.provider ?? null;
    });
    const cloudflareUsage = readDashboardSection(sectionErrors, "cloudflareBudget", () => cloudflareFreeUsage());
    const openRouterSnapshot = openRouterModelCatalog.snapshot();
    const providers = allProviderIds.map((id) => {
      const health = providerHealth.find((provider) => provider.id === id);
      const monitoring = (providerMonitoring as Record<string, { lastUsedAt: string | null; fallbackCount: number; quota: unknown; circuit: ReturnType<typeof getProviderCircuit>; lastError: { category: string | null; statusCode: number | null; message: string | null; occurredAt: string } | null }> | null)?.[id];
      return {
        ...(health ?? { id, name: providerNames[id] ?? id, configured: false, checkedAt: null, latencyMs: null, reason: null, diagnostic: null, statusCode: null, errorCode: null }),
        status: !health ? "not_configured" : health.status !== "reachable" ? "unavailable" : monitoring?.lastError?.category === "rate_limit" || monitoring?.lastError?.statusCode === 429 ? "quota_exhausted" : monitoring?.circuit.state === "open" ? "degraded" : "reachable",
        monitoringAvailable: !!providerMonitoring,
        lastError: monitoring?.lastError ?? null,
        lastUsedAt: monitoring?.lastUsedAt ?? null,
        fallbackCount: monitoring?.fallbackCount ?? null,
        circuit: monitoring?.circuit ?? null,
        quota: monitoring?.quota ?? null,
      };
    });
    const reachableProviderCount = providerHealth.filter((provider) => provider.status === "reachable").length;
    const stats = {
      users: readDashboardSection(sectionErrors, "stats.users", () => ({ total: countRows("SELECT COUNT(*) AS count FROM users"), activeLast30Days: countRows("SELECT COUNT(DISTINCT c.user_id) AS count FROM conversations c JOIN messages m ON m.conversation_id = c.id WHERE m.created_at >= datetime('now', '-30 days')"), newLast7Days: countRows("SELECT COUNT(*) AS count FROM users WHERE created_at >= datetime('now', '-7 days')") })),
      conversations: readDashboardSection(sectionErrors, "stats.conversations", () => ({ total: countRows("SELECT COUNT(*) AS count FROM conversations"), createdLast7Days: countRows("SELECT COUNT(*) AS count FROM conversations WHERE created_at >= datetime('now', '-7 days')") })),
      messages: readDashboardSection(sectionErrors, "stats.messages", () => ({ total: countRows("SELECT COUNT(*) AS count FROM messages"), last24Hours: countRows("SELECT COUNT(*) AS count FROM messages WHERE created_at >= datetime('now', '-24 hours')") })),
      files: readDashboardSection(sectionErrors, "stats.files", () => ({ total: countRows("SELECT COUNT(*) AS count FROM files"), indexed: countRows("SELECT COUNT(*) AS count FROM files WHERE status = 'indexed'"), errors: countRows("SELECT COUNT(*) AS count FROM files WHERE status = 'error'") })),
      toolCalls: readDashboardSection(sectionErrors, "stats.toolCalls", () => ({ total: countRows("SELECT COUNT(*) AS count FROM tool_calls"), failed: countRows("SELECT COUNT(*) AS count FROM tool_calls WHERE status = 'error'") })),
    };
    const conversations = readDashboardSection(sectionErrors, "recentConversations", () => db.prepare("SELECT c.id, c.title, c.updated_at AS updatedAt, u.id AS userId, u.display_name AS userName, u.email AS userEmail, COUNT(m.id) AS messageCount FROM conversations c JOIN users u ON u.id = c.user_id LEFT JOIN messages m ON m.conversation_id = c.id GROUP BY c.id ORDER BY c.updated_at DESC LIMIT 8").all());
    const activity = readDashboardSection(sectionErrors, "recentActivity", () => {
      const rows = [
      ...db.prepare("SELECT 'conversation' AS type, c.title AS label, c.updated_at AS occurredAt, u.display_name AS userName, c.id AS conversationId FROM conversations c JOIN users u ON u.id = c.user_id ORDER BY c.updated_at DESC LIMIT 8").all(),
      ...db.prepare("SELECT 'file' AS type, f.original_name AS label, f.created_at AS occurredAt, u.display_name AS userName, f.conversation_id AS conversationId FROM files f JOIN users u ON u.id = f.user_id ORDER BY f.created_at DESC LIMIT 6").all(),
      ...db.prepare("SELECT 'tool' AS type, tc.tool_name AS label, tc.created_at AS occurredAt, u.display_name AS userName, m.conversation_id AS conversationId FROM tool_calls tc JOIN messages m ON m.id = tc.message_id JOIN conversations c ON c.id = m.conversation_id JOIN users u ON u.id = c.user_id ORDER BY tc.created_at DESC LIMIT 6").all(),
      ] as Array<{ type: string; label: string; occurredAt: string; userName: string; conversationId: string | null }>;
      rows.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      return rows.slice(0, 12);
    });
    const errors = readDashboardSection(sectionErrors, "recentErrors", () => {
      const rows = [
      ...db.prepare("SELECT 'document' AS type, f.original_name AS label, f.created_at AS occurredAt, u.display_name AS userName FROM files f JOIN users u ON u.id = f.user_id WHERE f.status = 'error' ORDER BY f.created_at DESC LIMIT 5").all(),
      ...db.prepare("SELECT 'tool' AS type, tc.tool_name AS label, tc.created_at AS occurredAt, u.display_name AS userName FROM tool_calls tc JOIN messages m ON m.id = tc.message_id JOIN conversations c ON c.id = m.conversation_id JOIN users u ON u.id = c.user_id WHERE tc.status = 'error' ORDER BY tc.created_at DESC LIMIT 5").all(),
      ...db.prepare("SELECT 'retrieval' AS type, 'Recherche documentaire indisponible' AS label, rr.started_at AS occurredAt, u.display_name AS userName FROM response_retrieval_runs rr JOIN conversations c ON c.id = rr.conversation_id JOIN users u ON u.id = c.user_id WHERE rr.status = 'unavailable' ORDER BY rr.started_at DESC LIMIT 5").all(),
      ...db.prepare("SELECT 'provider' AS type, provider_id || ' · ' || COALESCE(category, 'erreur') AS label, occurred_at AS occurredAt, 'Supervision IA' AS userName FROM provider_events WHERE outcome = 'failure' AND category IS NOT 'invalid_request' ORDER BY occurred_at DESC LIMIT 8").all(),
      ] as Array<{ type: string; label: string; occurredAt: string; userName: string }>;
      rows.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt));
      return rows.slice(0, 8);
    });
    return res.json({
      generatedAt: new Date().toISOString(), owner: { id: owner.id, displayName: owner.display_name, email: owner.email, role: owner.role },
      system: { database: "ok", ai: reachableProviderCount > 0 ? "ready" : "unavailable", configuredProviderCount: configuredIds.length, reachableProviderCount, unavailableProviderCount: configuredIds.length - reachableProviderCount, aiCheckedAt: providerHealth.map((p) => p.checkedAt).sort().at(-1) ?? null, providers, lastUsedProvider, lastUsedProviderAvailable: !sectionErrors.providerUsage, primaryProvider: "gemini", cloudflareFreeUsage: cloudflareUsage, openrouterCatalog: { freeModelCount: openRouterSnapshot.freeModelCount, models: openRouterSnapshot.models.map((model) => ({ id: model.id, name: model.name, capabilities: model.capabilities, contextLength: model.contextLength })), refreshedAt: openRouterSnapshot.refreshedAt, selectedModel: getSelectedOpenRouterModelId(), unavailableReason: openRouterSnapshot.lastError ?? (openRouterSnapshot.refreshedAt && !openRouterSnapshot.freeModelCount ? "no_validated_free_models" : null) } },
      stats, recentConversations: conversations, recentActivity: activity, recentErrors: errors, sectionErrors,
    });
  } catch (error) { console.error("[owner/dashboard]", error); return res.status(500).json({ error: "Unable to load the owner dashboard." }); }
});

ownerRoutes.get("/users", requireAuth, requireOwner, (req: AuthedRequest, res) => {
  const query = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 100) : "";
  const users = db.prepare("SELECT u.id, u.email, u.display_name AS displayName, u.role, u.created_at AS createdAt, COUNT(DISTINCT c.id) AS conversationCount, COUNT(DISTINCT m.id) AS messageCount, MAX(m.created_at) AS lastActiveAt FROM users u LEFT JOIN conversations c ON c.user_id = u.id LEFT JOIN messages m ON m.conversation_id = c.id WHERE (? = '' OR u.email LIKE '%' || ? || '%' OR u.display_name LIKE '%' || ? || '%') GROUP BY u.id ORDER BY u.created_at DESC LIMIT 50").all(query, query, query);
  return res.json({ users });
});

ownerRoutes.get("/users/:userId", requireAuth, requireOwner, (req: AuthedRequest, res) => {
  const user = db.prepare("SELECT id, email, display_name AS displayName, role, created_at AS createdAt FROM users WHERE id = ?").get(req.params.userId);
  if (!user) return res.status(404).json({ error: "Utilisateur introuvable." });
  const conversations = db.prepare("SELECT c.id, c.title, c.created_at AS createdAt, c.updated_at AS updatedAt, COUNT(m.id) AS messageCount FROM conversations c LEFT JOIN messages m ON m.conversation_id = c.id WHERE c.user_id = ? GROUP BY c.id ORDER BY c.updated_at DESC LIMIT 10").all(req.params.userId);
  const usage = db.prepare("SELECT COUNT(*) AS requests, COALESCE(SUM(tokens_input), 0) AS inputTokens, COALESCE(SUM(tokens_output), 0) AS outputTokens, MAX(created_at) AS lastUsedAt FROM usage WHERE user_id = ?").get(req.params.userId);
  const files = db.prepare("SELECT COUNT(*) AS total, SUM(CASE WHEN status = 'indexed' THEN 1 ELSE 0 END) AS indexed, SUM(CASE WHEN status = 'error' THEN 1 ELSE 0 END) AS errors FROM files WHERE user_id = ?").get(req.params.userId);
  return res.json({ user, conversations, usage, files });
});
