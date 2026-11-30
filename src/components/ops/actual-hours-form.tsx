"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { actualHistoryAction, setActualHoursAction } from "@/app/ops/actions";
import { addDays, durationLabel, hmOf, isoAt, keyOf, minOf, parseHm, rangeLabel } from "./time";

type Target = { type: "booking" | "guest"; id: string };
type History = { at: string; by: string; message: string | null }[];

/**
 * Edit jam aktual (mulai/selesai di perangkat). Bisa diubah kapan saja; setiap perubahan
 * tercatat di audit log dan riwayatnya bisa dibuka di sini.
 */
export function ActualHoursForm({ target, startAt, endAt, actualStartAt, actualEndAt, onSaved, compact }: {
  target: Target;
  startAt: string;
  endAt: string;
  actualStartAt: string | null;
  actualEndAt: string | null;
  onSaved?: (message: string) => void;
  compact?: boolean;
}) {
  const s0 = actualStartAt ?? startAt;
  const e0 = actualEndAt ?? endAt;
  const [date, setDate] = useState(keyOf(s0));
  const [from, setFrom] = useState(hmOf(minOf(s0)));
  const [to, setTo] = useState(hmOf(minOf(e0)));
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const a = parseHm(from || "00:00");
  const b = parseHm(to || "00:00");
  const sIso = isoAt(date, a);
  const eIso = isoAt(b <= a ? addDays(date, 1) : date, b);
  const dur = new Date(eIso).getTime() - new Date(sIso).getTime();
  const sched = new Date(endAt).getTime() - new Date(startAt).getTime();

  function save(reset = false) {
    start(async () => {
      const r = await setActualHoursAction(target, reset ? null : sIso, reset ? null : eIso, note);
      setMsg({ ok: r.ok, text: r.ok ? r.message : r.error });
      if (r.ok) {
        setHistory(null);
        if (reset) {
          setDate(keyOf(startAt));
          setFrom(hmOf(minOf(startAt)));
          setTo(hmOf(minOf(endAt)));
        }
        if (onSaved) onSaved(r.message);
        else router.refresh();
      }
    });
  }

  const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20";
  return (
    <div className="space-y-2.5">
      <div className="text-xs text-slate-500">
        Jadwal: {rangeLabel(startAt, endAt)} WIB ({durationLabel(sched)})
        {actualStartAt || actualEndAt ? <> · Aktual tersimpan: <b className="text-slate-700">{rangeLabel(s0, e0)}</b></> : <> · Jam aktual belum diisi (dianggap sama dengan jadwal)</>}
      </div>
      <div className={compact ? "grid grid-cols-3 gap-2" : "grid grid-cols-1 gap-2 sm:grid-cols-3"}>
        <label className="text-xs font-medium text-slate-600">Tanggal mulai<input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="text-xs font-medium text-slate-600">Mulai (WIB)<input type="time" step={300} className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-medium text-slate-600">Selesai (WIB)<input type="time" step={300} className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      <input className={inputCls} placeholder="Catatan (opsional), mis. mulai terlambat karena briefing" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={pending || dur <= 0} onClick={() => save(false)} className="rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-800 disabled:opacity-50">
          Simpan jam aktual ({durationLabel(Math.max(0, dur))})
        </button>
        {(actualStartAt || actualEndAt) && (
          <button type="button" disabled={pending} onClick={() => save(true)} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            Kembalikan ke jadwal
          </button>
        )}
        <button
          type="button"
          className="ml-auto text-xs font-medium text-brand-700 hover:underline"
          onClick={async () => setHistory(history ? null : await actualHistoryAction(target))}
        >
          {history ? "Sembunyikan riwayat" : "Riwayat perubahan"}
        </button>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
      {history && (
        <ul className="space-y-1 rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">
          {history.length === 0 && <li>Belum ada perubahan.</li>}
          {history.map((h, i) => (
            <li key={i}>
              <b>{new Date(h.at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</b> · {h.by}: {h.message}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
