"use client";

import Link from "next/link";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import type { OpsBooking, OpsCalendar, OpsGuest, OpsMaintenance } from "@/lib/ops-calendar";
import type { Conflict } from "@/lib/guest-use";
import {
  assignInstructorOpsAction,
  cancelGuestUseAction,
  closeOpeningAction,
  createGuestUseAction,
  instructorOptionsAction,
  openSlotsAction,
  unassignInstructorOpsAction,
  updateGuestInfoAction,
} from "@/app/ops/actions";
import { ActualHoursForm } from "./actual-hours-form";
import type { Selection } from "./ops-calendar";
import { SESSIONS, addDays, dayLabel, dowOf, hmOf, isoAt, keyOf, minOf, parseHm, rangeLabel, type SessionKey } from "./time";

const inputCls = "w-full rounded-lg border border-slate-300 bg-white px-2.5 py-2 text-sm focus:border-brand-600 focus:outline-none focus:ring-2 focus:ring-brand-600/20";
const btn = "rounded-lg bg-brand-700 px-3.5 py-2 text-sm font-semibold text-white shadow-sm transition hover:bg-brand-800 disabled:opacity-50";
const btn2 = "rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-sm font-medium text-slate-700 transition hover:bg-slate-50 disabled:opacity-50";
const btnDanger = "rounded-lg border border-red-200 bg-white px-3.5 py-2 text-sm font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-50";
const WD = ["Min", "Sen", "Sel", "Rab", "Kam", "Jum", "Sab"];

/** Panel bawah (HP) / dialog tengah (layar lebar). */
export function Sheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/40 p-0 backdrop-blur-[2px] sm:items-center sm:p-4" onClick={onClose}>
      <div role="dialog" aria-modal="true" aria-label={title} className="flex max-h-[88vh] w-full max-w-xl animate-fade-up flex-col rounded-t-2xl bg-white shadow-2xl sm:rounded-2xl" onClick={(e) => e.stopPropagation()}>
        <div className="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
          <h2 className="text-base font-semibold text-slate-900">{title}</h2>
          <button type="button" onClick={onClose} className="-mr-1 rounded-lg px-2 text-xl leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-700" aria-label="Tutup">×</button>
        </div>
        <div className="overflow-y-auto px-5 py-4">{children}</div>
      </div>
    </div>
  );
}

function Section({ title, children, right }: { title: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="border-t border-slate-100 py-4 first:border-t-0 first:pt-0">
      <div className="mb-2.5 flex items-center justify-between gap-2"><h3 className="text-sm font-semibold text-slate-800">{title}</h3>{right}</div>
      {children}
    </section>
  );
}

function Tabs<T extends string>({ value, onChange, options }: { value: T; onChange: (v: T) => void; options: [T, string][] }) {
  return (
    <div className="mb-4 flex gap-1 rounded-xl bg-slate-100 p-1">
      {options.map(([v, l]) => (
        <button key={v} type="button" onClick={() => onChange(v)} className={`flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition ${v === value ? "bg-white text-brand-800 shadow-sm" : "text-slate-600"}`}>{l}</button>
      ))}
    </div>
  );
}

function Err({ text, conflicts }: { text: string | null; conflicts?: Conflict[] }) {
  if (!text) return null;
  return (
    <div role="alert" className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700 ring-1 ring-inset ring-red-600/20">
      {text}
      {conflicts?.length ? (
        <ul className="mt-1.5 list-disc pl-5 text-xs">
          {conflicts.map((c, i) => <li key={i}>{c.label}</li>)}
        </ul>
      ) : null}
    </div>
  );
}

// ───────────────────────── Slot kosong / dibuka ─────────────────────────

export function SlotPanel({ sel, cal, onDone, onError }: { sel: Selection; cal: OpsCalendar; onDone: (t: string) => void; onError: (t: string) => void }) {
  const [tab, setTab] = useState<"open" | "guest">(sel.opening ? "guest" : "open");
  const [pending, start] = useTransition();
  const o = sel.opening;
  return (
    <div>
      {o && (
        <div className={`mb-4 rounded-xl border px-3.5 py-3 text-sm ${o.leaseType === "WET" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-sky-200 bg-sky-50 text-sky-900"}`}>
          <div className="font-semibold">Dibuka untuk {o.leaseType === "WET" ? "training (wet lease)" : "dry lease (per jam)"}: {rangeLabel(o.startAt, o.endAt)}</div>
          <div className="text-xs opacity-80">{o.createdBy ? `Oleh ${o.createdBy}` : ""}{o.note ? ` · ${o.note}` : ""}</div>
          <button
            type="button"
            disabled={pending}
            className={`${btnDanger} mt-2.5`}
            onClick={() => {
              if (!window.confirm("Tutup slot ini? Pengguna tidak bisa booking lagi di slot ini. Booking yang sudah ada tetap berlaku.")) return;
              start(async () => {
                const r = await closeOpeningAction(o.id);
                if (r.ok) onDone(r.message);
                else onError(r.error);
              });
            }}
          >
            Tutup slot ini
          </button>
        </div>
      )}
      <Tabs value={tab} onChange={setTab} options={[["open", "Buka ketersediaan"], ["guest", "Catat tamu"]]} />
      {tab === "open" ? <OpenForm sel={sel} cal={cal} onDone={onDone} /> : <GuestForm sel={sel} cal={cal} onDone={onDone} />}
    </div>
  );
}

function OpenForm({ sel, cal, onDone }: { sel: Selection; cal: OpsCalendar; onDone: (t: string) => void }) {
  const inWet = SESSIONS.filter((s) => s.start < sel.endMin && s.end > sel.startMin).map((s) => s.key);
  const looksWet = SESSIONS.some((s) => s.start === sel.startMin && s.end === sel.endMin) || inWet.length > 0;
  const [lease, setLease] = useState<"WET" | "DRY">(looksWet && sel.endMin - sel.startMin >= 240 ? "WET" : sel.startMin < SESSIONS[0].start || sel.endMin > SESSIONS[1].end ? "DRY" : "WET");
  const [sessions, setSessions] = useState<SessionKey[]>(inWet.length ? inWet : ["MORNING", "AFTERNOON"]);
  const [from, setFrom] = useState(hmOf(Math.floor(sel.startMin / 30) * 30));
  const [to, setTo] = useState(hmOf(Math.ceil(sel.endMin / 30) * 30));
  const [repeat, setRepeat] = useState(false);
  const [until, setUntil] = useState(addDays(sel.date, 27));
  const [weekdays, setWeekdays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const dates: string[] = [];
  if (!repeat) dates.push(sel.date);
  else for (let d = sel.date; d <= until && dates.length < 200; d = addDays(d, 1)) if (weekdays.includes(dowOf(d))) dates.push(d);
  const count = dates.length * (lease === "WET" ? sessions.length : 1);

  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        setErr(null);
        start(async () => {
          const r = await openSlotsAction({ unitId: cal.unit.id, leaseType: lease, dates, sessions: lease === "WET" ? sessions : undefined, startTime: lease === "DRY" ? from : undefined, endTime: lease === "DRY" ? to : undefined, note: note || undefined });
          if (r.ok) onDone(r.message);
          else setErr(r.error);
        });
      }}
    >
      <div className="grid grid-cols-2 gap-2">
        {([["WET", "Wet lease", "Training dengan instruktur, per sesi 4 jam (maks. 2 orang)"], ["DRY", "Dry lease", "Sewa simulator tanpa instruktur, per jam"]] as const).map(([v, l, h]) => (
          <label key={v} className={`cursor-pointer rounded-xl border p-3 text-sm transition ${lease === v ? "border-brand-600 bg-brand-50 ring-2 ring-brand-600/20" : "border-slate-200 hover:border-slate-300"}`}>
            <input type="radio" className="sr-only" checked={lease === v} onChange={() => setLease(v)} />
            <div className="font-semibold text-slate-900">{l}</div>
            <div className="text-xs text-slate-500">{h}</div>
          </label>
        ))}
      </div>
      {lease === "WET" ? (
        <div className="flex flex-wrap gap-2">
          {SESSIONS.map((s) => (
            <label key={s.key} className={`flex cursor-pointer items-center gap-2 rounded-xl border px-3 py-2 text-sm ${sessions.includes(s.key) ? "border-emerald-400 bg-emerald-50" : "border-slate-200"}`}>
              <input type="checkbox" checked={sessions.includes(s.key)} onChange={(e) => setSessions(e.target.checked ? [...sessions, s.key] : sessions.filter((x) => x !== s.key))} />
              {s.label} <span className="text-xs text-slate-500">{hmOf(s.start)}–{hmOf(s.end)}</span>
            </label>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <label className="text-xs font-medium text-slate-600">Mulai (WIB)<input type="time" step={1800} className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
          <label className="text-xs font-medium text-slate-600">Selesai (WIB)<input type="time" step={1800} className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        </div>
      )}
      <div className="rounded-xl bg-slate-50 p-3">
        <label className="flex items-center gap-2 text-sm font-medium text-slate-700">
          <input type="checkbox" checked={repeat} onChange={(e) => setRepeat(e.target.checked)} /> Ulangi untuk beberapa hari
        </label>
        {repeat && (
          <div className="mt-3 space-y-2">
            <label className="block text-xs font-medium text-slate-600">Sampai tanggal<input type="date" className={inputCls} min={sel.date} max={addDays(sel.date, 180)} value={until} onChange={(e) => setUntil(e.target.value)} /></label>
            <div className="flex flex-wrap gap-1.5">
              {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                <button key={d} type="button" onClick={() => setWeekdays(weekdays.includes(d) ? weekdays.filter((x) => x !== d) : [...weekdays, d])} className={`rounded-lg px-2.5 py-1 text-xs font-medium ${weekdays.includes(d) ? "bg-brand-700 text-white" : "bg-white text-slate-600 ring-1 ring-slate-200"}`}>
                  {WD[d]}
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
      <input className={inputCls} placeholder="Catatan internal (opsional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} />
      <Err text={err} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-xs text-slate-500">{count} slot akan dibuka di {cal.unit.name}. Slot yang sudah dibuka/lewat dilewati.</span>
        <button className={btn} disabled={pending || !count}>Buka {count > 1 ? `${count} slot` : "slot"}</button>
      </div>
    </form>
  );
}

function GuestForm({ sel, cal, onDone }: { sel: Selection; cal: OpsCalendar; onDone: (t: string) => void }) {
  const [simulatorId, setSim] = useState(cal.unit.modes[0]?.id ?? "");
  const [date, setDate] = useState(sel.date);
  const [from, setFrom] = useState(hmOf(sel.startMin));
  const [to, setTo] = useState(hmOf(sel.endMin));
  const [guestName, setGuest] = useState("");
  const [purpose, setPurpose] = useState("");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<{ text: string; conflicts?: Conflict[] } | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="space-y-3"
      onSubmit={(e) => {
        e.preventDefault();
        setErr(null);
        const a = parseHm(from);
        const b = parseHm(to);
        start(async () => {
          const r = await createGuestUseAction({ unitId: cal.unit.id, simulatorId, startAt: isoAt(date, a), endAt: isoAt(b <= a ? addDays(date, 1) : date, b), guestName, purpose, note: note || undefined });
          if (r.ok) onDone(r.message);
          else setErr({ text: r.error, conflicts: r.conflicts });
        });
      }}
    >
      <p className="text-xs text-slate-500">Untuk kunjungan maskapai/tamu tanpa akun dan tanpa pembayaran. Hanya bisa dicatat bila unit kosong. Di kalender publik tampil sebagai &ldquo;Terpakai&rdquo;; keterangan hanya terlihat oleh petugas 142 dan admin.</p>
      <label className="block text-xs font-medium text-slate-600">Nama tamu / maskapai / instansi *<input className={inputCls} value={guestName} onChange={(e) => setGuest(e.target.value)} required minLength={2} maxLength={120} placeholder="mis. Garuda Indonesia – tim audit" /></label>
      <label className="block text-xs font-medium text-slate-600">Tujuan pemakaian *<input className={inputCls} value={purpose} onChange={(e) => setPurpose(e.target.value)} required minLength={3} maxLength={300} placeholder="mis. evaluasi simulator, kunjungan kerja" /></label>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <label className="col-span-2 text-xs font-medium text-slate-600 sm:col-span-1">Tanggal<input type="date" className={inputCls} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="text-xs font-medium text-slate-600">Mulai<input type="time" step={300} className={inputCls} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-medium text-slate-600">Selesai<input type="time" step={300} className={inputCls} value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="col-span-2 text-xs font-medium text-slate-600 sm:col-span-1">Mode
          <select className={inputCls} value={simulatorId} onChange={(e) => setSim(e.target.value)}>
            {cal.unit.modes.map((m) => <option key={m.id} value={m.id}>{m.deviceType}</option>)}
          </select>
        </label>
      </div>
      <input className={inputCls} placeholder="Catatan (opsional)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
      <Err text={err?.text ?? null} conflicts={err?.conflicts} />
      <div className="flex justify-end"><button className={btn} disabled={pending}>Catat pemakaian tamu</button></div>
    </form>
  );
}

// ───────────────────────── Booking ─────────────────────────

type InsOpt = { id: string; name: string; available: boolean; reason: string | null; weekLoad: number };

export function BookingPanel({ item, cal, isAdmin, onChanged, onMove }: {
  item: OpsBooking;
  cal: OpsCalendar;
  isAdmin: boolean;
  onChanged: (t: string) => void;
  onMove: (date: string, startMin: number, endMin: number) => void;
}) {
  const active = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"].includes(item.status);
  const [ins, setIns] = useState(item.instructors);
  const [opts, setOpts] = useState<InsOpt[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const dur = (new Date(item.endAt).getTime() - new Date(item.startAt).getTime()) / 60_000;
  const [mDate, setMDate] = useState(keyOf(item.startAt));
  const [mSession, setMSession] = useState<SessionKey>(minOf(item.startAt) >= SESSIONS[1].start ? "AFTERNOON" : "MORNING");
  const [mFrom, setMFrom] = useState(hmOf(minOf(item.startAt)));
  const fullDay = item.leaseType === "WET" && dur > 300;

  const loadOpts = () => start(async () => setOpts(await instructorOptionsAction(item.id)));

  return (
    <div>
      <Section title="Detail">
        <dl className="grid grid-cols-[110px_1fr] gap-x-3 gap-y-1.5 text-sm">
          <dt className="text-slate-500">Status</dt><dd className="font-medium">{item.statusLabel}</dd>
          <dt className="text-slate-500">Pemesan</dt><dd>{item.customer}{item.company ? <span className="text-slate-500"> · {item.company}</span> : null}</dd>
          {item.pilotName && (<><dt className="text-slate-500">Peserta</dt><dd>{item.pilotName}</dd></>)}
          <dt className="text-slate-500">Layanan</dt><dd>{item.leaseType === "WET" ? `Wet · ${item.program ?? "-"} · ${item.personCount} orang` : "Dry lease (tanpa instruktur)"}</dd>
          <dt className="text-slate-500">Unit / mode</dt><dd>{cal.unit.name} · {item.mode}</dd>
          <dt className="text-slate-500">Jadwal</dt><dd>{rangeLabel(item.startAt, item.endAt)} WIB</dd>
          {item.notes && (<><dt className="text-slate-500">Catatan</dt><dd className="whitespace-pre-line">{item.notes}</dd></>)}
        </dl>
        {isAdmin && <Link href={`/admin/bookings/${item.id}`} className="mt-2 inline-block text-xs font-medium text-brand-700 hover:underline">Buka di halaman admin →</Link>}
      </Section>

      {item.leaseType === "WET" && (
        <Section title="Instruktur" right={active && <button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={loadOpts}>{opts ? "Muat ulang" : "Cek ketersediaan & tugaskan"}</button>}>
          {ins.length === 0 ? <p className="text-sm text-amber-700">Belum ada instruktur.</p> : (
            <ul className="space-y-1.5">
              {ins.map((i) => (
                <li key={i.id} className="flex items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-sm">
                  <span>{i.name} <span className={`ml-1 text-xs ${i.accepted ? "text-emerald-700" : "text-amber-700"}`}>{i.accepted ? "· sudah konfirmasi" : "· menunggu konfirmasi"}</span></span>
                  {active && (
                    <button type="button" disabled={pending} className="text-xs font-medium text-red-600 hover:underline" onClick={() => {
                      if (!window.confirm(`Lepas ${i.name} dari sesi ini?`)) return;
                      start(async () => {
                        const r = await unassignInstructorOpsAction(item.id, i.id);
                        if (r.ok) { setIns(ins.filter((x) => x.id !== i.id)); setOpts(null); onChanged(r.message); } else setErr(r.error);
                      });
                    }}>Lepas</button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {opts && (
            <ul className="mt-3 max-h-64 space-y-1 overflow-y-auto">
              {opts.filter((o) => !ins.some((i) => i.id === o.id)).map((o) => (
                <li key={o.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-100 px-3 py-2 text-sm">
                  <span>
                    <span className={`mr-1.5 inline-block h-2 w-2 rounded-full ${o.available ? "bg-emerald-500" : "bg-slate-300"}`} />
                    {o.name}
                    <span className="block pl-3.5 text-xs text-slate-500">{o.available ? `Tersedia · ${o.weekLoad} sesi minggu ini` : o.reason}</span>
                  </span>
                  <button type="button" disabled={pending} className={o.available ? btn : btn2} onClick={() => {
                    if (!o.available && !window.confirm(`${o.name}: ${o.reason}. Tetap tugaskan?`)) return;
                    start(async () => {
                      const r = await assignInstructorOpsAction(item.id, o.id);
                      if (r.ok) { setIns([...ins, { id: o.id, name: o.name, accepted: false }]); setOpts(null); onChanged(r.message); } else setErr(r.error);
                    });
                  }}>Tugaskan</button>
                </li>
              ))}
            </ul>
          )}
          <Err text={err} />
        </Section>
      )}

      <Section title="Log aktual penggunaan alat">
        <ActualHoursForm target={{ type: "booking", id: item.id }} startAt={item.startAt} endAt={item.endAt} actualStartAt={item.actualStartAt} actualEndAt={item.actualEndAt} actualReason={item.actualReason} actualNote={item.actualNote} thresholdMin={cal.actualThresholdMin} onSaved={onChanged} manageImpact unitId={cal.unit.id} />
      </Section>

      {active && (
        <Section title="Geser jadwal (unit & mode yang sama)">
          <p className="mb-2.5 text-xs text-slate-500">Slot lama langsung tersedia lagi. Pengguna hanya diberi notifikasi (tanpa persetujuan). Di layar lebar, Anda juga bisa menyeret blok booking di kalender.</p>
          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs font-medium text-slate-600">Tanggal<input type="date" className={inputCls} value={mDate} onChange={(e) => setMDate(e.target.value)} /></label>
            {item.leaseType === "WET" ? (
              !fullDay && (
                <label className="text-xs font-medium text-slate-600">Sesi
                  <select className={inputCls} value={mSession} onChange={(e) => setMSession(e.target.value as SessionKey)}>
                    {SESSIONS.map((s) => <option key={s.key} value={s.key}>{s.label} ({hmOf(s.start)}–{hmOf(s.end)})</option>)}
                  </select>
                </label>
              )
            ) : (
              <label className="text-xs font-medium text-slate-600">Mulai ({Math.round(dur / 6) / 10} jam)<input type="time" step={1800} className={inputCls} value={mFrom} onChange={(e) => setMFrom(e.target.value)} /></label>
            )}
            <button type="button" className={btn2} onClick={() => {
              if (item.leaseType === "WET") {
                const s = fullDay ? SESSIONS[0] : SESSIONS.find((x) => x.key === mSession)!;
                onMove(mDate, s.start, fullDay ? SESSIONS[1].end : s.end);
              } else {
                const a = parseHm(mFrom);
                onMove(mDate, a, a + dur);
              }
            }}>Geser…</button>
          </div>
        </Section>
      )}
      {!active && <p className="pt-2 text-xs text-slate-500">Booking {item.statusLabel.toLowerCase()} tidak bisa digeser.</p>}
    </div>
  );
}

// ───────────────────────── Tamu ─────────────────────────

export function GuestPanel({ item, thresholdMin, onDone, onChanged, onMove }: { item: OpsGuest; thresholdMin: number; onDone: (t: string) => void; onChanged: (t: string) => void; onMove: (date: string, s: number, e: number) => void }) {
  const [guestName, setGuest] = useState(item.guestName);
  const [purpose, setPurpose] = useState(item.purpose);
  const [note, setNote] = useState(item.note ?? "");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [mDate, setMDate] = useState(keyOf(item.startAt));
  const [mFrom, setMFrom] = useState(hmOf(minOf(item.startAt)));
  const [mTo, setMTo] = useState(hmOf(minOf(item.endAt)));
  return (
    <div>
      <Section title="Keterangan (hanya untuk 142 & admin)">
        <div className="space-y-2">
          <label className="block text-xs font-medium text-slate-600">Tamu / maskapai<input className={inputCls} value={guestName} onChange={(e) => setGuest(e.target.value)} /></label>
          <label className="block text-xs font-medium text-slate-600">Tujuan<input className={inputCls} value={purpose} onChange={(e) => setPurpose(e.target.value)} /></label>
          <label className="block text-xs font-medium text-slate-600">Catatan<input className={inputCls} value={note} onChange={(e) => setNote(e.target.value)} /></label>
          <div className="flex items-center justify-between text-xs text-slate-500">
            <span>Mode {item.mode} · {rangeLabel(item.startAt, item.endAt)} WIB{item.createdBy ? ` · dicatat ${item.createdBy}` : ""}</span>
            <button type="button" className={btn2} disabled={pending} onClick={() => start(async () => {
              const r = await updateGuestInfoAction(item.id, { guestName, purpose, note });
              if (r.ok) onChanged(r.message); else setErr(r.error);
            })}>Simpan</button>
          </div>
        </div>
      </Section>
      <Section title="Log aktual penggunaan alat">
        <ActualHoursForm target={{ type: "guest", id: item.id }} startAt={item.startAt} endAt={item.endAt} actualStartAt={item.actualStartAt} actualEndAt={item.actualEndAt} actualReason={item.actualReason} actualNote={item.actualNote} thresholdMin={thresholdMin} onSaved={onChanged} manageImpact />
      </Section>
      <Section title="Geser">
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-slate-600">Tanggal<input type="date" className={inputCls} value={mDate} onChange={(e) => setMDate(e.target.value)} /></label>
          <label className="text-xs font-medium text-slate-600">Mulai<input type="time" step={300} className={inputCls} value={mFrom} onChange={(e) => setMFrom(e.target.value)} /></label>
          <label className="text-xs font-medium text-slate-600">Selesai<input type="time" step={300} className={inputCls} value={mTo} onChange={(e) => setMTo(e.target.value)} /></label>
          <button type="button" className={btn2} onClick={() => onMove(mDate, parseHm(mFrom), parseHm(mTo))}>Geser…</button>
        </div>
      </Section>
      <Section title="Batalkan pemakaian tamu">
        <div className="flex flex-wrap gap-2">
          <input className={`${inputCls} flex-1`} placeholder="Alasan pembatalan" value={reason} onChange={(e) => setReason(e.target.value)} />
          <button type="button" className={btnDanger} disabled={pending || reason.trim().length < 3} onClick={() => {
            if (!window.confirm("Batalkan pemakaian tamu ini? Unit akan kosong kembali.")) return;
            start(async () => {
              const r = await cancelGuestUseAction(item.id, reason);
              if (r.ok) onDone(r.message); else setErr(r.error);
            });
          }}>Batalkan</button>
        </div>
      </Section>
      <Err text={err} />
    </div>
  );
}

export function MaintenancePanel({ item, isAdmin }: { item: OpsMaintenance; isAdmin: boolean }) {
  return (
    <div className="space-y-2 text-sm">
      <p>{rangeLabel(item.startAt, item.endAt)} WIB{item.note ? ` · ${item.note}` : ""}</p>
      <p className="text-xs text-slate-500">Maintenance mengunci seluruh unit. Jadwal maintenance diatur admin di menu Simulator &amp; maintenance.</p>
      {isAdmin && <Link href="/admin/simulators" className="text-xs font-medium text-brand-700 hover:underline">Kelola maintenance →</Link>}
    </div>
  );
}

export function ConfirmMove({ item, date, startMin, endMin, onConfirm, onCancel }: { item: OpsBooking | OpsGuest; date: string; startMin: number; endMin: number; onConfirm: () => Promise<void>; onCancel: () => void }) {
  const [pending, start] = useTransition();
  const label = item.type === "BOOKING" ? `booking ${item.code} (${item.customer})` : `pemakaian tamu ${item.guestName}`;
  return (
    <div className="space-y-4 text-sm">
      <p>
        Geser {label} dari <b>{rangeLabel(item.startAt, item.endAt)}</b> ke <b>{dayLabel(date, { weekday: "short", day: "numeric", month: "short" })} {hmOf(startMin)}–{hmOf(endMin)}</b> WIB?
      </p>
      {item.type === "BOOKING" && <p className="text-xs text-slate-500">Slot lama langsung tersedia lagi. Pengguna akan menerima notifikasi jadwal baru. Instruktur yang tidak tersedia di jam baru dicarikan pengganti otomatis. Tercatat di audit log.</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className={btn2} onClick={onCancel}>Batal</button>
        <button type="button" className={btn} disabled={pending} onClick={() => start(onConfirm)}>Ya, geser</button>
      </div>
    </div>
  );
}
