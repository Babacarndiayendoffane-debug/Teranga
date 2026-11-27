import { OpenAICompatibleProvider, SAFE_MODELS } from "./OpenAICompatibleProvider.js";

export class CloudflareWorkersAIProvider extends OpenAICompatibleProvider {
  readonly id = "cloudflare";
  readonly modelId = SAFE_MODELS.cloudflare;
  protected readonly baseUrl: string;
  protected readonly apiKey: string;
  protected readonly extraHeaders = {};
  private readonly accountId: string;

  constructor(accountId: string | undefined, apiToken: string | undefined) {
    super();
    if (!accountId || !apiToken) throw new Error("CLOUDFLARE_ACCOUNT_ID et CLOUDFLARE_API_TOKEN sont requis.");
    this.accountId = accountId;
    this.apiKey = apiToken;
    this.baseUrl = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(accountId) + "/ai/v1";
  }

  supportsVision(): boolean { return false; }

  async checkAvailability(signal: AbortSignal): Promise<void> {
    const url = "https://api.cloudflare.com/client/v4/accounts/" + encodeURIComponent(this.accountId) + "/ai/models/search?search=glm-4.7-flash&task=Text%20Generation&per_page=100";
    const response = await fetch(url, { headers: { Authorization: "Bearer " + this.apiKey }, signal });
    if (!response.ok) throw Object.assign(new Error("Cloudflare Workers AI model catalog check failed."), { status: response.status });
    const payload = await response.json() as { success?: boolean; result?: Array<{ name?: string; id?: string }> };
    if (payload.success === false || !Array.isArray(payload.result) || !payload.result.some((model) => model.name === this.modelId || model.id === this.modelId)) {
      throw Object.assign(new Error("Cloudflare Workers AI free model is not available to this account."), { status: 404, code: "MODEL_NOT_AVAILABLE" });
    }
  }
}
