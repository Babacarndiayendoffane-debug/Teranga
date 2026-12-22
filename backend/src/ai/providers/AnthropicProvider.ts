import type { AIProvider, CompletionRequest, StreamChunk } from "../AIProvider.js";
import { createProviderStreamError } from "../providerErrors.js";

function getAnthropicErrorCode(body: string): string | undefined {
  try {
    const parsed = JSON.parse(body) as {
      error?: { type?: unknown; code?: unknown };
      type?: unknown;
      code?: unknown;
    };
    const code = parsed.error?.type ?? parsed.error?.code ?? parsed.code ?? parsed.type;
    return typeof code === "string" ? code : undefined;
  } catch {
    return undefined;
  }
}

/**
 * AnthropicProvider — implémentation réelle utilisant l'API Anthropic
 * (/v1/messages, stream:true). Aucune simulation : appelle réellement
 * l'API avec la clé fournie via ANTHROPIC_API_KEY.
 */
export class AnthropicProvider implements AIProvider {
  readonly id = "anthropic";
  private apiKey: string;

  constructor(apiKey: string | undefined) {
    if (!apiKey) {
      throw new Error(
        "ANTHROPIC_API_KEY manquant. Ajoutez-le dans backend/.env (voir .env.example)."
      );
    }
    this.apiKey = apiKey;
  }

  async checkAvailability(signal: AbortSignal): Promise<void> {
    const response = await fetch("https://api.anthropic.com/v1/models?limit=1", {
      method: "GET",
      headers: {
        "x-api-key": this.apiKey,
        "anthropic-version": "2023-06-01",
      },
      signal,
    });

    if (!response.ok) {
      throw new Error(`Anthropic connectivity check failed with HTTP ${response.status}.`);
    }

    const payload = await response.json() as { data?: unknown[] };

    if (!Array.isArray(payload.data)) {
      throw new Error("Unexpected response from the Anthropic models API.");
    }
  }
  supportsVision(): boolean {
    return true;
  }

  async *streamCompletion(req: CompletionRequest): AsyncGenerator<StreamChunk> {
    const body = {
      model: req.model,
      max_tokens: req.maxTokens ?? 2048,
      system: req.systemPrompt,
      messages: req.messages.map((m) => ({
        role: m.role,
        content: m.attachments?.length
          ? [
              { type: "text", text: m.content },
              ...m.attachments.flatMap((attachment): any[] => {
                if (attachment.text?.trim()) {
                  return [{
                    type: "text",
                    text: `Contenu du fichier ${attachment.name}:\n${attachment.text}`,
                  }];
                }

                if (attachment.data && attachment.mimeType.startsWith("image/")) {
                  return [{
                    type: "image",
                    source: {
                      type: "base64",
                      media_type: attachment.mimeType,
                      data: attachment.data,
                    },
                  }];
                }

                return [];
              }),
            ]
          : m.content,
      })),
      stream: true,
    };

    let res: Response;
    try {
      res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify(body),
        signal: req.signal,
      });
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
          "request",
          req.correlationId,
        ),
      };
      return;
    }

    if (!res.ok || !res.body) {
      let responseText = res.body ? "" : "Anthropic response did not contain a stream.";
      let readError: unknown;
      if (res.body) {
        try {
          responseText = await res.text();
        } catch (error) {
          readError = error;
        }
      }
      const cause = readError ?? Object.assign(new Error(responseText), {
        status: res.status,
        code: getAnthropicErrorCode(responseText),
      });
      yield {
        type: "error",
        error: createProviderStreamError(
          this.id,
          cause,
          "response",
          req.correlationId,
          res.status,
        ),
      };
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let completed = false;

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";

        for (const line of lines) {
          if (!line.startsWith("data:")) continue;
          const jsonStr = line.slice(5).trim();
          if (!jsonStr) continue;
          let evt: any;
          try {
            evt = JSON.parse(jsonStr);
          } catch (error) {
            yield {
              type: "error",
              error: createProviderStreamError(
                this.id,
                error,
                "stream",
                req.correlationId,
              ),
            };
            return;
          }

          if (evt.type === "content_block_delta" && evt.delta?.text) {
            yield { type: "delta", text: evt.delta.text };
          } else if (evt.type === "message_start") {
            inputTokens = evt.message?.usage?.input_tokens ?? 0;
          } else if (evt.type === "message_delta") {
            outputTokens = evt.usage?.output_tokens ?? outputTokens;
          } else if (evt.type === "message_stop") {
            completed = true;
            yield {
              type: "done",
              finishReason: "stop",
              usage: { inputTokens, outputTokens },
            };
            return;
          } else if (evt.type === "error") {
            const cause = Object.assign(
              new Error(typeof evt.error?.message === "string"
                ? evt.error.message
                : "Anthropic stream returned an error."),
              {
                status: typeof evt.error?.status === "number" ? evt.error.status : undefined,
                code: typeof evt.error?.type === "string" ? evt.error.type : undefined,
              },
            );
            yield {
              type: "error",
              error: createProviderStreamError(
                this.id,
                cause,
                "stream",
                req.correlationId,
              ),
            };
            return;
          }
        }
      }
    } catch (err: any) {
      if (req.signal?.aborted || err?.name === "AbortError") {
        yield { type: "cancelled", finishReason: "aborted" };
      } else {
        yield {
          type: "error",
          error: createProviderStreamError(
            this.id,
            err,
            "stream",
            req.correlationId,
          ),
        };
      }
      return;
    }

    if (!completed) yield { type: "interrupted" };
  }
}


