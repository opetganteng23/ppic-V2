/**
 * Helper protokol untuk konektor Mandiri VA.
 *
 * ⚠️ ASUMSI (belum dikonfirmasi dokumen Bank Mandiri):
 *   Bank-bank di Indonesia sekarang wajib menyediakan API sesuai SNAP BI
 *   (Standar Nasional Open API Pembayaran, Bank Indonesia / ASPI). Semua format di
 *   file ini mengikuti pola UMUM SNAP BI untuk layanan Virtual Account, BUKAN dari
 *   dokumen resmi Mandiri. Saat dokumen + kredensial dari Mandiri keluar, cocokkan
 *   setiap bagian bertanda [A#] dan ubah di sini saja — sisa sistem tidak perlu disentuh.
 *
 *   [A1] Signature akses token B2B: SHA256withRSA(clientKey + "|" + X-TIMESTAMP), kunci privat kita.
 *   [A2] Signature transaksi keluar: HMAC-SHA512(clientSecret,
 *        METHOD:PATH:accessToken:lowerhex(sha256(minify(body))):X-TIMESTAMP).
 *   [A3] Signature notifikasi masuk dari bank: SHA256withRSA(METHOD:PATH:lowerhex(sha256(minify(body))):X-TIMESTAMP),
 *        diverifikasi dengan public key bank. (Sebagian bank memakai pola token+HMAC; lihat TODO di callback.ts.)
 *   [A4] responseCode 7 digit = HTTP(3) + kode layanan(2) + kode kasus(2). Kode layanan:
 *        24 inquiry, 25 payment, 26 inquiry status, 27 create VA.
 *   [A5] Nominal dikirim sebagai string 2 desimal: { value: "1500000.00", currency: "IDR" }.
 *   [A6] Nomor VA = partnerServiceId (8 karakter, rata kanan dengan spasi) + customerNo.
 *
 * File ini sengaja tanpa "server-only" agar bisa dipakai skrip CLI simulator.
 */
import { createHash, createHmac, createSign, createVerify, timingSafeEqual } from "node:crypto";

// ── Format ────────────────────────────────────────────────────────────────

/** Minify JSON (tanpa spasi) — basis hash body. */
export function minifyJson(raw: string): string {
  return JSON.stringify(JSON.parse(raw));
}

export const sha256Hex = (s: string) => createHash("sha256").update(s, "utf8").digest("hex").toLowerCase();

/** Timestamp ISO-8601 dengan offset WIB, mis. 2026-12-04T11:05:00+07:00 (pola SNAP). */
export function snapTimestamp(d = new Date()): string {
  const wib = new Date(d.getTime() + 7 * 3_600_000);
  return wib.toISOString().replace(/\.\d{3}Z$/, "+07:00");
}

/** Parse X-TIMESTAMP; null bila tidak valid. */
export function parseSnapTimestamp(ts: string | null): Date | null {
  if (!ts) return null;
  const d = new Date(ts);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** [A5] Rupiah bulat → { value: "1500000.00", currency: "IDR" } */
export function snapAmount(amount: number) {
  return { value: `${Math.round(amount)}.00`, currency: "IDR" };
}

/** [A5] Parse nominal SNAP; null bila bukan rupiah bulat yang valid. */
export function parseSnapAmount(a: unknown): number | null {
  if (!a || typeof a !== "object") return null;
  const v = (a as { value?: unknown }).value;
  const cur = (a as { currency?: unknown }).currency;
  if (cur != null && cur !== "IDR") return null;
  if (typeof v !== "string" && typeof v !== "number") return null;
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return null;
  if (Math.round(n * 100) % 100 !== 0) return null; // sistem hanya mengenal rupiah bulat
  return Math.round(n);
}

/** [A6] partnerServiceId selalu 8 karakter, rata kanan dengan spasi. */
export function padPartnerServiceId(id: string) {
  return id.trim().padStart(8, " ");
}

export function vaNumberOf(partnerServiceId: string, customerNo: string) {
  return partnerServiceId.trim() + customerNo.trim();
}

// ── Signature ─────────────────────────────────────────────────────────────

/** [A1] Signature permintaan token B2B (kunci privat kita). */
export function signAccessToken(p: { clientKey: string; timestamp: string; privateKeyPem: string }) {
  return createSign("RSA-SHA256").update(`${p.clientKey}|${p.timestamp}`).sign(p.privateKeyPem, "base64");
}

export function verifyAccessToken(p: { clientKey: string; timestamp: string; signature: string; publicKeyPem: string }) {
  try {
    return createVerify("RSA-SHA256").update(`${p.clientKey}|${p.timestamp}`).verify(p.publicKeyPem, p.signature, "base64");
  } catch {
    return false;
  }
}

/** [A2] Signature transaksi (HMAC-SHA512, client secret). */
export function signTransaction(p: { method: string; path: string; accessToken: string; body: string; timestamp: string; clientSecret: string }) {
  const s = `${p.method.toUpperCase()}:${p.path}:${p.accessToken}:${sha256Hex(minifyJson(p.body || "{}"))}:${p.timestamp}`;
  return createHmac("sha512", p.clientSecret).update(s).digest("base64");
}

export function verifyTransaction(p: { method: string; path: string; accessToken: string; body: string; timestamp: string; clientSecret: string; signature: string }) {
  const want = Buffer.from(signTransaction(p));
  const got = Buffer.from(p.signature);
  return want.length === got.length && timingSafeEqual(want, got);
}

/** [A3] String yang ditandatangani bank untuk notifikasi. */
export function notificationStringToSign(p: { method: string; path: string; body: string; timestamp: string }) {
  return `${p.method.toUpperCase()}:${p.path}:${sha256Hex(minifyJson(p.body))}:${p.timestamp}`;
}

/** [A3] Dipakai simulator bank (dan tes) untuk menandatangani notifikasi. */
export function signNotification(p: { method: string; path: string; body: string; timestamp: string; privateKeyPem: string }) {
  return createSign("RSA-SHA256").update(notificationStringToSign(p)).sign(p.privateKeyPem, "base64");
}

export function verifyNotification(p: { method: string; path: string; body: string; timestamp: string; signature: string; publicKeyPem: string }) {
  try {
    return createVerify("RSA-SHA256").update(notificationStringToSign(p)).verify(p.publicKeyPem, p.signature, "base64");
  } catch {
    return false;
  }
}

// ── Kode respons [A4] ─────────────────────────────────────────────────────

export const SERVICE = { INQUIRY: "24", PAYMENT: "25", STATUS: "26", CREATE_VA: "27" } as const;

/** Kasus respons. Cocokkan dengan tabel kode di dokumen Mandiri saat tersedia. */
export const CASE = {
  SUCCESS: { http: 200, code: "00", message: "Successful" },
  BAD_FORMAT: { http: 400, code: "01", message: "Invalid Field Format" },
  MISSING_FIELD: { http: 400, code: "02", message: "Invalid Mandatory Field" },
  UNAUTHORIZED: { http: 401, code: "00", message: "Unauthorized. Signature" },
  FORBIDDEN: { http: 403, code: "00", message: "Forbidden" },
  BILL_NOT_FOUND: { http: 404, code: "12", message: "Invalid Bill/Virtual Account" },
  INVALID_AMOUNT: { http: 404, code: "13", message: "Invalid Amount" },
  BILL_PAID: { http: 404, code: "14", message: "Paid Bill" },
  BILL_EXPIRED: { http: 404, code: "19", message: "Invalid Bill/Virtual Account Expired" },
  CONFLICT: { http: 409, code: "00", message: "Conflict" },
  GENERAL_ERROR: { http: 500, code: "00", message: "General Error" },
} as const;

export type SnapCase = keyof typeof CASE;

export function responseCode(service: string, c: SnapCase) {
  return `${CASE[c].http}${service}${CASE[c].code}`;
}

/** Status dibayar pada respons inquiry status. [A4] "00" dianggap lunas. */
export const PAID_FLAG = "00";
