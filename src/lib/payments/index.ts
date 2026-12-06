import "server-only";
import { prisma } from "../prisma";
import { audit } from "../audit";
import { notify, notifyRole } from "../notify";
import { env } from "../env";
import { RULES } from "../config";
import type { CurrentUser } from "../auth";
import { createPaymentRow } from "../bookings";
import { storeUpload } from "../upload";
import { PaymentError, type Charge } from "./types";
import { applyGatewayPayment, markBookingPaid } from "./core";
import { activeProvider, providerForMethod } from "./registry";

export { PaymentError, ProviderNotConfiguredError } from "./types";
export { applyGatewayPayment } from "./core";
export { activeProvider, providerForMethod, METHOD_LABEL } from "./registry";

/**
 * Mulai bayar online lewat provider aktif (PAYMENT_PROVIDER). DOKU → URL checkout,
 * Mandiri → nomor VA. Memanggil lagi untuk tagihan yang sama mengembalikan VA/URL yang sudah ada.
 */
export async function startOnlinePayment(actor: CurrentUser, paymentId: string): Promise<Charge> {
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { booking: true } });
  if (p.booking.userId !== actor.id) throw new PaymentError("Tidak diizinkan");
  if (p.status !== "UNPAID" || p.expiresAt < new Date()) throw new PaymentError("Tagihan tidak bisa dibayar (sudah dibayar atau kedaluwarsa)");
  const provider = activeProvider();
  if (!provider) throw new PaymentError("Pembayaran online belum diaktifkan. Gunakan transfer manual.");
  if (p.method === provider.method) {
    if (p.vaNumber) return { type: "va", vaNumber: p.vaNumber, bankName: "Bank Mandiri", expiresAt: p.expiresAt };
    if (p.paymentUrl) return { type: "redirect", url: p.paymentUrl };
  }
  const charge = await provider.createCharge({
    paymentId: p.id,
    invoiceNumber: p.invoiceNumber,
    amount: p.amount,
    expiresAt: p.expiresAt,
    customer: { name: actor.fullName, email: actor.email },
    returnUrl: `${env.appUrl}/user/bookings/${p.bookingId}`,
  });
  // Bersyarat status UNPAID: bila tagihan berubah di tengah jalan, jangan timpa.
  const n = await prisma.payment.updateMany({
    where: { id: p.id, status: "UNPAID" },
    data: charge.type === "va" ? { method: provider.method, vaNumber: charge.vaNumber, paymentUrl: null } : { method: provider.method, paymentUrl: charge.url },
  });
  if (!n.count) throw new PaymentError("Tagihan ini sudah diproses");
  await audit({ actor, action: "PAYMENT_ONLINE_STARTED", targetType: "Payment", targetId: p.id, metadata: { provider: provider.id, mode: provider.mode(), amount: p.amount, vaNumber: charge.type === "va" ? charge.vaNumber : null } });
  return charge;
}

/** Kompatibilitas lama. */
export async function startDokuCheckout(actor: CurrentUser, paymentId: string) {
  const c = await startOnlinePayment(actor, paymentId);
  if (c.type !== "redirect") throw new PaymentError("Provider aktif bukan DOKU");
  return c.url;
}

/**
 * Tanya status ke provider (tombol "Cek status" dan job sinkronisasi). Menutup celah bila
 * callback bank tidak sampai. Mengembalikan hasil applyGatewayPayment atau status provider.
 */
export async function refreshPaymentStatus(paymentId: string, actor?: { id: string; role: import("@/generated/prisma/enums").Role } | null) {
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  const provider = providerForMethod(p.method);
  if (!provider?.checkStatus || (!p.vaNumber && !p.paymentUrl)) return { state: "UNKNOWN" as const };
  if (p.status === "PAID") return { state: "PAID" as const, result: "already-paid" as const };
  const s = await provider.checkStatus({ invoiceNumber: p.invoiceNumber, vaNumber: p.vaNumber, externalRef: p.externalRef, amount: p.amount });
  await prisma.payment.update({ where: { id: p.id }, data: { lastStatusCheckAt: new Date() } });
  if (s.state !== "PAID") return { state: s.state };
  const r = await applyGatewayPayment({ method: p.method, paymentId: p.id, externalRef: s.externalRef ?? null, amount: s.paidAmount ?? null, paidAt: s.paidAt, source: "status-sync", actor });
  return { state: s.state, result: r.result };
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

/** Kompatibilitas lama: notifikasi sukses DOKU. */
export async function handleGatewaySuccess(invoiceNumber: string, externalRef: string | null, amount: number | null) {
  return (await applyGatewayPayment({ method: "DOKU", invoiceNumber, externalRef, amount, source: "callback" })).result;
}
