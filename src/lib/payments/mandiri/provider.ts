import "server-only";
import { prisma } from "../../prisma";
import type { PaymentProvider } from "../types";
import { mandiriConfig, mandiriReady } from "./config";
import { handleMandiriCallback } from "./callback";
import * as api from "./client";
import { mockStatement, mockStatus } from "./mock-bank";
import { vaNumberOf } from "./snap";

/** Nomor VA baru: prefix (partnerServiceId) + customerNo berurutan dari sequence database. */
async function allocateVaNumber() {
  const cfg = mandiriConfig();
  const [{ n }] = await prisma.$queryRaw<{ n: bigint }[]>`SELECT nextval('"MandiriVaCustomerNo_seq"') AS n`;
  const customerNo = n.toString().padStart(cfg.customerNoLength, "0");
  if (customerNo.length > cfg.customerNoLength) throw new Error("Nomor pelanggan VA habis; perbesar MANDIRI_CUSTOMER_NO_LENGTH");
  return vaNumberOf(cfg.partnerServiceId, customerNo);
}

export const mandiriProvider: PaymentProvider = {
  id: "MANDIRI_VA",
  method: "MANDIRI_VA",
  label: "Virtual Account Mandiri",
  description: "Transfer ke nomor Virtual Account Mandiri (ATM, Livin', internet banking, atau transfer antarbank). Booking terkonfirmasi otomatis setelah dana masuk.",
  enabled: mandiriReady,
  mode: () => mandiriConfig().mode,

  async createCharge(input) {
    const cfg = mandiriConfig();
    const vaNumber = await allocateVaNumber();
    if (cfg.mode !== "mock") {
      await api.createVa(cfg, { vaNumber, name: `${cfg.vaName} ${input.customer.name}`.slice(0, 40), amount: input.amount, expiresAt: input.expiresAt, trxId: input.invoiceNumber });
    }
    return { type: "va", vaNumber, bankName: "Bank Mandiri", expiresAt: input.expiresAt };
  },

  async checkStatus(p) {
    const cfg = mandiriConfig();
    if (cfg.mode === "mock") return mockStatus(p.vaNumber);
    if (!p.vaNumber) return { state: "UNKNOWN" };
    const r = await api.inquiryStatus(cfg, { vaNumber: p.vaNumber });
    return r.paid ? { state: "PAID", paidAmount: r.amount ?? undefined, paidAt: r.paidAt, externalRef: r.reference ?? undefined, raw: r.raw } : { state: "UNPAID", raw: r.raw };
  },

  async fetchStatement(dateKey) {
    if (mandiriConfig().mode === "mock") return mockStatement(dateKey);
    return api.fetchStatement();
  },

  handleCallback: handleMandiriCallback,
};
