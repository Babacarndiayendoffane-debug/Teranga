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
      role: (i % 2 === 0 ? "user" : "assistant") as const,
      content: `message ${i}`,
    }));
    const result = buildContext(history);
    expect(result).toHaveLength(20);
    expect(result[0].content).toBe("message 10");
    expect(result[result.length - 1].content).toBe("message 29");
  });

  it("tronque les messages individuels trop longs", () => {
    const longMessage = "a".repeat(10000);
    const result = buildContext([{ role: "user", content: longMessage }]);
    expect(result[0].content.length).toBeLessThan(10000);
    expect(result[0].content).toContain("[...tronqué...]");
  });
});
