export interface AIMessageAttachment {
  name: string;
  mimeType: string;
  data?: string;
  text?: string;
}

export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
  attachments?: AIMessageAttachment[];
}

export type ProviderErrorCategory =
  | "authentication"
  | "configuration"
  | "dns"
  | "tls"
  | "rate_limit"
  | "not_found"
  | "invalid_request"
  | "upstream"
  | "network"
  | "timeout"
  | "unknown";

export type ProviderErrorPhase = "request" | "stream" | "response";

export interface ProviderStreamError {
  provider: string;
  category: ProviderErrorCategory;
  status?: number;
  code?: string | number;
  message: string;
  cause: unknown;
  phase: ProviderErrorPhase;
  correlationId: string;
  retryAfterMs?: number;
  quota?: ProviderQuotaMetadata;
}

export interface ProviderQuotaMetadata {
  limitRequests?: number;
  remainingRequests?: number;
  limitTokens?: number;
  remainingTokens?: number;
  resetRequests?: string;
  resetTokens?: string;
  neuronsUsed?: number;
}

export type StreamChunk = (
  | { type: "connected" }
  | { type: "delta"; text: string }
  | {
      type: "done";
      finishReason?: string;
      usage?: { inputTokens: number; outputTokens: number };
      quota?: ProviderQuotaMetadata;
    }
  | { type: "error"; error: ProviderStreamError }
  | { type: "cancelled"; finishReason?: string }
  | { type: "interrupted" }
) & { modelId?: string };

export type OpenRouterTask = "general" | "reasoning" | "programming" | "documents" | "vision" | "tools";

export interface CompletionRequest {
  model: string;
  systemPrompt?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  signal?: AbortSignal;
  correlationId?: string;
  openRouterTask?: OpenRouterTask;
}

export interface AIProvider {
  readonly id: string;
  supportsVision(): boolean;
  supportsTools?(): boolean;
  getModelCandidates?(req: CompletionRequest): Promise<string[]>;
  checkAvailability(signal: AbortSignal): Promise<void>;
  streamCompletion(req: CompletionRequest): AsyncGenerator<StreamChunk>;
}
