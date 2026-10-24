import "dotenv/config";
import express from "express";
import cors from "cors";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { authRoutes } from "./api/routes/authRoutes.js";
import { conversationRoutes } from "./api/routes/conversationRoutes.js";
import { chatRoutes } from "./api/routes/chatRoutes.js";
import { ownerRoutes } from "./api/routes/ownerRoutes.js";
import { filesRoutes } from "./api/routes/filesRoutes.js";
import { initProviders, listAvailableProviders } from "./ai/registry.js";
import "./db/migrate.js"; // applique les migrations au démarrage

const app = express();
const PORT = process.env.PORT || 4000;

app.use(cors({ origin: process.env.WEB_ORIGIN || "http://localhost:5173", credentials: true }));
app.use(express.json({ limit: "2mb" }));
app.use(cookieParser());

const limiter = rateLimit({ windowMs: 60_000, max: 60, standardHeaders: true, legacyHeaders: false });
app.use("/api/", limiter);

initProviders();

app.get("/api/health", (_req, res) => {
  res.json({ status: "ok", providers: listAvailableProviders(), time: new Date().toISOString() });
});

app.use("/api/auth", authRoutes);
app.use("/api/conversations", conversationRoutes);
app.use("/api/chat", chatRoutes);
app.use("/api/owner", ownerRoutes);
app.use("/api/files", filesRoutes);

// Gestion d'erreur centralisée — ne jamais exposer de stack trace au client
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error("[unhandled]", err);
  res.status(500).json({ error: "Erreur interne du serveur." });
});

app.listen(PORT, () => {
  console.log(`\n🟢 TERANGA backend démarré sur http://localhost:${PORT}`);
  const providers = listAvailableProviders();
  if (providers.length === 0) {
    console.warn("⚠️  Aucun provider IA actif — configurez ANTHROPIC_API_KEY dans backend/.env");
  } else {
    console.log(`   Providers actifs: ${providers.join(", ")}`);
  }
});

