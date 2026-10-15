import { GoogleGenAI } from "@google/genai";
import type { AIProvider, CompletionRequest, StreamChunk } from "../AIProvider.js";

export class GeminiProvider implements AIProvider {
  readonly id = "gemini";

  private client: GoogleGenAI;

  constructor(apiKey: string | undefined) {
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY manquant. Ajoutez-le dans backend/.env."
      );
    }

    this.client = new GoogleGenAI({ apiKey });
  }

  supportsVision(): boolean {
    return false;
  }

  async *streamCompletion(
    req: CompletionRequest
  ): AsyncGenerator<StreamChunk> {
    let inputTokens = 0;
    let outputTokens = 0;
    let finishReason = "stop";

    try {
      const contents = req.messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [{ text: m.content }],
        }));

      const response = await this.client.models.generateContentStream({
        model: req.model,
        contents,
        config: {
          systemInstruction: req.systemPrompt,
          maxOutputTokens: req.maxTokens ?? 8192,
          abortSignal: req.signal,
        },
      });

      for await (const chunk of response) {
        const text = chunk.text;

        if (text) {
          yield {
            type: "delta",
            text,
          };
        }

        const usage = chunk.usageMetadata;
        if (usage) {
          inputTokens = usage.promptTokenCount ?? inputTokens;
          outputTokens = usage.candidatesTokenCount ?? outputTokens;
        }

        const candidateFinishReason = chunk.candidates?.[0]?.finishReason;
        if (candidateFinishReason) {
          finishReason = String(candidateFinishReason).toLowerCase();
        }
      }

      yield {
        type: "done",
        finishReason,
        usage: {
          inputTokens,
          outputTokens,
        },
      };
    } catch (err: any) {
      if (err?.name === "AbortError") {
        yield {
          type: "done",
          finishReason: "aborted",
        };
        return;
      }

      yield {
        type: "error",
        error: `Erreur Gemini: ${err?.message ?? String(err)}`,
      };
    }
  }
}
