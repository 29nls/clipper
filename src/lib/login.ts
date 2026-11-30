import { hash } from "@node-rs/argon2";
import { prisma } from "@/lib/prisma";
import { verifyPassword } from "@/lib/password";
import { ARGON2_PARAMS } from "@/lib/security";

// docs/13-SECURITY.md §2.3: lock account 15 min after repeated failures
export const MAX_FAILED_LOGINS = 5;
export const LOCKOUT_MS = 15 * 60 * 1000;

export type VerifyOutcome =
  | { ok: true; user: { id: string; email: string; plan: string } }
  | { ok: false; reason: "invalid_credentials" | "email_unverified" };

// A real hash of an unpredictable value. Unknown emails run a normal verify
// against it so response timing doesn't reveal account existence.
let dummyHash: Promise<string> | null = null;
function getDummyHash(): Promise<string> {
  return (dummyHash ??= hash(
    Buffer.from(crypto.randomUUID()).toString("base64"),
    ARGON2_PARAMS
  ).catch(() => "$argon2id$v=19$m=65536,t=3,p=4$AAAA$AAAA"));
}

/**
 * Verify email + password, enforcing lockout and email-verification gates.
 * Every failure path returns "invalid_credentials" — the caller must not
 * distinguish missing user from wrong password.
 */
export async function verifyCredentials(
  email: string,
  password: string
): Promise<VerifyOutcome> {
  const user = await prisma.user.findUnique({
    where: { email: email.trim().toLowerCase() },
    include: { credential: true },
  });

  if (!user?.credential) {
    await verifyPassword(await getDummyHash(), password);
    return { ok: false, reason: "invalid_credentials" };
  }

  const cred = user.credential;
  if (cred.lockedUntil && cred.lockedUntil.getTime() > Date.now()) {
    return { ok: false, reason: "invalid_credentials" };
  }

  const valid = await verifyPassword(cred.passwordHash, password);
  if (!valid) {
    const failedLoginCount = cred.failedLoginCount + 1;
    await prisma.userCredential.update({
      where: { id: cred.id },
      data: {
        failedLoginCount,
        lockedUntil:
          failedLoginCount >= MAX_FAILED_LOGINS
            ? new Date(Date.now() + LOCKOUT_MS)
            : null,
      },
    });
    return { ok: false, reason: "invalid_credentials" };
  }

  if (!user.emailVerified) {
    return { ok: false, reason: "email_unverified" };
  }

  if (cred.failedLoginCount > 0) {
    await prisma.userCredential.update({
      where: { id: cred.id },
      data: { failedLoginCount: 0, lockedUntil: null },
    });
  }
  await prisma.user.update({
    where: { id: user.id },
    data: { lastLoginAt: new Date() },
  });

  return { ok: true, user: { id: user.id, email: user.email, plan: user.plan.toString() } };
}
