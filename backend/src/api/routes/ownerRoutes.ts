import { Router } from "express";
import {
  requireAuth,
  requireOwner,
  type AuthedRequest,
} from "../../middleware/requireAuth.js";
import { userRepo } from "../../db/repositories/userRepo.js";

export const ownerRoutes = Router();

ownerRoutes.get(
  "/me",
  requireAuth,
  requireOwner,
  (req: AuthedRequest, res) => {
    const user = userRepo.findById(req.userId!);

    if (!user || user.role !== "owner") {
      return res.status(403).json({
        error: "Accès réservé au propriétaire de TERANGA.",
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
