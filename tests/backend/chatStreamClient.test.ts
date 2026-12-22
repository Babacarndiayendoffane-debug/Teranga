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
  it("delivers incremental deltas and a final replacement without duplicating text", async () => {
    mockSseResponse([
      { type: "delta", text: "Total : " },
      { type: "delta", text: "190" },
      { type: "replace", text: "Total : 187" },
      { type: "done", timing: { correlationId: "chat-correlation", timeToFirstTokenMs: 42 } },
    ]);
    const deltas: string[] = [];
    const replacements: string[] = [];
    const timings: Array<{ correlationId?: string; clientTimeToFirstTokenMs: number | null }> = [];
    let finish!: () => void;
    const completed = new Promise<void>((resolve) => { finish = resolve; });

    streamChat("conversation", "question", {
      onDelta: (delta) => deltas.push(delta),
      onReplace: (text) => replacements.push(text),
      onMetrics: (metrics) => timings.push(metrics),
      onDone: finish,
      onError: () => { throw new Error("Expected a successful stream."); },
    });

    await completed;
    expect(deltas).toEqual(["Total : ", "190"]);
    expect(replacements).toEqual(["Total : 187"]);
    expect(timings).toMatchObject([{ correlationId: "chat-correlation", clientTimeToFirstTokenMs: expect.any(Number) }]);
  });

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

  it("preserves normal deltas and maps retrieval notice codes to the correct public state", async () => {
    mockSseResponse([
      {
        type: "notice",
        code: "semantic_gate_unavailable",
        level: "info",
        message: "private file path or secret",
        correlationId: "diag-semantic",
      },
      {
        type: "notice",
        code: "retrieval_unavailable",
        level: "info",
        message: "private database error",
        correlationId: "diag-database",
      },
      {
        type: "notice",
        code: "no_relevant_passages",
        level: "warning",
        message: "untrusted notice text",
      },
      { type: "delta", text: "Réponse " },
      { type: "delta", text: "normale." },
      { type: "done" },
    ]);

    const deltas: string[] = [];
    const notices: Array<{
      code: string;
      level: "info" | "warning";
      message: string;
      correlationId?: string;
    }> = [];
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
    expect(notices).toEqual([
      {
        code: "semantic_gate_unavailable",
        level: "warning",
        message: "La pertinence documentaire n'a pas pu être confirmée; aucun document de la base ne sera transmis ni cité pour cette réponse.",
        correlationId: "diag-semantic",
      },
      {
        code: "retrieval_unavailable",
        level: "warning",
        message: "La recherche documentaire a échoué; aucune source issue de la base ne sera transmise ni citée pour cette réponse.",
        correlationId: "diag-database",
      },
      {
        code: "no_relevant_passages",
        level: "info",
        message: "Aucun passage documentaire pertinent n'a été trouvé; aucun extrait RAG ne sera utilisé pour cette réponse.",
      },
    ]);
    expect(JSON.stringify(notices)).not.toContain("private file path or secret");
    expect(JSON.stringify(notices)).not.toContain("private database error");
    expect(JSON.stringify(notices)).not.toContain("untrusted notice text");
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
