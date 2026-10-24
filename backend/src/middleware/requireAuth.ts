import type { Request, Response, NextFunction } from "express";
import { verifyToken } from "../auth/authService.js";
import { userRepo, type UserRole } from "../db/repositories/userRepo.js";

export interface AuthedRequest extends Request {
  userId?: string;
  userRole?: UserRole;
}

export function requireAuth(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  const header = req.headers.authorization;
  const cookieToken = req.cookies?.teranga_token;
  const token = header?.startsWith("Bearer ")
    ? header.slice(7)
    : cookieToken;

  if (!token) {
    return res.status(401).json({
      error: "Authentification requise.",
    });
  }

  let userId: string;

  try {
    userId = verifyToken(token);
  } catch {
    return res.status(401).json({
      error: "Session invalide ou expirée.",
    });
  }

  try {
    const user = userRepo.findById(userId);

    if (!user) {
      return res.status(401).json({
        error: "Compte introuvable. Reconnectez-vous.",
      });
    }

    req.userId = user.id;
    req.userRole = user.role;

    next();
  } catch (error) {
    console.error("[auth/middleware]", error);

    return res.status(500).json({
      error: "Erreur lors de la vérification du compte.",
    });
  }
}

export function requireOwner(
  req: AuthedRequest,
  res: Response,
  next: NextFunction
) {
  if (!req.userId) {
    return res.status(401).json({
      error: "Authentification requise.",
    });
  }

  if (req.userRole !== "owner") {
    return res.status(403).json({
      error: "Accès réservé au propriétaire de TERANGA.",
    });
  }

  next();
}
