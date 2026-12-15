import "server-only";
import { prisma } from "./prisma";
import { actualHours, actualRange, addDaysKey, dayDiff, hoursBetween, todayWib, wibDateKey, wibToDate } from "./time";
import { getOpsSettings } from "./settings";
import { computeDeviation, deviationKind, extensionWindows, maxDeviationMin, overlaps, USAGE_REASON_LABEL, USAGE_REASONS, type DeviationKind, type UsageReason } from "./usage-deviation";

/**
 * Laporan OPERASIONAL untuk petugas 142 (dan admin). Tidak memuat data keuangan sama sekali
 * (tanpa harga, pembayaran, invoice). Semua jam memakai JAM AKTUAL di perangkat
 * (actualStartAt/actualEndAt; bila kosong dianggap sama dengan jadwal).
 * Kategori pemakaian: Training (wet), Dry lease, Tamu. Maintenance dilaporkan terpisah.
 */
export type OpsFilter = { from: string; to: string; unitId?: string };
export type OpsCategory = "WET" | "DRY" | "GUEST";
export const CATEGORY_LABEL: Record<OpsCategory, string> = { WET: "Training (wet)", DRY: "Dry lease", GUEST: "Tamu" };

/** Jam operasional harian yang dipakai sebagai kapasitas utilisasi (sama dengan laporan finance). */
export const CAPACITY_HOURS_PER_DAY = 8;

export function parseOpsFilter(sp: Record<string, string | string[] | undefined>): OpsFilter {
  const v = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : undefined);
  const ok = (s?: string) => (s && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : undefined);
  const today = todayWib();
  let to = ok(v("to")) ?? today;
  let from = ok(v("from")) ?? `${today.slice(0, 7)}-01`;
  if (from > to) [from, to] = [to, from];
  if (dayDiff(from, to) > 400) from = addDaysKey(to, -400);
  return { from, to, unitId: v("unit") || undefined };
}

export type SessionRow = {
  id: string;
  category: OpsCategory;
  date: string;
  unit: string;
  mode: string;
  who: string;
  company: string | null;
  what: string;
  persons: number;
  status: string;
  scheduledStart: Date;
  scheduledEnd: Date;
  actualStart: Date;
  actualEnd: Date;
  scheduledHours: number;
  hours: number;
  /** Selisih menit mulai aktual vs jadwal (+ = terlambat). */
  startDeltaMin: number;
  edited: boolean;
  instructor: string | null;
  // ── Log aktual penggunaan alat ──
  unitId: string;
  /** Selisih menit (dihitung dari jam aktual vs jadwal). */
  startDiffMin: number;
  endDiffMin: number;
  durationDiffMin: number;
  kind: DeviationKind;
  /** Selisih terbesar melebihi ambang alasan wajib. */
  beyondThreshold: boolean;
  reason: UsageReason | null;
  note: string | null;
  recordedBy: string | null;
  recordedAt: Date | null;
  /** Sesi sudah lewat tetapi jam aktual belum dicatat. */
  unrecordedPast: boolean;
  /** Jadwal lain di unit yang sama yang tertabrak bagian aktual di luar jadwal. */
  conflicts: string[];
};

const STATUS_ID: Record<string, string> = { CONFIRMED: "Terkonfirmasi", COMPLETED: "Selesai", GUEST: "Tamu" };

export async function buildOpsReport(f: OpsFilter, now = new Date()) {
  const start = wibToDate(f.from, "00:00");
  const end = wibToDate(addDaysKey(f.to, 1), "00:00");
  const units = await prisma.simulatorUnit.findMany({ where: f.unitId ? { id: f.unitId } : { isActive: true }, orderBy: [{ category: "desc" }, { code: "asc" }] });
  const unitIds = units.map((u) => u.id);
  const userSel = { select: { username: true, profile: { select: { fullName: true, companyName: true } } } } as const;
  const [bookings, guests, maint, openings] = await Promise.all([
    prisma.booking.findMany({
      where: { status: { in: ["CONFIRMED", "COMPLETED"] }, startAt: { gte: start, lt: end }, simulator: { unitId: { in: unitIds } } },
      select: {
        id: true, code: true, status: true, leaseType: true, personCount: true, startAt: true, endAt: true, actualStartAt: true, actualEndAt: true,
        actualReason: true, actualNote: true, actualRecordedAt: true, actualRecordedBy: userSel,
        simulator: { select: { deviceType: true, unit: { select: { id: true, code: true } } } },
        program: { select: { name: true } },
        company: { select: { name: true } },
        user: userSel,
        instructorBlocks: { where: { releasedAt: null, kind: "ASSIGNMENT" }, select: { instructorId: true, instructor: { select: { username: true, profile: { select: { fullName: true } } } } } },
      },
      orderBy: { startAt: "asc" },
    }),
    prisma.guestUse.findMany({
      where: { cancelledAt: null, startAt: { gte: start, lt: end }, unitId: { in: unitIds } },
      include: { unit: { select: { id: true, code: true } }, simulator: { select: { deviceType: true } }, actualRecordedBy: userSel },
      orderBy: { startAt: "asc" },
    }),
    prisma.reservation.findMany({
      where: { kind: "MAINTENANCE", releasedAt: null, startAt: { lt: end }, endAt: { gt: start }, unitId: { in: unitIds } },
      select: { unitId: true, startAt: true, endAt: true, note: true },
    }),
    prisma.scheduleOpening.findMany({
      where: { closedAt: null, startAt: { gte: start, lt: end }, unitId: { in: unitIds } },
      select: { unitId: true, leaseType: true, startAt: true, endAt: true },
    }),
  ]);

  const name = (u: { username: string; profile: { fullName: string } | null }) => u.profile?.fullName ?? u.username;
  const { actualReasonThresholdMin: thresholdMin } = await getOpsSettings();
  const logOf = (x: { startAt: Date; endAt: Date; actualStartAt: Date | null; actualEndAt: Date | null; actualReason: UsageReason | null; actualNote: string | null; actualRecordedAt: Date | null; actualRecordedBy: { username: string; profile: { fullName: string } | null } | null }, unitId: string) => {
    const a = actualRange(x);
    const d = computeDeviation(x, a);
    const recorded = Boolean(x.actualStartAt || x.actualEndAt);
    return {
      unitId,
      startDiffMin: d.startDiffMin,
      endDiffMin: d.endDiffMin,
      durationDiffMin: d.durationDiffMin,
      kind: deviationKind(d),
      beyondThreshold: maxDeviationMin(d) > thresholdMin,
      reason: x.actualReason,
      note: x.actualNote,
      recordedBy: x.actualRecordedBy ? name(x.actualRecordedBy) : null,
      recordedAt: x.actualRecordedAt,
      unrecordedPast: !recorded && x.endAt <= now,
      conflicts: [] as string[],
    };
  };
  const rows: SessionRow[] = [];
  for (const b of bookings) {
    const a = actualRange(b);
    rows.push({
      id: b.id,
      category: b.leaseType,
      date: wibDateKey(b.startAt),
      unit: b.simulator.unit.code,
      mode: b.simulator.deviceType,
      who: name(b.user),
      company: b.company?.name ?? b.user.profile?.companyName ?? null,
      what: b.leaseType === "WET" ? (b.program?.name ?? "Training") : "Dry lease",
      persons: b.personCount,
      status: STATUS_ID[b.status] ?? b.status,
      scheduledStart: b.startAt,
      scheduledEnd: b.endAt,
      actualStart: a.startAt,
      actualEnd: a.endAt,
      scheduledHours: hoursBetween(b.startAt, b.endAt),
      hours: actualHours(b),
      startDeltaMin: Math.round((a.startAt.getTime() - b.startAt.getTime()) / 60_000),
      edited: Boolean(b.actualStartAt || b.actualEndAt),
      instructor: b.instructorBlocks.map((i) => name(i.instructor)).join(", ") || null,
      ...logOf(b, b.simulator.unit.id),
    });
  }
  for (const g of guests) {
    const a = actualRange(g);
    rows.push({
      id: g.id,
      category: "GUEST",
      date: wibDateKey(g.startAt),
      unit: g.unit.code,
      mode: g.simulator.deviceType,
      who: g.guestName,
      company: null,
      what: g.purpose,
      persons: 0,
      status: STATUS_ID.GUEST,
      scheduledStart: g.startAt,
      scheduledEnd: g.endAt,
      actualStart: a.startAt,
      actualEnd: a.endAt,
      scheduledHours: hoursBetween(g.startAt, g.endAt),
      hours: actualHours(g),
      startDeltaMin: Math.round((a.startAt.getTime() - g.startAt.getTime()) / 60_000),
      edited: Boolean(g.actualStartAt || g.actualEndAt),
      instructor: null,
      ...logOf(g, g.unit.id),
    });
  }
  rows.sort((a, b) => a.scheduledStart.getTime() - b.scheduledStart.getTime());

  // Maintenance: satu baris per kursi → dedup per unit+rentang; potong ke periode.
  const mSeen = new Set<string>();
  const maintenance: { unit: string; startAt: Date; endAt: Date; hours: number; note: string | null }[] = [];
  for (const m of maint) {
    const k = `${m.unitId}|${m.startAt.getTime()}|${m.endAt.getTime()}`;
    if (mSeen.has(k)) continue;
    mSeen.add(k);
    const s0 = m.startAt < start ? start : m.startAt;
    const e0 = m.endAt > end ? end : m.endAt;
    maintenance.push({ unit: units.find((u) => u.id === m.unitId)?.code ?? "-", startAt: m.startAt, endAt: m.endAt, hours: hoursBetween(s0, e0), note: m.note });
  }

  // Sesi molor / mulai lebih awal yang menabrak jadwal lain di unit yang sama (booking, tamu, maintenance).
  for (const r of rows) {
    const win = extensionWindows({ startAt: r.scheduledStart, endAt: r.scheduledEnd }, { startAt: r.actualStart, endAt: r.actualEnd });
    if (!win.length) continue;
    for (const o of rows) {
      if (o === r || o.unitId !== r.unitId) continue;
      if (win.some((w) => overlaps(w, { startAt: o.scheduledStart, endAt: o.scheduledEnd }))) r.conflicts.push(`${o.category === "GUEST" ? "Tamu" : "Booking"} ${o.who} ${o.date}`);
    }
    for (const m of maintenance) {
      if (units.find((u) => u.code === m.unit)?.id !== r.unitId) continue;
      if (win.some((w) => overlaps(w, m))) r.conflicts.push(`Maintenance ${wibDateKey(m.startAt)}`);
    }
  }

  const dayCount = dayDiff(f.from, f.to) + 1;
  const sum = (list: SessionRow[]) => list.reduce((h, r) => h + r.hours, 0);
  const byCat = (c: OpsCategory) => rows.filter((r) => r.category === c);
  const openedHours = openings.reduce((h, o) => h + hoursBetween(o.startAt, o.endAt), 0);
  // Jam yang terpakai DI DALAM slot yang dibuka (jadwal, bukan aktual) → tingkat keterisian.
  const filledHours = openings.reduce((h, o) => {
    const inside = rows.filter((r) => r.category !== "GUEST" && units.find((u) => u.code === r.unit)?.id === o.unitId && r.scheduledStart < o.endAt && r.scheduledEnd > o.startAt);
    return h + inside.reduce((x, r) => x + hoursBetween(r.scheduledStart > o.startAt ? r.scheduledStart : o.startAt, r.scheduledEnd < o.endAt ? r.scheduledEnd : o.endAt), 0);
  }, 0);
  const totalHours = sum(rows);
  const capacity = dayCount * CAPACITY_HOURS_PER_DAY * units.length;

  const kpi = {
    sessions: rows.filter((r) => r.category !== "GUEST").length,
    wetSessions: byCat("WET").length,
    drySessions: byCat("DRY").length,
    guestUses: byCat("GUEST").length,
    persons: byCat("WET").reduce((p, r) => p + r.persons, 0),
    wetHours: sum(byCat("WET")),
    dryHours: sum(byCat("DRY")),
    guestHours: sum(byCat("GUEST")),
    totalHours,
    scheduledHours: rows.reduce((h, r) => h + r.scheduledHours, 0),
    maintenanceHours: maintenance.reduce((h, m) => h + m.hours, 0),
    openedHours,
    fillRate: openedHours ? Math.min(100, (filledHours / openedHours) * 100) : 0,
    utilization: capacity ? (totalHours / capacity) * 100 : 0,
    edited: rows.filter((r) => r.edited).length,
    lateStarts: rows.filter((r) => r.startDeltaMin >= 15).length,
  };

  const byUnit = units.map((u) => {
    const list = rows.filter((r) => r.unit === u.code);
    const total = sum(list);
    const mh = maintenance.filter((m) => m.unit === u.code).reduce((h, m) => h + m.hours, 0);
    return {
      key: u.id,
      label: `${u.code} · ${u.name}`,
      wet: sum(list.filter((r) => r.category === "WET")),
      dry: sum(list.filter((r) => r.category === "DRY")),
      guest: sum(list.filter((r) => r.category === "GUEST")),
      ffs: sum(list.filter((r) => r.mode === "FFS")),
      ftd: sum(list.filter((r) => r.mode === "FTD")),
      maintenance: mh,
      total,
      sessions: list.length,
      utilization: dayCount ? (total / (dayCount * CAPACITY_HOURS_PER_DAY)) * 100 : 0,
    };
  });

  const byCategory = (["WET", "DRY", "GUEST"] as OpsCategory[]).map((c) => ({ key: c, label: CATEGORY_LABEL[c], sessions: byCat(c).length, hours: sum(byCat(c)) }));

  // Tren: harian bila ≤ 45 hari, bulanan bila lebih panjang.
  const monthly = dayCount > 45;
  const bucket = (d: string) => (monthly ? d.slice(0, 7) : d);
  const keys: string[] = [];
  for (let d = f.from; d <= f.to; d = addDaysKey(d, 1)) if (!keys.includes(bucket(d))) keys.push(bucket(d));
  const trend = keys.map((k) => {
    const list = rows.filter((r) => bucket(r.date) === k);
    return {
      key: k,
      label: monthly ? new Date(`${k}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "short", year: "2-digit", timeZone: "UTC" }) : new Date(`${k}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }),
      wet: sum(list.filter((r) => r.category === "WET")),
      dry: sum(list.filter((r) => r.category === "DRY")),
      guest: sum(list.filter((r) => r.category === "GUEST")),
    };
  });

  const insMap = new Map<string, { name: string; sessions: number; hours: number; persons: number }>();
  for (const b of bookings) {
    for (const i of b.instructorBlocks) {
      const a = insMap.get(i.instructorId) ?? { name: name(i.instructor), sessions: 0, hours: 0, persons: 0 };
      a.sessions++;
      a.hours += actualHours(b);
      a.persons += b.personCount;
      insMap.set(i.instructorId, a);
    }
  }
  const instructors = [...insMap.values()].sort((a, b) => b.hours - a.hours);

  const deviation = buildDeviationSummary(rows, units.map((u) => ({ id: u.id, label: `${u.code} · ${u.name}` })), keys, bucket, monthly, thresholdMin);

  const notes: string[] = [];
  if (kpi.openedHours === 0) notes.push("Belum ada slot yang dibuka pada periode ini; pengguna tidak bisa booking mandiri sampai petugas 142 membuka ketersediaan.");
  if (kpi.lateStarts) notes.push(`${kpi.lateStarts} sesi mulai ≥15 menit lebih lambat dari jadwal (jam aktual).`);
  if (deviation.beyond) notes.push(`${deviation.beyond} sesi selisih jam aktual > ${thresholdMin} menit dari booking (lebih ${deviation.overMin} mnt, kurang ${deviation.underMin} mnt).`);
  if (deviation.conflicts) notes.push(`${deviation.conflicts} sesi molor/lebih awal menabrak jadwal lain di unit yang sama.`);
  if (deviation.unrecordedPast) notes.push(`${deviation.unrecordedPast} sesi yang sudah lewat belum dicatat jam aktualnya (dianggap sesuai jadwal).`);
  if (kpi.guestUses) notes.push(`${kpi.guestUses} pemakaian tamu, total ${kpi.guestHours.toFixed(1)} jam aktual.`);
  const unstaffed = bookings.filter((b) => b.leaseType === "WET" && !b.instructorBlocks.length && b.startAt > now).length;
  if (unstaffed) notes.push(`${unstaffed} sesi wet mendatang belum punya instruktur.`);

  const unitLabel = f.unitId ? (units[0] ? `${units[0].code} · ${units[0].name}` : "-") : "Semua unit";
  return { filter: f, filterLabel: unitLabel, generatedAt: now, dayCount, kpi, byUnit, byCategory, trend, trendMonthly: monthly, instructors, sessions: rows, maintenance, notes, deviation };
}

export type OpsReport = Awaited<ReturnType<typeof buildOpsReport>>;

/**
 * Rekap selisih jam aktual vs booking (log aktual penggunaan alat) per unit, alasan, dan periode.
 * Menit lebih/kurang memakai selisih DURASI (dasar untuk dampak biaya nanti; tagihan tidak diubah).
 */
export function buildDeviationSummary(
  rows: SessionRow[],
  units: { id: string; label: string }[],
  keys: string[],
  bucket: (d: string) => string,
  monthly: boolean,
  thresholdMin: number,
) {
  const agg = (list: SessionRow[]) => {
    const rec = list.filter((r) => r.edited);
    return {
      sessions: list.length,
      recorded: rec.length,
      onSchedule: rec.filter((r) => r.kind === "ON_SCHEDULE").length,
      over: rec.filter((r) => r.kind === "OVER").length,
      under: rec.filter((r) => r.kind === "UNDER").length,
      overMin: rec.reduce((m, r) => m + Math.max(0, r.durationDiffMin), 0),
      underMin: rec.reduce((m, r) => m + Math.max(0, -r.durationDiffMin), 0),
      netMin: rec.reduce((m, r) => m + r.durationDiffMin, 0),
      lateStartMin: rec.reduce((m, r) => m + Math.max(0, r.startDiffMin), 0),
      beyond: rec.filter((r) => r.beyondThreshold).length,
      conflicts: list.filter((r) => r.conflicts.length).length,
      unrecordedPast: list.filter((r) => r.unrecordedPast).length,
    };
  };
  const total = agg(rows);
  const byUnit = units.map((u) => ({ key: u.id, label: u.label, ...agg(rows.filter((r) => r.unitId === u.id)) }));
  const recorded = rows.filter((r) => r.edited && r.kind !== "ON_SCHEDULE");
  const byReason = [...USAGE_REASONS, null].map((k) => {
    const list = recorded.filter((r) => r.reason === k);
    return {
      key: k ?? "NONE",
      label: k ? USAGE_REASON_LABEL[k] : "Tanpa alasan (di bawah ambang)",
      count: list.length,
      overMin: list.reduce((m, r) => m + Math.max(0, r.durationDiffMin), 0),
      underMin: list.reduce((m, r) => m + Math.max(0, -r.durationDiffMin), 0),
    };
  }).filter((x) => x.count);
  const trend = keys.map((k) => {
    const a = agg(rows.filter((r) => bucket(r.date) === k));
    return {
      key: k,
      label: monthly ? new Date(`${k}-01T00:00:00Z`).toLocaleDateString("id-ID", { month: "short", year: "2-digit", timeZone: "UTC" }) : new Date(`${k}T00:00:00Z`).toLocaleDateString("id-ID", { day: "numeric", month: "short", timeZone: "UTC" }),
      recorded: a.recorded,
      overMin: a.overMin,
      underMin: a.underMin,
      netMin: a.netMin,
    };
  });
  return { thresholdMin, ...total, byUnit, byReason, trend };
}
