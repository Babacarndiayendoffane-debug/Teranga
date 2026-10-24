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

export interface StreamChunk {
  type: "delta" | "done" | "error";
  text?: string;
  finishReason?: string;
  usage?: { inputTokens: number; outputTokens: number };
  error?: string;
}

export interface CompletionRequest {
  model: string;
  systemPrompt?: string;
  messages: ChatMessage[];
  maxTokens?: number;
  signal?: AbortSignal;
}

export interface AIProvider {
  readonly id: string;
  supportsVision(): boolean;
  checkAvailability(signal: AbortSignal): Promise<void>;
  streamCompletion(req: CompletionRequest): AsyncGenerator<StreamChunk>;
}
