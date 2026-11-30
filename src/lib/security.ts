import { timingSafeEqual } from "node:crypto";

// docs/13-SECURITY.md §2.1: Argon2id, m=64MB, t=3, p=4, 32-byte output
export const ARGON2_PARAMS = {
  memoryCost: 65536,
  timeCost: 3,
  parallelism: 4,
  outputLen: 32,
} as const;

// Equal-length compare only; returns false early so length never leaks to
// timingSafeEqual (which throws on mismatched buffers).
export function constantTimeEquals(a: string, b: string): boolean {
  const ab = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  if (ab.length !== bb.length) return false;
  return timingSafeEqual(ab, bb);
}
