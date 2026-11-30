import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { hashRefreshToken } from "@/lib/tokens";

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();

  const body = (await request.json().catch(() => null)) as
    | { token?: unknown; password?: unknown }
    | null;
  if (typeof body?.token !== "string" || typeof body?.password !== "string") {
    return NextResponse.json(
      {
        success: false,
        error: { code: "VALIDATION_ERROR", message: "token and password are required", requestId },
      },
      { status: 400 }
    );
  }
  if (body.password.length < 8) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "AUTH_WEAK_PASSWORD", message: "Password does not meet policy", requestId },
      },
      { status: 400 }
    );
  }

  const hash = hashRefreshToken(body.token);
  const record = await prisma.passwordResetToken.findUnique({
    where: { tokenHash: hash },
  });

  if (
    !record ||
    record.usedAt !== null ||
    record.expiresAt.getTime() <= Date.now()
  ) {
    return NextResponse.json(
      {
        success: false,
        error: { code: "AUTH_RESET_TOKEN_INVALID", message: "Reset token invalid or expired", requestId },
      },
      { status: 400 }
    );
  }

  const passwordHash = await hashPassword(body.password);

  await prisma.$transaction(async (tx) => {
    // Claim the token first: a concurrent second use must lose here, not both write.
    const claimed = await tx.passwordResetToken.updateMany({
      where: { id: record.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw new Error("RESET_TOKEN_ALREADY_USED");

    await tx.userCredential.update({
      where: { userId: record.userId },
      data: {
        passwordHash,
        passwordChangedAt: new Date(),
        failedLoginCount: 0,
        lockedUntil: null,
      },
    });
    // Password change kills every live session (docs/13-SECURITY.md §2.2).
    await tx.userSession.updateMany({
      where: { userId: record.userId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
  });

  return NextResponse.json({
    success: true,
    data: { message: "Password reset successful" },
    requestId,
  });
}
