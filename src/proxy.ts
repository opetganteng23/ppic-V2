import { NextResponse, type NextRequest } from "next/server";
import { AREA_ROLES, ROLE_HOME, SESSION_COOKIE, verifySession } from "@/lib/session";

/**
 * Gerbang awal (cepat, tanpa DB): wajib login untuk area privat, wajib email
 * terverifikasi, dan role harus sesuai area. Pengecekan otoritatif (user aktif,
 * sessionVersion) tetap dilakukan di server lewat src/lib/auth.ts.
 */
/**
 * Content Security Policy dengan nonce per request (lihat docs Next.js: guides/content-security-policy).
 * Script hanya boleh dari situs sendiri + yang membawa nonce. Style memakai 'unsafe-inline'
 * karena atribut style dari React tidak bisa diberi nonce.
 */
function buildCsp(nonce: string) {
  const dev = process.env.NODE_ENV === "development";
  return [
    "default-src 'self'",
    `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data:",
    "font-src 'self'",
    `connect-src 'self'${dev ? " ws: wss:" : ""}`,
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(dev ? [] : ["upgrade-insecure-requests"]),
  ].join("; ");
}

export async function proxy(req: NextRequest) {
  const res = await gate(req);
  if (res.headers.get("location")) return res; // redirect tidak butuh CSP
  const nonce = Buffer.from(crypto.randomUUID()).toString("base64");
  const csp = buildCsp(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("Content-Security-Policy", csp);
  const next = NextResponse.next({ request: { headers: requestHeaders } });
  next.headers.set("Content-Security-Policy", csp);
  // Sesi yang sudah dicabut server (lihat requireUser) dibuang di sini.
  if (req.nextUrl.pathname === "/login" && req.nextUrl.searchParams.get("expired") === "1") next.cookies.delete(SESSION_COOKIE);
  return next;
}

async function gate(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const session = await verifySession(req.cookies.get(SESSION_COOKIE)?.value);

  const area = Object.keys(AREA_ROLES).find((a) => pathname === a || pathname.startsWith(a + "/"));
  const isPrivate = Boolean(area) || pathname.startsWith("/account") || pathname === "/dashboard";

  if (isPrivate && !session) {
    const url = new URL("/login", req.url);
    url.searchParams.set("next", pathname);
    return NextResponse.redirect(url);
  }
  if (session && !session.mfa && isPrivate) return NextResponse.redirect(new URL("/verify-email", req.url));
  if (session && pathname === "/dashboard") return NextResponse.redirect(new URL(ROLE_HOME[session.role], req.url));
  if (session && area && !AREA_ROLES[area].includes(session.role)) return NextResponse.redirect(new URL(ROLE_HOME[session.role], req.url));
  const expired = pathname === "/login" && req.nextUrl.searchParams.get("expired") === "1";
  if (session?.mfa && !expired && (pathname === "/login" || pathname === "/register")) return NextResponse.redirect(new URL(ROLE_HOME[session.role], req.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|svg|ico)$).*)"],
};
