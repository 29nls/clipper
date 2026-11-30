import { NextResponse } from "next/server";
import { randomBytes } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { hashRefreshToken } from "@/lib/tokens";

// docs/13-SECURITY.md: reset link valid 15m
const RESET_TTL_MS = 15 * 60 * 1000;

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();

  const body = (await request.json().catch(() => null)) as
    | { email?: unknown }
    | null;

  // Always 200, whatever happened: the response must not reveal whether the
  // address is registered (docs/13-SECURITY.md §2.3, account enumeration).
  const ok = () =>
    NextResponse.json(
      {
        success: true,
        data: { message: "If email exists, reset link sent" },
        requestId,
      },
      { status: 200 }
    );

  if (typeof body?.email !== "string" || !body.email.trim()) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "VALIDATION_ERROR", message: "email is required", requestId },
      },
      { status: 400 }
    );
  }

  const user = await prisma.user.findUnique({
    where: { email: body.email.trim().toLowerCase() },
    select: { id: true },
  });
  if (!user) return ok();

  const token = randomBytes(32).toString("base64url");
  await prisma.passwordResetToken.create({
    data: {
      userId: user.id,
      tokenHash: hashRefreshToken(token), // SHA-256 hex, same helper as refresh tokens
      expiresAt: new Date(Date.now() + RESET_TTL_MS),
    },
  });

  // ponytail: no mailer wired yet; the caller sending `token` by email is next
  // step (Resend/AWS SES per README). Never return the raw token to the client.
  return ok();
}
