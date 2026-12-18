"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { actualHistoryAction, setActualHoursAction, type ActualSaveData } from "@/app/ops/actions";
import { computeDeviation, deviationKind, fmtDiff, maxDeviationMin, reasonRequired, USAGE_REASON_LABEL, USAGE_REASONS, type UsageReason } from "@/lib/usage-deviation";
import { ActualImpactPanel } from "./actual-impact-panel";
import { addDays, durationLabel, hmOf, isoAt, keyOf, minOf, parseHm, rangeLabel } from "./time";

type Target = { type: "booking" | "guest"; id: string };
type History = { at: string; by: string; message: string | null }[];

const KIND_TONE = { OVER: "text-amber-700", UNDER: "text-sky-700", ON_SCHEDULE: "text-emerald-700" } as const;

/**
 * Log aktual penggunaan alat: jam mulai/selesai sebenarnya di perangkat vs jam booking.
 * Selisih menit dihitung otomatis; alasan wajib bila selisih melebihi ambang (diatur admin).
 * Bisa diubah kapan saja tanpa persetujuan; setiap perubahan tercatat di audit log (riwayat di bawah).
 * Bila pemakaian keluar dari jadwal dan menabrak slot lain di unit yang sama, muncul peringatan.
 */
export function ActualHoursForm({ target, startAt, endAt, actualStartAt, actualEndAt, actualReason, actualNote, thresholdMin, onSaved, compact, manageImpact, unitId: unitIdProp }: {
  target: Target;
  startAt: string;
  endAt: string;
  actualStartAt: string | null;
  actualEndAt: string | null;
  actualReason?: string | null;
  actualNote?: string | null;
  thresholdMin: number;
  onSaved?: (message: string) => void;
  compact?: boolean;
  /** Petugas 142 / admin: tampilkan tindak lanjut dampak ke sesi lain (geser / potong / lembur / buka sisa). */
  manageImpact?: boolean;
  unitId?: string;
}) {
  const s0 = actualStartAt ?? startAt;
  const e0 = actualEndAt ?? endAt;
  const [date, setDate] = useState(keyOf(s0));
  const [from, setFrom] = useState(hmOf(minOf(s0)));
  const [to, setTo] = useState(hmOf(minOf(e0)));
  const [reason, setReason] = useState<UsageReason | "">((actualReason as UsageReason | null) ?? "");
  const [note, setNote] = useState(actualNote ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [conflicts, setConflicts] = useState<ActualSaveData["conflicts"]>([]);
  const [unitId, setUnitId] = useState<string | null>(null);
  const [history, setHistory] = useState<History | null>(null);
  const [impactKey, setImpactKey] = useState(0);
  const [pending, start] = useTransition();
  const router = useRouter();

  const a = parseHm(from || "00:00");
  const b = parseHm(to || "00:00");
  const sIso = isoAt(date, a);
  const eIso = isoAt(b <= a ? addDays(date, 1) : date, b);
  const dur = new Date(eIso).getTime() - new Date(sIso).getTime();
  const sched = new Date(endAt).getTime() - new Date(startAt).getTime();
  const dev = computeDeviation({ startAt: new Date(startAt), endAt: new Date(endAt) }, { startAt: new Date(sIso), endAt: new Date(eIso) });
  const kind = deviationKind(dev);
  const needReason = reasonRequired(dev, thresholdMin);
  const missing = needReason && (!reason || (reason === "OTHER" && note.trim().length < 3));

  function save(reset = false) {
    start(async () => {
      const r = await setActualHoursAction(target, reset ? null : sIso, reset ? null : eIso, reset ? undefined : { reason: reason || null, note });
      setMsg({ ok: r.ok, text: r.ok ? r.message : r.error });
      const d = r.ok ? (r.data as ActualSaveData | undefined) : undefined;
      setConflicts(d?.conflicts ?? []);
      setUnitId(d?.unitId ?? null);
      if (r.ok) {
        setHistory(null);
        setImpactKey((k) => k + 1);
        if (reset) {
          setDate(keyOf(startAt));
          setFrom(hmOf(minOf(startAt)));
          setTo(hmOf(minOf(endAt)));
          setReason("");
          setNote("");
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
        Jadwal booking: {rangeLabel(startAt, endAt)} WIB ({durationLabel(sched)})
        {actualStartAt || actualEndAt ? <> · Aktual tersimpan: <b className="text-slate-700">{rangeLabel(s0, e0)}</b></> : <> · Belum dicatat (dianggap sama dengan jadwal)</>}
      </div>
      <div className={compact ? "grid grid-cols-3 gap-2" : "grid grid-cols-1 gap-2 sm:grid-cols-3"}>
        <label className="text-xs font-medium text-slate-600">Tanggal mulai<input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="text-xs font-medium text-slate-600">Mulai aktual (WIB)<input type="time" step={60} className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-medium text-slate-600">Selesai aktual (WIB)<input type="time" step={60} className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
      </div>
      {dur > 0 && (
        <div className="grid grid-cols-3 gap-2 rounded-lg bg-slate-50 p-2.5 text-xs" aria-live="polite">
          <div><div className="text-slate-500">Selisih mulai</div><b className={dev.startDiffMin > 0 ? "text-amber-700" : "text-slate-700"}>{fmtDiff(dev.startDiffMin)}</b></div>
          <div><div className="text-slate-500">Selisih selesai</div><b className={dev.endDiffMin > 0 ? "text-amber-700" : "text-slate-700"}>{fmtDiff(dev.endDiffMin)}</b></div>
          <div><div className="text-slate-500">Durasi pemakaian</div><b className={KIND_TONE[kind]}>{fmtDiff(dev.durationDiffMin)} {kind === "OVER" ? "(lebih)" : kind === "UNDER" ? "(kurang)" : "(sesuai)"}</b></div>
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-[200px_1fr]">
        <label className="text-xs font-medium text-slate-600">
          Alasan {needReason ? <span className="text-red-600">* wajib (selisih {maxDeviationMin(dev)} mnt &gt; {thresholdMin} mnt)</span> : <span className="font-normal text-slate-400">(opsional)</span>}
          <select className={inputCls} value={reason} onChange={(e) => setReason(e.target.value as UsageReason | "")}>
            <option value="">{needReason ? "Pilih alasan…" : "Tanpa alasan"}</option>
            {USAGE_REASONS.map((r) => <option key={r} value={r}>{USAGE_REASON_LABEL[r]}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-600">
          Catatan {reason === "OTHER" && needReason ? <span className="text-red-600">* wajib</span> : <span className="font-normal text-slate-400">(opsional)</span>}
          <input className={inputCls} placeholder="mis. motion system reset 10 menit, peserta tiba 08:05" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={pending || dur <= 0 || missing} onClick={() => save(false)} className="rounded-lg bg-brand-700 px-3 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-800 disabled:opacity-50">
          Simpan log aktual ({durationLabel(Math.max(0, dur))})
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
          {history ? "Sembunyikan riwayat" : "Riwayat perubahan (audit)"}
        </button>
      </div>
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
      {manageImpact && (
        <ActualImpactPanel
          target={target}
          unitId={unitIdProp ?? unitId ?? undefined}
          refreshKey={impactKey}
          onChanged={(m) => (onSaved ? onSaved(m) : router.refresh())}
        />
      )}
      {!manageImpact && conflicts.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          <p className="font-semibold">Pemakaian keluar dari jadwal dan menabrak jadwal berikut di unit yang sama:</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-5">
            {conflicts.map((c) => (
              <li key={`${c.kind}${c.id}`}>
                {c.label} · {rangeLabel(c.startAt, c.endAt)} WIB
                {c.kind !== "MAINTENANCE" && unitId && onSaved && (
                  <a className="ml-2 font-medium text-brand-700 underline" href={`/ops?unit=${unitId}&date=${keyOf(c.startAt)}&open=${c.id}`}>Buka &amp; geser</a>
                )}
              </li>
            ))}
          </ul>
          <p className="mt-1 text-xs">Petugas 142 lain juga sudah diberi notifikasi. Log tetap tersimpan.</p>
        </div>
      )}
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
