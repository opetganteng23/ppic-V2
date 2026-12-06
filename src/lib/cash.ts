import "server-only";
import { prisma } from "./prisma";

/**
 * Kas masuk dalam rentang [from, to): pembayaran booking yang LUNAS (menurut tanggal bayar,
 * termasuk yang kemudian direfund, sama seperti laporan) + pelunasan invoice perusahaan.
 * Dipakai kartu dashboard admin/finance agar angkanya sama dengan "Kas masuk" di Laporan.
 */
export async function cashIn(from: Date, to: Date = new Date(8.64e15)) {
  const [pay, inv] = await Promise.all([
    prisma.payment.aggregate({ where: { status: { in: ["PAID", "REFUNDED"] }, paidAt: { gte: from, lt: to } }, _sum: { amount: true }, _count: true }),
    prisma.companyInvoice.aggregate({ where: { status: "PAID", paidAt: { gte: from, lt: to } }, _sum: { total: true }, _count: true }),
  ]);
  return {
    amount: (pay._sum.amount ?? 0) + (inv._sum.total ?? 0),
    payments: pay._count,
    invoices: inv._count,
  };
}
