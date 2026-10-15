import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { userRepo } from "../db/repositories/userRepo.js";

const JWT_SECRET = process.env.JWT_SECRET;
const TOKEN_EXPIRY = "7d";

if (!JWT_SECRET && process.env.NODE_ENV !== "test") {
  throw new Error("JWT_SECRET manquant. Ajoutez-le dans backend/.env (voir .env.example).");
}

export class AuthError extends Error {}

export async function register(email: string, password: string, displayName: string) {
  if (userRepo.findByEmail(email)) {
    throw new AuthError("Un compte existe déjà avec cet email.");
  }
  if (password.length < 8) {
    throw new AuthError("Le mot de passe doit contenir au moins 8 caractères.");
  }
  const hash = await bcrypt.hash(password, 12);
  const user = userRepo.create(email, hash, displayName);
  return { token: issueToken(user.id), user };
}

export async function login(email: string, password: string) {
  const user = userRepo.findByEmail(email);
  if (!user) throw new AuthError("Email ou mot de passe incorrect.");
  const valid = await bcrypt.compare(password, user.password_hash);
  if (!valid) throw new AuthError("Email ou mot de passe incorrect.");
  return { token: issueToken(user.id), user };
}

function issueToken(userId: string): string {
  return jwt.sign({ sub: userId }, JWT_SECRET as string, { expiresIn: TOKEN_EXPIRY, algorithm: "HS256" });
}

export function verifyToken(token: string): string {
  try {
    // algorithms explicite : empêche toute confusion d'algorithme (défense en profondeur)
    const payload = jwt.verify(token, JWT_SECRET as string, { algorithms: ["HS256"] }) as { sub: string };
    return payload.sub;
  } catch {
    throw new AuthError("Session invalide ou expirée.");
  }
}
