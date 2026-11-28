import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, cn } from "@/components/ui";
import { addDaysKey, fmtShortDate, fmtTime, todayWib, wibToDate, wibDateKey } from "@/lib/time";
import { weekBounds, wib } from "@/lib/instructor-availability";

export const metadata = { title: "Kalender" };

const DAY = ["Sen", "Sel", "Rab", "Kam", "Jum", "Sab", "Min"];

export default async function CalendarPage(props: PageProps<"/instructor/calendar">) {
  const me = await requireRole("INSTRUCTOR", "ADMIN");
  const sp = await props.searchParams;
  const ref = typeof sp.w === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.w) ? sp.w : todayWib();
  const { start, end } = weekBounds(wibToDate(ref, "12:00"));
  const startKey = wibDateKey(start);
  const days = Array.from({ length: 7 }, (_, i) => addDaysKey(startKey, i));
  const [blocks, maint, pattern] = await Promise.all([
    prisma.instructorBlock.findMany({
      where: { instructorId: me.id, releasedAt: null, startAt: { lt: end }, endAt: { gt: start } },
      include: { booking: { include: { simulator: true, program: true, user: { include: { profile: true } } } } },
      orderBy: { startAt: "asc" },
    }),
    prisma.reservation.findMany({ where: { kind: "MAINTENANCE", releasedAt: null, startAt: { lt: end }, endAt: { gt: start } }, include: { simulator: true } }),
    prisma.instructorSetting.findUnique({ where: { userId: me.id } }),
  ]);
  const overlaps = (s: Date, e: Date, key: string) => s < wibToDate(addDaysKey(key, 1), "00:00") && e > wibToDate(key, "00:00");
  const today = todayWib();

  return (
    <>
      <PageHeader
        title="Kalender mengajar"
        subtitle={`${fmtShortDate(start)} – ${fmtShortDate(new Date(end.getTime() - 1))}`}
        actions={
          <div className="flex gap-2 text-sm">
            <Link className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700" href={`?w=${addDaysKey(startKey, -7)}`}>Minggu lalu</Link>
            <Link className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700" href="?">Minggu ini</Link>
            <Link className="rounded-lg border border-slate-300 px-3 py-2 dark:border-slate-700" href={`?w=${addDaysKey(startKey, 7)}`}>Minggu depan</Link>
          </div>
        }
      />
      <div className="grid gap-3 md:grid-cols-7">
        {days.map((key, i) => {
          const dow = wib(wibToDate(key, "12:00")).getUTCDay();
          const off = pattern && !pattern.workDays.includes(dow);
          const items = blocks.filter((b) => overlaps(b.startAt, b.endAt, key));
          const mt = maint.filter((m) => overlaps(m.startAt, m.endAt, key));
          return (
            <Card key={key} className={cn(off && "opacity-60", key === today && "ring-2 ring-brand-500")}>
              <div className="mb-2 text-sm font-semibold">{DAY[i]} {key.slice(8)}/{key.slice(5, 7)}</div>
              {off && <div className="mb-2 text-xs text-slate-500">Bukan hari kerja</div>}
              <div className="space-y-2">
                {items.map((b) =>
                  b.kind === "ASSIGNMENT" && b.booking ? (
                    <Link key={b.id} href={`/instructor/sessions/${b.booking.id}`} className={cn("block rounded-lg p-2 text-xs", b.acceptedAt ? "bg-brand-50 text-brand-900 dark:bg-brand-950 dark:text-brand-200" : "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200")}>
                      <div className="font-medium">{fmtTime(b.startAt)}–{fmtTime(b.endAt)}</div>
                      <div>{b.booking.program?.name ?? "Dry"} · {b.booking.simulator.name}</div>
                      <div className="truncate">{b.booking.pilotName ?? b.booking.user.profile?.fullName}</div>
                      {!b.acceptedAt && <div className="mt-1 font-medium">Belum dikonfirmasi</div>}
                    </Link>
                  ) : (
                    <div key={b.id} className="rounded-lg bg-slate-100 p-2 text-xs text-slate-600 dark:bg-slate-800 dark:text-slate-300">Tidak tersedia{b.note ? `: ${b.note}` : ""}</div>
                  ),
                )}
                {mt.map((m) => (
                  <div key={m.id} className="rounded-lg bg-red-50 p-2 text-xs text-red-800 dark:bg-red-950 dark:text-red-300">Maintenance {m.simulator.name} {fmtTime(m.startAt)}–{fmtTime(m.endAt)}</div>
                ))}
                {!items.length && !mt.length && !off && <div className="text-xs text-slate-400">Kosong</div>}
              </div>
            </Card>
          );
        })}
      </div>
    </>
  );
}
