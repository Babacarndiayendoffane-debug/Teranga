export interface ServerConfig {
  isProduction: boolean;
  webOrigin: string;
  trustedProxyHops?: number;
}

export function validateServerConfig(
  env: NodeJS.ProcessEnv,
  providers: readonly string[],
): ServerConfig {
  const isProduction = env.NODE_ENV === "production";
  const webOrigin = env.WEB_ORIGIN || "http://localhost:5173";
  let trustedProxyHops: number | undefined;

  if (isProduction) {
    if (Buffer.byteLength(env.JWT_SECRET ?? "", "utf8") < 32) {
      throw new Error("En production, JWT_SECRET doit contenir au moins 32 octets.");
    }

    let origin: URL;
    try {
      origin = new URL(webOrigin);
    } catch {
      throw new Error("En production, WEB_ORIGIN doit être une URL HTTPS valide.");
    }
    if (
      origin.protocol !== "https:" ||
      origin.username ||
      origin.password ||
      origin.pathname !== "/" ||
      origin.search ||
      origin.hash
    ) {
      throw new Error("En production, WEB_ORIGIN doit être une origine HTTPS sans chemin.");
    }

    if (!providers.length) {
      throw new Error("En production, configurez au moins un fournisseur IA.");
    }

    if (!env.TRUST_PROXY?.trim()) {
      throw new Error("En production, définissez TRUST_PROXY selon la topologie réseau.");
    }
  }

  if (env.TRUST_PROXY?.trim()) {
    const proxyHops = env.TRUST_PROXY.trim();
    trustedProxyHops = Number(proxyHops);
    if (!/^\d+$/.test(proxyHops) || !Number.isSafeInteger(trustedProxyHops)) {
      throw new Error("TRUST_PROXY doit être un nombre entier positif ou nul.");
    }
  }

  return {
    isProduction,
    webOrigin: isProduction ? new URL(webOrigin).origin : webOrigin,
    trustedProxyHops,
  };
}
