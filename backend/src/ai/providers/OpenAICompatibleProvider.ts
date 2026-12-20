import type { AIMessageAttachment, AIProvider, CompletionRequest, ProviderQuotaMetadata, ProviderStreamError, StreamChunk } from "../AIProvider.js";
import { createProviderStreamError } from "../providerErrors.js";

export const SAFE_MODELS = {
  groq: "openai/gpt-oss-20b",
  openrouter: "nvidia/nemotron-3.5-super-vl:free",
  cloudflare: "@cf/zai-org/glm-4.7-flash",
} as const;

function numericHeader(headers: Headers, name: string): number | undefined {
  const value = headers.get(name);
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function quotaFromHeaders(headers: Headers): ProviderQuotaMetadata {
  const quota: ProviderQuotaMetadata = {};
  const limitRequests = numericHeader(headers, "x-ratelimit-limit-requests");
  const remainingRequests = numericHeader(headers, "x-ratelimit-remaining-requests");
  const limitTokens = numericHeader(headers, "x-ratelimit-limit-tokens");
  const remainingTokens = numericHeader(headers, "x-ratelimit-remaining-tokens");
  const resetRequests = headers.get("x-ratelimit-reset-requests") ?? undefined;
  const resetTokens = headers.get("x-ratelimit-reset-tokens") ?? undefined;
  if (limitRequests !== undefined) quota.limitRequests = limitRequests;
  if (remainingRequests !== undefined) quota.remainingRequests = remainingRequests;
  if (limitTokens !== undefined) quota.limitTokens = limitTokens;
  if (remainingTokens !== undefined) quota.remainingTokens = remainingTokens;
  if (resetRequests) quota.resetRequests = resetRequests;
  if (resetTokens) quota.resetTokens = resetTokens;
  return quota;
}

function retryAfterMs(headers: Headers): number | undefined {
  const value = headers.get("retry-after");
  if (!value) return undefined;
  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);
  const dateValue = Date.parse(value);
  return Number.isNaN(dateValue) ? undefined : Math.max(0, dateValue - Date.now());
}

function messageContent(message: CompletionRequest["messages"][number], vision: boolean): string | Array<Record<string, unknown>> {
  if (!message.attachments?.length) return message.content;
  const content: Array<Record<string, unknown>> = [{ type: "text", text: message.content }];
  for (const attachment of message.attachments) {
    if (attachment.text?.trim()) {
      content.push({ type: "text", text: "Contenu du fichier " + attachment.name + ":\n" + attachment.text });
    } else if (vision && attachment.data && attachment.mimeType.startsWith("image/")) {
      content.push({ type: "image_url", image_url: { url: "data:" + attachment.mimeType + ";base64," + attachment.data } });
    }
  }
  return content;
}

export abstract class OpenAICompatibleProvider implements AIProvider {
  abstract readonly id: string;
  abstract readonly modelId: string;
  protected abstract readonly baseUrl: string;
  protected abstract readonly apiKey: string;
  protected abstract readonly extraHeaders: Record<string, string>;
  abstract supportsVision(): boolean;
  supportsTools(): boolean { return false; }

  protected async getHealth(signal: AbortSignal): Promise<Response> {
    return fetch(this.baseUrl + "/models", {
      method: "GET",
      headers: { Authorization: "Bearer " + this.apiKey, ...this.extraHeaders },
      signal,
    });
  }

  async checkAvailability(signal: AbortSignal): Promise<void> {
    const response = await this.getHealth(signal);
    if (!response.ok) throw Object.assign(new Error("Provider availability check failed."), { status: response.status, retryAfterMs: retryAfterMs(response.headers) });
    const payload = await response.json().catch(() => ({})) as { data?: Array<{ id?: string }> };
    if (this.id === "groq" && (!Array.isArray(payload.data) || !payload.data.some((model) => model.id === this.modelId))) {
      throw Object.assign(new Error("The configured free model is not available for this account."), { status: 404 });
    }
  }

  async *streamCompletion(request: CompletionRequest): AsyncGenerator<StreamChunk> {
    const controller = new AbortController();
    const onAbort = () => controller.abort();
    if (request.signal?.aborted) controller.abort();
    else request.signal?.addEventListener("abort", onAbort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; controller.abort(); }, 120_000);
    let response: Response;
    try {
      response = await fetch(this.baseUrl + "/chat/completions", {
        method: "POST",
        headers: { "content-type": "application/json", Authorization: "Bearer " + this.apiKey, ...this.extraHeaders },
        body: JSON.stringify({
          // The router may provide a catalogue-selected model for this request.
          model: this.id === "openrouter" ? request.model || this.modelId : this.modelId,
          messages: [
            ...(request.systemPrompt ? [{ role: "system", content: request.systemPrompt }] : []),
            ...request.messages.map((message) => ({ role: message.role, content: messageContent(message, this.supportsVision()) })),
          ],
          stream: true,
          stream_options: { include_usage: true },
          max_tokens: this.id === "cloudflare" ? Math.min(request.maxTokens ?? 128, 128) : Math.min(request.maxTokens ?? 1024, 2048),
        }),
        signal: controller.signal,
      });
    } catch (error) {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
      if (request.signal?.aborted) { yield { type: "cancelled", finishReason: "aborted" }; return; }
      const cause = timedOut ? Object.assign(new Error("Provider request timed out."), { status: 408, code: "ETIMEDOUT" }) : error;
      yield { type: "error", error: createProviderStreamError(this.id, cause, "request", request.correlationId) };
      return;
    }

    if (!response.ok || !response.body) {
      const bodyText = await response.text().catch(() => "Provider returned an error response.");
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
      const retry = retryAfterMs(response.headers);
      const cause = Object.assign(new Error(bodyText || "Provider returned an error response."), {
        status: response.status,
        retryAfterMs: retry,
        quota: quotaFromHeaders(response.headers),
      });
      yield { type: "error", error: createProviderStreamError(this.id, cause, "response", request.correlationId, response.status) };
      return;
    }

    yield { type: "connected" };
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    const quota = quotaFromHeaders(response.headers);
    let buffer = "";
    let inputTokens = 0;
    let outputTokens = 0;
    let completed = false;
    let finishReason = "";
    const processLine = (line: string): StreamChunk | null => {
      if (!line.startsWith("data:")) return null;
      const data = line.slice(5).trim();
      if (!data || data === "[DONE]") { completed = true; return null; }
      let payload: any;
      try { payload = JSON.parse(data); } catch (error) {
        return { type: "error", error: createProviderStreamError(this.id, error, "stream", request.correlationId) };
      }
      const usage = payload.usage;
      if (usage) {
        inputTokens = usage.prompt_tokens ?? usage.input_tokens ?? inputTokens;
        outputTokens = usage.completion_tokens ?? usage.output_tokens ?? outputTokens;
        const neuronsUsed = Number(usage.neurons ?? usage.neurons_used);
        if (Number.isFinite(neuronsUsed)) quota.neuronsUsed = neuronsUsed;
      }
      const choice = payload.choices?.[0];
      const text = choice?.delta?.content ?? choice?.message?.content;
      if (typeof text === "string" && text) return { type: "delta", text };
      if (Array.isArray(text)) {
        const combined = text.filter((part: any) => part?.type === "text").map((part: any) => part.text ?? "").join("");
        if (combined) return { type: "delta", text: combined };
      }
      if (choice?.finish_reason) {
        finishReason = String(choice.finish_reason);
        return null;
      }
      if (payload.error) {
        const status = typeof payload.error.status === "number" ? payload.error.status : undefined;
        const cause = Object.assign(new Error(typeof payload.error.message === "string" ? payload.error.message : "Provider stream failed."), { status, code: payload.error.code, quota });
        return { type: "error", error: createProviderStreamError(this.id, cause, "stream", request.correlationId, status) };
      }
      return null;
    };
    try {
      while (true) {
        const result = await reader.read();
        if (result.done) break;
        buffer += decoder.decode(result.value, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        for (const line of lines) {
          const chunk = processLine(line.replace(/\r$/, ""));
          if (chunk) {
            if (chunk.type === "done") completed = true;
            yield chunk;
            if (chunk.type === "error" || chunk.type === "done") return;
          }
        }
      }
      if (buffer.trim()) {
        const chunk = processLine(buffer.replace(/\r$/, ""));
        if (chunk) yield chunk;
      }
      if (completed || finishReason) yield { type: "done", finishReason: finishReason || "stop", usage: { inputTokens, outputTokens }, quota };
      else yield { type: "interrupted" };
    } catch (error) {
      if (request.signal?.aborted) yield { type: "cancelled", finishReason: "aborted" };
      else {
        const cause = timedOut ? Object.assign(new Error("Provider stream timed out."), { status: 408, code: "ETIMEDOUT" }) : error;
        yield { type: "error", error: createProviderStreamError(this.id, cause, "stream", request.correlationId) };
      }
    } finally {
      clearTimeout(timer);
      request.signal?.removeEventListener("abort", onAbort);
      await reader.cancel().catch(() => undefined);
    }
  }
}
