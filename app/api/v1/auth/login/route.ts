import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { verifyCredentials } from "@/lib/login";
import {
  ACCESS_TTL_SEC,
  REFRESH_TTL_SEC,
  newRefreshToken,
  signAccessToken,
} from "@/lib/tokens";

function unauthorized(requestId: string) {
  return NextResponse.json(
    {
      success: false,
      error: {
        code: "AUTH_INVALID_CREDENTIALS",
        message: "Invalid email or password",
        requestId,
      },
    },
    { status: 401 }
  );
}

export async function POST(request: Request) {
  const requestId = crypto.randomUUID();

  const body = (await request.json().catch(() => null)) as
    | { email?: unknown; password?: unknown }
    | null;

  if (typeof body?.email !== "string" || typeof body?.password !== "string") {
    return NextResponse.json(
      {
        success: false,
        error: {
          code: "VALIDATION_ERROR",
          message: "email and password are required",
          requestId,
        },
      },
      { status: 400 }
    );
  }

  const outcome = await verifyCredentials(body.email, body.password);
  if (!outcome.ok) {
    return unauthorized(requestId);
  }

  const { user } = outcome;

  const accessToken = await signAccessToken({
    sub: user.id,
    email: user.email,
    plan: user.plan,
  });

  // Refresh token: hashed at rest, rotation-chained to the session row.
  const { token: refreshToken, hash } = newRefreshToken();
  const session = await prisma.userSession.create({
    data: {
      userId: user.id,
      expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    },
  });
  await prisma.refreshToken.create({
    data: {
      sessionId: session.id,
      tokenHash: hash,
      expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
    },
  });

  return NextResponse.json({
    success: true,
    data: {
      accessToken,
      refreshToken,
      expiresIn: ACCESS_TTL_SEC,
      user: { id: user.id, email: user.email, plan: user.plan },
    },
    requestId,
  });
}
