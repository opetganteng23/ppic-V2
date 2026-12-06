/**
 * Kontrak provider pembayaran. Logika booking (hold/expiry slot, DP/pelunasan,
 * bayar terlambat → refund, audit) TIDAK tahu provider apa yang dipakai:
 * semuanya lewat `applyGatewayPayment` di ./index.ts. Provider hanya bertugas
 * menerbitkan tagihan, mengecek status, dan memverifikasi callback.
 */
import type { PaymentMethod } from "@/generated/prisma/enums";

export type ProviderId = "DOKU" | "MANDIRI_VA";
export type ProviderMode = "mock" | "sandbox" | "production";

export type ChargeInput = {
  paymentId: string;
  invoiceNumber: string;
  amount: number; // IDR, bilangan bulat
  expiresAt: Date;
  customer: { name: string; email: string };
  returnUrl: string;
};

export type Charge =
  | { type: "redirect"; url: string; externalRef?: string }
  | { type: "va"; vaNumber: string; bankName: string; expiresAt: Date; externalRef?: string };

export type StatusResult = {
  state: "PAID" | "UNPAID" | "EXPIRED" | "UNKNOWN";
  paidAmount?: number;
  paidAt?: Date;
  externalRef?: string;
  raw?: unknown;
};

/** Satu baris mutasi rekening (dari file laporan bank atau API). */
export type StatementLine = {
  txnAt: Date;
  vaNumber: string | null;
  amount: number;
  reference: string | null;
  description: string | null;
  raw?: Record<string, string>;
};

/** Permintaan HTTP masuk yang sudah dibaca mentah (agar signature dihitung dari byte asli). */
export type InboundRequest = {
  headers: Headers;
  rawBody: string;
  /** Path relatif endpoint, mis. /api/payments/mandiri/v1.0/transfer-va/payment */
  path: string;
  method: string;
  ip: string | null;
  /** "https" / "http" (dari x-forwarded-proto di belakang Vercel). */
  proto: string | null;
  /** true hanya untuk simulator sandbox internal (melewati cek IP & HTTPS, BUKAN signature). */
  internal?: boolean;
};

export type CallbackResponse = { status: number; body: unknown };

export interface PaymentProvider {
  id: ProviderId;
  /** Nilai Payment.method yang dicatat untuk pembayaran lewat provider ini. */
  method: PaymentMethod;
  label: string;
  /** Teks singkat untuk pengguna di halaman pembayaran. */
  description: string;
  enabled(): boolean;
  mode(): ProviderMode;
  createCharge(input: ChargeInput): Promise<Charge>;
  checkStatus?(p: { invoiceNumber: string; vaNumber: string | null; externalRef: string | null; amount: number }): Promise<StatusResult>;
  /** Ambil mutasi satu hari (YYYY-MM-DD, WIB) untuk rekonsiliasi otomatis, bila provider mendukung. */
  fetchStatement?(dateKey: string): Promise<StatementLine[]>;
  handleCallback(req: InboundRequest): Promise<CallbackResponse>;
}

export class PaymentError extends Error {}
export class ProviderNotConfiguredError extends PaymentError {}
