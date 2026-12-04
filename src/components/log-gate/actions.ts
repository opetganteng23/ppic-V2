"use server";

import { revalidatePath } from "next/cache";
import { assertRole, AuthError, type CurrentUser } from "@/lib/auth";
import { audit } from "@/lib/audit";
import { fail, type ActionState } from "@/lib/form";
import * as gate from "@/lib/log-gate";
import { layoutEmail, sendMail } from "@/lib/mailer";
import { rateLimit, tooMany } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";

async function assertSuperAdmin() {
  const me = await assertRole("ADMIN");
  if (!gate.isSuperAdmin(me)) throw new AuthError("Anda tidak punya akses untuk aksi ini");
  return me;
}

const done = () => {
  revalidatePath("/admin/hihu", "layout");
  return { ok: true } as ActionState;
};
const blockedMessage = `Akses data log diblokir selama ${gate.BLOCK_MINUTES} menit.`;

async function wrong(me: CurrentUser, tahap: string) {
  await gate.block(me.id);
  await audit({ actor: me, action: "LOG_UNLOCK_FAILED", metadata: { tahap, blokirMenit: gate.BLOCK_MINUTES } });
  revalidatePath("/admin/hihu", "layout");
  return fail(`${tahap} salah. ${blockedMessage}`);
}

export async function submitSecretAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertSuperAdmin();
  if (await gate.blockedUntil(me.id)) return fail(blockedMessage);
  if (!(await gate.hasStoredKeys()) && !gate.secretConfigured()) return fail("LOG_SECRET_KEY belum diatur di server (minimal 8 karakter).");
  const ok = await gate.secretMatches(me.id, String(fd.get("secret") ?? ""));
  await gate.rotateSlot(me.id);
  if (!ok) return wrong(me, "Secret key");
  await gate.startCaptcha(me.id);
  return done();
}

export async function submitCaptchaAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertSuperAdmin();
  if (await gate.blockedUntil(me.id)) return fail(blockedMessage);
  const state = await gate.readGate(me.id);
  if (state?.step !== "captcha") return fail("Sesi verifikasi habis. Mulai lagi dari secret key.");
  if (!gate.captchaMatches(state.data, String(fd.get("captcha") ?? ""))) return wrong(me, "Captcha");
  // Batasi pengiriman email; pengecualian IP QA tidak berlaku di sini.
  const send = await rateLimit(`loggate:send:${me.id}`, 3, 600, { noBypass: true });
  if (!send.ok) return fail(tooMany(send.retryAfter));
  const code = await gate.startOtp(me.id);
  const { html, text } = layoutEmail({ title: "Kode buka data log", lines: [`Kode Anda: ${code}`, "Berlaku 5 menit. Hanya boleh dicoba satu kali. Bila Anda tidak meminta kode ini, segera ganti password."] });
  await sendMail({ to: me.email, subject: `Kode buka data log: ${code}`, html, text });
  return done();
}

export async function submitOtpAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertSuperAdmin();
  if (await gate.blockedUntil(me.id)) return fail(blockedMessage);
  const state = await gate.readGate(me.id);
  if (state?.step !== "otp") return fail("Kode sudah habis masa berlakunya. Mulai lagi dari secret key.");
  if (!gate.otpMatches(me.id, state.data, String(fd.get("otp") ?? ""))) return wrong(me, "Kode OTP");
  await gate.openGate(me.id);
  await audit({ actor: me, action: "LOG_UNLOCKED" });
  return done();
}

export async function saveLogKeysAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertSuperAdmin();
  if (!(await gate.isUnlocked(me.id))) return fail("Sesi terbuka sudah habis. Verifikasi ulang.");
  const keys = Array.from({ length: gate.KEY_COUNT }, (_, i) => String(fd.get(`key${i + 1}`) ?? ""));
  if (keys.some((k) => k.length < 8)) return fail("Semua 16 kunci wajib diisi, minimal 8 karakter.");
  if (new Set(keys).size !== keys.length) return fail("Tidak boleh ada kunci yang sama.");
  await gate.saveKeys(keys);
  await audit({ actor: me, action: "LOG_KEYS_CHANGED" });
  revalidatePath("/admin/hihu", "layout");
  return { ok: true, message: "16 kunci tersimpan. Pastikan sudah Anda catat; kunci tidak bisa ditampilkan lagi." };
}

export async function unblockAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertSuperAdmin();
  if (!(await gate.isUnlocked(me.id))) return fail("Sesi terbuka sudah habis. Verifikasi ulang.");
  const key = String(fd.get("key") ?? "");
  // Blokir halaman log sendiri (loggate:) tidak bisa dibuka dari sini.
  if (!/^(login|register|otp|pwreset|chpw|chat):/.test(key)) return fail("Jenis blokir tidak dikenal.");
  const { count } = await prisma.rateLimit.deleteMany({ where: { key } });
  if (count) await audit({ actor: me, action: "RATE_LIMIT_UNBLOCKED", metadata: { key } });
  revalidatePath("/admin/hihu", "layout");
  return { ok: true, message: "Blokir dibuka." };
}

export async function lockLogsAction() {
  await assertSuperAdmin();
  await gate.clearGate();
  revalidatePath("/admin/hihu", "layout");
}
