import "server-only";
import { prisma } from "./prisma";
import { isSuperAdmin } from "./log-gate";

export const SHIELDED_MESSAGE = "Akun super admin hanya bisa diubah oleh sesama super admin.";

/**
 * Email yang terdaftar di SUPERADMIN_EMAILS, apa pun peran akunnya saat ini. Dicek tanpa peran
 * supaya admin biasa tidak bisa mengubah akun itu atau memasang emailnya ke akun lain.
 */
export const isReservedEmail = (email: string) => isSuperAdmin({ role: "ADMIN", email });

/** true bila target adalah akun super admin dan pelaku bukan super admin. */
export async function isShielded(actor: { role: string; email: string }, targetId: string): Promise<boolean> {
  if (isSuperAdmin(actor)) return false;
  const target = await prisma.user.findUnique({ where: { id: targetId }, select: { email: true } });
  return Boolean(target && isReservedEmail(target.email));
}
