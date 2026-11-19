import { Router } from "express";
import { z } from "zod";
import { requireAuth, type AuthedRequest } from "../../middleware/requireAuth.js";
import { memoryRepo } from "../../db/repositories/memoryRepo.js";

export const memoryRoutes = Router();
memoryRoutes.use(requireAuth);

memoryRoutes.get("/", (req: AuthedRequest, res) => {
  try {
    return res.json({
      enabled: memoryRepo.isEnabled(req.userId!),
      memories: memoryRepo.list(req.userId!),
    });
  } catch (error) {
    console.error("[memory/list]", error);
    return res.status(500).json({ error: "Impossible de charger la mémoire." });
  }
});

const preferenceSchema = z.object({ enabled: z.boolean() });

memoryRoutes.put("/preferences", (req: AuthedRequest, res) => {
  const parsed = preferenceSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Préférence mémoire invalide." });
  }

  try {
    memoryRepo.setEnabled(req.userId!, parsed.data.enabled);
    return res.json({ enabled: parsed.data.enabled });
  } catch (error) {
    console.error("[memory/preferences]", error);
    return res.status(500).json({ error: "Impossible d'enregistrer la préférence mémoire." });
  }
});

const createMemorySchema = z.object({
  content: z.string().trim().min(1).max(500),
});

memoryRoutes.post("/", (req: AuthedRequest, res) => {
  const parsed = createMemorySchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Une mémoire doit contenir entre 1 et 500 caractères." });
  }

  try {
    return res.status(201).json({
      memory: memoryRepo.create(req.userId!, parsed.data.content),
    });
  } catch (error) {
    console.error("[memory/create]", error);
    return res.status(500).json({ error: "Impossible d'enregistrer cette mémoire." });
  }
});

memoryRoutes.delete("/:id", (req: AuthedRequest, res) => {
  try {
    if (!memoryRepo.delete(req.userId!, req.params.id)) {
      return res.status(404).json({ error: "Mémoire introuvable." });
    }
    return res.status(204).end();
  } catch (error) {
    console.error("[memory/delete]", error);
    return res.status(500).json({ error: "Impossible de supprimer cette mémoire." });
  }
});
