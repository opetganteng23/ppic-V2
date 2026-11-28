import "server-only";
import { prisma } from "./prisma";
import type { PriceOverrides } from "./pricing";

/** Harga kontrak perusahaan yang berlaku pada tanggal sesi. */
export async function pricesFor(companyId: string | null, at: Date): Promise<PriceOverrides> {
  const table: PriceOverrides = {};
  if (companyId) {
    const contracts = await prisma.contractPrice.findMany({
      where: { companyId, validFrom: { lte: at }, OR: [{ validTo: null }, { validTo: { gte: at } }] },
      orderBy: { validFrom: "asc" },
    });
    for (const c of contracts) table[c.priceKey] = c.amount;
  }
  return table;
}

export class DiscountError extends Error {}

/** Validasi kode diskon dan hitung potongannya (tanpa menaikkan usedCount). */
export async function evaluateDiscount(code: string | undefined | null, subtotal: number) {
  if (!code) return { code: null, amount: 0 };
  const d = await prisma.discountCode.findUnique({ where: { code: code.trim().toUpperCase() } });
  const now = new Date();
  if (!d || !d.isActive) throw new DiscountError("Kode diskon tidak ditemukan");
  if ((d.validFrom && d.validFrom > now) || (d.validTo && d.validTo < now)) throw new DiscountError("Kode diskon tidak berlaku saat ini");
  if (d.maxUses != null && d.usedCount >= d.maxUses) throw new DiscountError("Kuota kode diskon sudah habis");
  const amount = Math.min(subtotal, d.percentOff ? Math.round((subtotal * d.percentOff) / 100) : (d.amountOff ?? 0));
  return { code: d.code, amount };
}

/** Pakai kode diskon secara atomik (menolak bila kuota habis karena race). */
export async function consumeDiscount(tx: { $executeRaw: typeof prisma.$executeRaw }, code: string) {
  const n = await tx.$executeRaw`UPDATE "DiscountCode" SET "usedCount" = "usedCount" + 1
    WHERE "code" = ${code} AND "isActive" AND ("maxUses" IS NULL OR "usedCount" < "maxUses")`;
  if (!n) throw new DiscountError("Kuota kode diskon sudah habis");
}

/** Besar tagihan pertama: DP bila perusahaan punya depositPercent, selain itu penuh. */
export async function firstPayment(companyId: string | null, total: number): Promise<{ amount: number; kind: "FULL" | "DEPOSIT" }> {
  if (!companyId) return { amount: total, kind: "FULL" };
  const c = await prisma.company.findUnique({ where: { id: companyId }, select: { depositPercent: true } });
  if (!c?.depositPercent || c.depositPercent >= 100) return { amount: total, kind: "FULL" };
  return { amount: Math.round((total * c.depositPercent) / 100), kind: "DEPOSIT" };
}
