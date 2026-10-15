import type { AIProvider } from "./AIProvider.js";
import { AnthropicProvider } from "./providers/AnthropicProvider.js";
import { GeminiProvider } from "./providers/GeminiProvider.js";

const providers = new Map<string, AIProvider>();

export function initProviders() {
  providers.clear();

  if (process.env.ANTHROPIC_API_KEY) {
    providers.set(
      "anthropic",
      new AnthropicProvider(process.env.ANTHROPIC_API_KEY)
    );
  }

  if (process.env.GEMINI_API_KEY) {
    providers.set(
      "gemini",
      new GeminiProvider(process.env.GEMINI_API_KEY)
    );
  }
}

export function getProvider(id: string): AIProvider {
  const p = providers.get(id);

  if (!p) {
    throw new Error(
      `Provider "${id}" non configuré. Vérifiez la clé API correspondante dans backend/.env.`
    );
  }

  return p;
}

export function listAvailableProviders(): string[] {
  return [...providers.keys()];
}
