import { Router } from "express";
import { z } from "zod";
import { register, login, AuthError } from "../../auth/authService.js";

export const authRoutes = Router();

const registerSchema = z.object({
  email: z.string().email(),
  password: z.string().min(8),
  displayName: z.string().min(1).max(80),
});

authRoutes.post("/register", async (req, res) => {
  const parsed = registerSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "DonnÃ©es invalides.", details: parsed.error.flatten() });
  }
  try {
    const { token, user } = await register(parsed.data.email, parsed.data.password, parsed.data.displayName);
    setAuthCookie(res, token);
    res.status(201).json({ token, user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } });
  } catch (err) {
    if (err instanceof AuthError) return res.status(409).json({ error: err.message });
    console.error("[auth/register]", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

const loginSchema = z.object({ email: z.string().email(), password: z.string().min(1) });

authRoutes.post("/login", async (req, res) => {
  const parsed = loginSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "DonnÃ©es invalides." });
  try {
    const { token, user } = await login(parsed.data.email, parsed.data.password);
    setAuthCookie(res, token);
    res.json({ token, user: { id: user.id, email: user.email, displayName: user.display_name, role: user.role } });
  } catch (err) {
    if (err instanceof AuthError) return res.status(401).json({ error: err.message });
    console.error("[auth/login]", err);
    res.status(500).json({ error: "Erreur serveur." });
  }
});

authRoutes.post("/logout", (_req, res) => {
  res.clearCookie("teranga_token");
  res.status(204).send();
});

function setAuthCookie(res: any, token: string) {
  res.cookie("teranga_token", token, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    maxAge: 7 * 24 * 60 * 60 * 1000,
  });
}
