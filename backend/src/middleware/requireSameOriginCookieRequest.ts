import type { RequestHandler } from "express";

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

function originOf(value: string | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * Defends cookie-authenticated state-changing requests against cross-origin
 * form submissions and same-site sibling-subdomain requests.
 *
 * Bearer-token API clients are unaffected because they do not authenticate
 * with the browser session cookie. GET/HEAD/OPTIONS remain read/preflight safe.
 */
export function requireSameOriginCookieRequest(allowedOrigin: string): RequestHandler {
  const expectedOrigin = originOf(allowedOrigin);
  if (!expectedOrigin) {
    throw new Error("WEB_ORIGIN must be a valid origin for cookie-authenticated requests.");
  }

  return (req, res, next) => {
    if (SAFE_METHODS.has(req.method.toUpperCase()) || !req.cookies?.teranga_token) {
      return next();
    }

    // Origin is preferred; Referer is a fallback for clients omitting Origin.
    const suppliedOrigin = req.get("origin") ?? req.get("referer");
    if (originOf(suppliedOrigin) !== expectedOrigin) {
      return res.status(403).json({
        error: "Origine de requête non autorisée.",
      });
    }

    return next();
  };
}
