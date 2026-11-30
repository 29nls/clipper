import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import {
  SignJWT,
  jwtVerify,
  generateKeyPair,
  exportPKCS8,
  exportSPKI,
  importPKCS8,
  importSPKI,
} from "jose";

// 1. Argon2id params match docs/13-SECURITY.md §2.1 and reject bad passwords
const digest = await hash("SecurePass123!", {
  algorithm: 2,
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
  outputLen: 32,
});
assert.ok(digest.startsWith("$argon2id$v=19$m=65536,t=3,p=4$"), digest);
assert.equal(await verify(digest, "SecurePass123!"), true);
assert.equal(await verify(digest, "wrong"), false);
console.log("ok argon2id", digest.slice(0, 40));

// 2. RS256 sign/verify roundtrip, same path as src/lib/tokens.ts
const { privateKey, publicKey } = await generateKeyPair("RS256");
const pki = await importPKCS8(await exportPKCS8(privateKey), "RS256");
const spi = await importSPKI(await exportSPKI(publicKey), "RS256");
const token = await new SignJWT({ email: "u@e.com", plan: "free" })
  .setProtectedHeader({ alg: "RS256" })
  .setSubject("id1")
  .setIssuedAt()
  .setExpirationTime("900s")
  .sign(pki);
const { payload } = await jwtVerify(token, spi, { algorithms: ["RS256"] });
assert.equal(payload.sub, "id1");
assert.equal(payload.exp - payload.iat, 900);
await assert.rejects(() => jwtVerify(`${token}x`, spi, { algorithms: ["RS256"] }));
console.log("ok rs256", payload.sub, "ttl", payload.exp - payload.iat);

// 3. Refresh token hashing is deterministic sha256 hex, no plaintext stored
const sha = (s) => createHash("sha256").update(s).digest("hex");
assert.equal(sha("abc"), sha("abc"));
assert.equal(sha("abc").length, 64);
assert.notEqual(sha("abc"), "abc");
console.log("ok sha256 refresh hash");
