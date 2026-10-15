import type { ChatMessage } from "./AIProvider.js";

const MAX_CONTEXT_MESSAGES = 20; // fenêtre glissante simple pour la V1
const MAX_CHARS_PER_MESSAGE = 8000;

export interface StoredMessage {
  role: "user" | "assistant" | "system";
  content: string;
}

/**
 * Construit le contexte à envoyer au modèle : tronque les messages
 * individuels trop longs et applique une fenêtre glissante sur
 * l'historique récent. La V1 est volontairement simple (§14) ;
 * une stratégie de résumé automatique (summarization) est le point
 * d'extension naturel une fois les conversations longues fréquentes.
 */
export function buildContext(history: StoredMessage[]): ChatMessage[] {
  const recent = history.slice(-MAX_CONTEXT_MESSAGES);
  return recent.map((m) => ({
    role: m.role === "system" ? "user" : m.role,
    content:
      m.content.length > MAX_CHARS_PER_MESSAGE
        ? m.content.slice(0, MAX_CHARS_PER_MESSAGE) + "\n[...tronqué...]"
        : m.content,
  }));
}
