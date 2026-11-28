import { NextResponse, type NextRequest } from "next/server";
import { AREA_ROLES, ROLE_HOME, SESSION_COOKIE, verifySession } from "@/lib/session";

/**
 * Gerbang awal (cepat, tanpa DB): wajib login untuk area privat, wajib email
 * terverifikasi, dan role harus sesuai area. Pengecekan otoritatif (user aktif,
 * sessionVersion) tetap dilakukan di server lewat src/lib/auth.ts.
 */
export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);

  const area = Object.keys(AREA_ROLES).find((a) => pathname === a || pathname.startsWith(a + "/"));
  const isPrivate = Boolean(area) || pathname.startsWith("/account") || pathname === "/dashboard";

  if (isPrivate && !session) {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  if (session && !session.ev && isPrivate) return NextResponse.redirect(new URL("/verify-email", req.url));
  if (session && pathname === "/dashboard") return NextResponse.redirect(new URL(ROLE_HOME[session.role], req.url));
  if (session && area && !AREA_ROLES[area].includes(session.role)) return NextResponse.redirect(new URL(ROLE_HOME[session.role], req.url));
  if (session?.ev && (pathname === "/login" || pathname === "/register")) return NextResponse.redirect(new URL(ROLE_HOME[session.role], req.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico)$).*)"],
};
