import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";

export type RegisterFailure =
  | "email_exists"
  | "weak_password"
  | "invalid_email";

/**
 * Create an unverified user plus credential row.
 * Returns the verification token; delivery (email) is the caller's job.
 */
export async function registerUser(input: {
  email: string;
  password: string;
  fullName?: string;
}): Promise<
  | { ok: true; user: { id: string; email: string }; verificationToken: string }
  | { ok: false; reason: RegisterFailure }
> {
  const email = input.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return { ok: false, reason: "invalid_email" };
  }
  // docs/13-SECURITY.md §2.1: minimum length 8
  if (input.password.length < 8) {
    return { ok: false, reason: "weak_password" };
  }
  if (await prisma.user.findUnique({ where: { email } })) {
    return { ok: false, reason: "email_exists" };
  }

  const passwordHash = await hashPassword(input.password);
  const user = await prisma.user.create({
    data: {
      email,
      fullName: input.fullName ?? null,
      // Local accounts aren't OAuth-provisioned: subject column stays null.
      credential: { create: { passwordHash } },
    },
    select: { id: true, email: true },
  });

  // ponytail: token issuance/redemption table omitted; caller emails it.
  const verificationToken = randomBytes(32).toString("base64url");
  return { ok: true, user, verificationToken };
}
