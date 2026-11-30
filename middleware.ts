import { NextResponse, type NextRequest } from "next/server";
import { importSPKI, jwtVerify } from "jose";

// Edge-safe verification. Keep node:crypto / @node-rs/argon2 out of this file,
// or the middleware bundle fails to build. Deep auth stays in the route handlers.
const PUBLIC = [
  /^\/$/,
  /^\/(login|register|forgot-password|reset-password)(\/|$)/,
  /^\/(pricing|features|blog|docs|about|privacy|terms|download)(\/|$)/,
  /^\/api\/v1\/auth\//,
  /^\/api\/v1\/experiments(\/|$)/,
];

export const config = {
  matcher: ["/((?!_next|static|favicon\\.ico).*)"],
};

// ponytail: /api/v1/experiments stays public because docs/07 §16 doesn't gate it yet;
// move it behind the admin role check when docs/11-ADMIN-PANEL.md permissions land.
export async function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();

  const token = request.cookies.get("access_token")?.value;
  if (token) {
    try {
      const pem = (process.env.JWT_PUBLIC_KEY ?? "").replace(/\\n/g, "\n");
      if (!pem) throw new Error("JWT_PUBLIC_KEY missing");
      const key = await importSPKI(pem, "RS256");
      await jwtVerify(token, key, { algorithms: ["RS256"] });
      return NextResponse.next();
    } catch {
      // fall through to redirect
    }
  }

  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = `?next=${encodeURIComponent(pathname)}`;
  return NextResponse.redirect(url);
}
