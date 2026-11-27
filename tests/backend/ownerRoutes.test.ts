import express from "express";
import jwt from "jsonwebtoken";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import "../../backend/src/db/migrate.js";
import { ownerRoutes } from "../../backend/src/api/routes/ownerRoutes.js";
import { db } from "../../backend/src/db/client.js";
import { userRepo } from "../../backend/src/db/repositories/userRepo.js";
import { initProviders } from "../../backend/src/ai/registry.js";

const app = express();
app.use("/api/owner", ownerRoutes);
let server: ReturnType<typeof app.listen>;
let baseUrl: string;
let ownerId: string;
let token: string;

beforeAll(async () => {
  server = app.listen(0);
  await new Promise<void>((resolve, reject) => {
    server.once("listening", resolve);
    server.once("error", reject);
  });
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => {
  initProviders({});
  const existingOwner = db.prepare("SELECT id FROM users WHERE role = 'owner' LIMIT 1").get() as { id: string } | undefined;
  if (existingOwner) ownerId = existingOwner.id;
  else {
    const owner = userRepo.create(`owner-${crypto.randomUUID()}@example.com`, "hash", "Test Owner");
    ownerId = owner.id;
    db.prepare("UPDATE users SET role = 'owner' WHERE id = ?").run(ownerId);
  }
  token = jwt.sign({ sub: ownerId }, process.env.JWT_SECRET!, { expiresIn: "1h", algorithm: "HS256" });
});

afterAll(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
});

async function get(path: string) {
  return fetch(`${baseUrl}/api/owner${path}`, { headers: { authorization: `Bearer ${token}` } });
}

describe("owner API routes", () => {
  it("serves /me independently", async () => {
    const response = await get("/me");
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ owner: { id: ownerId, role: "owner" } });
  });

  it("serves /dashboard independently with migrated provider and usage tables", async () => {
    const response = await get("/dashboard");
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.stats.users.total).toBeGreaterThan(0);
    expect(payload.system.providers).toHaveLength(4);
    expect(payload.sectionErrors).toEqual({});
  });

  it("serves /users independently", async () => {
    const response = await get("/users?q=Test%20Owner");
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.users).toContainEqual(expect.objectContaining({ id: ownerId, role: "owner" }));
  });

  it("serves /users/:userId independently with usage statistics", async () => {
    const response = await get(`/users/${ownerId}`);
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.user).toMatchObject({ id: ownerId, role: "owner" });
    expect(payload.usage).toMatchObject({ requests: expect.any(Number), inputTokens: expect.any(Number), outputTokens: expect.any(Number) });
  });

  it("keeps dashboard sections available when provider telemetry fails", async () => {
    db.exec("DROP TABLE provider_events");
    const response = await get("/dashboard");
    const payload = await response.json();
    expect(response.status).toBe(200);
    expect(payload.stats.users.total).toBeGreaterThan(0);
    expect(payload.sectionErrors.providerMonitoring).toBeTruthy();
    expect(payload.sectionErrors.recentErrors).toBeTruthy();
    expect(payload.recentErrors).toBeNull();
    expect(payload.system.providers.every((provider: { monitoringAvailable: boolean }) => !provider.monitoringAvailable)).toBe(true);
  });
});
