"use client";

import { useCallback, useEffect, useState, useTransition } from "react";
import { actualImpactStateAction, releaseRemainderAction, resolveActualConflictAction, type ImpactStateData } from "@/app/ops/actions";
import { fmtDiff } from "@/lib/usage-deviation";
import { hmOf, keyOf, minOf, rangeLabel } from "./time";

type Target = { type: "booking" | "guest"; id: string };
type Conflict = ImpactStateData["conflicts"][number];

/**
 * Dampak jam aktual ke sesi lain (khusus petugas 142 / admin). Jadwal tidak pernah berubah otomatis:
 * untuk setiap jadwal yang tertabrak, 142 memilih geser, potong awal, atau catat lembur. Untuk dry
 * yang selesai lebih cepat (sisa ≥ 1 jam penuh), sisa bisa dibuka lagi sebagai slot dengan satu klik.
 */
export function ActualImpactPanel({ target, unitId, refreshKey, onChanged }: { target: Target; unitId?: string; refreshKey: number; onChanged?: (message: string) => void }) {
  const [state, setState] = useState<ImpactStateData | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [note, setNote] = useState("");
  const [pending, start] = useTransition();

  const { type, id } = target;
  const load = useCallback(() => {
    actualImpactStateAction({ type, id }).then(setState).catch(() => setState(null));
  }, [type, id]);
  useEffect(() => {
    load();
  }, [load, refreshKey]);

  function act(fn: () => Promise<{ ok: true; message: string } | { ok: false; error: string }>, confirmText?: string) {
    if (confirmText && !window.confirm(confirmText)) return;
    start(async () => {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.ok ? r.message : r.error });
      if (r.ok) {
        setNote("");
        load();
        onChanged?.(r.message);
      }
    });
  }

  if (!state) return null;
  const open = state.conflicts.filter((c) => !c.overtimeAt);
  const done = state.conflicts.filter((c) => c.overtimeAt);
  const rem = state.remainder;
  if (!state.conflicts.length && !rem && !state.remainderReleasedAt && !state.impacts.length) return null;

  const btn = "rounded-lg px-2.5 py-1.5 text-xs font-semibold shadow-sm transition disabled:opacity-50";
  const resolve = (c: Conflict, action: "SHIFT_NEXT" | "TRIM_NEXT" | "OVERTIME") => () => resolveActualConflictAction(target, { kind: c.kind, id: c.id }, action, note || null);

  return (
    <div className="space-y-2.5">
      {open.length > 0 && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900" role="alert">
          <p className="font-semibold">Jam aktual menabrak jadwal lain di unit ini. Pilih tindak lanjut:</p>
          <p className="mt-0.5 text-xs">Jadwal tidak berubah sampai Anda memilih. Peserta yang jadwalnya berubah otomatis diberi notifikasi; semua tercatat di audit.</p>
          <ul className="mt-2 space-y-2">
            {open.map((c) => (
              <li key={`${c.kind}${c.id}`} className="rounded-md bg-white/70 p-2">
                <div className="text-sm">
                  <b>{c.label}</b> · {rangeLabel(c.startAt, c.endAt)} WIB <span className="text-xs">(tumpang tindih {c.overlapMin} mnt)</span>
                  {c.kind !== "MAINTENANCE" && unitId && (
                    <a className="ml-2 text-xs font-medium text-brand-700 underline" href={`/ops?unit=${unitId}&date=${keyOf(c.startAt)}&open=${c.id}`}>Buka</a>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap gap-1.5">
                  {c.shift && (
                    <button type="button" disabled={pending} className={`${btn} bg-brand-700 text-white hover:bg-brand-800`}
                      onClick={() => act(resolve(c, "SHIFT_NEXT"), `Geser ${c.label} ${fmtDiff(c.shift!.minutes)} ke ${rangeLabel(c.shift!.startAt, c.shift!.endAt)} WIB? Durasi tetap, peserta diberi notifikasi.`)}>
                      Geser ke {rangeLabel(c.shift.startAt, c.shift.endAt)}
                    </button>
                  )}
                  {c.trim && (
                    <button type="button" disabled={pending} className={`${btn} border border-amber-400 bg-white text-amber-900 hover:bg-amber-100`}
                      onClick={() => act(resolve(c, "TRIM_NEXT"), `Potong ${c.trim!.minutes} menit di awal ${c.label} (menjadi ${rangeLabel(c.trim!.startAt, c.trim!.endAt)} WIB)? Jam selesai & tagihan tetap, peserta diberi notifikasi.`)}>
                      Potong awal {c.trim.minutes} mnt
                    </button>
                  )}
                  <button type="button" disabled={pending} className={`${btn} border border-slate-300 bg-white text-slate-700 hover:bg-slate-50`} onClick={() => act(resolve(c, "OVERTIME"))}>
                    Catat lembur (jadwal tetap)
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <input className="mt-2 w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs" placeholder="Catatan tindak lanjut (opsional), mis. peserta sudah dikabari lewat telepon" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
        </div>
      )}
      {done.length > 0 && (
        <p className="text-xs text-slate-600">Dicatat lembur (jadwal tidak diubah): {done.map((c) => `${c.label} ${c.overlapMin} mnt`).join("; ")}.</p>
      )}
      {state.remainderReleasedAt ? (
        <p className="rounded-lg bg-emerald-50 p-2.5 text-xs text-emerald-800">Sisa jam sudah dibuka lagi mulai {hmOf(minOf(state.remainderReleasedAt))} WIB. Tagihan booking tetap penuh.</p>
      ) : rem && rem.minutes > 0 && (
        rem.eligible ? (
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-900">
            <span>Selesai lebih cepat. Sisa <b>{rem.minutes} menit</b> ({rangeLabel(rem.releaseFrom, rem.releaseTo)} WIB) bisa dibuka untuk pengguna lain. Tagihan tetap penuh.</span>
            <button type="button" disabled={pending} className={`${btn} ml-auto bg-sky-700 text-white hover:bg-sky-800`}
              onClick={() => act(() => releaseRemainderAction(target.id), `Buka ${rangeLabel(rem.releaseFrom, rem.releaseTo)} WIB sebagai slot dry tersedia? Jam aktual sesi ini tidak bisa melewati jam tersebut lagi.`)}>
              Buka sisa sebagai slot
            </button>
          </div>
        ) : (
          <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-600">Selesai lebih cepat ({rem.minutes} mnt). {rem.reason}</p>
        )
      )}
      {msg && <p className={`text-sm ${msg.ok ? "text-emerald-700" : "text-red-600"}`}>{msg.text}</p>}
      {state.impacts.length > 0 && (
        <details className="text-xs text-slate-600">
          <summary className="cursor-pointer font-medium text-brand-700">Riwayat tindak lanjut ({state.impacts.length})</summary>
          <ul className="mt-1 space-y-1 rounded-lg bg-slate-50 p-2.5">
            {state.impacts.map((i) => (
              <li key={i.id}>
                <b>{new Date(i.at).toLocaleString("id-ID", { timeZone: "Asia/Jakarta", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}</b> · {i.by}: {i.label} ({i.minutes} mnt){i.note ? ` · ${i.note}` : ""}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
