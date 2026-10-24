import type { AIProvider, CompletionRequest, StreamChunk } from "../AIProvider.js";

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
              { type: "text", text: m.content },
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
      if (err.name === "AbortError") {
        yield { type: "done", finishReason: "aborted" };
        return;
      }
      yield { type: "error", error: `Erreur réseau: ${err.message}` };
      return;
    }

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => "");
      yield { type: "error", error: `API Anthropic ${res.status}: ${text}` };
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "";
    let inputTokens = 0;
    let outputTokens = 0;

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
          } catch {
            continue;
          }

          if (evt.type === "content_block_delta" && evt.delta?.text) {
            yield { type: "delta", text: evt.delta.text };
          } else if (evt.type === "message_start") {
            inputTokens = evt.message?.usage?.input_tokens ?? 0;
          } else if (evt.type === "message_delta") {
            outputTokens = evt.usage?.output_tokens ?? outputTokens;
          } else if (evt.type === "message_stop") {
            yield {
              type: "done",
              finishReason: "stop",
              usage: { inputTokens, outputTokens },
            };
          } else if (evt.type === "error") {
            yield { type: "error", error: evt.error?.message ?? "Erreur inconnue" };
          }
        }
      }
    } catch (err: any) {
      if (err.name === "AbortError") {
        yield { type: "done", finishReason: "aborted" };
      } else {
        yield { type: "error", error: `Erreur de streaming: ${err.message}` };
      }
    }
  }
}


