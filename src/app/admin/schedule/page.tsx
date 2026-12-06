import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, cn } from "@/components/ui";
import { addMonths, dayKeyOrNull, daysBetween, MAX_RANGE_DAYS, monthLabel, MonthGrid, monthSpan } from "@/components/month-grid";
import { addDaysKey, fmtTime, todayWib, wibDateKey, wibToDate } from "@/lib/time";
import { freeIntervals } from "@/lib/window-finder";

export const metadata = { title: "Jadwal" };

const TONE: Record<string, string> = {
  CONFIRMED: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  PAYMENT_VALIDATION: "bg-brand-100 text-brand-900 dark:bg-brand-950 dark:text-brand-200",
  WAIT_PAYMENT: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  PENDING_REVIEW: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  COMPLETED: "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300",
};
const MAINT_TONE = "bg-rose-100 text-rose-800 dark:bg-rose-950 dark:text-rose-200";
const GUEST_TONE = "bg-violet-100 text-violet-900 dark:bg-violet-950 dark:text-violet-200";
const OPEN_TONE = "border border-dashed border-emerald-400 bg-white text-emerald-800 dark:bg-slate-900 dark:text-emerald-300";

const fmtDayShort = (d: string) => new Date(d + "T00:00:00Z").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

export default async function SchedulePage({ searchParams }: PageProps<"/admin/schedule">) {
  await requireRole("ADMIN");
  const sp = await searchParams;
  const str = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const view = str("view") === "month" ? "month" : str("view") === "range" ? "range" : "week";
  const today = todayWib();
  const picked = dayKeyOrNull(str("from")) ?? today;
  let to = dayKeyOrNull(str("to")) ?? addDaysKey(picked, 13);
  if (to < picked) to = picked;
  const span =
    view === "month" ? monthSpan(picked)
    : view === "range" ? { from: picked, days: Math.min(MAX_RANGE_DAYS, daysBetween(picked, to)) }
    : { from: picked, days: 7 };
  const from = span.from;
  const days = Array.from({ length: span.days }, (_, i) => addDaysKey(from, i));
  const last = days[days.length - 1];
  const start = wibToDate(from, "00:00");
  const end = wibToDate(addDaysKey(last, 1), "00:00");
  const unitId = str("unit");
  const href = (o: Record<string, string>) => `?${new URLSearchParams({ view, from: picked, ...(view === "range" ? { to } : {}), ...(unitId ? { unit: unitId } : {}), ...o })}`;
  const step = (n: number) =>
    view === "month" ? href({ from: addMonths(picked, n) })
    : view === "range" ? href({ from: addDaysKey(from, n * span.days), to: addDaysKey(from, n * span.days + span.days - 1) })
    : href({ from: addDaysKey(from, n * 7) });
  const [allSims, res, openings] = await Promise.all([
    prisma.simulatorUnit.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { code: "asc" }], include: { modes: { select: { deviceType: true } } } }),
    prisma.reservation.findMany({
      where: { releasedAt: null, startAt: { lt: end }, endAt: { gt: start }, ...(unitId ? { unitId } : {}) },
      include: {
        booking: { select: { id: true, code: true, status: true, personCount: true, leaseType: true, program: { select: { name: true } }, user: { select: { profile: { select: { fullName: true } } } }, instructorBlocks: { where: { releasedAt: null }, select: { id: true } } } },
        guestUse: { select: { id: true, guestName: true, purpose: true } },
      },
      orderBy: { startAt: "asc" },
    }),
    // Slot yang dibuka petugas 142 / admin (jadwal tertutup secara default), agar slot kosong yang dibuka terlihat.
    prisma.scheduleOpening.findMany({ where: { closedAt: null, startAt: { lt: end }, endAt: { gt: start }, ...(unitId ? { unitId } : {}) }, select: { id: true, unitId: true, leaseType: true, startAt: true, endAt: true }, orderBy: { startAt: "asc" } }),
  ]);
  const sims = unitId ? allSims.filter((x) => x.id === unitId) : allSims;
  // gabungkan baris per kursi menjadi satu blok per booking/maintenance
  // baris = unit fisik (FFS & FTD berbagi unit yang sama)
  type Block = { key: string; unitId: string; startAt: Date; endAt: Date; seats: number; r: (typeof res)[number] };
  const blocks = new Map<string, Block>();
  for (const r of res) {
    const key = `${r.unitId}|${r.bookingId ?? (r.guestUseId ? "G" + r.guestUseId : "M" + r.startAt.toISOString())}`;
    const b = blocks.get(key);
    if (b) b.seats++;
    else blocks.set(key, { key, unitId: r.unitId, startAt: r.startAt, endAt: r.endAt, seats: 1, r });
  }
  const list = [...blocks.values()];
  // Bagian slot dibuka yang belum terpakai apa pun (sisa kosong).
  const freeOpen = openings.flatMap((o) =>
    freeIntervals([o], list.filter((b) => b.unitId === o.unitId)).filter((w) => w.endAt.getTime() - w.startAt.getTime() >= 30 * 60_000).map((w, i) => ({ key: `${o.id}|${i}`, unitId: o.unitId, leaseType: o.leaseType, ...w })),
  );
  return (
    <>
      <PageHeader title="Jadwal simulator" subtitle="Ketersediaan dihitung langsung dari reservasi aktif. Klik blok atau tanggal untuk melihat detail." />
      <div className="mb-4 flex flex-wrap items-center gap-2 text-sm">
        <div className="flex gap-1 rounded-2xl bg-slate-100 p-1">
          {([["month", "Bulanan"], ["week", "Mingguan"], ["range", "Rentang"]] as const).map(([k, l]) => (
            <Link key={k} href={href({ view: k })} className={cn("rounded-xl px-3 py-1.5 font-medium", view === k ? "bg-white text-brand-800 shadow-sm" : "text-slate-600")}>{l}</Link>
          ))}
        </div>
        <div className="flex gap-1 rounded-2xl bg-slate-100 p-1">
          {[{ id: "", name: "Semua unit" }, ...allSims].map((u) => (
            <Link key={u.id} href={href({ unit: u.id })} className={cn("rounded-xl px-3 py-1.5 font-medium", unitId === u.id ? "bg-white text-brand-800 shadow-sm" : "text-slate-600")}>{u.name}</Link>
          ))}
        </div>
        <span className="font-semibold text-slate-900">
          {view === "month" ? monthLabel(picked) : `${fmtDayShort(from)} – ${fmtDayShort(last)}`} · {list.filter((b) => b.r.kind === "BOOKING").length} sesi
        </span>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5" href={step(-1)} aria-label="Sebelumnya">‹</Link>
          <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 font-medium" href={href({ from: today, to: addDaysKey(today, 13) })}>Hari ini</Link>
          <Link className="rounded-xl border border-slate-200 bg-white px-3 py-1.5" href={step(1)} aria-label="Berikutnya">›</Link>
          <form className="flex flex-wrap items-center gap-1.5">
            <input type="hidden" name="view" value={view} />
            {unitId && <input type="hidden" name="unit" value={unitId} />}
            <input key={picked} type="date" name="from" defaultValue={picked} className="rounded-xl border border-slate-200 bg-white px-2 py-1.5" aria-label="Dari tanggal" />
            {view === "range" && <>s.d.<input key={to} type="date" name="to" defaultValue={to} className="rounded-xl border border-slate-200 bg-white px-2 py-1.5" aria-label="Sampai tanggal" /></>}
            <button className="rounded-xl bg-slate-800 px-3 py-1.5 font-semibold text-white">Tampilkan</button>
          </form>
        </div>
      </div>
      {view === "month" ? (
        <MonthGrid
          from={from}
          days={span.days}
          today={today}
          inside={(d) => d.slice(0, 7) === picked.slice(0, 7)}
          dayHref={(d) => href({ view: "range", from: d, to: d })}
          entries={[
            ...list.map((b) => ({
              date: wibDateKey(b.startAt),
              label: b.r.kind === "MAINTENANCE" ? `${fmtTime(b.startAt)} Maintenance` : b.r.kind === "GUEST_USE" ? `${fmtTime(b.startAt)} Tamu: ${b.r.guestUse?.guestName ?? "-"}` : `${fmtTime(b.startAt)} ${b.r.booking?.user.profile?.fullName ?? "Sesi"}`,
              tone: `border-transparent ${b.r.kind === "MAINTENANCE" ? MAINT_TONE : b.r.kind === "GUEST_USE" ? GUEST_TONE : (TONE[b.r.booking?.status ?? ""] ?? "bg-slate-100 text-slate-700")}`,
            })),
            ...freeOpen.map((o) => ({ date: wibDateKey(o.startAt), label: `${fmtTime(o.startAt)} Dibuka ${o.leaseType}`, tone: OPEN_TONE })),
          ].sort((a, b) => a.date.localeCompare(b.date) || a.label.localeCompare(b.label))}
        />
      ) : (
      <Card>
        <div className="-mx-5 overflow-x-auto">
          <table className="w-full table-fixed text-xs" style={{ minWidth: Math.max(900, 128 + days.length * 120) }}>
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
                      {[
                        ...list.filter((b) => b.unitId === s.id && wibDateKey(b.startAt) <= d && wibDateKey(new Date(b.endAt.getTime() - 1)) >= d).map((b) => ({ at: b.startAt.getTime(), node:
                          b.r.kind === "MAINTENANCE" ? (
                            <div key={b.key} className={cn("rounded px-1.5 py-1", MAINT_TONE)}>🔧 {fmtTime(b.startAt)}–{fmtTime(b.endAt)} · {b.r.note ?? "Maintenance"}</div>
                          ) : b.r.kind === "GUEST_USE" ? (
                            <Link key={b.key} href="/ops/guests" className={cn("block rounded px-1.5 py-1 hover:opacity-80", GUEST_TONE)}>
                              {fmtTime(b.startAt)}–{fmtTime(b.endAt)} · {b.r.mode ? <><b>{b.r.mode}</b> · </> : null}Tamu
                              <div className="truncate">{b.r.guestUse?.guestName}</div>
                              <div className="truncate opacity-70">{b.r.guestUse?.purpose}</div>
                            </Link>
                          ) : b.r.booking ? (
                            <Link key={b.key} href={`/admin/bookings/${b.r.booking.id}`} className={cn("block rounded px-1.5 py-1 hover:opacity-80", TONE[b.r.booking.status] ?? "bg-slate-100")}>
                              {fmtTime(b.startAt)}–{fmtTime(b.endAt)} · <b>{b.r.mode}</b> · {b.seats}/{s.seatCount}
                              <div className="truncate">{b.r.booking.user.profile?.fullName}</div>
                              <div className="truncate opacity-70">{b.r.booking.leaseType === "WET" ? b.r.booking.program?.name : "Dry"}{b.r.booking.status === "COMPLETED" ? " · selesai" : ""}{b.r.booking.leaseType === "WET" && !b.r.booking.instructorBlocks.length ? " · ⚠ instruktur" : ""}</div>
                            </Link>
                          ) : null })),
                        ...freeOpen.filter((o) => o.unitId === s.id && wibDateKey(o.startAt) === d).map((o) => ({ at: o.startAt.getTime(), node: (
                          <div key={o.key} className={cn("rounded px-1.5 py-1", OPEN_TONE)}>{fmtTime(o.startAt)}–{fmtTime(o.endAt)} · Dibuka {o.leaseType === "WET" ? "training" : "dry"}<div className="opacity-70">kosong</div></div>
                        ) })),
                      ].sort((a, b) => a.at - b.at).map((x) => x.node)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="mt-3 text-xs text-slate-500">Hijau = terkonfirmasi · Biru = validasi bayar · Kuning = menunggu bayar/verifikasi (ditahan sementara) · Abu = selesai · Ungu = tamu · Merah muda = maintenance · Garis putus hijau = slot dibuka, masih kosong</p>
      </Card>
      )}
    </>
  );
}
