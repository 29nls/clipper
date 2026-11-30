import { createHash, randomBytes } from "node:crypto";
import { SignJWT, jwtVerify, importPKCS8, importSPKI } from "jose";

// docs/13-SECURITY.md §2.2
export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_SEC = 30 * 24 * 60 * 60;

export interface AccessClaims {
  sub: string;
  email: string;
  plan: string;
}

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env ${name}`);
  return v;
}

// RS256: envs hold PEM (PKCS8 private / SPKI public), newlines as "\n" literals.
export async function signAccessToken(claims: AccessClaims) {
  const key = await importPKCS8(required("JWT_PRIVATE_KEY").replace(/\\n/g, "\n"), "RS256");
  return new SignJWT({ ...claims })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TTL_SEC}s`)
    .sign(key);
}

export async function verifyAccessToken(token: string): Promise<AccessClaims> {
  const key = await importSPKI(required("JWT_PUBLIC_KEY").replace(/\\n/g, "\n"), "RS256");
  const { payload } = await jwtVerify(token, key, { algorithms: ["RS256"] });
  return { sub: String(payload.sub), email: String(payload.email), plan: String(payload.plan) };
}

// Refresh tokens are opaque; DB stores only their SHA-256 hash (§2.2).
export function newRefreshToken(): { token: string; hash: string } {
  const token = randomBytes(48).toString("base64url");
  return { token, hash: hashRefreshToken(token) };
}

export function hashRefreshToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
