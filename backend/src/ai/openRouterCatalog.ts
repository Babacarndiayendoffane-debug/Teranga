export type OpenRouterTask = "general" | "reasoning" | "programming" | "documents" | "vision" | "tools";

export interface OpenRouterModel {
  id: string;
  name: string;
  description: string;
  contextLength: number;
  inputModalities: string[];
  outputModalities: string[];
  supportsVision: boolean;
  supportsTools: boolean;
  capabilities: OpenRouterTask[];
  price: { prompt: number; completion: number; additional: Record<string, number> };
}

export interface OpenRouterCatalogSnapshot {
  models: OpenRouterModel[];
  freeModelCount: number;
  refreshedAt: string | null;
  lastError: string | null;
}

interface RawModel {
  id?: unknown;
  name?: unknown;
  description?: unknown;
  context_length?: unknown;
  architecture?: { input_modalities?: unknown; output_modalities?: unknown };
  endpoints?: unknown;
  supported_parameters?: unknown;
  pricing?: unknown;
}

const CHAT_ENDPOINT = "/api/v1/chat/completions";
const NEMOTRON = "nvidia/nemotron-3.5-super-vl:free";
const FEE_KEYS = new Set([
  "prompt", "completion", "request", "image", "audio", "input_audio", "output_audio",
  "input_image", "output_image", "input_cache_read", "input_cache_write", "web_search",
  "video", "internal_reasoning",
]);

function numberPrice(value: unknown): number | undefined {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  if (typeof value === "string" && !value.trim()) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed === 0 ? 0 : undefined;
}

function safePrice(raw: unknown): OpenRouterModel["price"] | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const pricing = raw as Record<string, unknown>;
  if (numberPrice(pricing.prompt) !== 0 || numberPrice(pricing.completion) !== 0) return undefined;
  const additional: Record<string, number> = {};
  for (const [key, value] of Object.entries(pricing)) {
    if (key === "prompt" || key === "completion") continue;
    // Unknown price fields are ambiguous and therefore fail closed.
    if (!FEE_KEYS.has(key)) return undefined;
    const parsed = numberPrice(value);
    if (parsed !== 0) return undefined;
    additional[key] = parsed;
  }
  // The model-list pricing object represents each separately billable dimension;
  // absent dimensions have no declared rate, while unknown dimensions fail closed.
  return { prompt: 0, completion: 0, additional };
}

function stringList(value: unknown): string[] | undefined {
  if (!Array.isArray(value) || !value.every((item) => typeof item === "string")) return undefined;
  return value as string[];
}

export function parseFreeChatModel(raw: RawModel): OpenRouterModel | undefined {
  if (typeof raw.id !== "string" || !raw.id.endsWith(":free")) return undefined;
  if (typeof raw.name !== "string") return undefined;
  if (!Array.isArray(raw.endpoints) || !raw.endpoints.includes(CHAT_ENDPOINT)) return undefined;
  const inputModalities = stringList(raw.architecture?.input_modalities);
  const outputModalities = stringList(raw.architecture?.output_modalities);
  const supportedParameters = stringList(raw.supported_parameters);
  if (!inputModalities?.includes("text") || !outputModalities?.includes("text") || !supportedParameters) return undefined;
  if (typeof raw.context_length !== "number" || !Number.isSafeInteger(raw.context_length) || raw.context_length <= 0) return undefined;
  const price = safePrice(raw.pricing);
  if (!price) return undefined;

  const description = typeof raw.description === "string" ? raw.description : "";
  const metadata = `${raw.id} ${raw.name} ${description}`.toLowerCase();
  const capabilities: OpenRouterTask[] = ["general"];
  if (/(document|file|pdf|long.context|fichier|documentaire)/.test(metadata) || inputModalities.includes("file")) capabilities.push("documents");
  if (/(reason|reasoning|think|thinking|raisonnement|raisonner)/.test(metadata)) capabilities.push("reasoning");
  if (/(code|coding|programming|developer|programmer)/.test(metadata)) capabilities.push("programming");
  const supportsVision = inputModalities.includes("image");
  const supportsTools = supportedParameters.includes("tools") || supportedParameters.includes("tool_choice");
  if (supportsVision) capabilities.push("vision");
  if (supportsTools) capabilities.push("tools");
  return {
    id: raw.id,
    name: raw.name,
    description,
    contextLength: raw.context_length,
    inputModalities,
    outputModalities,
    supportsVision,
    supportsTools,
    capabilities,
    price,
  };
}

function orderModels(models: OpenRouterModel[], task: OpenRouterTask): OpenRouterModel[] {
  return [...models].sort((a, b) => {
    const capabilityOrder = Number(b.capabilities.includes(task)) - Number(a.capabilities.includes(task));
    if (capabilityOrder) return capabilityOrder;
    if (a.id === NEMOTRON && b.id !== NEMOTRON) return -1;
    if (b.id === NEMOTRON && a.id !== NEMOTRON) return 1;
    return b.contextLength - a.contextLength || a.id.localeCompare(b.id);
  });
}

export class OpenRouterModelCatalog {
  private models: OpenRouterModel[] = [];
  private refreshedAt: string | null = null;
  private refreshedAtMs = 0;
  private lastError: string | null = null;
  private pending?: Promise<void>;

  constructor(private readonly options: {
    apiKey?: string;
    ttlMs?: number;
    timeoutMs?: number;
    now?: () => number;
    fetcher?: typeof fetch;
  } = {}) {}

  snapshot(): OpenRouterCatalogSnapshot {
    return { models: this.models.map((model) => ({ ...model, capabilities: [...model.capabilities] })), freeModelCount: this.models.length, refreshedAt: this.refreshedAt, lastError: this.lastError };
  }

  async getModels(task: OpenRouterTask = "general", options: { requireVision?: boolean; allowTools?: boolean } = {}): Promise<OpenRouterModel[]> {
    const now = (this.options.now ?? Date.now)();
    if (!this.refreshedAtMs || now - this.refreshedAtMs >= (this.options.ttlMs ?? 15 * 60_000)) await this.refresh();
    if (task === "tools" && options.allowTools !== true) return [];
    return orderModels(this.models.filter((model) =>
      (!options.requireVision || model.supportsVision) &&
      (task !== "tools" || model.supportsTools),
    ), task);
  }

  async refresh(): Promise<void> {
    if (this.pending) return this.pending;
    this.pending = this.fetchCatalog();
    try { await this.pending; } finally { this.pending = undefined; }
  }

  private async fetchCatalog(): Promise<void> {
    try {
      const fetcher = this.options.fetcher ?? fetch;
      const headers: Record<string, string> = {};
      if (this.options.apiKey) headers.Authorization = `Bearer ${this.options.apiKey}`;
      const response = await fetcher("https://openrouter.ai/api/v1/models", {
        headers,
        signal: AbortSignal.timeout(this.options.timeoutMs ?? 8_000),
      });
      if (!response.ok) throw new Error(`OpenRouter catalog returned HTTP ${response.status}.`);
      const payload = await response.json() as { data?: unknown };
      if (!Array.isArray(payload.data)) throw new Error("OpenRouter catalog response is malformed.");
      const parsed = payload.data.map((model) => parseFreeChatModel(model as RawModel)).filter((model): model is OpenRouterModel => !!model);
      this.models = orderModels(parsed, "general");
      this.refreshedAtMs = (this.options.now ?? Date.now)();
      this.refreshedAt = new Date(this.refreshedAtMs).toISOString();
      this.lastError = null;
    } catch (error) {
      this.lastError = error instanceof Error ? error.message.slice(0, 300) : "OpenRouter catalog refresh failed.";
      // Keep the last validated allowlist; a failed refresh never empties or widens it.
    }
  }
}

const ttlValue = Number(process.env.OPENROUTER_CATALOG_TTL_MS);
const timeoutValue = Number(process.env.OPENROUTER_CATALOG_TIMEOUT_MS);
export const openRouterModelCatalog = new OpenRouterModelCatalog({
  apiKey: process.env.OPENROUTER_API_KEY,
  ttlMs: Number.isFinite(ttlValue) && ttlValue > 0 ? ttlValue : undefined,
  timeoutMs: Number.isFinite(timeoutValue) && timeoutValue > 0 ? timeoutValue : undefined,
});
