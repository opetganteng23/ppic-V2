import "server-only";
import { ProviderNotConfiguredError, type ProviderMode } from "../types";
import { MOCK_BANK_PRIVATE_KEY, MOCK_BANK_PUBLIC_KEY } from "./mock-keys";

/**
 * Konfigurasi konektor Mandiri VA, semuanya dari env (lihat .env.example bagian MANDIRI_*).
 * Tidak ada URL/endpoint bank yang ditebak: MANDIRI_BASE_URL wajib diisi dari dokumen
 * Mandiri untuk mode sandbox/production. Path default mengikuti pola SNAP BI [A2]
 * dan bisa ditimpa per endpoint bila dokumen Mandiri berbeda.
 */
export const CALLBACK_PATH = "/api/payments/mandiri/v1.0/transfer-va/payment";

const pem = (v: string | undefined) => v?.replace(/\\n/g, "\n").trim() || undefined;

export function mandiriMode(): ProviderMode {
  const m = (process.env.MANDIRI_MODE || "mock").toLowerCase();
  return m === "production" ? "production" : m === "sandbox" ? "sandbox" : "mock";
}

export function mandiriConfig() {
  const mode = mandiriMode();
  const cfg = {
    mode,
    baseUrl: (process.env.MANDIRI_BASE_URL || "").replace(/\/$/, ""),
    clientKey: process.env.MANDIRI_CLIENT_ID || "",
    clientSecret: process.env.MANDIRI_CLIENT_SECRET || "",
    partnerId: process.env.MANDIRI_PARTNER_ID || "",
    channelId: process.env.MANDIRI_CHANNEL_ID || "",
    /** Kode perusahaan / prefix VA dari Mandiri (partnerServiceId). Mock: 88908. */
    partnerServiceId: process.env.MANDIRI_PARTNER_SERVICE_ID || (mode === "mock" ? "88908" : ""),
    /** Panjang customerNo (digit). Total VA = prefix + customerNo; cocokkan dengan aturan Mandiri. */
    customerNoLength: Number(process.env.MANDIRI_CUSTOMER_NO_LENGTH || 8),
    vaName: (process.env.MANDIRI_VA_NAME || "PPI CURUG SIMULATOR").slice(0, 40),
    privateKey: pem(process.env.MANDIRI_PRIVATE_KEY),
    bankPublicKey: mode === "mock" ? MOCK_BANK_PUBLIC_KEY : pem(process.env.MANDIRI_BANK_PUBLIC_KEY),
    paths: {
      token: process.env.MANDIRI_PATH_TOKEN || "/v1.0/access-token/b2b",
      createVa: process.env.MANDIRI_PATH_CREATE_VA || "/v1.0/transfer-va/create-va",
      status: process.env.MANDIRI_PATH_STATUS || "/v1.0/transfer-va/status",
    },
    /** Daftar IP/CIDR bank yang boleh memanggil callback (kosong = tidak dicek). */
    ipAllowlist: (process.env.MANDIRI_CALLBACK_IP_ALLOWLIST || "").split(",").map((s) => s.trim()).filter(Boolean),
    /** Toleransi selisih jam X-TIMESTAMP (anti replay). */
    maxSkewSeconds: Number(process.env.MANDIRI_CALLBACK_MAX_SKEW_SECONDS || 300),
    requireHttps: (process.env.MANDIRI_CALLBACK_REQUIRE_HTTPS || (process.env.NODE_ENV === "production" ? "true" : "false")).toLowerCase() === "true",
    /** Kunci simulator (mock saja). */
    mockPrivateKey: MOCK_BANK_PRIVATE_KEY,
  };
  return cfg;
}

export type MandiriConfig = ReturnType<typeof mandiriConfig>;

/** Field wajib untuk memanggil API bank asli (sandbox/production). */
export function assertRealApiConfig(cfg: MandiriConfig) {
  const missing = [
    !cfg.baseUrl && "MANDIRI_BASE_URL",
    !cfg.clientKey && "MANDIRI_CLIENT_ID",
    !cfg.clientSecret && "MANDIRI_CLIENT_SECRET",
    !cfg.partnerId && "MANDIRI_PARTNER_ID",
    !cfg.channelId && "MANDIRI_CHANNEL_ID",
    !cfg.partnerServiceId && "MANDIRI_PARTNER_SERVICE_ID",
    !cfg.privateKey && "MANDIRI_PRIVATE_KEY",
  ].filter(Boolean);
  if (missing.length) throw new ProviderNotConfiguredError(`Konektor Mandiri belum lengkap. Env belum diisi: ${missing.join(", ")}`);
}

/** Mode mock selalu siap; sandbox/production siap bila kredensial + public key bank lengkap. */
export function mandiriReady() {
  const cfg = mandiriConfig();
  if (cfg.mode === "mock") return true;
  try {
    assertRealApiConfig(cfg);
  } catch {
    return false;
  }
  return Boolean(cfg.bankPublicKey);
}
