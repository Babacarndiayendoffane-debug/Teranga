import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/requireAuth.js";
import { conversationRepo } from "../../db/repositories/conversationRepo.js";

export const conversationRoutes = Router();
conversationRoutes.use(requireAuth);

conversationRoutes.get("/", (req: AuthedRequest, res) => {
  const q = (req.query.q as string) || "";
  const list = q ? conversationRepo.search(req.userId!, q) : conversationRepo.listForUser(req.userId!);
  res.json({ conversations: list });
});

conversationRoutes.post("/", (req: AuthedRequest, res) => {
  const conv = conversationRepo.create(req.userId!);
  res.status(201).json({ conversation: conv });
});

conversationRoutes.get("/:id/messages", (req: AuthedRequest, res) => {
  const conv = conversationRepo.getById(req.params.id);
  if (!conv || conv.user_id !== req.userId) return res.status(404).json({ error: "Introuvable." });
  res.json({ messages: conversationRepo.getMessages(req.params.id) });
});

const renameSchema = z.object({ title: z.string().min(1).max(200) });

conversationRoutes.patch("/:id", (req: AuthedRequest, res) => {
  const parsed = renameSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Titre invalide." });
  const conv = conversationRepo.getById(req.params.id);
  if (!conv || conv.user_id !== req.userId) return res.status(404).json({ error: "Introuvable." });
  conversationRepo.rename(req.params.id, req.userId!, parsed.data.title);
  res.json({ ok: true });
});

conversationRoutes.delete("/:id", (req: AuthedRequest, res) => {
  const conv = conversationRepo.getById(req.params.id);
  if (!conv || conv.user_id !== req.userId) return res.status(404).json({ error: "Introuvable." });
  conversationRepo.delete(req.params.id, req.userId!);
  res.status(204).send();
});
