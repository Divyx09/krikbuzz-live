import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  generateRandomSecretHex,
  hashPasswordWeb,
  signJwtHs256,
  verifyJwtHs256,
  verifyPasswordWeb,
} from "../src/worker/webAuth.js";

describe("Cloudflare Worker Web Crypto auth", () => {
  it("hashes and verifies PBKDF2-SHA256 passwords", async () => {
    const hash = await hashPasswordWeb("CricketPass2026!");
    assert.ok(hash.startsWith("pbkdf2$100000$"));
    assert.equal(await verifyPasswordWeb("CricketPass2026!", hash), true);
    assert.equal(await verifyPasswordWeb("WrongPass", hash), false);
  });

  it("signs, verifies, and rejects tampered/expired HS256 JWTs", async () => {
    const secret = generateRandomSecretHex(32);
    const token = await signJwtHs256(
      { sub: "u1", email: "fan@krikbuzz.live", name: "Fan", role: "fan" },
      secret,
      60
    );
    const ok = await verifyJwtHs256(token, secret);
    assert.equal(ok.sub, "u1");
    assert.equal(ok.role, "fan");

    assert.equal(await verifyJwtHs256(token, "wrong-secret-wrong-secret"), null);
    assert.equal(await verifyJwtHs256(token + "x", secret), null);

    const expired = await signJwtHs256(
      { sub: "u1", email: "fan@krikbuzz.live", name: "Fan", role: "fan" },
      secret,
      -10
    );
    assert.equal(await verifyJwtHs256(expired, secret), null);
  });
});
