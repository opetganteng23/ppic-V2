import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Card, Stat, StatusBadge, Table, Td, WelcomeBanner, BannerLink } from "@/components/ui";
import { STATUS_LABEL } from "@/lib/bookings";
import { addDaysKey, msSince, fmtDateTime, fmtIdr, fmtRange, todayWib, wibToDate } from "@/lib/time";

export const metadata = { title: "Dashboard admin" };

export default async function AdminDashboard() {
  await requireRole("ADMIN");
  const today = todayWib();
  const dayStart = wibToDate(today, "00:00");
  const weekEnd = wibToDate(addDaysKey(today, 7), "00:00");
  const monthStart = wibToDate(today.slice(0, 8) + "01", "00:00");
  const [pendingReview, pendingDocs, pendingProfiles, pendingPay, upcoming, unassigned, revenue, cron] = await Promise.all([
    prisma.booking.count({ where: { status: "PENDING_REVIEW" } }),
    prisma.document.count({ where: { status: "PENDING", supersededAt: null } }),
    prisma.profile.count({ where: { status: "PENDING", user: { role: "USER" } } }),
    prisma.payment.count({ where: { status: "PENDING_VALIDATION" } }),
    prisma.booking.findMany({ where: { status: { in: ["CONFIRMED", "PAYMENT_VALIDATION", "WAIT_PAYMENT", "PENDING_REVIEW"] }, startAt: { gte: dayStart, lt: weekEnd } }, include: { simulator: true, program: true, user: { include: { profile: true } }, instructorBlocks: { where: { releasedAt: null } } }, orderBy: { startAt: "asc" } }),
    prisma.booking.count({ where: { leaseType: "WET", status: { in: ["CONFIRMED", "PAYMENT_VALIDATION", "WAIT_PAYMENT"] }, startAt: { gte: new Date() }, instructorBlocks: { none: { releasedAt: null } } } }),
    prisma.payment.aggregate({ where: { status: "PAID", validatedAt: { gte: monthStart } }, _sum: { amount: true } }),
    prisma.appSetting.findUnique({ where: { key: "cron:lastRun" } }),
  ]);
  const lastCron = (cron?.value as { at?: string } | null)?.at;
  const cronStale = !lastCron || msSince(lastCron) > 26 * 3_600_000;
  return (
    <>
      <WelcomeBanner title="Dashboard admin" subtitle="Antrean verifikasi, booking, dan kondisi simulator hari ini." actions={<BannerLink href="/admin/schedule">Lihat jadwal</BannerLink>} />
      {cronStale && (
        <div className="mb-4">
          <Alert tone="red">Job terjadwal (reminder, kedaluwarsa) belum berjalan dalam 26 jam terakhir{lastCron ? ` — terakhir ${fmtDateTime(new Date(lastCron))}` : ""}. Periksa Vercel Cron & CRON_SECRET.</Alert>
        </div>
      )}
      <div className="mb-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <Link href="/admin/bookings?status=PENDING_REVIEW"><Stat label="Booking perlu verifikasi" value={pendingReview} /></Link>
        <Link href="/admin/verifications"><Stat label="Dokumen / profil menunggu" value={`${pendingDocs} / ${pendingProfiles}`} /></Link>
        <Link href="/finance/payments"><Stat label="Pembayaran perlu validasi" value={pendingPay} /></Link>
        <Link href="/admin/bookings?unassigned=1"><Stat label="Wet lease tanpa instruktur" value={unassigned} /></Link>
        <Stat label="Pendapatan bulan ini" value={fmtIdr(revenue._sum.amount ?? 0)} />
      </div>
      <Card title="Jadwal 7 hari ke depan">
        <Table head={["Jadwal", "Booking", "Peserta", "Layanan", "Instruktur", "Status"]} empty="Tidak ada jadwal">
          {upcoming.map((b) => (
            <tr key={b.id}>
              <Td>{fmtRange(b.startAt, b.endAt)}</Td>
              <Td><Link href={`/admin/bookings/${b.id}`} className="text-brand-700 hover:underline">{b.code}</Link></Td>
              <Td>{b.user.profile?.fullName}</Td>
              <Td>{b.leaseType === "WET" ? b.program?.name : "Dry"} · {b.simulator.code}</Td>
              <Td>{b.leaseType === "DRY" ? "-" : b.instructorBlocks.length ? `${b.instructorBlocks.length} orang` : <span className="text-red-600">Belum</span>}</Td>
              <Td><StatusBadge status={b.status} label={STATUS_LABEL[b.status]} /></Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
