import { OpenAICompatibleProvider, SAFE_MODELS } from "./OpenAICompatibleProvider.js";

export class OpenRouterProvider extends OpenAICompatibleProvider {
  readonly id = "openrouter";
  readonly modelId = SAFE_MODELS.openrouter;
  protected readonly baseUrl = "https://openrouter.ai/api/v1";
  protected readonly apiKey: string;
  protected readonly extraHeaders = { "X-Title": "TERANGA AI" };

  constructor(apiKey: string | undefined) {
    super();
    if (!apiKey) throw new Error("OPENROUTER_API_KEY manquant.");
    this.apiKey = apiKey;
  }

  supportsVision(): boolean { return true; }

  async checkAvailability(signal: AbortSignal): Promise<void> {
    const response = await fetch("https://openrouter.ai/api/v1/key", {
      headers: { Authorization: "Bearer " + this.apiKey },
      signal,
    });
    if (!response.ok) throw Object.assign(new Error("OpenRouter key check failed."), { status: response.status });
    const payload = await response.json() as { data?: { is_free_tier?: boolean; limit_remaining?: number | null } };
    if (payload.data?.is_free_tier !== true) {
      throw Object.assign(new Error("OpenRouter key is not on the free tier; paid routing is disabled."), { status: 403, code: "FREE_TIER_REQUIRED" });
    }
    if (payload.data.limit_remaining !== null && payload.data.limit_remaining !== undefined && payload.data.limit_remaining <= 0) {
      throw Object.assign(new Error("OpenRouter free key has no remaining request allowance."), { status: 429, code: "FREE_QUOTA_EXHAUSTED" });
    }
  }
}
