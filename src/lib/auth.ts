import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import type { Role } from "@/generated/prisma/enums";
import { prisma } from "./prisma";
import { SESSION_COOKIE, SESSION_TTL_SECONDS, signSession, verifySession, ROLE_HOME } from "./session";
import { env } from "./env";

export type CurrentUser = {
  id: string;
  username: string;
  email: string;
  role: Role;
  emailVerified: boolean;
  fullName: string;
};

/**
 * Data Access Layer: satu-satunya cara membaca user yang login.
 * Token diverifikasi lalu dicocokkan dengan DB (user aktif & sessionVersion sama),
 * jadi sesi bisa dicabut kapan saja.
 */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const s = await verifySession(token);
  if (!s) return null;
  const u = await prisma.user.findUnique({
    where: { id: s.uid },
    select: { id: true, username: true, email: true, role: true, isActive: true, sessionVersion: true, emailVerifiedAt: true, profile: { select: { fullName: true } } },
  });
  if (!u || !u.isActive || u.sessionVersion !== s.ver) return null;
  return {
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role,
    emailVerified: Boolean(u.emailVerifiedAt),
    fullName: u.profile?.fullName ?? u.username,
  };
});

export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) {
    // Cookie masih ada tapi sesi sudah dicabut (akun dinonaktifkan / password diganti): minta proxy menghapusnya,
    // kalau tidak /login akan mengembalikan pengguna ke sini terus-menerus (loop pengalihan).
    const hadCookie = Boolean((await cookies()).get(SESSION_COOKIE)?.value);
    redirect(hadCookie ? "/login?expired=1" : "/login");
  }
  if (!u.emailVerified) redirect("/verify-email");
  return u;
}

export async function requireRole(...roles: Role[]): Promise<CurrentUser> {
  const u = await requireUser();
  if (!roles.includes(u.role)) redirect(ROLE_HOME[u.role]);
  return u;
}

/** Versi untuk server action / route handler: lempar error, bukan redirect. */
export class AuthError extends Error {}
export async function assertRole(...roles: Role[]): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u || !u.emailVerified) throw new AuthError("Silakan login terlebih dahulu");
  if (roles.length && !roles.includes(u.role)) throw new AuthError("Anda tidak punya akses untuk aksi ini");
  return u;
}

export async function startSession(user: { id: string; role: Role; sessionVersion: number; emailVerifiedAt: Date | null }) {
  const token = await signSession({ uid: user.id, role: user.role, ver: user.sessionVersion, ev: Boolean(user.emailVerifiedAt) });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    secure: env.isProd,
    sameSite: "lax",
    path: "/",
    maxAge: SESSION_TTL_SECONDS,
  });
}

export async function endSession() {
  (await cookies()).delete(SESSION_COOKIE);
}
