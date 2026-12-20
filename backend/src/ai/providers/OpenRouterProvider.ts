import { OpenAICompatibleProvider, SAFE_MODELS } from "./OpenAICompatibleProvider.js";
import type { CompletionRequest, OpenRouterTask, StreamChunk } from "../AIProvider.js";
import { openRouterModelCatalog, type OpenRouterModelCatalog } from "../openRouterCatalog.js";
import { createProviderStreamError } from "../providerErrors.js";

let selectedModelId: string | null = null;

export function getSelectedOpenRouterModelId(): string | null { return selectedModelId; }

export class OpenRouterProvider extends OpenAICompatibleProvider {
  readonly id = "openrouter";
  readonly modelId = SAFE_MODELS.openrouter;
  protected readonly baseUrl = "https://openrouter.ai/api/v1";
  protected readonly apiKey: string;
  protected readonly extraHeaders = { "X-Title": "TERANGA AI" };
  private readonly catalog: OpenRouterModelCatalog;

  constructor(apiKey: string | undefined, catalog: OpenRouterModelCatalog = openRouterModelCatalog) {
    super();
    if (!apiKey) throw new Error("OPENROUTER_API_KEY manquant.");
    this.apiKey = apiKey;
    this.catalog = catalog;
  }

  supportsVision(): boolean { return this.catalog.snapshot().models.some((model) => model.supportsVision); }

  async getModelCandidates(request: CompletionRequest): Promise<string[]> {
    const needsVision = request.messages.some((message) => message.attachments?.some((attachment) => attachment.mimeType.startsWith("image/")));
    const latestUserText = [...request.messages].reverse().find((message) => message.role === "user")?.content.toLowerCase() ?? "";
    const hasDocuments = request.messages.some((message) => message.attachments?.some((attachment) => !!attachment.text?.trim()));
    const inferredTask: OpenRouterTask = needsVision ? "vision"
      : hasDocuments ? "documents"
      : /\b(code|coding|program|debug|compiler|function|typescript|javascript|python|sql|algorithme|code source)\b/.test(latestUserText) ? "programming"
      : /\b(reason|reasoning|think|step by step|prove|proof|raisonnement|démontr|preuve|étape par étape)\b/.test(latestUserText) ? "reasoning"
      : "general";
    const task = request.openRouterTask ?? inferredTask;
    const models = await this.catalog.getModels(task, { requireVision: needsVision, allowTools: false });
    return models.map((model) => model.id);
  }

  async *streamCompletion(request: CompletionRequest): AsyncGenerator<StreamChunk> {
    const candidates = await this.getModelCandidates(request);
    if (!candidates.length) {
      yield {
        type: "error",
        error: createProviderStreamError(
          this.id,
          Object.assign(new Error("No validated free OpenRouter chat model matches this request."), { status: 503, code: "NO_FREE_MODEL" }),
          "request",
          request.correlationId,
          503,
          "NO_FREE_MODEL",
        ),
      };
      return;
    }

    let lastError: StreamChunk | undefined;
    for (const modelId of candidates) {
      selectedModelId = modelId;
      let emittedText = false;
      let canTryNext = false;
      for await (const chunk of super.streamCompletion({ ...request, model: modelId })) {
        const tagged = { ...chunk, modelId } as StreamChunk;
        if (chunk.type === "delta" && chunk.text) emittedText = true;
        if (chunk.type === "error" || chunk.type === "interrupted") {
          lastError = tagged;
          if (!emittedText) { canTryNext = true; break; }
          yield tagged;
          return;
        }
        if (chunk.type === "done" && !emittedText) {
          lastError = {
            type: "error",
            modelId,
            error: createProviderStreamError(this.id, new Error("OpenRouter completed without response content."), "response", request.correlationId),
          };
          canTryNext = true;
          break;
        }
        yield tagged;
        if (chunk.type === "done" || chunk.type === "cancelled") return;
      }
      if (!canTryNext) return;
    }
    if (lastError) yield lastError;
  }

  async checkAvailability(signal: AbortSignal): Promise<void> {
    const response = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: "Bearer " + this.apiKey },
      signal,
    });
    if (!response.ok) throw Object.assign(new Error("OpenRouter key check failed."), { status: response.status });
    // Account tier/balance does not establish model cost. The catalog's strict :free
    // and zero-price allowlist is the only authority used for automatic model routing.
    await response.body?.cancel();
  }
}
