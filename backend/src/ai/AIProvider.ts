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
  | "rate_limit"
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

export type StreamChunk =
  | { type: "delta"; text: string }
  | {
      type: "done";
      finishReason?: string;
      usage?: { inputTokens: number; outputTokens: number };
      quota?: ProviderQuotaMetadata;
    }
  | { type: "error"; error: ProviderStreamError }
  | { type: "cancelled"; finishReason?: string }
  | { type: "interrupted" };

export interface CompletionRequest {
  model: string;
  systemPrompt?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  signal?: AbortSignal;
  correlationId?: string;
}

export interface AIProvider {
  readonly id: string;
  supportsVision(): boolean;
  supportsTools?(): boolean;
  checkAvailability(signal: AbortSignal): Promise<void>;
  streamCompletion(req: CompletionRequest): AsyncGenerator<StreamChunk>;
}
