import "server-only";
import { prisma } from "./prisma";
import type { CurrentUser } from "./auth";

/** Manajer/PIC perusahaan tsb, atau salah satu role staf yang diizinkan. */
export async function canSeeCompany(me: CurrentUser, companyId: string, staffRoles: string[]) {
  if (staffRoles.includes(me.role)) return true;
  if (me.role !== "USER") return false;
  const u = await prisma.user.findUnique({ where: { id: me.id }, select: { companyId: true, companyRole: true } });
  return u?.companyId === companyId && u.companyRole === "MANAGER";
}
