import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import {
  ACCESS_TTL_SEC,
  REFRESH_TTL_SEC,
  hashRefreshToken,
  newRefreshToken,
  signAccessToken,
} from "@/lib/tokens";

// Rotation: a valid refresh token is consumed and replaced. Replaying a used
// token revokes its whole session (docs/13-SECURITY.md §2.2).
export async function POST(request: Request) {
  const requestId = crypto.randomUUID();

  const fail = (code: string, message: string): NextResponse =>
    NextResponse.json(
      { success: false, error: { code, message, requestId } },
      { status: 401 }
    );

  const body = (await request.json().catch(() => null)) as
    | { refreshToken?: unknown }
    | null;
  if (typeof body?.refreshToken !== "string" || !body.refreshToken) {
    return fail("VALIDATION_ERROR", "refreshToken is required");
  }

  const presented = await prisma.refreshToken.findUnique({
    where: { tokenHash: hashRefreshToken(body.refreshToken) },
    include: { session: true },
  });
  if (!presented) return fail("AUTH_REFRESH_INVALID", "Invalid refresh token");

  const session = presented.session;
  const dead =
    session.revokedAt !== null ||
    session.expiresAt.getTime() <= Date.now() ||
    presented.expiresAt.getTime() <= Date.now();
  if (dead || presented.usedAt !== null) {
    // Replay of an already-rotated token: assume theft, kill the session chain.
    await prisma.userSession.update({
      where: { id: session.id },
      data: { revokedAt: new Date() },
    });
    return fail("AUTH_REFRESH_INVALID", "Invalid refresh token");
  }

  const user = await prisma.user.findUnique({
    where: { id: session.userId },
    select: { id: true, email: true, plan: true },
  });
  if (!user) return fail("AUTH_REFRESH_INVALID", "Invalid refresh token");

  // Rotation: new expiry window starts now.
  const nextSession = await prisma.$transaction(async (tx) => {
    await tx.refreshToken.update({
      where: { id: presented.id },
      data: { usedAt: new Date() },
    });
    await tx.userSession.update({
      where: { id: session.id },
      data: { expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000) },
    });
    const { token, hash } = newRefreshToken();
    await tx.refreshToken.create({
      data: {
        sessionId: session.id,
        tokenHash: hash,
        expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
      },
    });
    return token;
  });

  const accessToken = await signAccessToken({
    sub: user.id,
    email: user.email,
    plan: user.plan.toString(),
  });

  return NextResponse.json({
    success: true,
    data: {
      accessToken,
      refreshToken: nextSession,
      expiresIn: ACCESS_TTL_SEC,
    },
    requestId,
  });
}
