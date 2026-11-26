import { afterEach, describe, expect, it, vi } from "vitest";
import { streamChat } from "../../apps/web/src/lib/api.js";

const PUBLIC_CHAT_ERROR =
  "TERANGA rencontre momentanément une difficulté pour générer une réponse. Réessaie dans quelques instants.";

afterEach(() => {
  vi.unstubAllGlobals();
});

function mockSseResponse(events: Array<Record<string, unknown>>) {
  const body = events.map((event) => `data: ${JSON.stringify(event)}\n\n`).join("");
  vi.stubGlobal("fetch", vi.fn(async () => new Response(body, {
    headers: { "content-type": "text/event-stream" },
  })));
}

describe("chat SSE client", () => {
  it("replaces provider details with one public error message", async () => {
    mockSseResponse([
      { type: "error", error: "AIzaFakeKey Bearer fake.token.value\nat secret stack" },
      { type: "error", error: "another internal failure" },
    ]);

    const errors: string[] = [];
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => {
      finish = resolve;
    });

    streamChat("conversation", "question", {
      onDelta: () => undefined,
      onDone: () => undefined,
      onError: (error) => {
        errors.push(error);
        finish();
      },
    });

    await completed;
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(errors).toEqual([PUBLIC_CHAT_ERROR]);
    expect(errors.join(" ")).not.toContain("AIzaFakeKey");
    expect(errors.join(" ")).not.toContain("fake.token.value");
    expect(errors.join(" ")).not.toContain("secret stack");
  });

  it("preserves normal deltas and replaces untrusted notice text with a public notice", async () => {
    mockSseResponse([
      { type: "notice", level: "warning", message: "private file path or secret" },
      { type: "delta", text: "Réponse " },
      { type: "delta", text: "normale." },
      { type: "done" },
    ]);

    const deltas: string[] = [];
    const notices: Array<{ level: "info" | "warning"; message: string }> = [];
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => {
      finish = resolve;
    });

    streamChat("conversation", "question", {
      onDelta: (delta) => deltas.push(delta),
      onDone: finish,
      onError: () => {
        throw new Error("A normal stream should not fail.");
      },
      onNotice: (notice) => notices.push(notice),
    });

    await completed;

    expect(deltas.join("")).toBe("Réponse normale.");
    expect(notices).toEqual([{
      level: "warning",
      message: "La recherche documentaire n'a pas pu être effectuée. Cette réponse peut ne pas tenir compte des documents disponibles.",
    }]);
    expect(JSON.stringify(notices)).not.toContain("private file path or secret");
  });

  it("treats an unexpected EOF as interrupted rather than successful", async () => {
    mockSseResponse([]);

    const terminals: string[] = [];
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => {
      finish = resolve;
    });

    streamChat("conversation", "question", {
      onDelta: () => undefined,
      onDone: () => {
        terminals.push("done");
        finish();
      },
      onError: () => {
        terminals.push("error");
        finish();
      },
      onInterrupted: () => {
        terminals.push("interrupted");
        finish();
      },
    });

    await completed;
    expect(terminals).toEqual(["interrupted"]);
  });

  it("maps a browser abort to exactly one cancelled terminal state", async () => {
    vi.stubGlobal("fetch", vi.fn((_url: string, options: { signal: AbortSignal }) =>
      new Promise<Response>((_resolve, reject) => {
        options.signal.addEventListener("abort", () => {
          reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
        }, { once: true });
      }),
    ));

    const terminals: string[] = [];
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => {
      finish = resolve;
    });

    const controller = streamChat("conversation", "question", {
      onDelta: () => undefined,
      onDone: () => {
        terminals.push("done");
        finish();
      },
      onError: () => {
        terminals.push("error");
        finish();
      },
      onCancelled: () => {
        terminals.push("cancelled");
        finish();
      },
    });

    await new Promise((resolve) => setTimeout(resolve, 0));
    controller.abort();
    await completed;

    expect(terminals).toEqual(["cancelled"]);
  });

  it("keeps persistence failure details private while identifying the failure phase", async () => {
    mockSseResponse([
      { type: "delta", text: "Réponse générée." },
      {
        type: "error",
        phase: "persistence",
        error: "C:\\private\\secret.sqlite: SQL constraint failure",
        correlationId: "internal-correlation",
      },
      { type: "done" },
    ]);

    const errors: Array<{ message: string; phase?: string }> = [];
    const deltas: string[] = [];
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => {
      finish = resolve;
    });

    streamChat("conversation", "question", {
      onDelta: (delta) => deltas.push(delta),
      onDone: () => {
        finish();
      },
      onError: (message, phase) => {
        errors.push({ message, phase });
        finish();
      },
    });

    await completed;
    expect(deltas.join("")).toBe("Réponse générée.");
    expect(errors).toEqual([{
      message: PUBLIC_CHAT_ERROR,
      phase: "persistence",
    }]);
  });
});
