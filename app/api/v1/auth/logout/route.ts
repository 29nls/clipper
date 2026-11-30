import { prisma } from "@/lib/prisma";
import { verifyAccessToken } from "@/lib/tokens";

// docs/07-REST-API.md: POST /auth/logout → 204, revoke caller's sessions (docs/13-SECURITY.md §2.2)
export async function POST(request: Request) {
  const auth = request.headers.get("authorization") ?? "";
  if (!auth.startsWith("Bearer ")) return new Response(null, { status: 401 });

  let userId: string;
  try {
    const claims = await verifyAccessToken(auth.slice("Bearer ".length));
    userId = claims.sub;
  } catch {
    return new Response(null, { status: 401 });
  }

  // Logout revokes this user's sessions; device-scoped revoke needs the session
  // id in the token which we don't carry yet (ponytail: add sid claim + scope).
  await prisma.userSession.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });

  return new Response(null, { status: 204 });
}
