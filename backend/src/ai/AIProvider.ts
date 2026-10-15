export interface ChatMessage {
  role: "user" | "assistant" | "system";
  content: string;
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

/**
 * AIProvider — contrat que tout fournisseur de modèle doit respecter.
 * Le reste de l'application (orchestrateur, routes, services) ne dépend
 * QUE de cette interface, jamais d'un SDK ou d'une API concrète.
 * Ajouter un fournisseur (OpenAI, modèle local, etc.) = implémenter
 * cette interface, aucune autre modification requise ailleurs.
 */
export interface AIProvider {
  readonly id: string;
  supportsVision(): boolean;
  /** Génère une réponse complète en streaming, chunk par chunk. */
  streamCompletion(req: CompletionRequest): AsyncGenerator<StreamChunk>;
}
