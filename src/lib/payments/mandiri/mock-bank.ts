import "server-only";
import { randomInt } from "node:crypto";
import { prisma } from "../../prisma";
import { audit } from "../../audit";
import type { Role } from "@/generated/prisma/enums";
import { PaymentError, type CallbackResponse, type StatementLine, type StatusResult } from "../types";
import { CALLBACK_PATH, mandiriConfig } from "./config";
import { handleMandiriCallback } from "./callback";
import { padPartnerServiceId, signNotification, snapAmount, snapTimestamp } from "./snap";
import { wibToDate, addDaysKey } from "../../time";

/**
 * Bank Mandiri tiruan (MANDIRI_MODE=mock). Meniru sisi bank supaya seluruh alur bisa diuji
 * sebelum API asli tersedia: VA "terdaftar" saat dibuat, finance/admin menekan "Bayar" di
 * /finance/sandbox-bank, bank tiruan mencatat transaksi di SandboxBankTxn lalu mengirim
 * notifikasi bertanda tangan RSA ke handler callback yang SAMA dengan produksi.
 */

export function assertMock() {
  if (mandiriConfig().mode !== "mock") throw new PaymentError("Simulator bank hanya aktif saat MANDIRI_MODE=mock");
}

/** Status VA menurut buku besar bank tiruan. */
export async function mockStatus(vaNumber: string | null): Promise<StatusResult> {
  if (!vaNumber) return { state: "UNKNOWN" };
  const txn = await prisma.sandboxBankTxn.findFirst({ where: { vaNumber }, orderBy: { paidAt: "asc" } });
  if (txn) return { state: "PAID", paidAmount: txn.amount, paidAt: txn.paidAt, externalRef: txn.reference };
  const p = await prisma.payment.findUnique({ where: { vaNumber }, select: { expiresAt: true } });
  return { state: p && p.expiresAt < new Date() ? "EXPIRED" : "UNPAID" };
}

/** Mutasi satu hari WIB dari bank tiruan. */
export async function mockStatement(dateKey: string): Promise<StatementLine[]> {
  const rows = await prisma.sandboxBankTxn.findMany({
    where: { paidAt: { gte: wibToDate(dateKey, "00:00"), lt: wibToDate(addDaysKey(dateKey, 1), "00:00") } },
    orderBy: { paidAt: "asc" },
  });
  return rows.map((r) => ({ txnAt: r.paidAt, vaNumber: r.vaNumber, amount: r.amount, reference: r.reference, description: `SANDBOX VA ${r.vaNumber}` }));
}

export type SimulateMode = "pay" | "replay" | "bad-signature";

/** Kirim notifikasi bertanda tangan ke handler callback (di dalam proses yang sama). */
async function deliver(body: Record<string, unknown>, opts: { badSignature?: boolean } = {}): Promise<CallbackResponse> {
  const cfg = mandiriConfig();
  const raw = JSON.stringify(body);
  const timestamp = snapTimestamp();
  let signature = signNotification({ method: "POST", path: CALLBACK_PATH, body: raw, timestamp, privateKeyPem: cfg.mockPrivateKey });
  if (opts.badSignature) signature = signature.slice(0, -4) + (signature.endsWith("AAA=") ? "BBB=" : "AAA=");
  const headers = new Headers({
    "content-type": "application/json",
    "x-timestamp": timestamp,
    "x-signature": signature,
    "x-partner-id": cfg.partnerId || "SANDBOX",
    "x-external-id": `${Date.now()}${randomInt(100_000, 999_999)}`,
    "channel-id": cfg.channelId || "95221",
  });
  return handleMandiriCallback({ headers, rawBody: raw, path: CALLBACK_PATH, method: "POST", ip: "sandbox", proto: "https", internal: true });
}

/** Body notifikasi pola SNAP transfer-va/payment [A3]. */
export function notificationBody(p: { vaNumber: string; name: string; amount: number; paymentRequestId: string; paidAt: Date }) {
  const cfg = mandiriConfig();
  const psid = padPartnerServiceId(cfg.partnerServiceId);
  const customerNo = p.vaNumber.slice(cfg.partnerServiceId.trim().length);
  return {
    partnerServiceId: psid,
    customerNo,
    virtualAccountNo: psid + customerNo,
    virtualAccountName: p.name,
    paymentRequestId: p.paymentRequestId,
    channelCode: 6011,
    paidAmount: snapAmount(p.amount),
    totalAmount: snapAmount(p.amount),
    trxDateTime: snapTimestamp(p.paidAt),
    referenceNo: p.paymentRequestId,
    flagAdvise: "N",
  };
}

/**
 * Simulasikan nasabah membayar VA.
 * - pay: transaksi baru (nominal default = tagihan; bisa diisi lain untuk uji selisih)
 * - replay: kirim ulang notifikasi transaksi terakhir (uji idempotensi)
 * - bad-signature: notifikasi dengan signature rusak (harus ditolak 401)
 */
export async function simulateVaPayment(actor: { id: string; role: Role }, paymentId: string, mode: SimulateMode, amountOverride?: number) {
  assertMock();
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId }, include: { booking: { include: { user: { include: { profile: true } } } } } });
  if (!p.vaNumber) throw new PaymentError("Tagihan ini belum punya nomor VA");
  const name = (p.booking.user.profile?.fullName ?? p.booking.user.username).slice(0, 40);
  let res: CallbackResponse;
  if (mode === "replay") {
    const last = await prisma.sandboxBankTxn.findFirst({ where: { vaNumber: p.vaNumber }, orderBy: { paidAt: "desc" } });
    if (!last) throw new PaymentError("Belum ada transaksi sandbox untuk VA ini");
    res = await deliver(notificationBody({ vaNumber: p.vaNumber, name, amount: last.amount, paymentRequestId: last.reference, paidAt: last.paidAt }));
  } else {
    const amount = amountOverride && amountOverride > 0 ? Math.round(amountOverride) : p.amount;
    const reference = `SBX${Date.now()}${randomInt(1000, 9999)}`;
    const paidAt = new Date();
    const body = notificationBody({ vaNumber: p.vaNumber, name, amount, paymentRequestId: reference, paidAt });
    if (mode === "pay") {
      // Bank asli menolak nominal beda untuk VA tertutup; di sandbox tetap dikirim agar cek nominal kita teruji.
      res = await deliver(body);
      const accepted = res.status === 200;
      if (accepted) await prisma.sandboxBankTxn.create({ data: { vaNumber: p.vaNumber, amount, reference, paidAt, createdById: actor.id } });
    } else {
      res = await deliver(body, { badSignature: true });
    }
  }
  await audit({ actor, action: "SANDBOX_VA_SIMULATED", targetType: "Payment", targetId: p.id, metadata: { mode, amount: amountOverride ?? p.amount, http: res.status, response: JSON.parse(JSON.stringify(res.body)) } });
  return res;
}

/**
 * Catat dana masuk di bank tiruan TANPA mengirim notifikasi — meniru callback yang hilang,
 * untuk menguji sinkronisasi status dan rekonsiliasi.
 */
export async function simulateSilentPayment(actor: { id: string; role: Role }, paymentId: string, amountOverride?: number) {
  assertMock();
  const p = await prisma.payment.findUniqueOrThrow({ where: { id: paymentId } });
  if (!p.vaNumber) throw new PaymentError("Tagihan ini belum punya nomor VA");
  const amount = amountOverride && amountOverride > 0 ? Math.round(amountOverride) : p.amount;
  const txn = await prisma.sandboxBankTxn.create({ data: { vaNumber: p.vaNumber, amount, reference: `SBX${Date.now()}${randomInt(1000, 9999)}`, createdById: actor.id } });
  await audit({ actor, action: "SANDBOX_VA_SIMULATED", targetType: "Payment", targetId: p.id, metadata: { mode: "silent", amount } });
  return txn;
}

/** CSV mutasi bank tiruan (format default importer rekonsiliasi). */
export async function mockStatementCsv(dateKey: string) {
  const lines = await mockStatement(dateKey);
  const fmt = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 19).replace("T", " ");
  return ["tanggal,no_va,nominal,referensi,keterangan", ...lines.map((l) => `${fmt(l.txnAt)},${l.vaNumber},${l.amount},${l.reference},${l.description}`)].join("\n") + "\n";
}
