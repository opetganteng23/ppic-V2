"use client";
import Link from "next/link";
import { useEffect, useState } from "react";

type Sim = { id: string; name: string; category: string; deviceType: string };
type Day = { date: string; sessions: { session: string; free: number; total: number; maintenance: boolean }[] };
const LABEL: Record<string, string> = { MORNING: "Pagi", AFTERNOON: "Siang", FULL_DAY: "Full day" };

function addDays(key: string, n: number) {
  const [y, m, d] = key.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1, d + n));
  return t.toISOString().slice(0, 10);
}
function todayWib() {
  return new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);
}
function fmtDay(key: string) {
  const [y, m, d] = key.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
}

export function PublicCalendar({ simulators }: { simulators: Sim[] }) {
  const [simId, setSimId] = useState(simulators[0]?.id ?? "");
  const [from, setFrom] = useState(todayWib());
  const [days, setDays] = useState<Day[] | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (!simId) return;
    let alive = true;
    fetch(`/api/availability?simulatorId=${simId}&from=${from}&days=14`)
      .then((r) => r.json())
      .then((d) => {
        if (!alive) return;
        if (d.ok) { setDays(d.data); setErr(""); } else setErr(d.error ?? "Gagal memuat");
      })
      .catch(() => alive && setErr("Gagal memuat"));
    return () => { alive = false; };
  }, [simId, from]);

  if (!simulators.length) return <p className="mt-6 text-sm">Belum ada simulator aktif.</p>;
  const sessions = ["MORNING", "AFTERNOON"];

  return (
    <div className="mt-6">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <select value={simId} onChange={(e) => { setDays(null); setSimId(e.target.value); }} className="rounded-md border border-zinc-300 px-2 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-900">
          {simulators.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.category} {s.deviceType})</option>)}
        </select>
        <button onClick={() => { setDays(null); setFrom(addDays(from, -14)); }} disabled={from <= todayWib()} className="rounded-md border px-3 py-1.5 text-sm disabled:opacity-40">‹ Sebelumnya</button>
        <button onClick={() => { setDays(null); setFrom(addDays(from, 14)); }} className="rounded-md border px-3 py-1.5 text-sm">Berikutnya ›</button>
      </div>
      {err && <p className="text-sm text-red-600">{err}</p>}
      {!days && !err && <p className="text-sm text-zinc-500">Memuat…</p>}
      {days && (
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
          {days.map((d) => (
            <div key={d.date} className="rounded-lg border border-zinc-200 p-2 text-xs dark:border-zinc-800">
              <div className="mb-1 font-semibold">{fmtDay(d.date)}</div>
              {sessions.map((sn) => {
                const s = d.sessions.find((x) => x.session === sn);
                if (!s) return null;
                const cls = s.maintenance ? "bg-zinc-200 text-zinc-600 dark:bg-zinc-800" : s.free === 0 ? "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200" : "bg-green-100 text-green-800 dark:bg-green-950 dark:text-green-200";
                return (
                  <div key={sn} className={`mb-1 rounded px-1.5 py-1 ${cls}`}>
                    {LABEL[sn]}: {s.maintenance ? "Perawatan" : s.free === 0 ? "Penuh" : `${s.free}/${s.total} kosong`}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      )}
      <p className="mt-4 text-sm"><Link href="/user/booking/new" className="text-blue-700 underline">Booking slot →</Link></p>
    </div>
  );
}
