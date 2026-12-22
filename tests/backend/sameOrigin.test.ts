import cookieParser from "cookie-parser";
import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { requireSameOriginCookieRequest } from "../../backend/src/middleware/requireSameOriginCookieRequest.js";

const allowedOrigin = "http://localhost:5173";
const app = express();
app.use(cookieParser());
app.use(requireSameOriginCookieRequest(allowedOrigin));
app.post("/mutate", (_req, res) => res.status(204).end());
app.get("/read", (_req, res) => res.json({ ok: true }));

let server: ReturnType<typeof app.listen>;
let baseUrl: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  const address = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

describe("same-origin protection for cookie-authenticated mutations", () => {
  it("allows a cookie-authenticated mutation from the configured frontend origin", async () => {
    const response = await fetch(`${baseUrl}/mutate`, {
      method: "POST",
      headers: {
        cookie: "teranga_token=test-session",
        origin: allowedOrigin,
      },
    });

    expect(response.status).toBe(204);
  });

  it("rejects a cookie-authenticated mutation from a different origin", async () => {
    const response = await fetch(`${baseUrl}/mutate`, {
      method: "POST",
      headers: {
        cookie: "teranga_token=test-session",
        origin: "https://attacker.example",
      },
    });

    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({
      error: "Origine de requête non autorisée.",
    });
  });

  it("rejects a cookie-authenticated mutation when both Origin and Referer are missing", async () => {
    const response = await fetch(`${baseUrl}/mutate`, {
      method: "POST",
      headers: { cookie: "teranga_token=test-session" },
    });

    expect(response.status).toBe(403);
  });

  it("uses the same-origin Referer when Origin is absent", async () => {
    const response = await fetch(`${baseUrl}/mutate`, {
      method: "POST",
      headers: {
        cookie: "teranga_token=test-session",
        referer: `${allowedOrigin}/chat`,
      },
    });

    expect(response.status).toBe(204);
  });

  it("does not block stateless API clients that do not use the session cookie", async () => {
    const response = await fetch(`${baseUrl}/mutate`, {
      method: "POST",
      headers: { authorization: "Bearer external-api-token" },
    });

    expect(response.status).toBe(204);
  });

  it("does not require an Origin header for safe read requests", async () => {
    const response = await fetch(`${baseUrl}/read`, {
      headers: { cookie: "teranga_token=test-session" },
    });

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ ok: true });
  });
});
