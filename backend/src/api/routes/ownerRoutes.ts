import { Router } from "express";
import {
  requireAuth,
  requireOwner,
  type AuthedRequest,
} from "../../middleware/requireAuth.js";
import { userRepo } from "../../db/repositories/userRepo.js";
import { db } from "../../db/client.js";
import {
  getProvider,
  listAvailableProviders,
} from "../../ai/registry.js";
import { checkProviderHealth } from "../../ai/providerHealth.js";

export const ownerRoutes = Router();

function countRows(query: string): number {
  const row = db.prepare(query).get() as { count: number };
  return Number(row.count);
}

ownerRoutes.get(
  "/me",
  requireAuth,
  requireOwner,
  (req: AuthedRequest, res) => {
    const user = userRepo.findById(req.userId!);

    if (!user || user.role !== "owner") {
      return res.status(403).json({
        error: "Access restricted to the TERANGA owner.",
      });
    }

    return res.json({
      owner: {
        id: user.id,
        displayName: user.display_name,
        email: user.email,
        role: user.role,
      },
    });
  }
);

ownerRoutes.get(
  "/dashboard",
  requireAuth,
  requireOwner,
  async (req: AuthedRequest, res) => {
    try {
      db.prepare("SELECT 1 AS ok").get();

      const owner = userRepo.findById(req.userId!);

      if (!owner || owner.role !== "owner") {
        return res.status(403).json({
          error: "Access restricted to the TERANGA owner.",
        });
      }

      const providerIds = listAvailableProviders();

      // Les contrôles sont parallèles et chaque contrôle possède son propre délai maximal.
      const healthResults = await Promise.all(
        providerIds.map((providerId) =>
          checkProviderHealth(getProvider(providerId))
        )
      );

      const configuredProviderCount = providerIds.length;
      const reachableProviderCount = healthResults.filter(
        (result) => result.status === "reachable"
      ).length;
      const unavailableProviderCount =
        configuredProviderCount - reachableProviderCount;

      const aiCheckedAt =
        healthResults.length > 0
          ? healthResults.map((result) => result.checkedAt).sort().at(-1)!
          : null;

      const dashboard = {
        generatedAt: new Date().toISOString(),

        owner: {
          id: owner.id,
          displayName: owner.display_name,
          email: owner.email,
          role: owner.role,
        },

        system: {
          database: "ok",
          ai: reachableProviderCount > 0 ? "ready" : "unavailable",
          configuredProviderCount,
          reachableProviderCount,
          unavailableProviderCount,
          aiCheckedAt,
        },

        stats: {
          users: {
            total: countRows(
              "SELECT COUNT(*) AS count FROM users"
            ),
            newLast7Days: countRows(
              "SELECT COUNT(*) AS count FROM users WHERE created_at >= datetime('now', '-7 days')"
            ),
          },

          conversations: {
            total: countRows(
              "SELECT COUNT(*) AS count FROM conversations"
            ),
            createdLast7Days: countRows(
              "SELECT COUNT(*) AS count FROM conversations WHERE created_at >= datetime('now', '-7 days')"
            ),
          },

          messages: {
            total: countRows(
              "SELECT COUNT(*) AS count FROM messages"
            ),
            last24Hours: countRows(
              "SELECT COUNT(*) AS count FROM messages WHERE created_at >= datetime('now', '-24 hours')"
            ),
          },

          files: {
            total: countRows(
              "SELECT COUNT(*) AS count FROM files"
            ),
            indexed: countRows(
              "SELECT COUNT(*) AS count FROM files WHERE status = 'indexed'"
            ),
            errors: countRows(
              "SELECT COUNT(*) AS count FROM files WHERE status = 'error'"
            ),
          },

          toolCalls: {
            total: countRows(
              "SELECT COUNT(*) AS count FROM tool_calls"
            ),
            failed: countRows(
              "SELECT COUNT(*) AS count FROM tool_calls WHERE status = 'error'"
            ),
          },
        },
      };

      return res.json(dashboard);
    } catch (error) {
      console.error("[owner/dashboard]", error);

      return res.status(500).json({
        error: "Unable to load the owner dashboard.",
      });
    }
  }
);
