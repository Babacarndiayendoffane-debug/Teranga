import { OpenAICompatibleProvider, SAFE_MODELS } from "./OpenAICompatibleProvider.js";

export class GroqProvider extends OpenAICompatibleProvider {
  readonly id = "groq";
  readonly modelId = SAFE_MODELS.groq;
  protected readonly baseUrl = "https://api.groq.com/openai/v1";
  protected readonly apiKey: string;
  protected readonly extraHeaders = {};

  constructor(apiKey: string | undefined) {
    super();
    if (!apiKey) throw new Error("GROQ_API_KEY manquant.");
    this.apiKey = apiKey;
  }

  supportsVision(): boolean { return false; }
}
