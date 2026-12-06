"use client";

import { useActionState, useEffect, useState } from "react";
import { Field, inputCls, SubmitButton } from "@/components/forms";
import { cn } from "@/components/ui";
import { createBookingAction, joinWaitlistAction } from "../../actions";
import { SEAT_TONE, SeatDots, seatState } from "@/app/jadwal/calendar";

type Sim = { id: string; code: string; name: string; category: "AIRBUS" | "BOEING"; deviceType: "FFS" | "FTD"; seatCount: number; dryRatePerHour: number };
type Program = { id: string; code: string; name: string; category: "AIRBUS" | "BOEING"; deviceType: "FFS" | "FTD"; price: number; description: string | null };
type Session = "MORNING" | "AFTERNOON" | "FULL_DAY";
type Day = {
  date: string;
  sessions: { session: "MORNING" | "AFTERNOON"; free: number; total: number; taken: number; maintenance: boolean; mode: "FFS" | "FTD" | null; dry: boolean; open: "WET" | "DRY" | null; guest: boolean }[];
  /** Jam yang dibuka petugas 142 untuk dry lease dan masih kosong. */
  dryFree: { from: string; to: string }[];
};
type Suggestion = { simulatorId: string; simulatorName: string; deviceType: string; date: string; session: Session; sessionLabel: string; free: number; instructor: { id: string; name: string } | null; kind: string; reason: string };
type Assist = { key: string; reason: string; code: string; suggestions: Suggestion[] };

const SESSION_LABEL: Record<Session, string> = { MORNING: "Pagi 07:30–11:30", AFTERNOON: "Siang 11:45–15:45", FULL_DAY: "Satu hari 07:30–15:45" };
/** Alasan sesi yang diminta tidak bisa dipakai, dalam kalimat. */
function reasonText(r: { reason: string; busyMode?: string | null }) {
  if (r.reason === "MAINTENANCE") return "sedang maintenance";
  if (r.reason === "CLOSED") return "belum dibuka untuk booking";
  if (r.reason === "OTHER_MODE") return `sedang dipakai ${r.busyMode ?? "mode lain"} (FFS & FTD satu unit)`;
  return "sudah penuh";
}
const idr = (n: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(n);
const dayLabel = (k: string) => new Date(k + "T00:00:00Z").toLocaleDateString("id-ID", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

export function BookingForm(props: {
  logoSrc?: Record<string, string>;
  /** Harga kontrak perusahaan: key = "dry:<kode simulator>" / "program:<kode program>", berlaku per tanggal (WIB). */
  contracts?: { key: string; amount: number; from: string; to: string | null }[];
  simulators: Sim[];
  programs: Program[];
  minDate: string;
  maxDate: string;
  members: { id: string; name: string }[];
  selfId: string;
  defaultName: string;
  waitlist: { id: string; simulatorId: string; programId: string | null; date: string; session: Session | null; personCount: number } | null;
}) {
  const wlSim = props.simulators.find((s) => s.id === props.waitlist?.simulatorId);
  const [aircraft, setAircraft] = useState<"BOEING" | "AIRBUS">(wlSim?.category ?? "BOEING");
  const [lease, setLease] = useState<"WET" | "DRY">("WET");
  const [programChoice, setProgramId] = useState(props.waitlist?.programId ?? "");
  const [device, setDevice] = useState<"FFS" | "FTD">("FFS");
  const [simulatorId, setSimulatorId] = useState(props.waitlist?.simulatorId ?? "");
  const [date, setDate] = useState(props.waitlist?.date ?? props.minDate);
  const [session, setSession] = useState<Session>(props.waitlist?.session ?? "MORNING");
  const [startTime, setStartTime] = useState("08:00");
  const [endTime, setEndTime] = useState("12:00");
  const [people, setPeople] = useState(props.waitlist?.personCount ?? 1);
  const [loaded, setLoaded] = useState<{ key: string; days: Day[] } | null>(null);
  const [assist, setAssist] = useState<Assist | null>(null);
  const [from, setFrom] = useState(props.minDate);

  const [state, bookAction] = useActionState(createBookingAction, null);
  const [wlState, waitAction] = useActionState(joinWaitlistAction, null);

  const programs = props.programs.filter((p) => p.category === aircraft);
  const programId = programs.some((p) => p.id === programChoice) ? programChoice : (programs[0]?.id ?? "");
  const program = programs.find((p) => p.id === programId);
  const sims = props.simulators.filter((s) => s.category === aircraft && (lease === "WET" ? !program || s.deviceType === program.deviceType : s.deviceType === device && s.dryRatePerHour > 0));
  const sim = sims.find((s) => s.id === simulatorId) ?? sims[0];

  useEffect(() => {
    if (!sim) return;
    let alive = true;
    const key = `${sim.id}|${from}|${people}`;
    fetch(`/api/availability?simulatorId=${sim.id}&from=${from}&days=14&people=${people}`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive || !j.ok) return;
        setLoaded({ key, days: j.data });
      });
    return () => {
      alive = false;
    };
  }, [sim?.id, from, people, state, wlState]); // eslint-disable-line react-hooks/exhaustive-deps

  const days = loaded && sim && loaded.key === `${sim.id}|${from}|${people}` ? loaded.days : null;
  const selected = days?.find((d) => d.date === date);
  const freeForChoice =
    lease === "WET" && selected
      ? session === "FULL_DAY"
        ? Math.min(...selected.sessions.map((s) => s.free))
        : (selected.sessions.find((s) => s.session === session)?.free ?? 0)
      : null;
  const full = freeForChoice !== null && freeForChoice < people;
  const assistKey = sim ? `${sim.id}|${date}|${session}|${people}` : "";

  function pick(r: Suggestion) {
    setSimulatorId(r.simulatorId);
    setDate(r.date);
    setSession(r.session);
    if (r.date < from || r.date > shift(from, 13)) setFrom(r.date < props.minDate ? props.minDate : r.date);
  }

  // Asisten jadwal: sesi pilihan penuh/maintenance → pilihan user TIDAK diubah (supaya bisa masuk waitlist);
  // sesi kosong terdekat di jenis simulator yang sama hanya ditawarkan di samping.
  useEffect(() => {
    if (!full || lease !== "WET" || !sim) return;
    let alive = true;
    const key = `${sim.id}|${date}|${session}|${people}`;
    fetch(`/api/schedule-assistant?simulatorId=${sim.id}&date=${date}&session=${session}&people=${people}&wet=1`)
      .then((r) => r.json())
      .then((j) => {
        if (!alive || !j.ok) return;
        setAssist({ key, reason: reasonText(j.requested), code: j.requested.reason, suggestions: j.suggestions });
      });
    return () => {
      alive = false;
    };
  }, [full, lease, sim, date, session, people, wlState]);
  const assistNow = full && lease === "WET" && assist?.key === assistKey ? assist : null;
  // Antre hanya masuk akal untuk sesi yang sudah dibuka tetapi sedang terisi.
  const canWait = assistNow?.code === "FULL" || assistNow?.code === "OTHER_MODE";

  const hours = lease === "DRY" ? Math.max(1, Math.round((toMin(endTime) - toMin(startTime)) / 60)) : 0;
  // Sama dengan server (pricesFor): harga kontrak yang berlaku di tanggal sesi menggantikan tarif normal.
  const contractAt = (key: string) => (props.contracts ?? []).filter((c) => c.key === key && c.from <= date && (!c.to || c.to >= date)).at(-1)?.amount;
  const unitPrice = lease === "WET" ? (program ? (contractAt(`program:${program.code}`) ?? program.price) : 0) : sim ? (contractAt(`dry:${sim.code}`) ?? sim.dryRatePerHour) : 0;
  const isContract = lease === "WET" ? Boolean(program && contractAt(`program:${program.code}`) != null) : Boolean(sim && contractAt(`dry:${sim.code}`) != null);
  const estimate = lease === "WET" ? unitPrice * people : unitPrice * hours;

  return (
    <form action={bookAction} className="grid gap-6 lg:grid-cols-[1fr_320px]">
      <div className="space-y-6">
        <Step n={1} title="Pesawat">
          <Choice name="aircraft" value={aircraft} onChange={(v) => setAircraft(v as "BOEING" | "AIRBUS")} options={[{ value: "BOEING", label: "Boeing", logo: props.logoSrc?.BOEING }, { value: "AIRBUS", label: "Airbus", logo: props.logoSrc?.AIRBUS }]} />
        </Step>

        <Step n={2} title="Jenis sewa">
          <Choice
            name="leaseType"
            value={lease}
            onChange={(v) => setLease(v as "WET" | "DRY")}
            options={[
              { value: "WET", label: "Wet Leased", hint: "Program training dengan instruktur PPI Curug" },
              { value: "DRY", label: "Dry Leased", hint: "Sewa simulator tanpa instruktur, per jam" },
            ]}
          />
        </Step>

        <Step n={3} title={lease === "WET" ? "Program" : "Perangkat"}>
          {lease === "WET" ? (
            programs.length ? (
              <Choice
                name="programId"
                value={programId}
                onChange={setProgramId}
                options={programs.map((p) => ({ value: p.id, label: p.name, hint: `${idr(p.price)} / orang / sesi${p.description ? ` — ${p.description}` : ""}` }))}
              />
            ) : (
              <p className="text-sm text-slate-500">Belum ada program aktif untuk pesawat ini.</p>
            )
          ) : (
            <Choice name="device" value={device} onChange={(v) => setDevice(v as "FFS" | "FTD")} options={[{ value: "FFS", label: "FFS", hint: "Full Flight Simulator" }, { value: "FTD", label: "FTD", hint: "Flight Training Device" }]} />
          )}
          {sims.length > 1 && (
            <div className="mt-4">
              <Field label="Simulator" name="simulatorId">
                <select name="simulatorId" className={inputCls} value={sim?.id} onChange={(e) => setSimulatorId(e.target.value)}>
                  {sims.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.name} ({s.deviceType})
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          )}
          {sims.length === 1 && <input type="hidden" name="simulatorId" value={sim!.id} />}
          {!sims.length && <p className="mt-2 text-sm text-red-600">Belum ada simulator yang tersedia untuk pilihan ini.</p>}
        </Step>

        <Step n={4} title="Jadwal">
          {lease === "WET" && sim && (
            <div className="mb-4">
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="text-slate-500">Klik sesi. Angka = kursi unit {aircraft === "BOEING" ? "Boeing" : "Airbus"} yang terisi (0/2 tersedia, 1/2 sisa satu kursi, 2/2 penuh). FFS &amp; FTD memakai unit yang sama.</span>
                <span className="flex gap-2">
                  <button type="button" className="rounded border px-2 py-0.5 disabled:opacity-40" disabled={from <= props.minDate} onClick={() => setFrom(shift(from, -14) < props.minDate ? props.minDate : shift(from, -14))}>
                    ‹
                  </button>
                  <button type="button" className="rounded border px-2 py-0.5" onClick={() => setFrom(shift(from, 14))}>
                    ›
                  </button>
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
                {(days ?? Array.from({ length: 14 }, () => null)).map((d, i) => (
                  <div key={d?.date ?? i} className="min-w-0 rounded-2xl border border-slate-200 bg-white p-2 text-xs">
                    <div className="mb-1 font-medium">{d ? dayLabel(d.date) : "…"}</div>
                    {d?.sessions.map((s) => {
                      const ok = s.free >= people && !s.maintenance;
                      const active = date === d.date && session === s.session;
                      const st = seatState(s, sim.deviceType);
                      return (
                        <button
                          type="button"
                          key={s.session}
                          onClick={() => {
                            setDate(d.date);
                            setSession(s.session);
                          }}
                          title={`${st.text}${!ok && !s.maintenance && s.free > 0 ? ` (butuh ${people} kursi)` : ""}`}
                          className={cn(
                            "mb-1.5 block w-full rounded-xl border px-2 py-1.5 text-left text-[11px] leading-tight transition",
                            SEAT_TONE[st.tone],
                            active && "ring-2 ring-brand-600 ring-offset-1",
                            !ok && "opacity-80",
                          )}
                        >
                          <span className="flex items-center justify-between gap-1">
                            <span className="font-semibold">{s.session === "MORNING" ? "Pagi" : "Siang"}</span>
                            <span className="font-semibold tabular-nums">{st.short}</span>
                          </span>
                          <span className="mt-1 flex items-center justify-between gap-1">
                            <span className="truncate opacity-80">{st.text}</span>
                            {st.tone !== "maint" && st.tone !== "closed" && st.tone !== "dry" && <SeatDots taken={st.taken} total={s.total} tone={st.tone} />}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                ))}
              </div>
            </div>
          )}
          {lease === "DRY" && sim && (
            <div className="mb-4">
              <div className="mb-2 flex items-center justify-between text-sm">
                <span className="text-slate-500">Jam yang dibuka untuk dry lease dan masih kosong (WIB). Klik untuk memakai rentang tersebut, lalu sesuaikan jam mulai/selesai di dalamnya.</span>
                <span className="flex gap-2">
                  <button type="button" className="rounded border px-2 py-0.5 disabled:opacity-40" disabled={from <= props.minDate} onClick={() => setFrom(shift(from, -14) < props.minDate ? props.minDate : shift(from, -14))}>‹</button>
                  <button type="button" className="rounded border px-2 py-0.5" onClick={() => setFrom(shift(from, 14))}>›</button>
                </span>
              </div>
              {days && !days.some((d) => d.dryFree.length) ? (
                <p className="rounded-xl border border-dashed border-slate-200 bg-white px-3 py-3 text-sm text-slate-500">Belum ada jam dry lease yang dibuka pada 14 hari ini. Coba geser ke periode berikutnya atau hubungi operator.</p>
              ) : (
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7">
                  {(days ?? []).filter((d) => d.dryFree.length).map((d) => (
                    <div key={d.date} className={cn("min-w-0 rounded-2xl border bg-white p-2 text-xs", date === d.date ? "border-brand-500 ring-2 ring-brand-600/20" : "border-slate-200")}>
                      <div className="mb-1 font-medium">{dayLabel(d.date)}</div>
                      {d.dryFree.map((w) => (
                        <button key={w.from} type="button" onClick={() => { setDate(d.date); setStartTime(w.from); setEndTime(w.to === "24:00" ? "23:30" : w.to); }} className={cn("mb-1.5 block w-full rounded-xl border px-2 py-1.5 text-left text-[11px] font-semibold transition", SEAT_TONE.dry)}>
                          {w.from}–{w.to}
                        </button>
                      ))}
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="Tanggal" name="date">
              <input type="date" name="date" className={inputCls} min={props.minDate} max={props.maxDate} value={date} onChange={(e) => setDate(e.target.value)} required />
            </Field>
            {lease === "WET" ? (
              <Field label="Sesi" name="session">
                <select name="session" className={inputCls} value={session} onChange={(e) => setSession(e.target.value as Session)}>
                  {(Object.keys(SESSION_LABEL) as Session[]).map((k) => (
                    <option key={k} value={k}>
                      {SESSION_LABEL[k]}
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <>
                <Field label="Jam mulai (WIB)" name="startTime">
                  <input type="time" step={1800} name="startTime" className={inputCls} value={startTime} onChange={(e) => setStartTime(e.target.value)} />
                </Field>
                <Field label="Jam selesai (WIB)" name="endTime">
                  <input type="time" step={1800} name="endTime" className={inputCls} value={endTime} onChange={(e) => setEndTime(e.target.value)} />
                </Field>
              </>
            )}
          </div>
          {full && (
            <div className="mt-3 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-950 dark:text-amber-300">
              {!assistNow
                ? "Sesi ini tidak tersedia, mencari jadwal kosong terdekat…"
                : `Sesi ini ${assistNow.reason}. ${canWait ? "Anda bisa masuk waitlist untuk sesi ini (tombol di ringkasan)" : "Pilih jadwal lain"}${assistNow.suggestions.length ? `${canWait ? " atau pilih dari" : ", misalnya dari"} daftar jadwal kosong lainnya.` : ". Belum ada jadwal kosong lain dalam 3 minggu ke depan."}`}
            </div>
          )}
        </Step>

        <Step n={5} title="Peserta">
          <div className="grid gap-4 sm:grid-cols-2">
            {lease === "WET" ? (
              <Field label="Jumlah orang" name="personCount">
                <select name="personCount" className={inputCls} value={people} onChange={(e) => setPeople(Number(e.target.value))}>
                  {Array.from({ length: Math.min(sim?.seatCount ?? 2, 2) }, (_, i) => i + 1).map((n) => (
                    <option key={n} value={n}>
                      {n} orang
                    </option>
                  ))}
                </select>
              </Field>
            ) : (
              <input type="hidden" name="personCount" value={1} />
            )}
            {props.members.length > 0 && (
              <Field label="Booking atas nama" name="forUserId">
                <select name="forUserId" className={inputCls} defaultValue={props.selfId}>
                  {props.members.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.name}
                      {m.id === props.selfId ? " (saya)" : ""}
                    </option>
                  ))}
                </select>
              </Field>
            )}
          </div>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Field label="Nama pilot / peserta" name="pilotName" hint="Pisahkan dengan koma bila lebih dari satu">
              <input name="pilotName" className={inputCls} defaultValue={props.defaultName} />
            </Field>
            <Field label="Kode diskon (opsional)" name="discountCode">
              <input name="discountCode" className={inputCls} placeholder="mis. PROMO10" />
            </Field>
          </div>
          <div className="mt-4">
            <Field label="Catatan untuk admin (opsional)" name="notes">
              <textarea name="notes" rows={2} className={inputCls} />
            </Field>
          </div>
        </Step>
        {props.waitlist && <input type="hidden" name="waitlistId" value={props.waitlist.id} />}
      </div>

      <aside className="space-y-4 lg:sticky lg:top-20 lg:self-start">
        <div className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
          <h3 className="mb-3 font-semibold">Ringkasan</h3>
          <dl className="space-y-1 text-sm">
            <Row k="Pesawat" v={aircraft === "BOEING" ? "Boeing" : "Airbus"} />
            <Row k="Jenis" v={lease === "WET" ? `Wet – ${program?.name ?? "-"}` : `Dry – ${device}`} />
            <Row k="Simulator" v={sim?.name ?? "-"} />
            <Row k="Jadwal" v={`${dayLabel(date)}, ${lease === "WET" ? SESSION_LABEL[session] : `${startTime}–${endTime}`}`} />
            {lease === "WET" && <Row k="Peserta" v={`${people} orang`} />}
          </dl>
          <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-800">
            <div className="text-xs text-slate-500">Estimasi biaya (sebelum diskon)</div>
            <div className="text-2xl font-semibold">{idr(estimate)}</div>
            {lease === "DRY" && <div className="text-xs text-slate-500">{hours} jam × {idr(unitPrice)}</div>}
            {lease === "WET" && program && <div className="text-xs text-slate-500">{people} orang × {idr(unitPrice)}</div>}
            {isContract && <div className="text-xs font-medium text-emerald-700">Harga kontrak perusahaan</div>}
          </div>
          {state?.error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950 dark:text-red-300">{state.error}</p>}
          {wlState?.error && <p className="mt-3 rounded bg-red-50 px-3 py-2 text-sm text-red-700">{wlState.error}</p>}
          {wlState?.ok && <p className="mt-3 rounded bg-emerald-50 px-3 py-2 text-sm text-emerald-700">{wlState.message}</p>}
          <div className="mt-4 space-y-2">
            {!full && <SubmitButton className="w-full">Kirim booking</SubmitButton>}
            {canWait && (
              <button formAction={waitAction} className="w-full rounded-lg border border-amber-400 px-4 py-2 text-sm font-medium text-amber-800 hover:bg-amber-50">
                Masuk waitlist sesi ini
              </button>
            )}
          </div>
          <p className="mt-3 text-xs text-slate-500">Jadwal langsung ditahan untuk Anda. Bila dokumen sudah diverifikasi, Anda bisa langsung membayar.</p>
        </div>
        {assistNow && assistNow.suggestions.length > 0 && (
          <div className="rounded-xl border border-brand-200 bg-white p-5 dark:border-brand-900 dark:bg-slate-900">
            <h3 className="mb-1 font-semibold">Jadwal kosong lainnya</h3>
            <p className="mb-2 text-xs text-slate-500">Jenis simulator sama, instruktur tersedia.</p>
            <ul className="space-y-1 text-sm">
              {assistNow.suggestions.map((r) => {
                return (
                  <li key={r.simulatorId + r.date + r.session}>
                    <button type="button" className="w-full rounded px-2 py-1.5 text-left hover:bg-slate-100 dark:hover:bg-slate-800" onClick={() => pick(r)}>
                      <div className="font-medium">
                        {dayLabel(r.date)} · {SESSION_LABEL[r.session].split(" ")[0]} · {r.simulatorName}
                      </div>
                      <div className="text-xs text-slate-500">
                        {r.reason}
                        {r.instructor ? ` · Instruktur: ${r.instructor.name}` : ""} · {r.free} kursi
                      </div>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>
        )}
      </aside>
    </form>
  );
}

function toMin(t: string) {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
}
function shift(key: string, n: number) {
  const d = new Date(key + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
      <h2 className="mb-3 flex items-center gap-2 font-semibold">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-brand-700 text-xs text-white">{n}</span>
        {title}
      </h2>
      {children}
    </section>
  );
}

function Choice({ name, value, onChange, options }: { name: string; value: string; onChange: (v: string) => void; options: { value: string; label: string; hint?: string; logo?: string }[] }) {
  return (
    <div className="grid gap-2.5 sm:grid-cols-2">
      {options.map((o) => (
        <label
          key={o.value}
          className={cn(
            "flex cursor-pointer flex-col rounded-2xl border bg-white px-4 py-3 transition",
            value === o.value ? "border-brand-600 bg-brand-50/60 shadow-[0_0_0_3px_rgb(29_86_220/0.12)]" : "border-slate-200 hover:border-brand-300 hover:bg-slate-50",
          )}
        >
          <span className="flex items-center gap-3 text-sm font-medium text-slate-800">
            <input type="radio" name={name} value={o.value} checked={value === o.value} onChange={() => onChange(o.value)} className="accent-brand-700" />
            {o.logo ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={o.logo} alt={o.label} className="h-8 w-auto object-contain" />
            ) : (
              o.label
            )}
          </span>
          {o.hint && <span className="ml-7 mt-0.5 text-xs text-slate-500">{o.hint}</span>}
        </label>
      ))}
    </div>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-slate-500">{k}</dt>
      <dd className="text-right font-medium">{v}</dd>
    </div>
  );
}
