"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import type { OpsBooking, OpsCalendar, OpsGuest, OpsItem, OpsOpening } from "@/lib/ops-calendar";
import { loadCalendarAction, moveBookingAction, moveGuestUseAction } from "@/app/ops/actions";
import { BookingPanel, ConfirmMove, GuestPanel, MaintenancePanel, Sheet, SlotPanel } from "./panels";
import { addMonths, daysBetween, MAX_RANGE_DAYS, monthLabel, MonthGrid, monthSpan, type DayEntry } from "../month-grid";
import { END_MIN, SESSIONS, START_MIN, addDays, clamp, dayLabel, hmOf, isoAt, keyOf, minOf, mondayOf, sessionAt, snap, todayKey } from "./time";

type Unit = { id: string; code: string; name: string; category: string };
type View = "month" | "week" | "day" | "range";

export type Selection = { date: string; startMin: number; endMin: number; opening?: OpsOpening };
type Dialog =
  | { kind: "slot"; sel: Selection }
  | { kind: "item"; item: OpsItem }
  | { kind: "move"; item: OpsBooking | OpsGuest; date: string; startMin: number; endMin: number };

type Drag =
  | { kind: "select"; date: string; anchor: number; cur: number; x0: number; y0: number; moved: boolean; pointerType: string }
  | { kind: "item"; item: OpsBooking | OpsGuest; offset: number; dur: number; date: string; startMin: number; x0: number; y0: number; moved: boolean };

const ACTIVE = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED"];
const PENDING = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION"];

/** Warna blok: tersedia (dibuka), booking user, tamu, maintenance. */
export const TONE = {
  wet: "bg-emerald-50/90 border-emerald-300 text-emerald-800",
  dry: "bg-sky-50/90 border-sky-300 text-sky-800",
  booking: "bg-brand-600 border-brand-700 text-white",
  bookingPending: "bg-amber-100 border-amber-400 text-amber-950",
  bookingDone: "bg-brand-100 border-brand-300 text-brand-900",
  guest: "bg-violet-600 border-violet-700 text-white",
  maint: "bg-slate-200 border-slate-400 text-slate-700 bg-[repeating-linear-gradient(135deg,transparent,transparent_6px,rgb(100_116_139/0.15)_6px,rgb(100_116_139/0.15)_12px)]",
} as const;

function itemTone(it: OpsItem) {
  if (it.type === "GUEST") return TONE.guest;
  if (it.type === "MAINTENANCE") return TONE.maint;
  if (PENDING.includes(it.status)) return TONE.bookingPending;
  if (it.status === "COMPLETED") return TONE.bookingDone;
  return TONE.booking;
}

export function Legend() {
  const items: [string, string][] = [
    [TONE.wet, "Dibuka wet (training)"],
    [TONE.dry, "Dibuka dry (per jam)"],
    [TONE.booking, "Booking terkonfirmasi"],
    [TONE.bookingPending, "Booking menunggu verifikasi/bayar"],
    [TONE.guest, "Tamu / kunjungan"],
    [TONE.maint, "Maintenance"],
  ];
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate-600">
      {items.map(([c, l]) => (
        <span key={l} className="inline-flex items-center gap-1.5"><span className={`h-3 w-4 rounded border ${c}`} />{l}</span>
      ))}
      <span className="inline-flex items-center gap-1.5"><span className="h-3 w-4 rounded border border-dashed border-slate-300 bg-white" />Belum dibuka (tidak tampil di publik)</span>
    </div>
  );
}

export function OpsCalendarView({ units, initialUnitId, initialDate, initialOpenId, isAdmin }: { units: Unit[]; initialUnitId?: string; initialDate?: string; initialOpenId?: string; isAdmin: boolean }) {
  const [unitId, setUnitId] = useState(initialUnitId ?? units[0]?.id ?? "");
  const [view, setView] = useState<View>("week");
  const [anchor, setAnchor] = useState(initialDate ?? todayKey());
  const [rangeFrom, setRangeFrom] = useState(todayKey());
  const [rangeTo, setRangeTo] = useState(addDays(todayKey(), 13));
  const [data, setData] = useState<OpsCalendar | null>(null);
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ ok: boolean; text: string } | null>(null);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [, startTransition] = useTransition();
  const cols = useRef<Map<string, HTMLDivElement>>(new Map());
  const [hourPx, setHourPx] = useState(44);
  const [nowMs, setNowMs] = useState<number | null>(null);

  // Garis "sekarang" diperbarui tiap menit (dihitung di effect agar render tetap murni).
  useEffect(() => {
    const tick = () => setNowMs(Date.now());
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, []);

  // HP: mulai di tampilan harian & jam lebih tinggi supaya mudah diketuk.
  useEffect(() => {
    const narrow = window.matchMedia("(max-width: 767px)").matches;
    if (narrow) setView("day"); // eslint-disable-line react-hooks/set-state-in-effect
    setHourPx(narrow ? 52 : 44);
  }, []);

  const grid = view === "month" || view === "range";
  const span =
    view === "month" ? monthSpan(anchor)
    : view === "range" ? { from: rangeFrom, days: Math.min(MAX_RANGE_DAYS, Math.max(1, daysBetween(rangeFrom, rangeTo))) }
    : view === "week" ? { from: mondayOf(anchor), days: 7 }
    : { from: anchor, days: 1 };
  const { from, days } = span;
  const shift = (n: number) => {
    if (view === "month") setAnchor(addMonths(anchor, n));
    else if (view === "range") {
      setRangeFrom(addDays(rangeFrom, n * days));
      setRangeTo(addDays(rangeFrom, n * days + days - 1));
    } else setAnchor(addDays(anchor, n * (view === "week" ? 7 : 1)));
  };
  const dates = useMemo(() => Array.from({ length: days }, (_, i) => addDays(from, i)), [from, days]);

  const reload = useCallback(() => {
    if (!unitId) return;
    startTransition(async () => {
      try {
        setData(await loadCalendarAction(unitId, from, days));
        setError("");
      } catch {
        setError("Gagal memuat kalender. Coba muat ulang halaman.");
      }
    });
  }, [unitId, from, days]);

  useEffect(() => {
    reload();
  }, [reload]);

  // Tautan dalam (mis. dari peringatan "belum punya instruktur"): buka rincian item sekali setelah data termuat.
  const openedRef = useRef(false);
  useEffect(() => {
    if (!initialOpenId || openedRef.current || !data) return;
    const it = data.items.find((x) => x.id === initialOpenId);
    if (it) {
      openedRef.current = true;
      setDialog({ kind: "item", item: it });
    }
  }, [data, initialOpenId]);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 6000);
    return () => clearTimeout(t);
  }, [toast]);

  const notify = (ok: boolean, text: string) => setToast({ ok, text });
  const done = (text: string) => {
    notify(true, text);
    setDialog(null);
    reload();
  };

  // Dialog menyimpan salinan item saat dibuka; pakai versi terbaru supaya status log aktual ikut berubah setelah disimpan.
  const openItem = dialog?.kind === "item" ? (data?.items.find((x) => x.id === dialog.item.id) ?? dialog.item) : null;

  const H = ((END_MIN - START_MIN) / 60) * hourPx;
  const yOf = (min: number) => ((min - START_MIN) / 60) * hourPx;
  const minAt = (clientY: number, col: HTMLDivElement) => START_MIN + ((clientY - col.getBoundingClientRect().top) / hourPx) * 60;
  const colAt = (clientX: number) => {
    for (const [d, el] of cols.current) {
      const r = el.getBoundingClientRect();
      if (clientX >= r.left && clientX < r.right) return { date: d, el };
    }
    return null;
  };

  const openingsOn = (date: string) => (data?.openings ?? []).filter((o) => keyOf(o.startAt) === date || keyOf(new Date(new Date(o.endAt).getTime() - 1)) === date);
  const itemsOn = (date: string) => (data?.items ?? []).filter((it) => keyOf(it.startAt) === date || keyOf(new Date(new Date(it.endAt).getTime() - 1)) === date);
  const segment = (startIso: string, endIso: string, date: string) => {
    const s = keyOf(startIso) === date ? minOf(startIso) : 0;
    const e = keyOf(new Date(new Date(endIso).getTime() - 1)) === date && keyOf(endIso) === date ? minOf(endIso) : 1440;
    return { s: clamp(s, START_MIN, END_MIN), e: clamp(e, START_MIN, END_MIN) };
  };

  /** Klik di area kosong: pilih sesi (bila di dalam sesi wet), pembukaan yang ada, atau 1 jam. */
  function clickSelection(date: string, min: number): Selection {
    const o = openingsOn(date).find((x) => {
      const g = segment(x.startAt, x.endAt, date);
      return min >= g.s && min < g.e;
    });
    if (o) {
      const g = segment(o.startAt, o.endAt, date);
      return { date, startMin: g.s, endMin: g.e, opening: o };
    }
    const s = sessionAt(min);
    if (s) return { date, startMin: s.start, endMin: s.end };
    const a = clamp(Math.floor(min / 30) * 30, START_MIN, END_MIN - 60);
    return { date, startMin: a, endMin: a + 60 };
  }

  function onColumnDown(e: React.PointerEvent<HTMLDivElement>, date: string) {
    if (e.button !== 0) return;
    const m = minAt(e.clientY, e.currentTarget);
    setDrag({ kind: "select", date, anchor: m, cur: m, x0: e.clientX, y0: e.clientY, moved: false, pointerType: e.pointerType });
    if (e.pointerType !== "touch") e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onItemDown(e: React.PointerEvent<HTMLButtonElement>, it: OpsItem, date: string) {
    e.stopPropagation();
    if (e.button !== 0) return;
    const movable = (it.type === "BOOKING" && ACTIVE.includes(it.status)) || it.type === "GUEST";
    // Seret hanya dengan mouse/pena; di layar sentuh ketuk untuk membuka detail (ada formulir "Geser").
    if (!movable || e.pointerType === "touch") {
      setDrag(null);
      return;
    }
    const col = cols.current.get(date)!;
    const s = minOf(it.startAt);
    const dur = (new Date(it.endAt).getTime() - new Date(it.startAt).getTime()) / 60_000;
    setDrag({ kind: "item", item: it as OpsBooking | OpsGuest, offset: minAt(e.clientY, col) - s, dur, date: keyOf(it.startAt), startMin: s, x0: e.clientX, y0: e.clientY, moved: false });
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function onMove(e: React.PointerEvent) {
    if (!drag) return;
    const moved = drag.moved || Math.hypot(e.clientX - drag.x0, e.clientY - drag.y0) > 6;
    if (drag.kind === "select") {
      if (drag.pointerType === "touch") {
        if (moved) setDrag(null); // menggulir, bukan memilih
        return;
      }
      const col = cols.current.get(drag.date);
      if (!col) return;
      setDrag({ ...drag, cur: minAt(e.clientY, col), moved });
      return;
    }
    const hit = colAt(e.clientX);
    if (!hit) return;
    const raw = minAt(e.clientY, hit.el) - drag.offset;
    let startMin: number;
    if (drag.item.type === "BOOKING" && drag.item.leaseType === "WET") {
      // Training wet selalu menempel ke sesi pagi/siang (atau satu hari penuh).
      const options = drag.dur > 300 ? [SESSIONS[0].start] : SESSIONS.map((s) => s.start);
      startMin = options.reduce((best, o) => (Math.abs(o - raw) < Math.abs(best - raw) ? o : best), options[0]);
    } else {
      startMin = clamp(snap(raw, drag.item.type === "GUEST" ? 15 : 30), START_MIN, END_MIN - drag.dur);
    }
    setDrag({ ...drag, date: hit.date, startMin, moved });
  }

  function onUp(e: React.PointerEvent) {
    if (!drag) return;
    const d = drag;
    setDrag(null);
    if (d.kind === "select") {
      if (!d.moved) {
        setDialog({ kind: "slot", sel: clickSelection(d.date, d.anchor) });
        return;
      }
      if (d.pointerType === "touch") return;
      const a = clamp(snap(Math.min(d.anchor, d.cur), 30), START_MIN, END_MIN);
      const b = clamp(snap(Math.max(d.anchor, d.cur), 30), START_MIN, END_MIN);
      setDialog({ kind: "slot", sel: { date: d.date, startMin: a, endMin: Math.max(b, a + 30) } });
      return;
    }
    void e;
    if (!d.moved || (d.date === keyOf(d.item.startAt) && d.startMin === minOf(d.item.startAt))) {
      setDialog({ kind: "item", item: d.item });
      return;
    }
    setDialog({ kind: "move", item: d.item, date: d.date, startMin: d.startMin, endMin: d.startMin + d.dur });
  }

  async function confirmMove(item: OpsBooking | OpsGuest, date: string, startMin: number, endMin: number) {
    const s = isoAt(date, startMin);
    const en = isoAt(date, endMin);
    const r = item.type === "BOOKING" ? await moveBookingAction(item.id, s, en) : await moveGuestUseAction(item.id, s, en);
    if (r.ok) done(r.message);
    else {
      notify(false, r.error + (r.conflicts?.length ? ` (${r.conflicts.map((c) => c.label).join("; ")})` : ""));
      setDialog(null);
      reload();
    }
  }

  const unit = units.find((u) => u.id === unitId);
  const today = nowMs ? keyOf(nowMs) : "";
  const nowMin = nowMs ? minOf(nowMs) : -1;
  const stats = useMemo(() => {
    const items = data?.items ?? [];
    return {
      bookings: items.filter((i) => i.type === "BOOKING").length,
      needInstructor: items.filter((i) => i.type === "BOOKING" && i.leaseType === "WET" && ACTIVE.includes(i.status) && !i.instructors.length).length,
      guests: items.filter((i) => i.type === "GUEST").length,
      opened: (data?.openings ?? []).length,
    };
  }, [data]);

  const monthEntries: DayEntry[] = [
    ...(data?.items ?? []).map((it) => ({
      date: keyOf(it.startAt),
      label: `${hmOf(minOf(it.startAt))} ${it.type === "BOOKING" ? it.customer : it.type === "GUEST" ? it.guestName : "Maintenance"}`,
      tone: itemTone(it),
    })),
    ...(data?.openings ?? []).map((o) => ({ date: keyOf(o.startAt), label: `${hmOf(minOf(o.startAt))} ${o.leaseType === "WET" ? "Wet" : "Dry"} dibuka`, tone: o.leaseType === "WET" ? TONE.wet : TONE.dry })),
  ].sort((a, b) => a.label.localeCompare(b.label));

  return (
    <div className="space-y-4">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex flex-wrap gap-1 rounded-2xl bg-slate-100 p-1">
          {units.map((u) => (
            <button key={u.id} type="button" onClick={() => setUnitId(u.id)} className={`rounded-xl px-3 py-1.5 text-sm font-medium transition ${u.id === unitId ? "bg-white text-brand-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
              {u.category === "BOEING" ? "Boeing" : "Airbus"} <span className="hidden text-xs font-normal text-slate-500 sm:inline">· {u.code}</span>
            </button>
          ))}
        </div>
        <div className="flex max-w-full flex-wrap gap-1 rounded-2xl bg-slate-100 p-1">
          {(["month", "week", "day", "range"] as View[]).map((v) => (
            <button key={v} type="button" onClick={() => setView(v)} className={`rounded-xl px-2.5 py-1.5 sm:px-3 text-sm font-medium transition ${v === view ? "bg-white text-brand-800 shadow-sm" : "text-slate-600 hover:text-slate-900"}`}>
              {({ month: "Bulanan", week: "Mingguan", day: "Harian", range: "Rentang" } as const)[v]}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-1.5">
          <button type="button" onClick={() => shift(-1)} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm shadow-sm hover:bg-slate-50" aria-label="Sebelumnya">‹</button>
          <button type="button" onClick={() => { setAnchor(todayKey()); setRangeFrom(todayKey()); setRangeTo(addDays(todayKey(), 13)); }} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium shadow-sm hover:bg-slate-50">Hari ini</button>
          <button type="button" onClick={() => shift(1)} className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-sm shadow-sm hover:bg-slate-50" aria-label="Berikutnya">›</button>
          {view === "range" ? (
            <span className="flex flex-wrap items-center gap-1.5 text-sm text-slate-500">
              <input type="date" value={rangeFrom} onChange={(e) => { const v = e.target.value; if (!v) return; setRangeFrom(v); if (v > rangeTo) setRangeTo(v); }} className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-sm shadow-sm" aria-label="Dari tanggal" />
              s.d.
              <input type="date" value={rangeTo} min={rangeFrom} max={addDays(rangeFrom, MAX_RANGE_DAYS - 1)} onChange={(e) => e.target.value && setRangeTo(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-sm shadow-sm" aria-label="Sampai tanggal" />
            </span>
          ) : (
            <input type="date" value={anchor} onChange={(e) => e.target.value && setAnchor(e.target.value)} className="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-sm shadow-sm" aria-label="Pilih tanggal" />
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <div className="text-sm font-semibold text-slate-900">{unit?.name}</div>
          <div className="text-xs text-slate-500">
            {view === "month" ? monthLabel(anchor) : view === "day" ? dayLabel(from) : `${dayLabel(from, { day: "numeric", month: "short" })} – ${dayLabel(addDays(from, days - 1), { day: "numeric", month: "short", year: "numeric" })}`}
            {data && <> · {stats.opened} slot dibuka · {stats.bookings} booking · {stats.guests} tamu{stats.needInstructor ? <> · <b className="text-amber-700">{stats.needInstructor} sesi wet belum ada instruktur</b></> : null}</>}
          </div>
        </div>
        <p className="text-xs text-slate-500">{grid ? "Klik tanggal untuk membuka tampilan harian." : "Klik/seret area kosong untuk membuka slot atau mencatat tamu. Seret booking untuk menggeser."}</p>
      </div>

      {error && <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}

      {grid ? (
        <MonthGrid
          from={from}
          days={days}
          today={today}
          inside={(d) => (view === "month" ? d.slice(0, 7) === anchor.slice(0, 7) : d >= from && d <= addDays(from, days - 1))}
          onDay={(d) => { setAnchor(d); setView("day"); }}
          entries={monthEntries}
        />
      ) : (
        <>
      {/* Grid */}
      <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white shadow-[0_1px_2px_rgb(15_23_42/0.04)]">
        <div className="grid select-none" style={{ gridTemplateColumns: `52px repeat(${days}, minmax(${view === "week" ? 96 : 0}px, 1fr))`, minWidth: view === "week" ? 52 + 7 * 96 : undefined }}>
          <div className="sticky top-0 z-20 border-b border-slate-200 bg-white" />
          {dates.map((d) => {
            const isToday = d === today;
            return (
              <button
                key={d}
                type="button"
                onClick={() => {
                  setAnchor(d);
                  setView("day");
                }}
                className={`sticky top-0 z-20 border-b border-l border-slate-200 bg-white px-2 py-2 text-left transition hover:bg-slate-50 ${isToday ? "text-brand-700" : "text-slate-700"}`}
                title="Buka tampilan harian"
              >
                <div className="text-[11px] font-semibold uppercase tracking-wide opacity-70">{dayLabel(d, { weekday: "short" })}</div>
                <div className="text-sm font-semibold">{dayLabel(d, { day: "numeric", month: "short" })}{isToday && <span className="ml-1 rounded-full bg-brand-600 px-1.5 py-0.5 text-[10px] text-white">hari ini</span>}</div>
              </button>
            );
          })}

          {/* gutter jam */}
          <div className="relative border-r border-slate-100" style={{ height: H }}>
            {Array.from({ length: (END_MIN - START_MIN) / 60 + 1 }, (_, i) => (
              <div key={i} className="absolute right-1.5 -translate-y-1/2 text-[10px] tabular-nums text-slate-400" style={{ top: i * hourPx }}>
                {i === 0 ? "" : hmOf(START_MIN + i * 60)}
              </div>
            ))}
          </div>

          {dates.map((d) => (
            <div
              key={d}
              ref={(el) => {
                if (el) cols.current.set(d, el);
                else cols.current.delete(d);
              }}
              className="relative border-l border-slate-100"
              style={{
                height: H,
                touchAction: "pan-x pan-y",
                backgroundImage: `repeating-linear-gradient(to bottom, rgb(226 232 240) 0, rgb(226 232 240) 1px, transparent 1px, transparent ${hourPx}px)`,
              }}
              onPointerDown={(e) => onColumnDown(e, d)}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={() => setDrag(null)}
            >
              {/* garis sesi wet */}
              {SESSIONS.map((s) => (
                <div key={s.key} className="pointer-events-none absolute inset-x-0 border-y border-dashed border-slate-200" style={{ top: yOf(s.start), height: yOf(s.end) - yOf(s.start) }} />
              ))}
              {/* slot yang dibuka */}
              {openingsOn(d).map((o) => {
                const g = segment(o.startAt, o.endAt, d);
                return (
                  <div key={o.id} className={`pointer-events-none absolute inset-x-0.5 rounded-lg border ${o.leaseType === "WET" ? TONE.wet : TONE.dry}`} style={{ top: yOf(g.s) + 1, height: Math.max(8, yOf(g.e) - yOf(g.s) - 2) }}>
                    <span className="block truncate px-1.5 pt-0.5 text-[10px] font-semibold uppercase tracking-wide opacity-80">{o.leaseType === "WET" ? "Wet dibuka" : "Dry dibuka"}</span>
                  </div>
                );
              })}
              {/* garis sekarang */}
              {d === today && nowMin > START_MIN && nowMin < END_MIN && (
                <div className="pointer-events-none absolute inset-x-0 z-10 border-t-2 border-red-500" style={{ top: yOf(nowMin) }}>
                  <span className="absolute -left-1 -top-1.5 h-3 w-3 rounded-full bg-red-500" />
                </div>
              )}
              {/* pemakaian */}
              {itemsOn(d).map((it) => {
                // Sisa dry yang sudah dibuka lagi tidak digambar sebagai terpakai.
                const g = segment(it.startAt, it.type === "BOOKING" && it.remainderReleasedAt ? it.remainderReleasedAt : it.endAt, d);
                const dragging = drag?.kind === "item" && drag.item.id === it.id && drag.moved;
                const act = it.type !== "MAINTENANCE" && (it.actualStartAt || it.actualEndAt) ? segment(it.actualStartAt ?? it.startAt, it.actualEndAt ?? it.endAt, d) : null;
                const h = yOf(g.e) - yOf(g.s);
                return (
                  <button
                    key={it.id}
                    type="button"
                    onPointerDown={(e) => onItemDown(e, it, d)}
                    onPointerMove={onMove}
                    onPointerUp={(e) => {
                      e.stopPropagation();
                      if (drag) onUp(e);
                      else setDialog({ kind: "item", item: it });
                    }}
                    className={`absolute inset-x-1 z-[5] overflow-hidden rounded-lg border px-1.5 py-1 text-left text-[11px] leading-tight shadow-sm transition hover:shadow-md focus:z-10 ${itemTone(it)} ${dragging ? "opacity-30" : ""} ${it.type !== "MAINTENANCE" ? "cursor-grab active:cursor-grabbing" : "cursor-pointer"}`}
                    style={{ top: yOf(g.s) + 1, height: Math.max(18, h - 2), touchAction: "pan-x pan-y" }}
                  >
                    <ItemLabel it={it} tall={h > 54} />
                    {act && <span className="absolute bottom-0 right-0 top-0 w-1 bg-black/20" title="Jam aktual" style={{ top: yOf(act.s) - yOf(g.s), height: Math.max(4, yOf(act.e) - yOf(act.s)) }} />}
                  </button>
                );
              })}
              {/* pratinjau pilih / geser */}
              {drag?.kind === "select" && drag.date === d && drag.moved && (
                <div className="pointer-events-none absolute inset-x-1 z-10 rounded-lg border-2 border-brand-500 bg-brand-500/10" style={{ top: yOf(clamp(Math.min(drag.anchor, drag.cur), START_MIN, END_MIN)), height: Math.abs(yOf(drag.cur) - yOf(drag.anchor)) }}>
                  <span className="m-1 inline-block rounded bg-brand-600 px-1 text-[10px] font-semibold text-white">{hmOf(snap(Math.min(drag.anchor, drag.cur), 30))}–{hmOf(snap(Math.max(drag.anchor, drag.cur), 30))}</span>
                </div>
              )}
              {drag?.kind === "item" && drag.moved && drag.date === d && (
                <div className="pointer-events-none absolute inset-x-1 z-20 rounded-lg border-2 border-dashed border-brand-700 bg-brand-100/80 px-1.5 py-1 text-[11px] font-semibold text-brand-900" style={{ top: yOf(drag.startMin), height: (drag.dur / 60) * hourPx }}>
                  {hmOf(drag.startMin)}–{hmOf(drag.startMin + drag.dur)} · lepas untuk menggeser
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
        </>
      )}

      <Legend />

      {dialog?.kind === "slot" && data && (
        <Sheet title={`${dayLabel(dialog.sel.date)} · ${hmOf(dialog.sel.startMin)}–${hmOf(dialog.sel.endMin)} WIB`} onClose={() => setDialog(null)}>
          <SlotPanel sel={dialog.sel} cal={data} onDone={done} onError={(t) => notify(false, t)} />
        </Sheet>
      )}
      {openItem && data && (
        <Sheet
          title={openItem.type === "BOOKING" ? `Booking ${openItem.code}` : openItem.type === "GUEST" ? `Tamu: ${openItem.guestName}` : "Maintenance"}
          onClose={() => setDialog(null)}
        >
          {openItem.type === "BOOKING" ? (
            <BookingPanel item={openItem} cal={data} isAdmin={isAdmin} onChanged={(t) => { notify(true, t); reload(); }} onMove={(date, s, e) => setDialog({ kind: "move", item: openItem as OpsBooking, date, startMin: s, endMin: e })} />
          ) : openItem.type === "GUEST" ? (
            <GuestPanel item={openItem} thresholdMin={data?.actualThresholdMin ?? 15} onDone={done} onChanged={(t) => { notify(true, t); reload(); }} onMove={(date, s, e) => setDialog({ kind: "move", item: openItem as OpsGuest, date, startMin: s, endMin: e })} />
          ) : (
            <MaintenancePanel item={openItem} isAdmin={isAdmin} />
          )}
        </Sheet>
      )}
      {dialog?.kind === "move" && (
        <Sheet title="Geser jadwal?" onClose={() => setDialog(null)}>
          <ConfirmMove item={dialog.item} date={dialog.date} startMin={dialog.startMin} endMin={dialog.endMin} onCancel={() => setDialog(null)} onConfirm={() => confirmMove(dialog.item, dialog.date, dialog.startMin, dialog.endMin)} />
        </Sheet>
      )}

      {toast && (
        <div role="status" className={`fixed inset-x-4 bottom-4 z-[60] mx-auto max-w-lg rounded-xl px-4 py-3 text-sm shadow-lg ring-1 sm:inset-x-auto sm:right-6 ${toast.ok ? "bg-emerald-50 text-emerald-800 ring-emerald-600/20" : "bg-red-50 text-red-800 ring-red-600/20"}`}>
          <div className="flex items-start gap-3">
            <span className="flex-1">{toast.text}</span>
            <button type="button" onClick={() => setToast(null)} className="text-lg leading-none opacity-60 hover:opacity-100" aria-label="Tutup">×</button>
          </div>
        </div>
      )}
    </div>
  );
}

function ItemLabel({ it, tall }: { it: OpsItem; tall: boolean }) {
  const time = `${hmOf(minOf(it.startAt))}–${hmOf(minOf(it.endAt))}`;
  if (it.type === "MAINTENANCE") return (<><b>Maintenance</b> {time}{tall && it.note ? <span className="block truncate opacity-80">{it.note}</span> : null}</>);
  if (it.type === "GUEST")
    return (
      <>
        <span className="flex items-center justify-between gap-1"><b className="truncate">Tamu · {it.guestName}</b><span className="shrink-0 rounded bg-white/20 px-1 text-[10px]">{it.mode}</span></span>
        {tall && <span className="block truncate opacity-90">{time} · {it.purpose}</span>}
      </>
    );
  const noIns = it.leaseType === "WET" && ACTIVE.includes(it.status) && !it.instructors.length;
  return (
    <>
      <span className="flex items-center justify-between gap-1">
        <b className="truncate">{it.customer}</b>
        <span className="shrink-0 rounded bg-black/10 px-1 text-[10px]">{it.mode}{it.leaseType === "WET" ? ` · ${it.personCount}/2` : " · Dry"}</span>
      </span>
      {tall && <span className="block truncate opacity-90">{time} · {it.leaseType === "WET" ? it.program : "Dry lease"}</span>}
      {tall && (noIns ? <span className="mt-0.5 inline-block rounded bg-amber-300 px-1 text-[10px] font-semibold text-amber-950">Belum ada instruktur</span> : it.instructors.length ? <span className="block truncate opacity-80">👤 {it.instructors.map((i) => i.name).join(", ")}</span> : null)}
    </>
  );
}
