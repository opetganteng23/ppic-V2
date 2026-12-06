import "server-only";
import { env } from "../env";
import type { PaymentMethod } from "@/generated/prisma/enums";
import type { PaymentProvider, ProviderId } from "./types";
import { dokuProvider } from "./doku";
import { mandiriProvider } from "./mandiri/provider";

/** Semua provider yang dikenal. Menambah bank lain = tambah adapter di sini. */
export const PROVIDERS: Record<ProviderId, PaymentProvider> = {
  DOKU: dokuProvider,
  MANDIRI_VA: mandiriProvider,
};

/** Provider online yang dipilih lewat PAYMENT_PROVIDER, atau null bila tidak ada / belum siap. */
export function activeProvider(): PaymentProvider | null {
  const choice = env.paymentProvider;
  const p = choice === "mandiri_va" ? mandiriProvider : choice === "doku" ? dokuProvider : null;
  return p && p.enabled() ? p : null;
}

/** Provider untuk pembayaran yang sudah dibuat (mis. VA Mandiri tetap dicek walau provider aktif diganti). */
export function providerForMethod(method: PaymentMethod): PaymentProvider | null {
  return method === "DOKU" ? dokuProvider : method === "MANDIRI_VA" ? mandiriProvider : null;
}

export const METHOD_LABEL: Record<PaymentMethod, string> = {
  DOKU: "DOKU (VA/kartu)",
  TRANSFER: "Transfer manual",
  QRIS: "QRIS",
  MANDIRI_VA: "VA Mandiri",
};
