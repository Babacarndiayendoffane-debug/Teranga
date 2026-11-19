import { describe, expect, it } from "vitest";
import { validateServerConfig } from "../../backend/src/serverConfig.js";

const validProductionEnv = {
  NODE_ENV: "production",
  JWT_SECRET: "a-production-secret-with-at-least-32-bytes",
  WEB_ORIGIN: "https://teranga.example",
  TRUST_PROXY: "1",
};

describe("validateServerConfig", () => {
  it("accepts an explicitly configured production deployment", () => {
    expect(validateServerConfig(validProductionEnv, ["gemini"])).toEqual({
      isProduction: true,
      webOrigin: "https://teranga.example",
      trustedProxyHops: 1,
    });
  });

  it.each([
    [{ ...validProductionEnv, JWT_SECRET: "short" }, ["gemini"], "32 octets"],
    [{ ...validProductionEnv, WEB_ORIGIN: "http://teranga.example" }, ["gemini"], "HTTPS"],
    [{ ...validProductionEnv, TRUST_PROXY: undefined }, ["gemini"], "TRUST_PROXY"],
    [{ ...validProductionEnv, TRUST_PROXY: "1.5" }, ["gemini"], "nombre entier"],
    [validProductionEnv, [], "fournisseur IA"],
  ] as const)("rejects an unsafe production configuration", (env, providers, error) => {
    expect(() => validateServerConfig(env, providers)).toThrow(error);
  });

  it("keeps local development defaults and validates a provided proxy count", () => {
    expect(validateServerConfig({ NODE_ENV: "development" }, [])).toEqual({
      isProduction: false,
      webOrigin: "http://localhost:5173",
      trustedProxyHops: undefined,
    });
    expect(validateServerConfig({ NODE_ENV: "development", TRUST_PROXY: "0" }, []))
      .toMatchObject({ trustedProxyHops: 0 });
  });
});
