import { randomUUID } from "node:crypto";
import type {
  ProviderErrorCategory,
  ProviderErrorPhase,
  ProviderStreamError,
} from "./AIProvider.js";

const SECRET_PATTERNS = [
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bgsk_[A-Za-z0-9_-]{16,}\b/g,
  /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi,
  /\b(?:x-api-key|api[_-]?key|authorization)\s*[:=]\s*["']?[^"' \r\n,;]+/gi,
];

export function sanitizeProviderMessage(value: string): string {
  let message = value
    .replace(/\r/g, "")
    .replace(/\n\s*at\s+.+$/gm, "")
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, "[redacted-email]")
    .replace(/(?:[A-Za-z]:\\|\\\\)[^\s]+/g, "[redacted-path]")
    .replace(/(?:\/(?:Users|home|tmp|private|var)\/)[^\s]+/g, "[redacted-path]");

  for (const pattern of SECRET_PATTERNS) {
    message = message.replace(pattern, "[redacted-secret]");
  }
  for (const name of ["GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY", "CLOUDFLARE_API_TOKEN", "ANTHROPIC_API_KEY"]) {
    const secret = process.env[name];
    if (secret && secret.length >= 6) message = message.split(secret).join("[redacted-secret]");
  }

  return message.slice(0, 1000);
}

function readProperty(value: unknown, key: string): unknown {
  if (!value || typeof value !== "object") return undefined;
  return (value as Record<string, unknown>)[key];
}

function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "string") return error;
  return "Provider request failed.";
}

function getStatus(error: unknown): number | undefined {
  const status = readProperty(error, "status") ?? readProperty(error, "statusCode");
  return typeof status === "number" && Number.isInteger(status) && status >= 100 && status <= 599
    ? status
    : undefined;
}

function getCode(error: unknown): string | number | undefined {
  const code = readProperty(error, "code");
  return typeof code === "string" || typeof code === "number" ? code : undefined;
}

function classifyProviderError(
  status: number | undefined,
  code: string | number | undefined,
  error: unknown,
): ProviderErrorCategory {
  if (status === 401 || status === 403 || code === "UNAUTHENTICATED" || code === "PERMISSION_DENIED") {
    return "authentication";
  }
  if (status === 429 || code === "RESOURCE_EXHAUSTED") return "rate_limit";
  if (status === 408 || code === "ETIMEDOUT" || code === "TIMEOUT") return "timeout";
  if (status !== undefined && status >= 500) return "upstream";
  if (status !== undefined && status >= 400) return "invalid_request";
  if (
    error instanceof TypeError ||
    (typeof code === "string" && /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)/.test(code))
  ) {
    return "network";
  }
  return "unknown";
}

export function createProviderStreamError(
  provider: string,
  cause: unknown,
  phase: ProviderErrorPhase,
  correlationId?: string,
  statusOverride?: number,
  codeOverride?: string | number,
): ProviderStreamError {
  const status = statusOverride ?? getStatus(cause);
  const code = codeOverride ?? getCode(cause);
  const retryAfterMs = readProperty(cause, "retryAfterMs");
  const quota = readProperty(cause, "quota");

  return {
    provider,
    category: classifyProviderError(status, code, cause),
    ...(status !== undefined ? { status } : {}),
    ...(code !== undefined ? { code } : {}),
    ...(typeof retryAfterMs === "number" && Number.isFinite(retryAfterMs) && retryAfterMs >= 0
      ? { retryAfterMs }
      : {}),
    ...(quota && typeof quota === "object" ? { quota: quota as ProviderStreamError["quota"] } : {}),
    message: sanitizeProviderMessage(getErrorMessage(cause)),
    cause,
    phase,
    correlationId: correlationId ?? randomUUID(),
  };
}

export function isProviderStreamError(value: unknown): value is ProviderStreamError {
  if (!value || typeof value !== "object") return false;
  const error = value as Partial<ProviderStreamError>;
  return typeof error.provider === "string"
    && typeof error.category === "string"
    && typeof error.message === "string"
    && typeof error.phase === "string"
    && typeof error.correlationId === "string";
}
