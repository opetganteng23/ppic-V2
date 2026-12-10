import { SignJWT, jwtVerify } from "jose";
import type { Role } from "@/generated/prisma/enums";

/**
 * Token sesi (JWT HS256) di cookie httpOnly. Dipakai juga oleh proxy.ts,
 * jadi file ini tidak boleh mengimpor Prisma/Node-only module.
 */
export const SESSION_COOKIE = "ppic_session";
export const SESSION_TTL_SECONDS = 8 * 60 * 60;

export interface SessionPayload {
  uid: string;
  role: Role;
  ver: number; // User.sessionVersion
  /** Sesi ini sudah lolos kode OTP email. Setiap register dan setiap login wajib OTP; token lama tanpa klaim ini dianggap belum. */
  mfa: boolean;
}

function key() {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 32) return new TextEncoder().encode(s);
  if (process.env.NODE_ENV === "production") throw new Error("SESSION_SECRET wajib diset");
  return new TextEncoder().encode("dev-only-session-secret-change-me-please-0123456789");
}

export async function signSession(p: SessionPayload) {
  return new SignJWT({ ...p })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(`${SESSION_TTL_SECONDS}s`)
    .sign(key());
}

export async function verifySession(token: string | undefined): Promise<SessionPayload | null> {
  if (!token) return null;
  try {
    const { payload } = await jwtVerify(token, key(), { algorithms: ["HS256"] });
    if (typeof payload.uid !== "string" || typeof payload.role !== "string") return null;
    return { uid: payload.uid, role: payload.role as Role, ver: Number(payload.ver ?? 0), mfa: payload.mfa === true };
  } catch {
    return null;
  }
}

/**
 * Tujuan setelah login (?next=) hanya boleh berupa path di situs ini.
 * Menolak URL absolut, "//host", "/\\host" (browser menganggapnya "//host"), skema javascript:, dan karakter kontrol.
 */
export function safeNextPath(n: string | null | undefined): string | null {
  if (!n || n.length > 2000) return null;
  if (!n.startsWith("/") || n.startsWith("//")) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(n)) return null;
  try {
    const u = new URL(n, "http://internal.invalid");
    if (u.origin !== "http://internal.invalid") return null;
  } catch {
    return null;
  }
  return n;
}

/** Area UI per role. ADMIN boleh membuka semua area staf. */
export const ROLE_HOME: Record<Role, string> = {
  USER: "/user",
  ADMIN: "/admin",
  FINANCE: "/finance",
  INSTRUCTOR: "/instructor",
  REPORT: "/report",
  OPS142: "/ops",
};

export const AREA_ROLES: Record<string, Role[]> = {
  "/user": ["USER"],
  "/admin": ["ADMIN"],
  "/finance": ["FINANCE", "ADMIN"],
  "/instructor": ["INSTRUCTOR", "ADMIN"],
  "/report": ["REPORT", "FINANCE", "ADMIN"],
  "/ops": ["OPS142", "ADMIN"],
};
