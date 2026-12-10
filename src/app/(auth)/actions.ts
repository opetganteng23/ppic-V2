"use server";

import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { burnPasswordCheck, hashPassword, passwordSchema, verifyPassword } from "@/lib/password";
import { endSession, getPendingUser, startSession } from "@/lib/auth";
import { rateLimit, tooMany } from "@/lib/rate-limit";
import { clientInfo } from "@/lib/request";
import { consumeOtp, issueOtp } from "@/lib/otp";
import { audit } from "@/lib/audit";
import { AREA_ROLES, ROLE_HOME, safeNextPath } from "@/lib/session";
import { findDuplicateCompany, tidyCompanyName } from "@/lib/company-name";
import { fail, formObject, success, zodFail, type ActionState } from "@/lib/form";


/** Tujuan sebelum login hanya diikuti bila peran akun ini boleh membukanya; selain itu ke beranda perannya. */
function nextFor(role: keyof typeof ROLE_HOME, next: string | undefined) {
  const n = safeNextPath(next);
  if (!n) return null;
  const path = new URL(n, "http://x").pathname;
  const area = Object.keys(AREA_ROLES).find((a) => path === a || path.startsWith(a + "/"));
  return area && !AREA_ROLES[area].includes(role) ? null : n;
}

const registerSchema = z
  .object({
    registrationType: z.enum(["PERSONAL", "COMPANY"]),
    fullName: z.string().trim().min(3, "Nama minimal 3 karakter").max(100),
    companyName: z.string().trim().max(150).optional(),
    companyKind: z.enum(["AIRLINE", "ATO", "OTHER"]).optional(),
    picTitle: z.string().trim().max(80).optional(),
    username: z.string().trim().toLowerCase().regex(/^[a-z0-9._]{4,30}$/, "4–30 karakter: huruf kecil, angka, titik, garis bawah"),
    email: z.email("Email tidak valid").trim().toLowerCase(),
    phone: z.string().trim().max(30).optional(),
    password: passwordSchema,
    confirm: z.string(),
  })
  .refine((d) => d.password === d.confirm, { path: ["confirm"], message: "Konfirmasi password tidak sama" })
  .refine((d) => d.registrationType !== "COMPANY" || (d.companyName && d.companyName.length >= 2), { path: ["companyName"], message: "Nama perusahaan wajib diisi" });

export async function registerAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const { ip } = await clientInfo();
  const rl = await rateLimit(`register:${ip}`, 5, 3600);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const parsed = registerSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const d = parsed.data;
  const exists = await prisma.user.findFirst({ where: { OR: [{ username: d.username }, { email: d.email }] }, select: { username: true, email: true } });
  if (exists) {
    return fail("Akun sudah terdaftar", exists.username === d.username ? { username: ["Username sudah dipakai"] } : { email: ["Email sudah terdaftar"] });
  }
  // Jalur perusahaan: pendaftar menjadi PIC/manajer perusahaan baru (status DRAFT, lengkapi dokumen lalu ajukan verifikasi).
  let companyId: string | null = null;
  if (d.registrationType === "COMPANY") {
    const taken = findDuplicateCompany(d.companyName!, await prisma.company.findMany({ select: { id: true, name: true } }));
    if (taken) return fail("Perusahaan ini sudah terdaftar. Minta PIC perusahaan Anda atau admin PPI Curug menambahkan akun Anda sebagai anggota.", { companyName: ["Sudah terdaftar"] });
    companyId = (await prisma.company.create({ data: { name: tidyCompanyName(d.companyName!), kind: d.companyKind ?? "OTHER", status: "DRAFT", picName: d.fullName, picTitle: d.picTitle || null, picPhone: d.phone || null, billingEmail: d.email } })).id;
  }
  const user = await prisma.user.create({
    data: {
      username: d.username,
      email: d.email,
      passwordHash: await hashPassword(d.password),
      companyId,
      companyRole: companyId ? "MANAGER" : null,
      profile: { create: { fullName: d.fullName, registrationType: d.registrationType, companyName: d.companyName || null, phone: d.phone || null } },
    },
  });
  await audit({ actor: { id: user.id, role: user.role }, action: "USER_REGISTERED", targetType: "User", targetId: user.id, metadata: companyId ? { companyId, companyName: d.companyName } : undefined });
  await startSession(user);
  await issueOtp(user, "EMAIL_VERIFY");
  redirect("/verify-email");
}

const loginSchema = z.object({ identifier: z.string().trim().toLowerCase().min(1, "Wajib diisi"), password: z.string().min(1, "Wajib diisi"), next: z.string().optional() });

export async function loginAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = loginSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const { identifier, password, next } = parsed.data;
  const { ip, userAgent } = await clientInfo();
  // Batas per IP dan per akun (mencegah brute force & credential stuffing).
  const [byIp, byId] = await Promise.all([rateLimit(`login:ip:${ip}`, 20, 900), rateLimit(`login:id:${identifier}`, 8, 900)]);
  if (!byIp.ok || !byId.ok) return fail(tooMany(Math.max(byIp.retryAfter, byId.retryAfter)));

  const user = await prisma.user.findFirst({ where: { OR: [{ username: identifier }, { email: identifier }] } });
  if (!user) {
    await burnPasswordCheck(password);
    return fail("Username/email atau password salah");
  }
  if (!(await verifyPassword(password, user.passwordHash))) {
    await audit({ actor: { id: user.id, role: user.role }, action: "LOGIN_FAILED", targetType: "User", targetId: user.id });
    return fail("Username/email atau password salah");
  }
  if (!user.isActive) return fail("Akun dinonaktifkan. Hubungi admin.");
  // Password benar baru langkah pertama: SETIAP login (semua peran, termasuk admin) wajib kode OTP email.
  // Sesi ini belum lolos OTP sampai kode dimasukkan di /verify-email.
  await audit({ actor: { id: user.id, role: user.role }, action: "LOGIN_OTP_SENT", targetType: "User", targetId: user.id, metadata: { userAgent } });
  await startSession(user, false);
  await issueOtp(user, "EMAIL_VERIFY");
  const dest = nextFor(user.role, next);
  redirect(dest ? `/verify-email?next=${encodeURIComponent(dest)}` : "/verify-email");
}

export async function logoutAction() {
  await endSession();
  redirect("/");
}

export async function resendOtpAction(): Promise<ActionState> {
  const me = await getPendingUser();
  if (!me) redirect("/login");
  const rl = await rateLimit(`otp:send:${me.id}`, 3, 900);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  await issueOtp(me, "EMAIL_VERIFY");
  return success("Kode baru sudah dikirim ke email Anda.");
}

/** Langkah kedua register & login: kode OTP email. Hanya di sini sesi ditandai lolos OTP. */
export async function verifyEmailAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await getPendingUser();
  if (!me) redirect("/login");
  const code = String(fd.get("code") ?? "").trim();
  if (!/^\d{6}$/.test(code)) return fail("Kode terdiri dari 6 angka");
  const rl = await rateLimit(`otp:verify:${me.id}`, 10, 900);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const r = await consumeOtp(me.id, "EMAIL_VERIFY", code);
  if (r === "invalid") return fail("Kode salah");
  if (r === "expired") return fail("Kode kedaluwarsa. Minta kode baru.");
  if (r === "locked") return fail("Terlalu banyak percobaan. Minta kode baru.");
  const { ip, userAgent } = await clientInfo();
  const current = await prisma.user.findUniqueOrThrow({ where: { id: me.id }, select: { emailVerifiedAt: true } });
  const user = await prisma.user.update({ where: { id: me.id }, data: { emailVerifiedAt: current.emailVerifiedAt ?? new Date(), lastLoginAt: new Date(), lastLoginIp: ip } });
  await audit({ actor: { id: user.id, role: user.role }, action: "LOGIN", targetType: "User", targetId: user.id, metadata: { userAgent, otp: true } });
  await startSession(user, true);
  redirect(nextFor(user.role, String(fd.get("next") ?? "") || undefined) ?? ROLE_HOME[user.role]);
}

export async function forgotPasswordAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const email = String(fd.get("email") ?? "").trim().toLowerCase();
  const { ip } = await clientInfo();
  const rl = await rateLimit(`pwreset:${ip}`, 5, 900);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const user = await prisma.user.findUnique({ where: { email } });
  const rl2 = await rateLimit(`pwreset:email:${email}`, 3, 900);
  if (user && user.isActive && rl2.ok) await issueOtp(user, "PASSWORD_RESET");
  // Jawaban selalu sama agar email terdaftar tidak bisa ditebak.
  redirect(`/reset-password?email=${encodeURIComponent(email)}`);
}

const resetSchema = z
  .object({ email: z.email().trim().toLowerCase(), code: z.string().regex(/^\d{6}$/, "Kode 6 angka"), password: passwordSchema, confirm: z.string() })
  .refine((d) => d.password === d.confirm, { path: ["confirm"], message: "Konfirmasi password tidak sama" });

export async function resetPasswordAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const parsed = resetSchema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const { email, code, password } = parsed.data;
  const rl = await rateLimit(`pwreset:verify:${email}`, 10, 900);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) return fail("Kode salah atau kedaluwarsa");
  const r = await consumeOtp(user.id, "PASSWORD_RESET", code);
  if (r !== "ok") return fail(r === "locked" ? "Terlalu banyak percobaan. Minta kode baru." : "Kode salah atau kedaluwarsa");
  await prisma.user.update({
    where: { id: user.id },
    // Naikkan sessionVersion: semua sesi lama otomatis tidak berlaku.
    data: { passwordHash: await hashPassword(password), sessionVersion: { increment: 1 }, emailVerifiedAt: user.emailVerifiedAt ?? new Date() },
  });
  await audit({ actor: { id: user.id, role: user.role }, action: "PASSWORD_RESET", targetType: "User", targetId: user.id });
  redirect("/login?reset=1");
}
