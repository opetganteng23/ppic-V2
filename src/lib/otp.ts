import "server-only";
import { createHmac, randomInt, timingSafeEqual } from "node:crypto";
import type { OtpPurpose } from "@/generated/prisma/enums";
import { prisma } from "./prisma";
import { env } from "./env";
import { layoutEmail, sendMail } from "./mailer";

const OTP_TTL_MIN = 10;
const MAX_ATTEMPTS = 5;

const hash = (userId: string, purpose: string, code: string) =>
  createHmac("sha256", env.otpSecret).update(`${userId}:${purpose}:${code}`).digest("hex");

export async function issueOtp(user: { id: string; email: string }, purpose: OtpPurpose) {
  const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
  await prisma.$transaction([
    prisma.otpCode.updateMany({ where: { userId: user.id, purpose, consumedAt: null }, data: { consumedAt: new Date() } }),
    prisma.otpCode.create({
      data: { userId: user.id, purpose, codeHash: hash(user.id, purpose, code), expiresAt: new Date(Date.now() + OTP_TTL_MIN * 60_000) },
    }),
  ]);
  const title = purpose === "EMAIL_VERIFY" ? "Kode verifikasi email" : "Kode reset password";
  const { html, text } = layoutEmail({
    title,
    lines: [`Kode Anda: ${code}`, `Berlaku ${OTP_TTL_MIN} menit. Jangan berikan kode ini kepada siapa pun.`],
  });
  await sendMail({ to: user.email, subject: `${title}: ${code}`, html, text });
}

/** Cek kode; menghitung percobaan dan menandai terpakai bila benar. */
export async function consumeOtp(userId: string, purpose: OtpPurpose, code: string): Promise<"ok" | "invalid" | "expired" | "locked"> {
  const otp = await prisma.otpCode.findFirst({ where: { userId, purpose, consumedAt: null }, orderBy: { createdAt: "desc" } });
  if (!otp) return "expired";
  if (otp.expiresAt < new Date()) return "expired";
  if (otp.attempts >= MAX_ATTEMPTS) return "locked";
  const a = Buffer.from(otp.codeHash, "hex");
  const b = Buffer.from(hash(userId, purpose, code.trim()), "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    await prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
    return otp.attempts + 1 >= MAX_ATTEMPTS ? "locked" : "invalid";
  }
  await prisma.otpCode.update({ where: { id: otp.id }, data: { consumedAt: new Date() } });
  return "ok";
}
