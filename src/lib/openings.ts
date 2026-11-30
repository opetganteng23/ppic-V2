import "server-only";
import type { LeaseType } from "@/generated/prisma/enums";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { audit } from "./audit";
import { isExclusionViolation } from "./reservations";
import { RULES } from "./config";
import { WET_SESSIONS, fmtDate, fmtTime, sessionOf, sessionRange, wibToDate, type WetSession } from "./time";
import type { CurrentUser } from "./auth";

/**
 * Pembukaan slot oleh petugas 142 (admin sebagai cadangan).
 * Jadwal kosong secara default: pengguna hanya bisa booking di rentang yang dibuka.
 *  - WET dibuka per sesi (pagi 07:30–11:30, siang 11:45–15:45).
 *  - DRY dibuka sebagai rentang jam bebas (kelipatan 30 menit, dalam jam operasional).
 * Database menolak dua pembukaan aktif yang overlap di unit yang sama (ScheduleOpening_no_overlap),
 * jadi satu rentang waktu hanya bisa untuk wet ATAU dry.
 */
export class OpeningError extends Error {}
/** Slot yang diminta belum dibuka petugas 142 untuk jenis sewa tersebut. */
export class SlotClosedError extends Error {
  constructor(message = "Slot ini belum dibuka untuk booking. Pilih slot yang tersedia di kalender.") {
    super(message);
    this.name = "SlotClosedError";
  }
}

type Tx = Prisma.TransactionClient | PrismaClient;
export type Range = { startAt: Date; endAt: Date };
export type OpeningLike = Range & { leaseType: LeaseType };

/** Apakah `range` tertutup penuh oleh gabungan pembukaan (yang bersambung) dengan jenis sewa yang sama. */
export function covers(openings: OpeningLike[], range: Range, leaseType: LeaseType): boolean {
  const list = openings
    .filter((o) => o.leaseType === leaseType && o.startAt < range.endAt && o.endAt > range.startAt)
    .sort((a, b) => a.startAt.getTime() - b.startAt.getTime());
  let cursor = range.startAt.getTime();
  for (const o of list) {
    if (o.startAt.getTime() > cursor) return false; // ada celah
    cursor = Math.max(cursor, o.endAt.getTime());
    if (cursor >= range.endAt.getTime()) return true;
  }
  return cursor >= range.endAt.getTime();
}

/**
 * Bagian-bagian yang harus dibuka agar sebuah booking sah.
 * WET satu hari (FULL_DAY) = sesi pagi DAN sesi siang (jeda 11:30–11:45 tidak perlu dibuka).
 */
export function requiredParts(range: Range, leaseType: LeaseType): Range[] {
  if (leaseType === "WET" && sessionOf(range.startAt, range.endAt) === "FULL_DAY") {
    const day = new Date(range.startAt.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
    return [sessionRange(day, "MORNING"), sessionRange(day, "AFTERNOON")];
  }
  return [range];
}

export function isOpenFor(openings: OpeningLike[], range: Range, leaseType: LeaseType) {
  return requiredParts(range, leaseType).every((p) => covers(openings, p, leaseType));
}

export async function activeOpenings(db: Tx, unitId: string, from: Date, to: Date) {
  return db.scheduleOpening.findMany({
    where: { unitId, closedAt: null, startAt: { lt: to }, endAt: { gt: from } },
    orderBy: { startAt: "asc" },
  });
}

/** Lempar SlotClosedError bila rentang belum dibuka untuk jenis sewa ini di unit tersebut. */
export async function assertOpen(db: Tx, unitId: string, leaseType: LeaseType, range: Range) {
  const list = await activeOpenings(db, unitId, range.startAt, range.endAt);
  if (!isOpenFor(list, range, leaseType)) {
    throw new SlotClosedError(
      leaseType === "WET"
        ? "Sesi ini belum dibuka untuk training (wet lease). Pilih sesi yang tersedia di kalender."
        : "Jam ini belum dibuka untuk dry lease. Pilih rentang jam yang tersedia di kalender.",
    );
  }
}

export type OpenInput = {
  unitId: string;
  leaseType: LeaseType;
  /** Tanggal WIB "yyyy-MM-dd" (bisa banyak, mis. hasil "ulang tiap Senin–Jumat"). */
  dates: string[];
  /** WET: sesi yang dibuka. */
  sessions?: ("MORNING" | "AFTERNOON")[];
  /** DRY: jam mulai/selesai WIB "HH:mm". */
  startTime?: string;
  endTime?: string;
  note?: string;
};

const MAX_ROWS = 400;
const toMin = (hm: string) => {
  const [h, m] = hm.split(":").map(Number);
  return h * 60 + m;
};

/** Daftar rentang yang akan dibuka dari input formulir (tanpa menulis ke DB). */
export function openingRanges(input: OpenInput): (Range & { date: string; label: string })[] {
  const dates = [...new Set(input.dates)].filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  if (!dates.length) throw new OpeningError("Pilih minimal satu tanggal");
  const out: (Range & { date: string; label: string })[] = [];
  if (input.leaseType === "WET") {
    const sessions = [...new Set(input.sessions ?? [])].filter((s): s is "MORNING" | "AFTERNOON" => s === "MORNING" || s === "AFTERNOON");
    if (!sessions.length) throw new OpeningError("Pilih sesi pagi dan/atau siang");
    for (const date of dates) for (const s of sessions) out.push({ ...sessionRange(date, s), date, label: WET_SESSIONS[s as WetSession].label });
  } else {
    if (!input.startTime || !input.endTime || !/^\d{2}:\d{2}$/.test(input.startTime) || !/^\d{2}:\d{2}$/.test(input.endTime)) throw new OpeningError("Isi jam mulai dan jam selesai");
    const a = toMin(input.startTime);
    const b = toMin(input.endTime);
    if (a % 30 || b % 30) throw new OpeningError("Jam dry lease harus kelipatan 30 menit");
    if (b <= a) throw new OpeningError("Jam selesai harus setelah jam mulai");
    if (a < RULES.openHour * 60 || b > RULES.closeHour * 60) throw new OpeningError(`Jam operasional ${String(RULES.openHour).padStart(2, "0")}:00–${RULES.closeHour}:00 WIB`);
    for (const date of dates) out.push({ startAt: wibToDate(date, input.startTime), endAt: wibToDate(date, input.endTime), date, label: `Dry ${input.startTime}–${input.endTime}` });
  }
  if (out.length > MAX_ROWS) throw new OpeningError(`Terlalu banyak slot sekaligus (maks. ${MAX_ROWS})`);
  return out;
}

/**
 * Buka ketersediaan. Slot yang sudah lewat atau bertabrakan dengan pembukaan lain dilewati
 * (bukan error), supaya pembukaan massal "Senin–Jumat sebulan" tetap jalan; hasilnya dilaporkan.
 */
export async function openSlots(actor: CurrentUser, input: OpenInput) {
  const unit = await prisma.simulatorUnit.findUnique({ where: { id: input.unitId } });
  if (!unit || !unit.isActive) throw new OpeningError("Unit simulator tidak ditemukan");
  const ranges = openingRanges(input);
  const now = new Date();
  const created: string[] = [];
  const skipped: { date: string; label: string; reason: string }[] = [];
  for (const r of ranges) {
    if (r.endAt <= now) {
      skipped.push({ date: r.date, label: r.label, reason: "sudah lewat" });
      continue;
    }
    try {
      const row = await prisma.scheduleOpening.create({
        data: { unitId: unit.id, leaseType: input.leaseType, startAt: r.startAt, endAt: r.endAt, note: input.note?.trim() || null, createdById: actor.id },
      });
      created.push(row.id);
    } catch (e) {
      if (!isExclusionViolation(e, "ScheduleOpening_no_overlap")) throw e;
      const other = await prisma.scheduleOpening.findFirst({ where: { unitId: unit.id, closedAt: null, startAt: { lt: r.endAt }, endAt: { gt: r.startAt } } });
      skipped.push({ date: r.date, label: r.label, reason: other ? (other.leaseType === input.leaseType ? "sudah dibuka" : `sudah dibuka untuk ${other.leaseType === "WET" ? "wet" : "dry"} lease`) : "bentrok" });
    }
  }
  if (created.length) {
    await audit({
      actor,
      action: "SCHEDULE_OPENED",
      targetType: "SimulatorUnit",
      targetId: unit.id,
      message: `${created.length} slot ${input.leaseType === "WET" ? "wet" : "dry"} dibuka di ${unit.name}`,
      metadata: { leaseType: input.leaseType, dates: [...new Set(ranges.map((r) => r.date))], sessions: input.sessions ?? null, startTime: input.startTime ?? null, endTime: input.endTime ?? null, openingIds: created, dilewati: skipped },
    });
  }
  return { created: created.length, skipped };
}

/** Tutup pembukaan. Booking yang sudah ada di dalamnya tetap berlaku; hanya booking baru yang dicegah. */
export async function closeOpening(actor: CurrentUser, openingId: string) {
  const o = await prisma.scheduleOpening.findUnique({ where: { id: openingId }, include: { unit: true } });
  if (!o || o.closedAt) throw new OpeningError("Pembukaan tidak ditemukan atau sudah ditutup");
  await prisma.scheduleOpening.update({ where: { id: o.id }, data: { closedAt: new Date(), closedById: actor.id } });
  const inside = await prisma.reservation.count({ where: { unitId: o.unitId, releasedAt: null, kind: "BOOKING", startAt: { lt: o.endAt }, endAt: { gt: o.startAt } } });
  await audit({
    actor,
    action: "SCHEDULE_CLOSED",
    targetType: "ScheduleOpening",
    targetId: o.id,
    message: `${o.leaseType === "WET" ? "Wet" : "Dry"} ${fmtDate(o.startAt)} ${fmtTime(o.startAt)}–${fmtTime(o.endAt)} di ${o.unit.name} ditutup`,
    metadata: { unitId: o.unitId, leaseType: o.leaseType, startAt: o.startAt.toISOString(), endAt: o.endAt.toISOString(), bookingTetapBerlaku: inside },
  });
  return { bookingsInside: inside };
}
