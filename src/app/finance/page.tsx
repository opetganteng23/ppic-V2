import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Stat, WelcomeBanner, BannerLink } from "@/components/ui";
import { fmtIdr, todayWib, wibToDate } from "@/lib/time";

export const metadata = { title: "Finance" };

export default async function FinanceHome() {
  await requireRole("FINANCE", "ADMIN");
  const monthStart = wibToDate(todayWib().slice(0, 8) + "01", "00:00");
  const [pending, unpaid, refunds, month, noTax] = await Promise.all([
    prisma.payment.count({ where: { status: "PENDING_VALIDATION" } }),
    prisma.payment.aggregate({ where: { status: "UNPAID", expiresAt: { gt: new Date() } }, _sum: { amount: true }, _count: true }),
    prisma.refund.count({ where: { status: { in: ["REQUESTED", "APPROVED"] } } }),
    prisma.payment.aggregate({ where: { status: "PAID", validatedAt: { gte: monthStart } }, _sum: { amount: true }, _count: true }),
    prisma.payment.count({ where: { status: "PAID", taxInvoiceNumber: null } }),
  ]);
  return (
    <>
      <WelcomeBanner title="Finance" subtitle="Pembayaran, invoice perusahaan, refund, dan laporan keuangan." actions={<BannerLink href="/report">Buka laporan</BannerLink>} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Link href="/finance/payments"><Stat label="Perlu validasi" value={pending} /></Link>
        <Stat label="Tagihan berjalan" value={fmtIdr(unpaid._sum.amount ?? 0)} hint={`${unpaid._count} tagihan`} />
        <Stat label="Diterima bulan ini" value={fmtIdr(month._sum.amount ?? 0)} hint={`${month._count} pembayaran`} />
        <Link href="/finance/refunds"><Stat label="Refund diproses" value={refunds} /></Link>
        <Link href="/finance/payments?tab=tax"><Stat label="Belum ada faktur pajak" value={noTax} /></Link>
      </div>
    </>
  );
}
