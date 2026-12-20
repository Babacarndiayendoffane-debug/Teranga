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

function errorChain(error: unknown): unknown[] {
  const chain: unknown[] = [];
  let current = error;
  for (let depth = 0; current && depth < 8; depth += 1) {
    chain.push(current);
    const next = readProperty(current, "cause");
    if (!next || next === current) break;
    current = next;
  }
  return chain;
}

function getCode(error: unknown): string | number | undefined {
  for (const item of errorChain(error)) {
    const code = readProperty(item, "code");
    if (typeof code === "number") return code;
    if (typeof code === "string" && /^[a-z0-9_.-]{1,80}$/i.test(code)) return code;
  }
  return undefined;
}

function classifyProviderError(
  status: number | undefined,
  code: string | number | undefined,
  error: unknown,
): ProviderErrorCategory {
  const normalizedCode = typeof code === "string" ? code.toUpperCase() : "";
  if (status === 401 || status === 403 || code === "UNAUTHENTICATED" || code === "PERMISSION_DENIED") {
    return "authentication";
  }
  if (status === 404 || code === "NOT_FOUND" || code === "MODEL_NOT_FOUND") return "not_found";
  if (status === 429 || code === "RESOURCE_EXHAUSTED") return "rate_limit";
  if (status === 408 || ["ETIMEDOUT", "TIMEOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "ABORT_ERR"].includes(normalizedCode)) return "timeout";
  if (["ENOTFOUND", "EAI_AGAIN", "ENODATA", "ESERVFAIL"].includes(normalizedCode)) return "dns";
  if (normalizedCode.startsWith("ERR_TLS") || normalizedCode.startsWith("ERR_SSL") || normalizedCode.startsWith("CERT_") || ["UNABLE_TO_VERIFY_LEAF_SIGNATURE", "SELF_SIGNED_CERT_IN_CHAIN"].includes(normalizedCode)) return "tls";
  if (["ERR_INVALID_URL", "ERR_MISSING_ARGS", "ERR_INVALID_ARG_TYPE"].includes(normalizedCode)) return "configuration";
  if (status !== undefined && status >= 500) return "upstream";
  if (status !== undefined && status >= 400) return "invalid_request";
  if (
    error instanceof TypeError || /^(ECONN|EHOST|EACCES|EPIPE|UND_ERR)/.test(normalizedCode)
  ) {
    return "network";
  }
  return "unknown";
}

function safeDiagnosticMessage(
  cause: unknown,
  category: ProviderErrorCategory,
  status: number | undefined,
  code: string | number | undefined,
): string {
  if (status !== undefined) {
    if (status === 401) return "API key rejected (HTTP 401).";
    if (status === 403) return "Provider denied the request (HTTP 403).";
    if (status === 429) return "Provider rate limit reached (HTTP 429).";
    if (status >= 500) return `Provider server error (HTTP ${status}).`;
    return `Provider rejected the request (HTTP ${status}).`;
  }
  const codeSuffix = code !== undefined ? ` (${String(code).slice(0, 80)})` : "";
  if (category === "dns") return `DNS resolution failed${codeSuffix}.`;
  if (category === "tls") return `TLS connection failed${codeSuffix}.`;
  if (category === "timeout") return `Provider request timed out${codeSuffix}.`;
  if (category === "configuration") return `Invalid provider request configuration${codeSuffix}.`;
  if (category === "network") return `Network connection failed${codeSuffix}.`;
  const original = cause instanceof Error ? cause.message : typeof cause === "string" ? cause : "Provider request failed.";
  return sanitizeProviderMessage(original);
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
    message: safeDiagnosticMessage(cause, classifyProviderError(status, code, cause), status, code),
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
