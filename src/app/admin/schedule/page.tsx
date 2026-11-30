import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, cn } from "@/components/ui";
import { addDaysKey, fmtTime, todayWib, wibDateKey, wibToDate } from "@/lib/time";

export const metadata = { title: "Jadwal" };

const TONE: Record<string, string> = {
  CONFIRMED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  PAYMENT_VALIDATION: "bg-brand-100 text-brand-900 dark:bg-brand-950 dark:text-brand-200",
  WAIT_PAYMENT: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  PENDING_REVIEW: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
};

export default async function SchedulePage({ searchParams }: PageProps<"/admin/schedule">) {
  await requireRole("ADMIN");
  const sp = await searchParams;
  const from = typeof sp.from === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.from) ? sp.from : todayWib();
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(from, i));
  const start = wibToDate(from, "00:00");
  const end = wibToDate(addDaysKey(from, 7), "00:00");
  const [sims, res] = await Promise.all([
    prisma.simulatorUnit.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { code: "asc" }], include: { modes: { select: { deviceType: true } } } }),
    prisma.reservation.findMany({
      where: { releasedAt: null, startAt: { lt: end }, endAt: { gt: start } },
      include: { booking: { select: { id: true, code: true, status: true, personCount: true, leaseType: true, program: { select: { name: true } }, user: { select: { profile: { select: { fullName: true } } } }, instructorBlocks: { where: { releasedAt: null }, select: { id: true } } } } },
      orderBy: { startAt: "asc" },
    }),
  ]);
  // gabungkan baris per kursi menjadi satu blok per booking/maintenance
  // baris = unit fisik (FFS & FTD berbagi unit yang sama)
  type Block = { key: string; unitId: string; startAt: Date; endAt: Date; seats: number; r: (typeof res)[number] };
  const blocks = new Map<string, Block>();
  for (const r of res) {
    const key = `${r.unitId}|${r.bookingId ?? "M" + r.startAt.toISOString()}`;
    const b = blocks.get(key);
    if (b) b.seats++;
    else blocks.set(key, { key, unitId: r.unitId, startAt: r.startAt, endAt: r.endAt, seats: 1, r });
  }
  const list = [...blocks.values()];
  return (
    <>
      <PageHeader
        title="Jadwal simulator"
        subtitle="Ketersediaan dihitung langsung dari reservasi aktif. Klik blok untuk membuka booking."
        actions={
          <div className="flex gap-2 text-sm">
            <Link className="rounded border px-3 py-1" href={`?from=${addDaysKey(from, -7)}`}>Minggu lalu</Link>
            <Link className="rounded border px-3 py-1" href="?">Hari ini</Link>
            <Link className="rounded border px-3 py-1" href={`?from=${addDaysKey(from, 7)}`}>Minggu depan</Link>
          </div>
        }
      />
      <Card>
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full min-w-[900px] table-fixed text-xs">
            <thead>
              <tr>
                <th className="w-32 px-2 py-2 text-left">Unit</th>
                {days.map((d) => (
                  <th key={d} className="px-2 py-2 text-left font-medium">{new Date(d + "T00:00:00Z").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
              {sims.map((s) => (
                <tr key={s.id}>
                  <td className="px-2 py-2 align-top font-medium">{s.name}<div className="text-slate-500">{s.seatCount} kursi · {s.modes.map((m) => m.deviceType).join("/")}</div></td>
                  {days.map((d) => (
                    <td key={d} className="space-y-1 px-1 py-1 align-top">
                      {list
                        .filter((b) => b.unitId === s.id && wibDateKey(b.startAt) <= d && wibDateKey(new Date(b.endAt.getTime() - 1)) >= d)
                        .map((b) =>
                          b.r.kind === "MAINTENANCE" ? (
                            <div key={b.key} className="rounded bg-slate-200 px-1.5 py-1 text-slate-700 dark:bg-slate-800 dark:text-slate-300">🔧 {b.r.note}</div>
                          ) : (
                            <Link key={b.key} href={`/admin/bookings/${b.r.booking?.id}`} className={cn("block rounded px-1.5 py-1 hover:opacity-80", TONE[b.r.booking?.status ?? ""] ?? "bg-slate-100")}>
                              {fmtTime(b.startAt)}–{fmtTime(b.endAt)} · <b>{b.r.mode}</b> · {b.seats}/{s.seatCount}
                              <div className="truncate">{b.r.booking?.user.profile?.fullName}</div>
                              <div className="truncate opacity-70">{b.r.booking?.leaseType === "WET" ? b.r.booking.program?.name : "Dry"}{b.r.booking?.leaseType === "WET" && !b.r.booking.instructorBlocks.length ? " · ⚠ instruktur" : ""}</div>
                            </Link>
                          ),
                        )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Hijau = terkonfirmasi · Biru = validasi bayar · Kuning = menunggu bayar/verifikasi (ditahan sementara) · Abu = maintenance</p>
      </Card>
    </>
  );
}
