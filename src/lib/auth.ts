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
const readSession = cache(async () => {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  const s = await verifySession(token);
  if (!s) return null;
  const u = await prisma.user.findUnique({
    where: { id: s.uid },
    select: { id: true, username: true, email: true, role: true, isActive: true, sessionVersion: true, emailVerifiedAt: true, profile: { select: { fullName: true } } },
  });
  if (!u || !u.isActive || u.sessionVersion !== s.ver) return null;
  const user: CurrentUser = {
    id: u.id,
    username: u.username,
    email: u.email,
    role: u.role,
    // Email terverifikasi DAN sesi ini sudah lolos OTP. Tanpa keduanya akun dianggap belum login penuh.
    emailVerified: Boolean(u.emailVerifiedAt) && s.mfa,
    fullName: u.profile?.fullName ?? u.username,
  };
  return user;
});

/** User yang login penuh: password benar DAN kode OTP sesi ini sudah dimasukkan. Selain itu null. */
export const getCurrentUser = cache(async (): Promise<CurrentUser | null> => {
  const u = await readSession();
  return u?.emailVerified ? u : null;
});

/** User yang passwordnya sudah benar tapi belum memasukkan kode OTP. Hanya untuk halaman & aksi verifikasi OTP. */
export async function getPendingUser(): Promise<CurrentUser | null> {
  const u = await readSession();
  return u && !u.emailVerified ? u : null;
}

export async function requireUser(): Promise<CurrentUser> {
  const u = await getCurrentUser();
  if (!u) {
    if (await getPendingUser()) redirect("/verify-email");
    // Cookie masih ada tapi sesi sudah dicabut (akun dinonaktifkan / password diganti): minta proxy menghapusnya,
    // kalau tidak /login akan mengembalikan pengguna ke sini terus-menerus (loop pengalihan).
    const hadCookie = Boolean((await cookies()).get(SESSION_COOKIE)?.value);
    redirect(hadCookie ? "/login?expired=1" : "/login");
  }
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
  if (!u) throw new AuthError("Silakan login terlebih dahulu");
  if (roles.length && !roles.includes(u.role)) throw new AuthError("Anda tidak punya akses untuk aksi ini");
  return u;
}

/**
 * Pasang cookie sesi. `otpPassed` hanya boleh true setelah kode OTP email benar
 * (atau saat memperbarui sesi yang sudah lolos OTP, mis. ganti password).
 */
export async function startSession(user: { id: string; role: Role; sessionVersion: number }, otpPassed = false) {
  const token = await signSession({ uid: user.id, role: user.role, ver: user.sessionVersion, mfa: otpPassed });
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
