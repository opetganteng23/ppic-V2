import "server-only";
import { randomUUID } from "node:crypto";
import { prisma } from "../../prisma";
import { notifyRole } from "../../notify";
import { fmtIdr } from "../../time";
import { applyGatewayPayment, findProcessedCallback, recordCallback } from "../core";
import { ipAllowed } from "../ip";
import type { CallbackResponse, InboundRequest } from "../types";
import { mandiriConfig } from "./config";
import { CASE, parseSnapAmount, parseSnapTimestamp, responseCode, SERVICE, verifyNotification, vaNumberOf, type SnapCase } from "./snap";

/**
 * Notifikasi pembayaran VA dari Bank Mandiri (bank → sistem kita).
 *
 * Urutan pemeriksaan (semua yang ditolak tetap dicatat di PaymentCallback):
 *  1. HTTPS (di production) dan whitelist IP bank (opsional, MANDIRI_CALLBACK_IP_ALLOWLIST)
 *  2. Header wajib + X-TIMESTAMP tidak lebih dari MANDIRI_CALLBACK_MAX_SKEW_SECONDS (anti replay)
 *  3. Signature [A3] dengan public key bank
 *  4. Idempotensi: paymentRequestId yang sama dibalas persis seperti sebelumnya
 *  5. VA dikenal, nominal sama persis dengan tagihan
 *  6. Pencatatan lewat applyGatewayPayment (konfirmasi booking / DP / bayar terlambat → refund)
 *
 * ⚠️ ASUMSI [A3]: notifikasi ditandatangani asimetris (SHA256withRSA). TODO(MANDIRI): bila dokumen
 * Mandiri memakai pola "bank minta token ke kita lalu kirim HMAC-SHA512", tambahkan endpoint
 * /api/payments/mandiri/v1.0/access-token/b2b (verifyAccessToken di snap.ts) dan ganti langkah 3
 * dengan verifyTransaction. Format body juga asumsi pola SNAP "transfer-va/payment".
 */

type Notification = {
  partnerServiceId?: string;
  customerNo?: string;
  virtualAccountNo?: string;
  virtualAccountName?: string;
  paymentRequestId?: string;
  paidAmount?: unknown;
  trxDateTime?: string;
  referenceNo?: string;
};

const PROVIDER = "MANDIRI_VA";

function reply(c: SnapCase, extra: Record<string, unknown> = {}): CallbackResponse {
  return { status: CASE[c].http, body: { responseCode: responseCode(SERVICE.PAYMENT, c), responseMessage: CASE[c].message, ...extra } };
}

export async function handleMandiriCallback(req: InboundRequest): Promise<CallbackResponse> {
  const cfg = mandiriConfig();
  const reject = async (c: SnapCase, reason: string, extra: Partial<Parameters<typeof recordCallback>[0]> = {}) => {
    const r = reply(c);
    await recordCallback({ provider: PROVIDER, eventKey: `rejected:${randomUUID()}`, signatureValid: false, result: `rejected:${reason}`, httpStatus: r.status, responseBody: r.body, ip: req.ip, ...extra });
    return r;
  };

  try {
    // 1. Transport
    if (!req.internal && cfg.requireHttps && req.proto !== "https") return await reject("FORBIDDEN", "https");
    if (!req.internal && !ipAllowed(req.ip, cfg.ipAllowlist)) return await reject("FORBIDDEN", "ip");
    if (!cfg.bankPublicKey) return await reject("GENERAL_ERROR", "not-configured");

    // 2. Header & waktu
    const timestamp = req.headers.get("x-timestamp");
    const signature = req.headers.get("x-signature");
    if (!timestamp || !signature) return await reject("MISSING_FIELD", "headers");
    const ts = parseSnapTimestamp(timestamp);
    if (!ts || Math.abs(Date.now() - ts.getTime()) > cfg.maxSkewSeconds * 1000) return await reject("UNAUTHORIZED", "timestamp");

    // 3. Body + signature
    let body: Notification;
    try {
      body = JSON.parse(req.rawBody);
    } catch {
      return await reject("BAD_FORMAT", "json");
    }
    if (!verifyNotification({ method: req.method, path: req.path, body: req.rawBody, timestamp, signature, publicKeyPem: cfg.bankPublicKey })) {
      return await reject("UNAUTHORIZED", "signature");
    }

    // 4. Field wajib + idempotensi
    const amount = parseSnapAmount(body.paidAmount);
    if (!body.partnerServiceId || !body.customerNo || !body.paymentRequestId || body.paidAmount == null) {
      return await reject("MISSING_FIELD", "fields", { signatureValid: true, requestBody: body });
    }
    if (amount == null) return await reject("BAD_FORMAT", "amount", { signatureValid: true, requestBody: body });
    if (body.partnerServiceId.trim() !== cfg.partnerServiceId.trim()) return await reject("BILL_NOT_FOUND", "partner-service-id", { signatureValid: true, requestBody: body });
    const vaNumber = vaNumberOf(body.partnerServiceId, body.customerNo);
    const eventKey = `pay:${body.paymentRequestId}`;
    const seen = await findProcessedCallback(PROVIDER, eventKey);
    if (seen) return { status: seen.httpStatus, body: seen.responseBody };

    const vaData = {
      partnerServiceId: body.partnerServiceId,
      customerNo: body.customerNo,
      virtualAccountNo: body.virtualAccountNo ?? vaNumber,
      virtualAccountName: body.virtualAccountName,
      paymentRequestId: body.paymentRequestId,
      paidAmount: body.paidAmount,
    };
    const finish = async (r: CallbackResponse, result: string, paymentId?: string | null, invoiceNumber?: string | null) => {
      await recordCallback({ provider: PROVIDER, eventKey, paymentId, invoiceNumber, vaNumber, amount, signatureValid: true, result, httpStatus: r.status, responseBody: r.body, requestBody: body, ip: req.ip });
      return r;
    };

    // 5. Tagihan
    const p = await prisma.payment.findUnique({ where: { vaNumber }, include: { booking: { select: { code: true } } } });
    if (!p) return await finish(reply("BILL_NOT_FOUND", { virtualAccountData: vaData }), "unknown-invoice");
    if ((p.status === "PAID" || p.status === "REFUNDED") && p.externalRef !== body.paymentRequestId) {
      await notifyRole(["FINANCE"], { kind: "payment", link: "/finance/reconciliation", title: "VA dibayar dua kali?", body: `${p.booking.code} ${vaNumber}: notifikasi bayar baru ${fmtIdr(amount)} untuk tagihan yang sudah lunas` });
      return await finish(reply("BILL_PAID", { virtualAccountData: vaData }), "already-paid", p.id, p.invoiceNumber);
    }

    // 6. Catat
    const paidAt = body.trxDateTime ? parseSnapTimestamp(body.trxDateTime) ?? undefined : undefined;
    const r = await applyGatewayPayment({ method: "MANDIRI_VA", paymentId: p.id, externalRef: body.paymentRequestId, amount, paidAt, source: req.internal ? "sandbox" : "callback" });
    if (r.result === "amount-mismatch") return await finish(reply("INVALID_AMOUNT", { virtualAccountData: vaData }), r.result, p.id, p.invoiceNumber);
    if (r.result === "unknown-invoice") return await finish(reply("BILL_NOT_FOUND", { virtualAccountData: vaData }), r.result);
    return await finish(reply("SUCCESS", { virtualAccountData: { ...vaData, paymentFlagStatus: "00" } }), r.result, p.id, p.invoiceNumber);
  } catch (e) {
    console.error("[mandiri-callback]", e);
    return reply("GENERAL_ERROR");
  }
}
