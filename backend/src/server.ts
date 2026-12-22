import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { randomUUID } from "node:crypto";
import { performance } from "node:perf_hooks";
import { authRoutes } from "./api/routes/authRoutes.js";
import { conversationRoutes } from "./api/routes/conversationRoutes.js";
import { chatRoutes } from "./api/routes/chatRoutes.js";
import { ownerRoutes } from "./api/routes/ownerRoutes.js";
import { filesRoutes } from "./api/routes/filesRoutes.js";
import { memoryRoutes } from "./api/routes/memoryRoutes.js";
import { db } from "./db/client.js";
import { checkProviderHealth } from "./ai/providerHealth.js";
import { getProvider } from "./ai/registry.js";
import { initProviders, listAvailableProviders } from "./ai/registry.js";
import { validateServerConfig } from "./serverConfig.js";
import { requireSameOriginCookieRequest } from "./middleware/requireSameOriginCookieRequest.js";

const app = express();
const PORT = process.env.PORT || 4000;
app.use("/api/chat", (_req, res, next) => {
  res.locals.chatMetrics = {
    correlationId: randomUUID(),
    requestStartedAt: performance.now(),
    requestReceivedAt: new Date().toISOString(),
  };
  next();
});
initProviders();
const { isProduction, webOrigin, trustedProxyHops } = validateServerConfig(
  process.env,
  listAvailableProviders(),
);
if (trustedProxyHops !== undefined) app.set("trust proxy", trustedProxyHops);

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: webOrigin, credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());
app.use(requireSameOriginCookieRequest(webOrigin));

const limiter = rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false });
app.use("/api/", limiter);

app.get("/api/health", (_req, res) => {
  try {
    db.prepare("SELECT 1").get();
    return res.json({
      status: "ok",
      database: "ok",
      providers: listAvailableProviders(),
      time: new Date().toISOString(),
    });
  } catch (error) {
    console.error("[health]", error);
    return res.status(503).json({ status: "unavailable", database: "unavailable" });
  }
});

app.get("/api/health/ready", async (_req, res) => {
  try {
    db.prepare("SELECT 1").get();
    const providers = listAvailableProviders();
    const results = await Promise.all(
      providers.map((providerId) => checkProviderHealth(getProvider(providerId)))
    );
    const reachable = results.filter((result) => result.status === "reachable").length;
    const ready = providers.length > 0 && reachable > 0;

    return res.status(ready ? 200 : 503).json({
      status: ready ? "ready" : "unavailable",
      database: "ok",
      configuredProviders: providers.length,
      reachableProviders: reachable,
    });
  } catch (error) {
    console.error("[health/ready]", error);
    return res.status(503).json({ status: "unavailable", database: "unavailable" });
  }
});

app.use("/api/auth", authRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/owner", ownerRoutes);
app.use("/api/files", filesRoutes);
app.use("/api/memories", memoryRoutes);

// Gestion d'erreur centralisée — ne jamais exposer de stack trace au client
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[unhandled]", err);
  res.status(500).json({ error: "Erreur interne du serveur." });
});

const server = app.listen(PORT, () => {
  console.log(`\n🟢 TERANGA backend démarré sur http://localhost:${PORT}`);
  const providers = listAvailableProviders();
  if (providers.length === 0) {
    console.warn("⚠️  Aucun provider IA actif — configurez ANTHROPIC_API_KEY dans backend/.env");
  } else {
    console.log(`   Providers actifs: ${providers.join(", ")}`);
  }
});

function shutdown(signal: string) {
  console.log(`[shutdown] ${signal} reçu, fermeture du serveur TERANGA.`);
  server.close((error) => {
    if (error) {
      console.error("[shutdown]", error);
      process.exitCode = 1;
    }
    db.close();
  });
}

process.once("SIGINT", () => shutdown("SIGINT"));
process.once("SIGTERM", () => shutdown("SIGTERM"));
