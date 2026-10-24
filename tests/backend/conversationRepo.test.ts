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

  it("edits a user message and removes only subsequent messages in that conversation", () => {
    const user = makeUser("conv-edit-success@example.com");
    const conv = conversationRepo.create(user.id);
    const otherConv = conversationRepo.create(user.id, "Other conversation");

    const target = conversationRepo.addMessage(conv.id, "user", "Original question");
    conversationRepo.addMessage(conv.id, "assistant", "Old answer");
    conversationRepo.addMessage(conv.id, "user", "Later question");
    conversationRepo.addMessage(otherConv.id, "user", "Keep this message");

    const updated = conversationRepo.replaceUserMessageAndDeleteFollowing(
      conv.id,
      user.id,
      target.id,
      "Corrected question"
    );

    expect(updated).toBe(true);

    const editedHistory = conversationRepo.getMessages(conv.id);
    expect(editedHistory).toHaveLength(1);
    expect(editedHistory[0].id).toBe(target.id);
    expect(editedHistory[0].content).toBe("Corrected question");

    const otherHistory = conversationRepo.getMessages(otherConv.id);
    expect(otherHistory).toHaveLength(1);
    expect(otherHistory[0].content).toBe("Keep this message");
  });

  it("refuses to edit another user's message or an assistant message", () => {
    const owner = makeUser("conv-edit-owner@example.com");
    const otherUser = makeUser("conv-edit-other@example.com");
    const conv = conversationRepo.create(owner.id);

    const userMessage = conversationRepo.addMessage(conv.id, "user", "Original");
    const assistantMessage = conversationRepo.addMessage(conv.id, "assistant", "Answer");

    expect(
      conversationRepo.replaceUserMessageAndDeleteFollowing(
        conv.id,
        otherUser.id,
        userMessage.id,
        "Unauthorized edit"
      )
    ).toBe(false);

    expect(
      conversationRepo.replaceUserMessageAndDeleteFollowing(
        conv.id,
        owner.id,
        assistantMessage.id,
        "Edit assistant"
      )
    ).toBe(false);

    const history = conversationRepo.getMessages(conv.id);
    expect(history).toHaveLength(2);
    expect(history[0].content).toBe("Original");
    expect(history[1].content).toBe("Answer");
  });
});
