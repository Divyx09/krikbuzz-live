import assert from "node:assert/strict";
import http from "node:http";
import { after, before, describe, it } from "node:test";
import { createApp } from "../src/app.js";
import {
  hashPassword,
  signAuthToken,
  verifyAuthToken,
  verifyPassword,
} from "../src/lib/auth.js";
import { requireAuth, requireRole } from "../src/middleware/auth.js";
import { signupSchema } from "../src/routes/auth.js";

function createMockReq(headers = {}) {
  return { headers };
}

function runMiddleware(mw, req) {
  return new Promise((resolve) => {
    mw(req, {}, (err) => resolve(err ?? null));
  });
}

describe("Phase 1 auth & RBAC", () => {
  it("hashes and verifies passwords accurately", async () => {
    const hash = await hashPassword("CricketFan2026!");
    assert.notEqual(hash, "CricketFan2026!");
    assert.equal(await verifyPassword("CricketFan2026!", hash), true);
    assert.equal(await verifyPassword("WrongPassword", hash), false);
  });

  it("signs and verifies JWT payloads", () => {
    const token = signAuthToken({
      id: "11111111-1111-4111-8111-111111111111",
      email: "fan@krikbuzz.live",
      name: "Virat Fan",
      role: "fan",
    });

    const decoded = verifyAuthToken(token);
    assert.equal(decoded.sub, "11111111-1111-4111-8111-111111111111");
    assert.equal(decoded.email, "fan@krikbuzz.live");
    assert.equal(decoded.role, "fan");
  });

  it("strips any client-supplied role during signup validation", () => {
    const parsed = signupSchema.parse({
      email: "  NewFan@Example.com ",
      password: "securePassword1",
      name: "  Alex  ",
      role: "admin",
    });

    assert.equal(parsed.email, "NewFan@Example.com");
    assert.equal(parsed.name, "Alex");
    assert.equal("role" in parsed, false);
  });

  it("rejects missing Bearer token on requireAuth", async () => {
    const err = await runMiddleware(requireAuth, createMockReq());
    assert.equal(err?.statusCode, 401);
  });

  it("blocks fan from admin-only routes with 403", async () => {
    const token = signAuthToken({
      id: "22222222-2222-4222-8222-222222222222",
      email: "fan2@krikbuzz.live",
      name: "Fan Two",
      role: "fan",
    });

    const req = createMockReq({ authorization: `Bearer ${token}` });
    assert.equal(await runMiddleware(requireAuth, req), null);

    const roleErr = await runMiddleware(requireRole("admin"), req);
    assert.equal(roleErr?.statusCode, 403);
  });

  it("allows admin on admin-only routes", async () => {
    const token = signAuthToken({
      id: "33333333-3333-4333-8333-333333333333",
      email: "admin@krikbuzz.live",
      name: "Match Admin",
      role: "admin",
    });

    const req = createMockReq({ authorization: `Bearer ${token}` });
    assert.equal(await runMiddleware(requireAuth, req), null);
    assert.equal(await runMiddleware(requireRole("admin"), req), null);
  });
});

describe("API base & health routes", () => {
  let server;
  let baseUrl;

  before(async () => {
    const app = createApp();
    server = http.createServer(app);
    await new Promise((resolve) => server.listen(0, resolve));
    const addr = server.address();
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  after(async () => {
    await new Promise((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  });

  it("returns 200 API info at GET /", async () => {
    const res = await fetch(`${baseUrl}/`);
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.equal(body.status, "ok");
  });

  it("returns 200 { status: 'ok' } at /api/health", async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { status: "ok" });
  });

  it("returns 404 JSON for unknown routes", async () => {
    const res = await fetch(`${baseUrl}/api/does-not-exist`);
    assert.equal(res.status, 404);
    const body = await res.json();
    assert.equal(body.code, "NOT_FOUND");
  });
});
