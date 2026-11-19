import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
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

const app = express();
const PORT = process.env.PORT || 4000;
const isProduction = process.env.NODE_ENV === "production";
const webOrigin = process.env.WEB_ORIGIN || "http://localhost:5173";

if (isProduction) {
  if (Buffer.byteLength(process.env.JWT_SECRET ?? "", "utf8") < 32) {
    throw new Error("En production, JWT_SECRET doit contenir au moins 32 octets.");
  }
  if (new URL(webOrigin).protocol !== "https:") {
    throw new Error("En production, WEB_ORIGIN doit utiliser HTTPS.");
  }
}

if (process.env.TRUST_PROXY) {
  const trustedProxyHops = Number(process.env.TRUST_PROXY);
  if (!Number.isInteger(trustedProxyHops) || trustedProxyHops < 0) {
    throw new Error("TRUST_PROXY doit être un nombre entier positif ou nul.");
  }
  app.set("trust proxy", trustedProxyHops);
}

app.disable("x-powered-by");
app.use(helmet());
app.use(cors({ origin: webOrigin, credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

const limiter = rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false });
app.use("/api/", limiter);

initProviders();
if (isProduction && listAvailableProviders().length === 0) {
  throw new Error("En production, configurez au moins un fournisseur IA.");
}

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
