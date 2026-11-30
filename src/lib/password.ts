import { hash, verify } from "@node-rs/argon2";
import { ARGON2_PARAMS } from "./security";

// Argon2id per docs/13-SECURITY.md §2.1. @node-rs/argon2 emits PHC strings
// ("$argon2id$v=19$m=...,t=...,p=...$salt$hash") that carry their own params,
// so verification stays correct if policy params ever change.
export function hashPassword(password: string): Promise<string> {
  return hash(password, {
    algorithm: 2, // Algorithm.Argon2id
    memoryCost: ARGON2_PARAMS.memoryCost,
    timeCost: ARGON2_PARAMS.timeCost,
    parallelism: ARGON2_PARAMS.parallelism,
    outputLen: ARGON2_PARAMS.outputLen,
  });
}

export async function verifyPassword(
  storedHash: string,
  password: string
): Promise<boolean> {
  try {
    return await verify(storedHash, password);
  } catch {
    // Malformed hash in DB must read as "wrong password", not crash the route.
    return false;
  }
}
