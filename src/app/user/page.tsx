import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { ACTIVE_STATUSES, STATUS_LABEL } from "@/lib/bookings";
import { Alert, ButtonLink, Card, PageHeader, StatusBadge, Stat } from "@/components/ui";
import { DOC_LABEL, EXPIRY_REMINDER_DAYS } from "@/lib/documents";
import { dayDiff, fmtRange, fmtShortDate, todayWib, wibDateKey, fmtIdr, fmtDateTime } from "@/lib/time";

export const metadata = { title: "Beranda" };

export default async function UserHome() {
  const me = await requireRole("USER");
  const [profile, upcoming, unpaid, completed] = await Promise.all([
    prisma.profile.findUnique({ where: { userId: me.id }, include: { documents: { where: { supersededAt: null } } } }),
    prisma.booking.findMany({ where: { userId: me.id, status: { in: [...ACTIVE_STATUSES] }, endAt: { gte: new Date() } }, include: { simulator: true, program: true }, orderBy: { startAt: "asc" }, take: 5 }),
    prisma.payment.findMany({ where: { booking: { userId: me.id }, status: "UNPAID", expiresAt: { gt: new Date() } }, include: { booking: true }, orderBy: { expiresAt: "asc" } }),
    prisma.booking.findMany({ where: { userId: me.id, status: "COMPLETED" }, select: { startAt: true, endAt: true } }),
  ]);
  const simHours = completed.reduce((h, b) => h + (b.endAt.getTime() - b.startAt.getTime()) / 3_600_000, 0);
  const expiring = (profile?.documents ?? []).filter((d) => d.expiresAt && dayDiff(todayWib(), wibDateKey(d.expiresAt)) <= Math.max(...EXPIRY_REMINDER_DAYS));

  return (
    <>
      <PageHeader title={`Halo, ${me.fullName}`} actions={<ButtonLink href="/user/booking/new">+ Booking baru</ButtonLink>} />
      <div className="space-y-4">
        {profile?.status !== "APPROVED" && (
          <Alert tone="amber">
            Profil Anda {profile?.status === "REJECTED" ? "ditolak" : "belum diverifikasi"}. Lengkapi <Link href="/user/profile" className="underline">profil</Link> dan{" "}
            <Link href="/user/documents" className="underline">dokumen</Link> agar booking bisa langsung dibayar tanpa menunggu verifikasi.
          </Alert>
        )}
        {expiring.map((d) => {
          const left = dayDiff(todayWib(), wibDateKey(d.expiresAt!));
          return (
            <Alert key={d.id} tone={left < 0 ? "red" : "amber"}>
              {DOC_LABEL[d.type]} {left < 0 ? "sudah kedaluwarsa" : `akan kedaluwarsa dalam ${left} hari`} ({fmtShortDate(d.expiresAt)}).{" "}
              <Link href="/user/documents" className="underline">Perbarui dokumen</Link>
            </Alert>
          );
        })}
        {unpaid.map((p) => (
          <Alert key={p.id} tone="blue">
            Tagihan {p.booking.code} sebesar <b>{fmtIdr(p.amount)}</b> jatuh tempo {fmtDateTime(p.expiresAt)}.{" "}
            <Link href={`/user/bookings/${p.bookingId}`} className="underline">Bayar sekarang</Link>
          </Alert>
        ))}
      </div>
      <div className="my-6 grid gap-4 sm:grid-cols-3">
        <Stat label="Booking aktif" value={upcoming.length} />
        <Stat label="Sesi selesai" value={completed.length} />
        <Stat label="Jam simulator" value={simHours.toFixed(1)} hint={<Link href="/user/progress" className="underline">Lihat progres</Link>} />
      </div>
      <Card title="Jadwal mendatang" actions={<Link href="/user/bookings" className="text-sm text-blue-700 hover:underline">Semua booking</Link>}>
        {upcoming.length === 0 ? (
          <p className="text-sm text-zinc-500">Belum ada jadwal. <Link href="/user/booking/new" className="text-blue-700 underline">Buat booking</Link></p>
        ) : (
          <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {upcoming.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div>
                  <Link href={`/user/bookings/${b.id}`} className="font-medium hover:underline">
                    {b.code} · {b.leaseType === "WET" ? b.program?.name : "Dry lease"} · {b.simulator.name}
                  </Link>
                  <div className="text-sm text-zinc-500">{fmtRange(b.startAt, b.endAt)}</div>
                </div>
                <StatusBadge status={b.status} label={STATUS_LABEL[b.status]} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
