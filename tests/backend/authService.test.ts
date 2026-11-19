import { describe, it, expect } from "vitest";
import "../../backend/src/db/migrate.js";
import { register, login, verifyToken, AuthError } from "../../backend/src/auth/authService.js";
import { userRepo } from "../../backend/src/db/repositories/userRepo.js";

describe("authService", () => {
  it("crée un compte et retourne un token JWT valide", async () => {
    const { token, user } = await register("alice@example.com", "password123", "Alice");
    expect(typeof token).toBe("string");
    expect(user.email).toBe("alice@example.com");
    const userId = verifyToken(token);
    expect(userId).toBe(user.id);
  });

  it("hache le mot de passe — ne le stocke jamais en clair", async () => {
    const plain = "password123";
    await register("hashtest@example.com", plain, "HashTest");
    const stored = userRepo.findByEmail("hashtest@example.com");
    expect(stored).toBeDefined();
    expect(stored!.password_hash).not.toBe(plain);
    expect(stored!.password_hash.length).toBeGreaterThan(20);
    expect(stored!.password_hash.startsWith("$2")).toBe(true); // format bcrypt
  });

  it("refuse un mot de passe trop court", async () => {
    await expect(register("bob@example.com", "short", "Bob")).rejects.toThrow(AuthError);
  });

  it("refuse un email déjà utilisé", async () => {
    await register("carol@example.com", "password123", "Carol");
    await expect(register("carol@example.com", "password123", "Carol2")).rejects.toThrow(AuthError);
  });

  it("connecte un utilisateur avec les bons identifiants", async () => {
    await register("dave@example.com", "password123", "Dave");
    const { token, user } = await login("dave@example.com", "password123");
    expect(user.email).toBe("dave@example.com");
    expect(verifyToken(token)).toBe(user.id);
  });

  it("refuse une connexion avec un mauvais mot de passe", async () => {
    await register("erin@example.com", "password123", "Erin");
    await expect(login("erin@example.com", "wrongpassword")).rejects.toThrow(AuthError);
  });

  it("rejette un token invalide", () => {
    expect(() => verifyToken("token.invalide.ici")).toThrow(AuthError);
  });

  it("autorise un seul compte propriétaire via l'initialisation locale", async () => {
    await register("first-owner@example.com", "password123", "First Owner");
    await register("second-owner@example.com", "password123", "Second Owner");

    expect(userRepo.promoteFirstOwner("first-owner@example.com").role).toBe("owner");
    expect(() => userRepo.promoteFirstOwner("second-owner@example.com"))
      .toThrow("Un compte propriétaire existe déjà.");
  });
});
