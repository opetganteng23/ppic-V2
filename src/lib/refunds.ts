import "server-only";
import { prisma } from "./prisma";
import { dayDiff, todayWib, wibDateKey } from "./time";
import type { CurrentUser } from "./auth";
import { audit } from "./audit";
import { notify } from "./notify";
import { getBusinessSettings, refundPercentFor } from "./settings";

/** Persentase refund pembatalan sesuai Pengaturan admin (/admin/settings). */
export async function refundPercent(sessionStart: Date, cancelledByStaff: boolean, today = todayWib()) {
  return refundPercentFor(await getBusinessSettings(), dayDiff(today, wibDateKey(sessionStart)), cancelledByStaff);
}

/** Buat permintaan refund untuk semua pembayaran PAID milik booking yang dibatalkan. */
export async function requestRefunds(bookingId: string, cancelledByStaff: boolean) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { payments: { where: { status: "PAID" } } } });
  const pct = await refundPercent(b.startAt, cancelledByStaff);
  for (const p of b.payments) {
    const exists = await prisma.refund.findFirst({ where: { paymentId: p.id } });
    if (exists) continue;
    await prisma.refund.create({ data: { paymentId: p.id, amount: Math.round((p.amount * pct) / 100), policyPercent: pct, reason: b.cancelReason, status: pct === 0 ? "REJECTED" : "REQUESTED" } });
  }
  return pct;
}

export async function processRefund(actor: CurrentUser, refundId: string, action: "APPROVED" | "PAID" | "REJECTED") {
  const r = await prisma.refund.findUniqueOrThrow({ where: { id: refundId }, include: { payment: { include: { booking: true } } } });
  const allowed: Record<string, string[]> = { REQUESTED: ["APPROVED", "REJECTED"], APPROVED: ["PAID", "REJECTED"] };
  if (!allowed[r.status]?.includes(action)) throw new Error("Transisi status refund tidak valid");
  await prisma.$transaction(async (tx) => {
    await tx.refund.update({ where: { id: r.id }, data: { status: action, processedById: actor.id, processedAt: new Date() } });
    if (action === "PAID" && r.amount >= r.payment.amount) await tx.payment.update({ where: { id: r.paymentId }, data: { status: "REFUNDED" } });
  });
  await audit({ actor, action: `REFUND_${action}`, targetType: "Refund", targetId: r.id });
  if (action !== "APPROVED")
    await notify({
      userId: r.payment.booking.userId,
      kind: "refund",
      link: `/user/bookings/${r.payment.bookingId}`,
      title: action === "PAID" ? `Refund ${r.payment.booking.code} sudah ditransfer` : `Refund ${r.payment.booking.code} tidak dapat diproses`,
      body: action === "PAID" ? `Dana dikembalikan sebesar Rp${r.amount.toLocaleString("id-ID")}.` : "Silakan hubungi tim finance untuk informasi lebih lanjut.",
    });
}
