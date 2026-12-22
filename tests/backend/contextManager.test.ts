import { describe, it, expect } from "vitest";
import { buildContext } from "../../backend/src/ai/contextManager.js";

describe("buildContext", () => {
  it("conserve tous les messages si sous la limite", () => {
    const history = [
      { role: "user" as const, content: "Salut" },
      { role: "assistant" as const, content: "Bonjour !" },
    ];
    expect(buildContext(history)).toHaveLength(2);
  });

  it("applique une fenêtre glissante au-delà de 20 messages", () => {
    const history = Array.from({ length: 30 }, (_, i) => ({
      role: i % 2 === 0 ? "user" as const : "assistant" as const,
      content: `message ${i}`,
    }));
    const result = buildContext(history);
    expect(result).toHaveLength(20);
    expect(result[0].content).toBe("message 10");
    expect(result[result.length - 1].content).toBe("message 29");
  });

  it("préserve intégralement le message courant au-delà de 8 000 caractères", () => {
    const currentMessage = "question ".repeat(1200);
    const result = buildContext([{ role: "user", content: currentMessage }]);
    expect(result).toHaveLength(1);
    expect(result[0].content).toBe(currentMessage);
  });

  it("limite les anciens messages sans tronquer le message courant", () => {
    const previousMessage = "a".repeat(10000);
    const currentMessage = "b".repeat(12000);
    const result = buildContext([
      { role: "user", content: previousMessage },
      { role: "user", content: currentMessage },
    ]);

    expect(result[0].content).toHaveLength(8000 + "\n[...tronqué...]".length);
    expect(result[0].content).toContain("[...tronqué...]");
    expect(result[1].content).toBe(currentMessage);
  });
});
