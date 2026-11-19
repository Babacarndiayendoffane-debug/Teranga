import cookieParser from "cookie-parser";
import express from "express";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import "../../backend/src/db/migrate.js";
import { authRoutes } from "../../backend/src/api/routes/authRoutes.js";
import { memoryRoutes } from "../../backend/src/api/routes/memoryRoutes.js";

const app = express();
app.use(express.json());
app.use(cookieParser());
app.use("/api/auth", authRoutes);
app.use("/api/memories", memoryRoutes);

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

describe("auth and memory routes", () => {
  it("uses an HTTP-only cookie and exposes the current user without returning a JWT", async () => {
    const registerResponse = await fetch(`${baseUrl}/api/auth/register`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "route-auth@example.com",
        password: "password123",
        displayName: "Route User",
      }),
    });

    expect(registerResponse.status).toBe(201);
    const body = await registerResponse.json() as { user: { email: string } };
    expect(body.user.email).toBe("route-auth@example.com");
    expect(body).not.toHaveProperty("token");

    const cookie = registerResponse.headers.get("set-cookie");
    expect(cookie).toMatch(/teranga_token=.*HttpOnly/);

    const meResponse = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { cookie: cookie!.split(";")[0] },
    });
    expect(meResponse.status).toBe(200);
    expect(await meResponse.json()).toMatchObject({
      user: { email: "route-auth@example.com", role: "user" },
    });
  });

  it("requires authentication and scopes memory operations to the active user", async () => {
    const unauthenticated = await fetch(`${baseUrl}/api/memories`);
    expect(unauthenticated.status).toBe(401);

    const loginResponse = await fetch(`${baseUrl}/api/auth/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        email: "route-auth@example.com",
        password: "password123",
      }),
    });
    expect(loginResponse.status).toBe(200);
    const cookie = loginResponse.headers.get("set-cookie")!.split(";")[0];

    const createResponse = await fetch(`${baseUrl}/api/memories`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ content: "Je préfère des réponses courtes." }),
    });
    expect(createResponse.status).toBe(201);

    const enableResponse = await fetch(`${baseUrl}/api/memories/preferences`, {
      method: "PUT",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ enabled: true }),
    });
    expect(enableResponse.status).toBe(200);

    const listResponse = await fetch(`${baseUrl}/api/memories`, { headers: { cookie } });
    const result = await listResponse.json() as { enabled: boolean; memories: Array<{ content: string }> };
    expect(result.enabled).toBe(true);
    expect(result.memories.map((memory) => memory.content)).toContain(
      "Je préfère des réponses courtes."
    );
  });
});
