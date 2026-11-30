import "server-only";
import { prisma } from "../prisma";
import { audit } from "../audit";
import { notify, notifyRole } from "../notify";
import { env } from "../env";
import { RULES } from "../config";
import type { CurrentUser } from "../auth";
import { holdSeats, SlotConflictError } from "../reservations";
import { createPaymentRow, seatsNeeded } from "../bookings";
import { storeUpload } from "../upload";
import { createCheckout } from "./doku";
import { addDaysKey, wibDateKey, wibToDate, todayWib } from "../time";

export class PaymentError extends Error {}

/** Bayar lewat DOKU: buat checkout dan kembalikan URL pembayaran. */
export async function startDokuCheckout(actor: CurrentUser, paymentId: string) {
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { booking: true } });
  if (p.booking.userId !== actor.id) throw new PaymentError("Tidak diizinkan");
  if (p.status !== "UNPAID" || p.expiresAt < new Date()) throw new PaymentError("Tagihan tidak bisa dibayar (sudah dibayar atau kedaluwarsa)");
  if (!env.dokuEnabled) throw new PaymentError("Pembayaran online belum diaktifkan. Gunakan transfer manual.");
  if (p.paymentUrl && p.method === "DOKU") return p.paymentUrl;
  const { url } = await createCheckout({
    invoiceNumber: p.invoiceNumber,
    amount: p.amount,
    dueMinutes: (p.expiresAt.getTime() - Date.now()) / 60_000,
    customer: { name: actor.fullName, email: actor.email },
    callbackUrl: `${env.appUrl}/user/bookings/${p.bookingId}`,
  });
  await prisma.payment.update({ where: { id: p.id }, data: { method: "DOKU", paymentUrl: url } });
  await audit({ actor, action: "PAYMENT_DOKU_STARTED", targetType: "Payment", targetId: p.id, metadata: { amount: p.amount } });
  return url;
}

/** Upload bukti transfer/QRIS → menunggu validasi finance. Slot tidak lagi kedaluwarsa. */
export async function submitProof(actor: CurrentUser, paymentId: string, file: File, method: "TRANSFER" | "QRIS") {
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { booking: true } });
  if (p.booking.userId !== actor.id) throw new PaymentError("Tidak diizinkan");
  if (p.status !== "UNPAID") throw new PaymentError("Tagihan ini sudah diproses");
  if (p.expiresAt < new Date()) throw new PaymentError("Batas waktu pembayaran sudah lewat");
  const stored = await storeUpload(file, `payments/${p.bookingId}`);
  await prisma.$transaction(async (tx) => {
    const n = await tx.payment.updateMany({ where: { id: p.id, status: "UNPAID" }, data: { status: "PENDING_VALIDATION", method, proofKey: stored.storageKey, paidAt: new Date() } });
    if (!n.count) throw new PaymentError("Tagihan ini sudah diproses");
    if (p.kind !== "BALANCE") {
      await tx.booking.updateMany({ where: { id: p.bookingId, status: "WAIT_PAYMENT" }, data: { status: "PAYMENT_VALIDATION", holdExpiresAt: null } });
    }
  });
  await audit({ actor, action: "PAYMENT_PROOF_SUBMITTED", targetType: "Payment", targetId: p.id });
  await notifyRole(["FINANCE"], { kind: "payment", link: "/finance/payments", title: "Bukti pembayaran baru", body: `${p.booking.code} — ${p.invoiceNumber}` });
}

/** Finance menyetujui / menolak bukti bayar. */
export async function validatePayment(actor: CurrentUser, paymentId: string, approve: boolean, note?: string) {
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { booking: true } });
  if (p.status !== "PENDING_VALIDATION") throw new PaymentError("Pembayaran tidak menunggu validasi");
  if (approve) {
    await prisma.$transaction(async (tx) => {
      await tx.payment.update({ where: { id: p.id }, data: { status: "PAID", validatedById: actor.id, validatedAt: new Date() } });
      await markBookingPaid(tx, p.bookingId, p.kind);
    });
  } else {
    await prisma.$transaction(async (tx) => {
      await tx.payment.update({ where: { id: p.id }, data: { status: "REJECTED", validatedById: actor.id, validatedAt: new Date(), rejectNote: note } });
      if (p.kind !== "BALANCE") {
        const expiresAt = new Date(Date.now() + RULES.paymentHoldHours * 3_600_000);
        await tx.booking.update({ where: { id: p.bookingId }, data: { status: "WAIT_PAYMENT", holdExpiresAt: expiresAt } });
        await createPaymentRow(tx, p.bookingId, p.amount, expiresAt, p.kind);
      } else {
        await createPaymentRow(tx, p.bookingId, p.amount, p.expiresAt > new Date() ? p.expiresAt : new Date(Date.now() + 86_400_000), "BALANCE");
      }
    });
  }
  await audit({ actor, action: approve ? "PAYMENT_APPROVED" : "PAYMENT_REJECTED", targetType: "Payment", targetId: p.id, message: note });
  await notify({
    userId: p.booking.userId,
    kind: "payment",
    link: `/user/bookings/${p.bookingId}`,
    title: approve ? `Pembayaran ${p.booking.code} diterima` : `Bukti pembayaran ${p.booking.code} ditolak`,
    body: approve ? "Terima kasih. Booking Anda sudah terkonfirmasi." : `Alasan: ${note ?? "-"}\nSilakan unggah ulang bukti pembayaran dalam ${RULES.paymentHoldHours} jam.`,
  });
}

type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Setelah pembayaran sah: konfirmasi booking; untuk DP buat tagihan pelunasan. */
async function markBookingPaid(tx: Tx, bookingId: string, kind: "FULL" | "DEPOSIT" | "BALANCE") {
  if (kind === "BALANCE") return;
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  await tx.booking.updateMany({
    where: { id: bookingId, status: { in: ["WAIT_PAYMENT", "PAYMENT_VALIDATION"] } },
    data: { status: "CONFIRMED", confirmedAt: new Date(), holdExpiresAt: null },
  });
  if (kind === "DEPOSIT") {
    const paid = await tx.payment.aggregate({ where: { bookingId, status: "PAID" }, _sum: { amount: true } });
    const remaining = (b.priceAmount ?? 0) - (paid._sum.amount ?? 0);
    if (remaining > 0) {
      // Pelunasan jatuh tempo H-7 sebelum sesi (atau besok bila sesi sudah dekat).
      const dueKey = addDaysKey(wibDateKey(b.startAt), -7);
      const due = dueKey > todayWib() ? wibToDate(dueKey, "23:59") : new Date(Date.now() + 86_400_000);
      await createPaymentRow(tx, bookingId, remaining, due, "BALANCE");
    }
  }
}

/**
 * Notifikasi sukses dari gateway (idempotent). Bila booking sudah EXPIRED karena
 * pembayaran terlambat, coba pegang slot lagi; kalau sudah diambil orang, tandai untuk refund.
 */
export async function handleGatewaySuccess(invoiceNumber: string, externalRef: string | null, amount: number | null) {
  const p = await prisma.payment.findUnique({ where: { invoiceNumber }, include: { booking: { include: { simulator: { include: { unit: true } } } } } });
  if (!p) return "unknown-invoice";
  if (p.status === "PAID") return "already-paid";
  if (amount != null && amount !== p.amount) {
    await audit({ action: "PAYMENT_AMOUNT_MISMATCH", targetType: "Payment", targetId: p.id, metadata: { expected: p.amount, got: amount } });
    return "amount-mismatch";
  }
  let late = false;
  try {
    await prisma.$transaction(async (tx) => {
      await tx.payment.update({ where: { id: p.id }, data: { status: "PAID", method: "DOKU", externalRef, paidAt: new Date(), validatedAt: new Date() } });
      if (p.booking.status === "EXPIRED" && p.kind !== "BALANCE") {
        late = true;
        await holdSeats(tx, {
          simulatorId: p.booking.simulatorId,
          range: p.booking,
          seats: seatsNeeded(p.booking, p.booking.simulator.unit.seatCount),
          bookingId: p.bookingId,
        });
        await tx.booking.update({ where: { id: p.bookingId }, data: { status: "WAIT_PAYMENT" } });
      }
      await markBookingPaid(tx, p.bookingId, p.kind);
    });
  } catch (e) {
    if (!(e instanceof SlotConflictError)) throw e;
    // Slot sudah diambil orang lain: simpan pembayaran, ajukan refund penuh.
    await prisma.$transaction(async (tx) => {
      await tx.payment.update({ where: { id: p.id }, data: { status: "PAID", method: "DOKU", externalRef, paidAt: new Date() } });
      await tx.refund.create({ data: { paymentId: p.id, amount: p.amount, policyPercent: 100, reason: "Pembayaran diterima setelah slot kedaluwarsa dan sudah terisi" } });
    });
    await notifyRole(["FINANCE"], { kind: "refund", link: "/finance/refunds", title: "Refund otomatis diperlukan", body: `${p.booking.code}: dibayar terlambat, slot sudah terisi` });
    await notify({ userId: p.booking.userId, kind: "payment", link: `/user/bookings/${p.bookingId}`, title: `Pembayaran ${p.booking.code} terlambat`, body: "Slot sudah terisi orang lain. Dana Anda akan dikembalikan penuh oleh tim finance." });
    return "late-refund";
  }
  await audit({ action: "PAYMENT_GATEWAY_PAID", targetType: "Payment", targetId: p.id, metadata: { externalRef, late } });
  await notify({ userId: p.booking.userId, kind: "payment", link: `/user/bookings/${p.bookingId}`, title: `Pembayaran ${p.booking.code} berhasil`, body: "Booking Anda sudah terkonfirmasi." });
  return "paid";
}
