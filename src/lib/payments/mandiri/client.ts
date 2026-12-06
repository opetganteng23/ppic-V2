import "server-only";
import { randomInt, randomUUID } from "node:crypto";
import { PaymentError } from "../types";
import { assertRealApiConfig, type MandiriConfig } from "./config";
import { PAID_FLAG, padPartnerServiceId, parseSnapAmount, signAccessToken, signTransaction, snapAmount, snapTimestamp } from "./snap";

/**
 * Klien HTTP ke API Bank Mandiri (mode sandbox / production).
 *
 * ⚠️ BELUM PERNAH DIUJI KE SERVER MANDIRI. Format request/response mengikuti pola SNAP BI
 * (lihat asumsi [A1]–[A6] di snap.ts). Saat dokumen resmi Mandiri diterima, periksa setiap
 * TODO(MANDIRI) di file ini. Mode mock tidak memakai file ini sama sekali.
 */

export class MandiriApiError extends PaymentError {
  constructor(message: string, public readonly httpStatus?: number, public readonly responseCode?: string) {
    super(message);
  }
}

let tokenCache: { token: string; expiresAt: number; key: string } | null = null;

/** [A1] Token akses B2B, di-cache sampai 60 detik sebelum kedaluwarsa. */
async function accessToken(cfg: MandiriConfig): Promise<string> {
  assertRealApiConfig(cfg);
  const cacheKey = `${cfg.baseUrl}|${cfg.clientKey}`;
  if (tokenCache && tokenCache.key === cacheKey && tokenCache.expiresAt > Date.now() + 60_000) return tokenCache.token;
  const timestamp = snapTimestamp();
  const res = await fetch(cfg.baseUrl + cfg.paths.token, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-TIMESTAMP": timestamp,
      "X-CLIENT-KEY": cfg.clientKey,
      "X-SIGNATURE": signAccessToken({ clientKey: cfg.clientKey, timestamp, privateKeyPem: cfg.privateKey! }),
    },
    body: JSON.stringify({ grantType: "client_credentials" }),
    signal: AbortSignal.timeout(15_000),
  });
  // TODO(MANDIRI): pastikan nama field token & masa berlaku sesuai dokumen.
  const json = (await res.json().catch(() => ({}))) as { accessToken?: string; expiresIn?: string | number; responseCode?: string; responseMessage?: string };
  if (!res.ok || !json.accessToken) throw new MandiriApiError(`Gagal mengambil token Mandiri (HTTP ${res.status} ${json.responseCode ?? ""} ${json.responseMessage ?? ""})`.trim(), res.status, json.responseCode);
  tokenCache = { token: json.accessToken, expiresAt: Date.now() + Number(json.expiresIn ?? 900) * 1000, key: cacheKey };
  return json.accessToken;
}

/** X-EXTERNAL-ID: unik per hari, numerik (pola SNAP). */
function externalId() {
  return `${Date.now()}${randomInt(100_000, 999_999)}`;
}

/** [A2] POST bertanda tangan ke API transaksi. */
async function snapPost<T>(cfg: MandiriConfig, path: string, payload: unknown): Promise<T & { responseCode?: string; responseMessage?: string }> {
  const token = await accessToken(cfg);
  const body = JSON.stringify(payload);
  const timestamp = snapTimestamp();
  const res = await fetch(cfg.baseUrl + path, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
      "X-TIMESTAMP": timestamp,
      "X-SIGNATURE": signTransaction({ method: "POST", path, accessToken: token, body, timestamp, clientSecret: cfg.clientSecret }),
      "X-PARTNER-ID": cfg.partnerId,
      "X-EXTERNAL-ID": externalId(),
      "CHANNEL-ID": cfg.channelId,
    },
    body,
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as T & { responseCode?: string; responseMessage?: string };
  if (res.status === 401) tokenCache = null;
  if (!res.ok || !json.responseCode?.startsWith("200")) {
    throw new MandiriApiError(`Mandiri menolak permintaan (HTTP ${res.status} ${json.responseCode ?? ""} ${json.responseMessage ?? ""})`.trim(), res.status, json.responseCode);
  }
  return json;
}

const customerNoOf = (cfg: MandiriConfig, vaNumber: string) => vaNumber.slice(cfg.partnerServiceId.trim().length);

/** Buat VA tertutup (nominal tetap) untuk satu tagihan. */
export async function createVa(cfg: MandiriConfig, p: { vaNumber: string; name: string; amount: number; expiresAt: Date; trxId: string }) {
  const psid = padPartnerServiceId(cfg.partnerServiceId);
  const customerNo = customerNoOf(cfg, p.vaNumber);
  // TODO(MANDIRI): cocokkan field wajib, panjang customerNo, tipe VA ("C" = closed amount),
  // dan isi additionalInfo dengan dokumen Mandiri.
  const res = await snapPost<{ virtualAccountData?: { virtualAccountNo?: string } }>(cfg, cfg.paths.createVa, {
    partnerServiceId: psid,
    customerNo,
    virtualAccountNo: psid + customerNo,
    virtualAccountName: p.name.slice(0, 40),
    trxId: p.trxId,
    totalAmount: snapAmount(p.amount),
    virtualAccountTrxType: "C",
    expiredDate: snapTimestamp(p.expiresAt),
    additionalInfo: {},
  });
  return { raw: res };
}

/** Cek status pembayaran VA. */
export async function inquiryStatus(cfg: MandiriConfig, p: { vaNumber: string }) {
  const psid = padPartnerServiceId(cfg.partnerServiceId);
  const customerNo = customerNoOf(cfg, p.vaNumber);
  // TODO(MANDIRI): pastikan nama field status ("paymentFlagStatus"), nilai lunas ("00"),
  // dan apakah inquiryRequestId wajib diisi id dari inquiry sebelumnya.
  const res = await snapPost<{
    virtualAccountData?: { paymentFlagStatus?: string; paidAmount?: unknown; paymentRequestId?: string; trxDateTime?: string; referenceNo?: string };
  }>(cfg, cfg.paths.status, { partnerServiceId: psid, customerNo, virtualAccountNo: psid + customerNo, inquiryRequestId: randomUUID() });
  const d = res.virtualAccountData ?? {};
  return {
    paid: d.paymentFlagStatus === PAID_FLAG,
    amount: parseSnapAmount(d.paidAmount),
    paidAt: d.trxDateTime ? new Date(d.trxDateTime) : undefined,
    reference: d.referenceNo ?? d.paymentRequestId ?? null,
    raw: res,
  };
}

/**
 * TODO(MANDIRI): API mutasi rekening / laporan VA harian. Belum ada dokumen, jadi
 * rekonsiliasi mode asli memakai unggah file laporan dari Mandiri (CSV) di /finance/reconciliation.
 */
export async function fetchStatement(): Promise<never> {
  throw new MandiriApiError("Tarik mutasi otomatis dari Mandiri belum tersedia. Unggah file laporan mutasi di menu Rekonsiliasi.");
}
