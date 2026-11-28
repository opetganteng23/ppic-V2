"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

type Sim = { id: string; name: string; category: string; deviceType: string };
type Day = { date: string; sessions: { session: string; free: number; total: number; maintenance: boolean }[] };
const LABEL: Record<string, string> = { MORNING: "Pagi", AFTERNOON: "Siang" };
const TIME: Record<string, string> = { MORNING: "07.30–11.30", AFTERNOON: "11.45–15.45" };

function addDays(key: string, n: number) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}
function todayWib() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}
function dayParts(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d));
  return {
    wd: t.toLocaleDateString("id-ID", { weekday: "short", timeZone: "UTC" }),
    day: d,
    mon: t.toLocaleDateString("id-ID", { month: "short", timeZone: "UTC" }),
    weekend: t.getUTCDay() === 0 || t.getUTCDay() === 6,
  };
}

/** Status kursi per sesi: 0/2 tersedia, 1/2 sisa 1 kursi (bisa bergabung), 2/2 penuh. */
export function seatState(s: { free: number; total: number; maintenance: boolean }) {
  const taken = Math.max(0, s.total - s.free);
  if (s.maintenance) return { tone: "maint", text: "Perawatan", taken, short: "Maint." } as const;
  if (s.free <= 0) return { tone: "full", text: "Penuh", taken, short: `${taken}/${s.total}` } as const;
  if (taken > 0) return { tone: "partial", text: `Sisa ${s.free} kursi`, taken, short: `${taken}/${s.total}` } as const;
  return { tone: "free", text: "Tersedia", taken, short: `${taken}/${s.total}` } as const;
}

export const SEAT_TONE = {
  free: "border-emerald-200 bg-emerald-50 text-emerald-800 hover:border-emerald-400",
  partial: "border-amber-200 bg-amber-50 text-amber-900 hover:border-amber-400",
  full: "border-red-200 bg-red-50 text-red-800",
  maint: "border-slate-200 bg-slate-100 text-slate-500",
} as const;

export function SeatDots({ taken, total, tone }: { taken: number; total: number; tone: keyof typeof SEAT_TONE }) {
  const on = tone === "full" ? "bg-red-500" : tone === "partial" ? "bg-amber-500" : "bg-emerald-500";
  return (
    <span className="inline-flex shrink-0 gap-0.5" aria-hidden="true">
      {Array.from({ length: total }, (_, i) => (
        <span key={i} className={`h-2 w-2 rounded-full ${i < taken ? on : "border border-current/40 bg-white"}`} />
      ))}
    </span>
  );
}

export function SeatLegend() {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-slate-600">
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-emerald-300 bg-emerald-50" /> 0/2 tersedia</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-amber-300 bg-amber-50" /> 1/2 sisa 1 kursi (bisa bergabung)</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-red-300 bg-red-50" /> 2/2 penuh</span>
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-3 rounded border border-slate-300 bg-slate-100" /> perawatan</span>
    </div>
  );
}

export function PublicCalendar({ simulators, days: span = 14 }: { simulators: Sim[]; days?: number }) {
  const [simId, setSimId] = useState(simulators[0]?.id ?? "");
  const [from, setFrom] = useState(todayWib());
  const [days, setDays] = useState<Day[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!simId) return;
    let alive = true;
    fetch(`/api/availability?simulatorId=${simId}&from=${from}&days=${span}`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d.ok) {
          setDays(d.data);
          setErr("");
        } else setErr(d.error ?? "Gagal memuat");
      })
      .catch(() => alive && setErr("Gagal memuat"));
    return () => {
      alive = false;
    };
  }, [simId, from, span]);

  if (!simulators.length) return <p className="mt-6 text-sm">Belum ada simulator aktif.</p>;
  const sim = simulators.find((s) => s.id === simId);
  const go = (n: number) => {
    setDays(null);
    setFrom(addDays(from, n));
  };

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-2xl bg-slate-100 p-1">
          {simulators.map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setDays(null);
                setSimId(s.id);
              }}
              className={`rounded-xl px-3 py-1.5 text-sm font-medium transition ${s.id === simId ? "bg-white text-brand-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}
            >
              {s.name}
            </button>
          ))}
        </div>
        <div className="ml-auto flex gap-1.5">
          <button onClick={() => go(-span)} disabled={from <= todayWib()} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium shadow-sm transition hover:bg-slate-50 disabled:opacity-40" aria-label="Sebelumnya">‹</button>
          <button onClick={() => go(span)} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium shadow-sm transition hover:bg-slate-50" aria-label="Berikutnya">›</button>
        </div>
      </div>
      {sim && <p className="mb-3 text-xs text-slate-500">{sim.category === "BOEING" ? "Boeing" : "Airbus"} {sim.deviceType} · angka = kursi terisi per sesi. Training wet lease maksimal 2 orang per sesi; dry lease memakai seluruh simulator.</p>}
      {err && <p className="text-sm text-red-600">{err}</p>}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">
        {(days ?? Array.from({ length: span }, (_, i) => ({ date: addDays(from, i), sessions: [] as Day["sessions"] }))).map((d, idx) => {
          const p = dayParts(d.date);
          return (
            <div key={d.date} className="animate-fade-up rounded-2xl border border-slate-200/80 bg-white p-2.5 shadow-[0_1px_2px_rgb(15_23_42/0.04)]" style={{ animationDelay: `${idx * 25}ms` }}>
              <div className="mb-2 flex items-baseline justify-between px-0.5">
                <span className={`text-[11px] font-semibold uppercase tracking-wide ${p.weekend ? "text-red-500" : "text-slate-500"}`}>{p.wd}</span>
                <span className="text-sm font-semibold text-slate-900">
                  {p.day} <span className="text-xs font-normal text-slate-500">{p.mon}</span>
                </span>
              </div>
              {!days ? (
                <div className="space-y-1.5">
                  <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
                  <div className="h-12 animate-pulse rounded-xl bg-slate-100" />
                </div>
              ) : (
                <div className="space-y-1.5">
                  {["MORNING", "AFTERNOON"].map((sn) => {
                    const s = d.sessions.find((x) => x.session === sn);
                    if (!s) return null;
                    const st = seatState(s);
                    return (
                      <div key={sn} title={`${LABEL[sn]} ${TIME[sn]} WIB · ${st.text}`} className={`rounded-xl border px-2 py-1.5 text-[11px] leading-tight transition ${SEAT_TONE[st.tone]}`}>
                        <div className="flex items-center justify-between gap-1">
                          <span className="font-semibold">{LABEL[sn]}</span>
                          <span className="font-semibold tabular-nums">{st.short}</span>
                        </div>
                        <div className="mt-1 flex items-center justify-between gap-1">
                          <span className="truncate opacity-80">{st.text}</span>
                          {st.tone !== "maint" && <SeatDots taken={st.taken} total={s.total} tone={st.tone} />}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </div>
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <SeatLegend />
        <Link href="/user/booking/new" className="inline-flex items-center gap-1.5 rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white shadow-sm transition hover:-translate-y-0.5 hover:bg-brand-800">
          Booking sekarang
        </Link>
      </div>
    </div>
  );
}
