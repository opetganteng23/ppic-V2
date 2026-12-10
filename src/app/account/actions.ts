"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { prisma } from "@/lib/prisma";
import { assertRole, endSession, startSession } from "@/lib/auth";
import { hashPassword, passwordSchema, verifyPassword } from "@/lib/password";
import { fail, formObject, success, zodFail, type ActionState } from "@/lib/form";
import { audit } from "@/lib/audit";
import { rateLimit, tooMany } from "@/lib/rate-limit";

const schema = z
  .object({ current: z.string().min(1), password: passwordSchema, confirm: z.string() })
  .refine((d) => d.password === d.confirm, { path: ["confirm"], message: "Konfirmasi password tidak sama" });

export async function changePasswordAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole();
  const rl = await rateLimit(`chpw:${me.id}`, 5, 900);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const parsed = schema.safeParse(formObject(fd));
  if (!parsed.success) return zodFail(parsed.error);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: me.id } });
  if (!(await verifyPassword(parsed.data.current, u.passwordHash))) return fail("Password lama salah", { current: ["Salah"] });
  const updated = await prisma.user.update({ where: { id: me.id }, data: { passwordHash: await hashPassword(parsed.data.password), sessionVersion: { increment: 1 } } });
  await audit({ actor: me, action: "PASSWORD_CHANGED", targetType: "User", targetId: me.id });
  await startSession(updated, true); // sesi ini sudah lolos OTP; perangkat lain otomatis keluar
  return success("Password diganti. Sesi di perangkat lain sudah dikeluarkan.");
}

export async function logoutEverywhereAction() {
  const me = await assertRole();
  await prisma.user.update({ where: { id: me.id }, data: { sessionVersion: { increment: 1 } } });
  await endSession();
  redirect("/");
}

export async function markAllReadAction() {
  const me = await assertRole();
  await prisma.notification.updateMany({ where: { userId: me.id, readAt: null }, data: { readAt: new Date() } });
  revalidatePath("/account/notifications");
}
