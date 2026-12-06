/**
 * Lapisan pembayaran: adapter provider, konektor Mandiri VA (mode mock), callback
 * (signature, idempotensi, nominal, IP/HTTPS, timestamp), bayar terlambat, DP, rekonsiliasi.
 * Tes unit (signature, IP, CSV) jalan tanpa database; sisanya butuh TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { prisma } from "@/lib/prisma";
import { holdSeats } from "@/lib/reservations";
import { createPaymentRow } from "@/lib/bookings";
import { activeProvider, refreshPaymentStatus, startOnlinePayment } from "@/lib/payments";
import { CALLBACK_PATH } from "@/lib/payments/mandiri/config";
import { handleMandiriCallback } from "@/lib/payments/mandiri/callback";
import { MOCK_BANK_PRIVATE_KEY, MOCK_BANK_PUBLIC_KEY } from "@/lib/payments/mandiri/mock-keys";
import { notificationBody, simulateSilentPayment, simulateVaPayment } from "@/lib/payments/mandiri/mock-bank";
import { ipAllowed } from "@/lib/payments/ip";
import { parseIdr, parseStatementCsv, reconcile, resolveReconItem } from "@/lib/payments/reconcile";
import * as snap from "@/lib/payments/mandiri/snap";
import { addDaysKey, todayWib, wibToDate } from "@/lib/time";
import type { CurrentUser } from "@/lib/auth";

// ───────────────────────────── Unit ─────────────────────────────

describe("SNAP helper (asumsi pola SNAP BI)", () => {
  const body = JSON.stringify({ a: 1, paidAmount: { value: "1500000.00", currency: "IDR" } });
  const ts = snap.snapTimestamp(new Date("2026-12-04T03:00:00Z"));

  it("timestamp ISO dengan offset WIB", () => {
    expect(ts).toBe("2026-12-04T10:00:00+07:00");
    expect(snap.parseSnapTimestamp(ts)?.toISOString()).toBe("2026-12-04T03:00:00.000Z");
  });

  it("signature notifikasi RSA: valid, body diubah → gagal, kunci lain → gagal", () => {
    const sig = snap.signNotification({ method: "POST", path: CALLBACK_PATH, body, timestamp: ts, privateKeyPem: MOCK_BANK_PRIVATE_KEY });
    expect(snap.verifyNotification({ method: "POST", path: CALLBACK_PATH, body, timestamp: ts, signature: sig, publicKeyPem: MOCK_BANK_PUBLIC_KEY })).toBe(true);
    expect(snap.verifyNotification({ method: "POST", path: CALLBACK_PATH, body: body.replace("1500000", "1"), timestamp: ts, signature: sig, publicKeyPem: MOCK_BANK_PUBLIC_KEY })).toBe(false);
    expect(snap.verifyNotification({ method: "POST", path: "/lain", body, timestamp: ts, signature: sig, publicKeyPem: MOCK_BANK_PUBLIC_KEY })).toBe(false);
    const other = generateKeyPairSync("rsa", { modulusLength: 2048 }).publicKey.export({ type: "spki", format: "pem" }).toString();
    expect(snap.verifyNotification({ method: "POST", path: CALLBACK_PATH, body, timestamp: ts, signature: sig, publicKeyPem: other })).toBe(false);
    expect(snap.verifyNotification({ method: "POST", path: CALLBACK_PATH, body, timestamp: ts, signature: "bukan-base64", publicKeyPem: MOCK_BANK_PUBLIC_KEY })).toBe(false);
  });

  it("signature HMAC transaksi & token B2B bolak-balik", () => {
    const sig = snap.signTransaction({ method: "POST", path: "/v1.0/transfer-va/status", accessToken: "tok", body, timestamp: ts, clientSecret: "rahasia" });
    expect(snap.verifyTransaction({ method: "POST", path: "/v1.0/transfer-va/status", accessToken: "tok", body, timestamp: ts, clientSecret: "rahasia", signature: sig })).toBe(true);
    expect(snap.verifyTransaction({ method: "POST", path: "/v1.0/transfer-va/status", accessToken: "tok", body, timestamp: ts, clientSecret: "salah", signature: sig })).toBe(false);
    const t = snap.signAccessToken({ clientKey: "ck", timestamp: ts, privateKeyPem: MOCK_BANK_PRIVATE_KEY });
    expect(snap.verifyAccessToken({ clientKey: "ck", timestamp: ts, signature: t, publicKeyPem: MOCK_BANK_PUBLIC_KEY })).toBe(true);
  });

  it("nominal: hanya rupiah bulat IDR", () => {
    expect(snap.snapAmount(1500000)).toEqual({ value: "1500000.00", currency: "IDR" });
    expect(snap.parseSnapAmount({ value: "1500000.00", currency: "IDR" })).toBe(1500000);
    expect(snap.parseSnapAmount({ value: "10.50", currency: "IDR" })).toBeNull();
    expect(snap.parseSnapAmount({ value: "10.00", currency: "USD" })).toBeNull();
    expect(snap.parseSnapAmount({ value: "abc" })).toBeNull();
    expect(snap.responseCode(snap.SERVICE.PAYMENT, "SUCCESS")).toBe("2002500");
    expect(snap.responseCode(snap.SERVICE.PAYMENT, "INVALID_AMOUNT")).toBe("4042513");
  });
});

describe("whitelist IP", () => {
  it("kosong = semua boleh; IP tunggal, CIDR, IPv4-mapped", () => {
    expect(ipAllowed("1.2.3.4", [])).toBe(true);
    expect(ipAllowed("10.1.2.3", ["10.1.0.0/16"])).toBe(true);
    expect(ipAllowed("10.2.0.1", ["10.1.0.0/16"])).toBe(false);
    expect(ipAllowed("::ffff:203.0.113.9", ["203.0.113.9"])).toBe(true);
    expect(ipAllowed(null, ["203.0.113.9"])).toBe(false);
    expect(ipAllowed("203.0.113.10", ["203.0.113.0/31"])).toBe(false);
  });
});

describe("parser mutasi CSV", () => {
  it("format angka Indonesia & internasional", () => {
    expect(parseIdr("1.500.000,00")).toBe(1500000);
    expect(parseIdr("1,500,000.00")).toBe(1500000);
    expect(parseIdr("Rp 750.000")).toBe(750000);
    expect(parseIdr("1500000")).toBe(1500000);
    expect(parseIdr("-")).toBeNull();
  });

  it("pemisah ; , kolom alias, VA dari keterangan, baris debit dilewati", () => {
    const csv = ["Tanggal Transaksi;Keterangan;Kredit;No Ref", "03/12/2026 10:15;TRF VA 8890800000001 BUDI;1.500.000,00;R1", "03/12/2026 11:00;BIAYA ADM;0;R2", "tanggal salah;x;100;R3"].join("\n");
    const r = parseStatementCsv(csv, "88908");
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]).toMatchObject({ vaNumber: "8890800000001", amount: 1500000, reference: "R1" });
    expect(r.lines[0].txnAt.toISOString()).toBe("2026-12-03T03:15:00.000Z");
    expect(r.skipped.map((s) => s.row)).toEqual([3, 4]);
  });

  it("kolom wajib tidak ada → pesan jelas", () => {
    expect(() => parseStatementCsv("a,b\n1,2", "88908")).toThrow(/tanggal dan nominal/);
  });
});

// ─────────────────────────── Integrasi ───────────────────────────

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);
const DATE = addDaysKey(todayWib(), 10);
let simId = "";
let userId = "";
let me: CurrentUser;
let finance: { id: string; role: "FINANCE" };

async function newBooking(opts: { amount?: number; kind?: "FULL" | "DEPOSIT"; from?: string; to?: string; status?: "WAIT_PAYMENT" | "EXPIRED" } = {}) {
  const range = { startAt: wibToDate(DATE, opts.from ?? "08:00"), endAt: wibToDate(DATE, opts.to ?? "10:00") };
  const amount = opts.amount ?? 2_000_000;
  return prisma.$transaction(async (tx) => {
    const b = await tx.booking.create({
      data: { code: `T-${Math.random().toString(36).slice(2, 9)}`, userId, createdById: userId, simulatorId: simId, leaseType: "DRY", personCount: 1, ...range, priceAmount: opts.kind === "DEPOSIT" ? amount * 2 : amount, status: "WAIT_PAYMENT", holdExpiresAt: new Date(Date.now() + 86_400_000) },
    });
    await holdSeats(tx, { simulatorId: simId, range, seats: 2, bookingId: b.id });
    const p = await createPaymentRow(tx, b.id, amount, b.holdExpiresAt!, opts.kind ?? "FULL");
    return { booking: b, payment: p };
  });
}

/** Notifikasi bertanda tangan seperti dari bank. */
async function callback(body: Record<string, unknown>, o: { sign?: string; ts?: string; ip?: string; proto?: string; internal?: boolean } = {}) {
  const raw = JSON.stringify(body);
  const ts = o.ts ?? snap.snapTimestamp();
  const signature = o.sign ?? snap.signNotification({ method: "POST", path: CALLBACK_PATH, body: raw, timestamp: ts, privateKeyPem: MOCK_BANK_PRIVATE_KEY });
  const headers = new Headers({ "x-timestamp": ts, "x-signature": signature, "x-external-id": String(Date.now()) });
  return handleMandiriCallback({ headers, rawBody: raw, path: CALLBACK_PATH, method: "POST", ip: o.ip ?? "203.0.113.9", proto: o.proto ?? "https", internal: o.internal });
}

const code = (r: { body: unknown }) => (r.body as { responseCode: string }).responseCode;

d("pembayaran Mandiri VA (mode mock)", () => {
  beforeAll(() => {
    process.env.PAYMENT_PROVIDER = "mandiri_va";
    process.env.MANDIRI_MODE = "mock";
    delete process.env.MANDIRI_CALLBACK_IP_ALLOWLIST;
    delete process.env.MANDIRI_CALLBACK_REQUIRE_HTTPS;
  });
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "ReconciliationItem","ReconciliationRun","SandboxBankTxn","PaymentCallback","Refund","Reservation","InstructorBlock","Payment","Booking","Simulator","SimulatorUnit","Notification","AuditLog","User" RESTART IDENTITY CASCADE`,
    );
    simId = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unit: { connectOrCreate: { where: { code: "BOEING-1" }, create: { code: "BOEING-1", name: "Unit BOEING", category: "BOEING" } } }, dryRatePerHour: 1_000_000 } })).id;
    const u = await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x", profile: { create: { fullName: "Budi Pilot", status: "APPROVED" } } } });
    userId = u.id;
    me = { id: u.id, role: "USER", username: "pilot", email: "pilot@test.local", fullName: "Budi Pilot" } as unknown as CurrentUser;
    finance = { id: (await prisma.user.create({ data: { username: "fin", email: "fin@test.local", passwordHash: "x", role: "FINANCE" } })).id, role: "FINANCE" };
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("provider dipilih lewat konfigurasi; DOKU tetap bisa dipilih", () => {
    expect(activeProvider()?.id).toBe("MANDIRI_VA");
    process.env.PAYMENT_PROVIDER = "doku";
    process.env.DOKU_CLIENT_ID = "c";
    process.env.DOKU_SECRET_KEY = "s";
    expect(activeProvider()?.id).toBe("DOKU");
    process.env.PAYMENT_PROVIDER = "none";
    expect(activeProvider()).toBeNull();
    delete process.env.DOKU_CLIENT_ID;
    delete process.env.DOKU_SECRET_KEY;
    process.env.PAYMENT_PROVIDER = "mandiri_va";
  });

  it("buat VA → bayar via callback → booking CONFIRMED; VA yang sama dikembalikan saat diminta lagi", async () => {
    const { booking, payment } = await newBooking();
    const c1 = await startOnlinePayment(me, payment.id);
    expect(c1.type).toBe("va");
    const va = (c1 as { vaNumber: string }).vaNumber;
    expect(va).toMatch(/^88908\d{8}$/);
    expect(((await startOnlinePayment(me, payment.id)) as { vaNumber: string }).vaNumber).toBe(va);

    const r = await simulateVaPayment(finance, payment.id, "pay");
    expect(r.status).toBe(200);
    expect(code(r)).toBe("2002500");
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("CONFIRMED");
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    expect(p).toMatchObject({ status: "PAID", method: "MANDIRI_VA" });
    expect(await prisma.auditLog.count({ where: { action: "PAYMENT_GATEWAY_PAID", targetId: payment.id } })).toBe(1);
  });

  it("idempotensi: notifikasi ulang dibalas identik dan tidak diproses dua kali", async () => {
    const { payment } = await newBooking();
    await startOnlinePayment(me, payment.id);
    const first = await simulateVaPayment(finance, payment.id, "pay");
    const again = await simulateVaPayment(finance, payment.id, "replay");
    expect(again.status).toBe(200);
    expect(again.body).toEqual(first.body);
    expect(await prisma.auditLog.count({ where: { action: "PAYMENT_GATEWAY_PAID" } })).toBe(1);
    expect(await prisma.paymentCallback.count({ where: { signatureValid: true } })).toBe(1);
    // Notifikasi bersamaan dengan paymentRequestId baru untuk tagihan lunas → "Paid Bill".
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    const dup = await callback(notificationBody({ vaNumber: p.vaNumber!, name: "X", amount: p.amount, paymentRequestId: "REQ-LAIN", paidAt: new Date() }));
    expect(code(dup)).toBe("4042514");
  });

  it("nominal beda ditolak dan booking tetap menunggu pembayaran", async () => {
    const { booking, payment } = await newBooking();
    await startOnlinePayment(me, payment.id);
    const r = await simulateVaPayment(finance, payment.id, "pay", 1_000_000);
    expect(r.status).toBe(404);
    expect(code(r)).toBe("4042513");
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("UNPAID");
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("WAIT_PAYMENT");
    expect(await prisma.auditLog.count({ where: { action: "PAYMENT_AMOUNT_MISMATCH" } })).toBe(1);
  });

  it("signature salah, timestamp basi, IP di luar whitelist, dan HTTP polos ditolak", async () => {
    const { payment } = await newBooking();
    await startOnlinePayment(me, payment.id);
    const bad = await simulateVaPayment(finance, payment.id, "bad-signature");
    expect(bad.status).toBe(401);
    const p = await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } });
    const body = notificationBody({ vaNumber: p.vaNumber!, name: "X", amount: p.amount, paymentRequestId: "R1", paidAt: new Date() });
    expect((await callback(body, { ts: snap.snapTimestamp(new Date(Date.now() - 15 * 60_000)) })).status).toBe(401);
    process.env.MANDIRI_CALLBACK_IP_ALLOWLIST = "198.51.100.0/24";
    expect((await callback(body, { ip: "203.0.113.9" })).status).toBe(403);
    process.env.MANDIRI_CALLBACK_REQUIRE_HTTPS = "true";
    expect((await callback(body, { ip: "198.51.100.7", proto: "http" })).status).toBe(403);
    const ok = await callback(body, { ip: "198.51.100.7", proto: "https" });
    expect(ok.status).toBe(200);
    delete process.env.MANDIRI_CALLBACK_IP_ALLOWLIST;
    delete process.env.MANDIRI_CALLBACK_REQUIRE_HTTPS;
    expect(await prisma.paymentCallback.count({ where: { result: { startsWith: "rejected:" } } })).toBe(4);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("PAID");
  });

  it("VA tidak dikenal → Invalid Bill", async () => {
    const r = await callback(notificationBody({ vaNumber: "8890899999999", name: "X", amount: 1, paymentRequestId: "R9", paidAt: new Date() }));
    expect(code(r)).toBe("4042512");
  });

  it("bayar terlambat setelah slot diambil orang lain → tercatat lunas + refund 100%", async () => {
    const { booking, payment } = await newBooking();
    await startOnlinePayment(me, payment.id);
    // Hold kedaluwarsa, slot dilepas dan diambil booking lain.
    await prisma.booking.update({ where: { id: booking.id }, data: { status: "EXPIRED", holdExpiresAt: null } });
    await prisma.reservation.updateMany({ where: { bookingId: booking.id }, data: { releasedAt: new Date(), releaseReason: "EXPIRED" } });
    await prisma.payment.update({ where: { id: payment.id }, data: { status: "EXPIRED" } });
    await newBooking();
    const r = await simulateVaPayment(finance, payment.id, "pay");
    expect(r.status).toBe(200);
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).status).toBe("PAID");
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("EXPIRED");
    const refund = await prisma.refund.findFirstOrThrow({ where: { paymentId: payment.id } });
    expect(refund).toMatchObject({ amount: payment.amount, policyPercent: 100 });
  });

  it("bayar terlambat, slot masih kosong → slot dipegang lagi dan CONFIRMED", async () => {
    const { booking, payment } = await newBooking();
    await startOnlinePayment(me, payment.id);
    await prisma.booking.update({ where: { id: booking.id }, data: { status: "EXPIRED", holdExpiresAt: null } });
    await prisma.reservation.updateMany({ where: { bookingId: booking.id }, data: { releasedAt: new Date(), releaseReason: "EXPIRED" } });
    await simulateVaPayment(finance, payment.id, "pay");
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("CONFIRMED");
    expect(await prisma.reservation.count({ where: { bookingId: booking.id, releasedAt: null } })).toBe(2);
  });

  it("DP lunas via VA → tagihan pelunasan dibuat dan bisa dibayar via VA juga", async () => {
    const { booking, payment } = await newBooking({ kind: "DEPOSIT", amount: 1_000_000 });
    await startOnlinePayment(me, payment.id);
    await simulateVaPayment(finance, payment.id, "pay");
    const balance = await prisma.payment.findFirstOrThrow({ where: { bookingId: booking.id, kind: "BALANCE" } });
    expect(balance.amount).toBe(1_000_000);
    const c = await startOnlinePayment(me, balance.id);
    expect((c as { vaNumber: string }).vaNumber).not.toBe((await prisma.payment.findUniqueOrThrow({ where: { id: payment.id } })).vaNumber);
    expect((await simulateVaPayment(finance, balance.id, "pay")).status).toBe(200);
    expect(await prisma.payment.count({ where: { bookingId: booking.id, status: "PAID" } })).toBe(2);
    expect(await prisma.payment.count({ where: { bookingId: booking.id, kind: "BALANCE" } })).toBe(1);
  });

  it("callback hilang → 'cek status' ke bank menutup celah", async () => {
    const { booking, payment } = await newBooking();
    await startOnlinePayment(me, payment.id);
    expect((await refreshPaymentStatus(payment.id)).state).toBe("UNPAID");
    await simulateSilentPayment(finance, payment.id);
    const r = await refreshPaymentStatus(payment.id);
    expect(r).toMatchObject({ state: "PAID", result: "paid" });
    expect((await prisma.booking.findUniqueOrThrow({ where: { id: booking.id } })).status).toBe("CONFIRMED");
  });

  it("rekonsiliasi menandai cocok, nominal beda, callback hilang, hanya di bank, hanya di sistem, dobel", async () => {
    const today = todayWib();
    const mk = async () => {
      const x = await newBooking({ from: `${String(6 + (await prisma.booking.count()) * 2).padStart(2, "0")}:00`, to: `${String(7 + (await prisma.booking.count()) * 2).padStart(2, "0")}:00` });
      await startOnlinePayment(me, x.payment.id);
      return prisma.payment.findUniqueOrThrow({ where: { id: x.payment.id } });
    };
    const paid = await mk();
    await simulateVaPayment(finance, paid.id, "pay");
    const missed = await mk();
    const mism = await mk();
    const sysOnly = await mk();
    await simulateVaPayment(finance, sysOnly.id, "pay");
    const at = wibToDate(today, "09:00");
    const lines = [
      { txnAt: at, vaNumber: paid.vaNumber, amount: paid.amount, reference: "A", description: null },
      { txnAt: at, vaNumber: paid.vaNumber, amount: paid.amount, reference: "A2", description: null },
      { txnAt: at, vaNumber: missed.vaNumber, amount: missed.amount, reference: "B", description: null },
      { txnAt: at, vaNumber: mism.vaNumber, amount: mism.amount - 5000, reference: "C", description: null },
      { txnAt: at, vaNumber: "8890877777777", amount: 123_000, reference: "D", description: null },
    ];
    const run = await reconcile({ lines, periodStart: today, periodEnd: today, source: "upload", actor: finance });
    const items = await prisma.reconciliationItem.findMany({ where: { runId: run.id } });
    const by = (s: string) => items.filter((i) => i.status === s);
    expect(by("MATCHED")).toHaveLength(1);
    expect(by("DUPLICATE")).toHaveLength(1);
    expect(by("MISSED_CALLBACK")[0].paymentId).toBe(missed.id);
    expect(by("AMOUNT_MISMATCH")[0].paymentId).toBe(mism.id);
    expect(by("BANK_ONLY")).toHaveLength(1);
    expect(by("SYSTEM_ONLY")[0].paymentId).toBe(sysOnly.id);
    expect(run.issueCount).toBe(5);
    // Rekonsiliasi tidak mengubah status apa pun.
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: missed.id } })).status).toBe("UNPAID");

    // Tindak lanjut: terapkan pembayaran yang callback-nya hilang (catatan wajib).
    await expect(resolveReconItem(finance, by("MISSED_CALLBACK")[0].id, "apply-payment", " ")).rejects.toThrow(/wajib/);
    expect(await resolveReconItem(finance, by("MISSED_CALLBACK")[0].id, "apply-payment", "Callback 03/12 tidak sampai")).toBe("paid");
    expect((await prisma.payment.findUniqueOrThrow({ where: { id: missed.id } })).status).toBe("PAID");
    await expect(resolveReconItem(finance, by("BANK_ONLY")[0].id, "apply-payment", "x")).rejects.toThrow();
    await resolveReconItem(finance, by("BANK_ONLY")[0].id, "note", "Dana salah transfer, dikembalikan");
    expect(await prisma.auditLog.count({ where: { action: "RECONCILIATION_RESOLVED" } })).toBe(2);
  });
});
