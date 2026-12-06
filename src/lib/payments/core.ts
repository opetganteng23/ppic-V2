import "server-only";
import { prisma } from "../prisma";
import { audit } from "../audit";
import { notify, notifyRole } from "../notify";
import { holdSeats, SlotConflictError } from "../reservations";
import { createPaymentRow, seatsNeeded } from "../bookings";
import { addDaysKey, fmtIdr, todayWib, wibDateKey, wibToDate } from "../time";
import type { PaymentMethod } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Inti pencatatan pembayaran — satu-satunya tempat status booking berubah karena
 * pembayaran online. Tidak bergantung provider: DOKU, Mandiri VA, sinkronisasi status,
 * dan rekonsiliasi semuanya masuk lewat applyGatewayPayment.
 */

export type Tx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

/** Setelah pembayaran sah: konfirmasi booking; untuk DP buat tagihan pelunasan. */
export async function markBookingPaid(tx: Tx, bookingId: string, kind: "FULL" | "DEPOSIT" | "BALANCE") {
  if (kind === "BALANCE") return;
  const b = await tx.booking.findUniqueOrThrow({ where: { id: bookingId } });
  await tx.booking.updateMany({
    where: { id: bookingId, status: { in: ["WAIT_PAYMENT", "PAYMENT_VALIDATION"] } },
    data: { status: "CONFIRMED", confirmedAt: new Date(), holdExpiresAt: null },
  });
  if (kind === "DEPOSIT") {
    const paid = await tx.payment.aggregate({ where: { bookingId, status: "PAID" }, _sum: { amount: true } });
    const open = await tx.payment.count({ where: { bookingId, kind: "BALANCE", status: { in: ["UNPAID", "PENDING_VALIDATION"] } } });
    const remaining = (b.priceAmount ?? 0) - (paid._sum.amount ?? 0);
    if (remaining > 0 && open === 0) {
      // Pelunasan jatuh tempo H-7 sebelum sesi (atau besok bila sesi sudah dekat).
      const dueKey = addDaysKey(wibDateKey(b.startAt), -7);
      const due = dueKey > todayWib() ? wibToDate(dueKey, "23:59") : new Date(Date.now() + 86_400_000);
      await createPaymentRow(tx, bookingId, remaining, due, "BALANCE");
    }
  }
}

export type GatewayResult = "paid" | "already-paid" | "amount-mismatch" | "unknown-invoice" | "late-refund" | "closed-refund";

export type GatewayPayment = {
  method: PaymentMethod;
  /** Salah satu dari invoiceNumber / vaNumber / paymentId wajib ada. */
  invoiceNumber?: string;
  vaNumber?: string;
  paymentId?: string;
  externalRef: string | null;
  /** Nominal yang benar-benar dibayar; null = provider tidak mengirim nominal. */
  amount: number | null;
  paidAt?: Date;
  /** callback | status-sync | reconciliation | sandbox */
  source: string;
  actor?: { id: string; role: import("@/generated/prisma/enums").Role } | null;
};

/**
 * Catat pembayaran sukses dari provider. Idempotent dan aman dipanggil bersamaan:
 * status Payment diubah dengan updateMany bersyarat, jadi hanya satu pemanggil yang menang.
 * - Nominal beda → ditolak (tidak mengubah apa pun), finance diberi tahu.
 * - Booking sudah EXPIRED (bayar terlambat) → coba pegang slot lagi; bila sudah diambil
 *   orang lain, pembayaran tetap dicatat dan refund 100% diajukan otomatis.
 * - Booking sudah dibatalkan/ditolak → pembayaran dicatat, refund 100% diajukan.
 */
export async function applyGatewayPayment(g: GatewayPayment): Promise<{ result: GatewayResult; paymentId?: string }> {
  const where = g.paymentId ? { id: g.paymentId } : g.invoiceNumber ? { invoiceNumber: g.invoiceNumber } : g.vaNumber ? { vaNumber: g.vaNumber } : null;
  if (!where) return { result: "unknown-invoice" };
  const p = await prisma.payment.findUnique({ where, include: { booking: { include: { simulator: { include: { unit: true } } } } } });
  if (!p) return { result: "unknown-invoice" };
  if (p.status === "PAID" || p.status === "REFUNDED") return { result: "already-paid", paymentId: p.id };
  if (g.amount != null && g.amount !== p.amount) {
    await audit({ actor: g.actor, action: "PAYMENT_AMOUNT_MISMATCH", targetType: "Payment", targetId: p.id, metadata: { expected: p.amount, got: g.amount, method: g.method, source: g.source } });
    await notifyRole(["FINANCE"], { kind: "payment", link: "/finance/reconciliation", title: "Nominal pembayaran tidak cocok", body: `${p.booking.code} ${p.invoiceNumber}: tagihan ${fmtIdr(p.amount)}, dibayar ${fmtIdr(g.amount)}` });
    return { result: "amount-mismatch", paymentId: p.id };
  }
  const paidAt = g.paidAt ?? new Date();
  const paidData = { status: "PAID" as const, method: g.method, externalRef: g.externalRef ?? p.externalRef, paidAt, validatedAt: new Date() };
  const closed = p.booking.status === "CANCELLED" || p.booking.status === "REJECTED";
  let late = false;

  const claim = async (tx: Tx) => {
    const n = await tx.payment.updateMany({ where: { id: p.id, status: { notIn: ["PAID", "REFUNDED"] } }, data: paidData });
    return n.count === 1;
  };

  try {
    const won = await prisma.$transaction(async (tx) => {
      if (!(await claim(tx))) return false;
      if (closed) {
        await tx.refund.create({ data: { paymentId: p.id, amount: p.amount, policyPercent: 100, reason: "Pembayaran diterima setelah booking dibatalkan/ditolak" } });
        return true;
      }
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
      return true;
    });
    if (!won) return { result: "already-paid", paymentId: p.id };
  } catch (e) {
    if (!(e instanceof SlotConflictError)) throw e;
    // Slot sudah diambil orang lain: simpan pembayaran, ajukan refund penuh.
    const won = await prisma.$transaction(async (tx) => {
      if (!(await claim(tx))) return false;
      await tx.refund.create({ data: { paymentId: p.id, amount: p.amount, policyPercent: 100, reason: "Pembayaran diterima setelah slot kedaluwarsa dan sudah terisi" } });
      return true;
    });
    if (!won) return { result: "already-paid", paymentId: p.id };
    await audit({ actor: g.actor, action: "PAYMENT_GATEWAY_PAID", targetType: "Payment", targetId: p.id, metadata: { externalRef: g.externalRef, method: g.method, source: g.source, late: true, refund: true } });
    await notifyRole(["FINANCE"], { kind: "refund", link: "/finance/refunds", title: "Refund otomatis diperlukan", body: `${p.booking.code}: dibayar terlambat, slot sudah terisi` });
    await notify({ userId: p.booking.userId, kind: "payment", link: `/user/bookings/${p.bookingId}`, title: `Pembayaran ${p.booking.code} terlambat`, body: "Slot sudah terisi orang lain. Dana Anda akan dikembalikan penuh oleh tim finance." });
    return { result: "late-refund", paymentId: p.id };
  }

  await audit({ actor: g.actor, action: "PAYMENT_GATEWAY_PAID", targetType: "Payment", targetId: p.id, metadata: { externalRef: g.externalRef, method: g.method, source: g.source, late, closed } });
  if (closed) {
    await notifyRole(["FINANCE"], { kind: "refund", link: "/finance/refunds", title: "Refund otomatis diperlukan", body: `${p.booking.code}: dibayar setelah booking dibatalkan/ditolak` });
    await notify({ userId: p.booking.userId, kind: "payment", link: `/user/bookings/${p.bookingId}`, title: `Pembayaran ${p.booking.code} diterima`, body: "Booking ini sudah tidak aktif, jadi dana Anda akan dikembalikan penuh oleh tim finance." });
    return { result: "closed-refund", paymentId: p.id };
  }
  await notify({
    userId: p.booking.userId,
    kind: "payment",
    link: `/user/bookings/${p.bookingId}`,
    title: `Pembayaran ${p.booking.code} berhasil`,
    body: p.kind === "BALANCE" ? "Pelunasan diterima. Terima kasih." : "Booking Anda sudah terkonfirmasi.",
  });
  return { result: "paid", paymentId: p.id };
}

/**
 * Log callback + kunci idempotensi. Mengembalikan respons tersimpan bila eventKey
 * sudah pernah diproses (notifikasi ulang dari bank dibalas identik).
 */
export async function findProcessedCallback(provider: string, eventKey: string) {
  return prisma.paymentCallback.findUnique({ where: { provider_eventKey: { provider, eventKey } } });
}

export async function recordCallback(data: {
  provider: string;
  eventKey: string;
  paymentId?: string | null;
  invoiceNumber?: string | null;
  vaNumber?: string | null;
  amount?: number | null;
  signatureValid: boolean;
  result: string;
  httpStatus: number;
  responseBody?: unknown;
  requestBody?: unknown;
  ip?: string | null;
}) {
  const json = (v: unknown) => (v === undefined ? undefined : (JSON.parse(JSON.stringify(v)) as Prisma.InputJsonValue));
  try {
    await prisma.paymentCallback.create({
      data: { ...data, responseBody: json(data.responseBody), requestBody: json(data.requestBody) },
    });
  } catch (e) {
    // Balapan dua notifikasi identik: yang kedua cukup diabaikan (yang pertama sudah tercatat).
    if ((e as { code?: string }).code !== "P2002") throw e;
  }
}
