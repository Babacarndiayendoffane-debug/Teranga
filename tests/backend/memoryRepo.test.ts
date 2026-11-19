import { describe, expect, it } from "vitest";
import "../../backend/src/db/migrate.js";
import { memoryRepo } from "../../backend/src/db/repositories/memoryRepo.js";
import { userRepo } from "../../backend/src/db/repositories/userRepo.js";

describe("memoryRepo", () => {
  it("keeps memory off by default and only adds it to context after consent", () => {
    const user = userRepo.create("memory@example.com", "hash", "Memory User");

    expect(memoryRepo.isEnabled(user.id)).toBe(false);
    expect(memoryRepo.buildContext(user.id)).toBeNull();

    const memory = memoryRepo.create(user.id, "Répondre en français.");
    expect(memoryRepo.buildContext(user.id)).toBeNull();

    memoryRepo.setEnabled(user.id, true);
    expect(memoryRepo.buildContext(user.id)).toContain(memory.content);

    memoryRepo.setEnabled(user.id, false);
    expect(memoryRepo.buildContext(user.id)).toBeNull();
  });

  it("lists and deletes only the selected user's memories", () => {
    const first = userRepo.create("first-memory@example.com", "hash", "First");
    const second = userRepo.create("second-memory@example.com", "hash", "Second");
    const firstMemory = memoryRepo.create(first.id, "Préférence personnelle.");
    const secondMemory = memoryRepo.create(second.id, "Autre préférence.");

    expect(memoryRepo.list(first.id).map((memory) => memory.id)).toEqual([firstMemory.id]);
    expect(memoryRepo.delete(second.id, firstMemory.id)).toBe(false);
    expect(memoryRepo.delete(first.id, firstMemory.id)).toBe(true);
    expect(memoryRepo.list(second.id).map((memory) => memory.id)).toEqual([secondMemory.id]);
  });
});
