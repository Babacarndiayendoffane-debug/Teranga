import { GoogleGenAI } from "@google/genai";
import type { Part } from "@google/genai";
import type { AIProvider, CompletionRequest, StreamChunk } from "../AIProvider.js";
import { createProviderStreamError } from "../providerErrors.js";

export class GeminiProvider implements AIProvider {
  readonly id = "gemini";

  private client: GoogleGenAI;
  private apiKey: string;

  constructor(apiKey: string | undefined) {
    if (!apiKey) {
      throw new Error(
        "GEMINI_API_KEY manquant. Ajoutez-le dans backend/.env."
      );
    }

    this.apiKey = apiKey;
    this.client = new GoogleGenAI({ apiKey });
  }

  async checkAvailability(signal: AbortSignal): Promise<void> {
    const response = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000",
      {
        method: "GET",
        headers: { "x-goog-api-key": this.apiKey },
        signal,
      }
    );

    if (!response.ok) {
      throw Object.assign(new Error(`Gemini model catalog check failed with HTTP ${response.status}.`), { status: response.status });
    }

    const payload = await response.json() as { models?: unknown[] };

    if (!Array.isArray(payload.models)) {
      throw new Error("Unexpected response from the Gemini models API.");
    }
    const model = payload.models.find((candidate: any) =>
      candidate.name === "models/gemini-3.6-flash" &&
      Array.isArray(candidate.supportedGenerationMethods) &&
      candidate.supportedGenerationMethods.includes("generateContent")
    );
    if (!model) {
      throw Object.assign(new Error("The configured free Gemini model is unavailable for generation."), { status: 404, code: "MODEL_NOT_AVAILABLE" });
    }
  }
  supportsVision(): boolean {
    return true;
  }

  async *streamCompletion(
    req: CompletionRequest
  ): AsyncGenerator<StreamChunk> {
    let inputTokens = 0;
    let outputTokens = 0;
    let finishReason = "stop";
    let phase: "request" | "stream" = "request";

    try {
      const contents = req.messages
        .filter((m) => m.role !== "system")
        .map((m) => ({
          role: m.role === "assistant" ? "model" : "user",
          parts: [
            { text: m.content },
            ...(m.attachments ?? []).flatMap((attachment): Part[] => {
              if (attachment.text?.trim()) {
                return [{
                  text: `Contenu du fichier ${attachment.name}:\n${attachment.text}`,
                }];
              }

              if (attachment.data && attachment.mimeType.startsWith("image/")) {
                return [{
                  inlineData: {
                    mimeType: attachment.mimeType,
                    data: attachment.data,
                  },
                }];
              }

              return [];
            }),
          ],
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

      phase = "stream";
      yield { type: "connected" };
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
      if (req.signal?.aborted || err?.name === "AbortError") {
        yield { type: "cancelled", finishReason: "aborted" };
        return;
      }

      yield {
        type: "error",
        error: createProviderStreamError(
          this.id,
          err,
          phase,
          req.correlationId,
        ),
      };
    }
  }
}


