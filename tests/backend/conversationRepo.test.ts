import { describe, it, expect } from "vitest";
import "../../backend/src/db/migrate.js";
import { userRepo } from "../../backend/src/db/repositories/userRepo.js";
import { conversationRepo } from "../../backend/src/db/repositories/conversationRepo.js";

function makeUser(email: string) {
  return userRepo.create(email, "hash", "Test User");
}

describe("conversationRepo", () => {
  it("crée une conversation liée à un utilisateur", () => {
    const user = makeUser("conv1@example.com");
    const conv = conversationRepo.create(user.id);
    expect(conv.user_id).toBe(user.id);
    expect(conv.title).toBe("Nouvelle conversation");
  });

  it("ajoute des messages et les récupère dans l'ordre chronologique", () => {
    const user = makeUser("conv2@example.com");
    const conv = conversationRepo.create(user.id);
    conversationRepo.addMessage(conv.id, "user", "Bonjour");
    conversationRepo.addMessage(conv.id, "assistant", "Bonjour, comment puis-je aider ?");
    const messages = conversationRepo.getMessages(conv.id);
    expect(messages).toHaveLength(2);
    expect(messages[0].role).toBe("user");
    expect(messages[1].role).toBe("assistant");
  });

  it("liste uniquement les conversations de l'utilisateur concerné", () => {
    const userA = makeUser("convA@example.com");
    const userB = makeUser("convB@example.com");
    conversationRepo.create(userA.id, "Conv A1");
    conversationRepo.create(userB.id, "Conv B1");
    const listA = conversationRepo.listForUser(userA.id);
    expect(listA.every((c) => c.user_id === userA.id)).toBe(true);
    expect(listA.some((c) => c.title === "Conv B1")).toBe(false);
  });

  it("récupère une conversation par son id", () => {
    const user = makeUser("convget@example.com");
    const created = conversationRepo.create(user.id, "Ma conversation");
    const fetched = conversationRepo.getById(created.id);
    expect(fetched).toBeDefined();
    expect(fetched!.id).toBe(created.id);
    expect(fetched!.title).toBe("Ma conversation");
  });

  it("renvoie undefined pour une conversation inexistante", () => {
    expect(conversationRepo.getById("id-qui-nexiste-pas")).toBeUndefined();
  });

  it("renomme une conversation", () => {
    const user = makeUser("conv3@example.com");
    const conv = conversationRepo.create(user.id);
    conversationRepo.rename(conv.id, user.id, "Titre modifié");
    expect(conversationRepo.getById(conv.id)?.title).toBe("Titre modifié");
  });

  it("supprime une conversation et ses messages (cascade)", () => {
    const user = makeUser("conv4@example.com");
    const conv = conversationRepo.create(user.id);
    conversationRepo.addMessage(conv.id, "user", "test");
    conversationRepo.delete(conv.id, user.id);
    expect(conversationRepo.getById(conv.id)).toBeUndefined();
  });
});
