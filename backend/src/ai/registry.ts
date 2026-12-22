import type { AIProvider } from "./AIProvider.js";
import { AnthropicProvider } from "./providers/AnthropicProvider.js";
import { CloudflareWorkersAIProvider } from "./providers/CloudflareWorkersAIProvider.js";
import { GeminiProvider } from "./providers/GeminiProvider.js";
import { GroqProvider } from "./providers/GroqProvider.js";
import { OpenRouterProvider } from "./providers/OpenRouterProvider.js";

const providers = new Map<string, AIProvider>();
export const automaticProviderOrder = ["gemini", "openrouter", "groq", "cloudflare"] as const;

export function initProviders(env: NodeJS.ProcessEnv = process.env) {
  providers.clear();
  if (env.ANTHROPIC_API_KEY) providers.set("anthropic", new AnthropicProvider(env.ANTHROPIC_API_KEY));
  if (env.GEMINI_API_KEY) providers.set("gemini", new GeminiProvider(env.GEMINI_API_KEY));
  if (env.GROQ_API_KEY) providers.set("groq", new GroqProvider(env.GROQ_API_KEY));
  if (env.OPENROUTER_API_KEY) providers.set("openrouter", new OpenRouterProvider(env.OPENROUTER_API_KEY));
  if (env.CLOUDFLARE_ACCOUNT_ID && env.CLOUDFLARE_API_TOKEN) {
    providers.set("cloudflare", new CloudflareWorkersAIProvider(env.CLOUDFLARE_ACCOUNT_ID, env.CLOUDFLARE_API_TOKEN));
  }
}

export function getProvider(id: string): AIProvider {
  const provider = providers.get(id);
  if (!provider) throw new Error("Provider \"" + id + "\" non configuré.");
  return provider;
}

export function hasProvider(id: string): boolean { return providers.has(id); }
export function listAvailableProviders(): string[] { return [...providers.keys()]; }
export function listAutomaticProviders(): string[] { return automaticProviderOrder.filter((id) => providers.has(id)); }
