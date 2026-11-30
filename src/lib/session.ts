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
  ev: boolean; // email sudah terverifikasi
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
    return { uid: payload.uid, role: payload.role as Role, ver: Number(payload.ver ?? 0), ev: Boolean(payload.ev) };
  } catch {
    return null;
  }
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
