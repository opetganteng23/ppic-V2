import "server-only";
import { prisma } from "./prisma";
import { audit } from "./audit";
import { holdSeats, isExclusionViolation, SlotConflictError } from "./reservations";
import { STATUS_LABEL } from "./bookings";
import { fmtRange, fmtTime } from "./time";
import type { CurrentUser } from "./auth";

/**
 * Pemakaian simulator oleh tamu / maskapai / kunjungan, dicatat petugas 142 tanpa akun user
 * dan tanpa pembayaran. Hanya boleh bila unit KOSONG di rentang itu: kalau bentrok dengan
 * booking/maintenance/tamu lain, ditolak dan daftar yang bentrok dikembalikan (tidak pernah menimpa).
 * Memegang seluruh kursi unit (Reservation kind GUEST_USE), jadi database juga menolak tabrakan.
 */
export class GuestUseError extends Error {}

export type Conflict = { kind: "BOOKING" | "MAINTENANCE" | "GUEST_USE"; label: string; startAt: string; endAt: string; bookingId?: string; guestUseId?: string };

export class GuestConflictError extends GuestUseError {
  constructor(public conflicts: Conflict[]) {
    super(`Unit tidak kosong di rentang ini: ${conflicts.map((c) => c.label).join("; ")}`);
    this.name = "GuestConflictError";
  }
}

/** Semua pemakaian aktif yang overlap di unit (dikelompokkan per booking / tamu / maintenance). */
export async function unitConflicts(unitId: string, range: { startAt: Date; endAt: Date }, opts: { excludeGuestUseId?: string } = {}): Promise<Conflict[]> {
  const rows = await prisma.reservation.findMany({
    where: {
      unitId,
      releasedAt: null,
      startAt: { lt: range.endAt },
      endAt: { gt: range.startAt },
      ...(opts.excludeGuestUseId ? { OR: [{ guestUseId: null }, { NOT: { guestUseId: opts.excludeGuestUseId } }] } : {}),
    },
    include: {
      booking: { select: { id: true, code: true, status: true, user: { select: { username: true, profile: { select: { fullName: true } } } } } },
      guestUse: { select: { id: true, guestName: true } },
    },
    orderBy: { startAt: "asc" },
  });
  const seen = new Map<string, Conflict>();
  for (const r of rows) {
    const key = r.bookingId ?? r.guestUseId ?? `M${r.startAt.getTime()}-${r.endAt.getTime()}`;
    if (seen.has(key)) continue;
    const when = `${fmtTime(r.startAt)}–${fmtTime(r.endAt)}`;
    if (r.booking) {
      seen.set(key, { kind: "BOOKING", bookingId: r.booking.id, startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(), label: `Booking ${r.booking.code} (${r.booking.user.profile?.fullName ?? r.booking.user.username}, ${STATUS_LABEL[r.booking.status] ?? r.booking.status}) ${when}` });
    } else if (r.guestUse) {
      seen.set(key, { kind: "GUEST_USE", guestUseId: r.guestUse.id, startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(), label: `Tamu ${r.guestUse.guestName} ${when}` });
    } else {
      seen.set(key, { kind: "MAINTENANCE", startAt: r.startAt.toISOString(), endAt: r.endAt.toISOString(), label: `Maintenance${r.note ? ` (${r.note})` : ""} ${when}` });
    }
  }
  return [...seen.values()];
}

export type GuestInput = {
  unitId: string;
  /** Mode yang dipakai (FFS/FTD) — wajib salah satu mode milik unit. */
  simulatorId: string;
  startAt: Date;
  endAt: Date;
  guestName: string;
  purpose: string;
  note?: string;
};

function validate(input: Pick<GuestInput, "startAt" | "endAt" | "guestName" | "purpose">) {
  if (Number.isNaN(input.startAt.getTime()) || Number.isNaN(input.endAt.getTime())) throw new GuestUseError("Tanggal/jam tidak valid");
  if (input.endAt <= input.startAt) throw new GuestUseError("Jam selesai harus setelah jam mulai");
  if (input.endAt.getTime() - input.startAt.getTime() > 16 * 3_600_000) throw new GuestUseError("Rentang pemakaian tamu maksimal 16 jam. Catat per hari bila lebih panjang.");
  if (input.guestName.trim().length < 2) throw new GuestUseError("Isi nama tamu / maskapai / instansi");
  if (input.purpose.trim().length < 3) throw new GuestUseError("Isi tujuan pemakaian (wajib sebagai alasan)");
}

async function modeOfUnit(unitId: string, simulatorId: string) {
  const sim = await prisma.simulator.findUnique({ where: { id: simulatorId }, include: { unit: true } });
  if (!sim || sim.unitId !== unitId) throw new GuestUseError("Mode simulator tidak sesuai unit");
  if (!sim.unit.isActive) throw new GuestUseError("Unit simulator tidak aktif");
  return sim;
}

/** Catat pemakaian tamu. Boleh mendadak (termasuk sedang berlangsung / sudah lewat hari ini). */
export async function createGuestUse(actor: CurrentUser, input: GuestInput) {
  validate(input);
  const sim = await modeOfUnit(input.unitId, input.simulatorId);
  const range = { startAt: input.startAt, endAt: input.endAt };
  const before = await unitConflicts(input.unitId, range);
  if (before.length) throw new GuestConflictError(before);
  let g;
  try {
    g = await prisma.$transaction(async (tx) => {
      const row = await tx.guestUse.create({
        data: { unitId: input.unitId, simulatorId: sim.id, guestName: input.guestName.trim(), purpose: input.purpose.trim(), note: input.note?.trim() || null, startAt: input.startAt, endAt: input.endAt, createdById: actor.id },
      });
      await holdSeats(tx, { simulatorId: sim.id, range, seats: "ALL", kind: "GUEST_USE", guestUseId: row.id, note: `Tamu: ${row.guestName}` });
      return row;
    });
  } catch (e) {
    // Keburu dipakai di antara pengecekan & simpan: tampilkan yang bentrok.
    if (e instanceof SlotConflictError || isExclusionViolation(e)) throw new GuestConflictError(await unitConflicts(input.unitId, range));
    throw e;
  }
  await audit({
    actor,
    action: "GUEST_USE_CREATED",
    targetType: "GuestUse",
    targetId: g.id,
    message: `${g.guestName}: ${g.purpose}`,
    metadata: { unitId: g.unitId, mode: sim.deviceType, startAt: g.startAt.toISOString(), endAt: g.endAt.toISOString(), guestName: g.guestName, purpose: g.purpose, note: g.note },
  });
  return g;
}

/** Geser pemakaian tamu (mis. lewat seret di kalender). Sama: hanya bila rentang baru kosong. */
export async function moveGuestUse(actor: CurrentUser, id: string, range: { startAt: Date; endAt: Date }) {
  const g = await prisma.guestUse.findUnique({ where: { id } });
  if (!g || g.cancelledAt) throw new GuestUseError("Pemakaian tamu tidak ditemukan");
  validate({ ...range, guestName: g.guestName, purpose: g.purpose });
  const conflicts = await unitConflicts(g.unitId, range, { excludeGuestUseId: g.id });
  if (conflicts.length) throw new GuestConflictError(conflicts);
  try {
    await prisma.$transaction(async (tx) => {
      await tx.reservation.updateMany({ where: { guestUseId: g.id, releasedAt: null }, data: { releasedAt: new Date(), releaseReason: "RESCHEDULED" } });
      await holdSeats(tx, { simulatorId: g.simulatorId, range, seats: "ALL", kind: "GUEST_USE", guestUseId: g.id, note: `Tamu: ${g.guestName}` });
      // Log aktual milik jadwal lama: dikosongkan (sama seperti booking yang digeser), dicatat di audit.
      const { CLEARED_ACTUAL_LOG } = await import("./actual-hours");
      await tx.guestUse.update({ where: { id: g.id }, data: { startAt: range.startAt, endAt: range.endAt, ...(g.actualStartAt || g.actualEndAt ? CLEARED_ACTUAL_LOG : {}) } });
    });
  } catch (e) {
    if (e instanceof SlotConflictError || isExclusionViolation(e)) throw new GuestConflictError(await unitConflicts(g.unitId, range, { excludeGuestUseId: g.id }));
    throw e;
  }
  await audit({ actor, action: "GUEST_USE_MOVED", targetType: "GuestUse", targetId: g.id, metadata: { dari: { startAt: g.startAt.toISOString(), endAt: g.endAt.toISOString() }, ke: { startAt: range.startAt.toISOString(), endAt: range.endAt.toISOString() }, ...(g.actualStartAt || g.actualEndAt ? { jamAktualDireset: { actualStartAt: g.actualStartAt, actualEndAt: g.actualEndAt, alasan: g.actualReason } } : {}) } });
}

/** Ubah keterangan tamu (nama, tujuan, catatan). */
export async function updateGuestInfo(actor: CurrentUser, id: string, info: { guestName: string; purpose: string; note?: string }) {
  const g = await prisma.guestUse.findUnique({ where: { id } });
  if (!g || g.cancelledAt) throw new GuestUseError("Pemakaian tamu tidak ditemukan");
  validate({ startAt: g.startAt, endAt: g.endAt, ...info });
  const data = { guestName: info.guestName.trim(), purpose: info.purpose.trim(), note: info.note?.trim() || null };
  await prisma.guestUse.update({ where: { id }, data });
  const { changes } = await import("./audit");
  await audit({ actor, action: "GUEST_USE_UPDATED", targetType: "GuestUse", targetId: id, metadata: changes(g, data) });
}

/** Batalkan pemakaian tamu: unit langsung kosong lagi. */
export async function cancelGuestUse(actor: CurrentUser, id: string, reason: string) {
  const g = await prisma.guestUse.findUnique({ where: { id } });
  if (!g || g.cancelledAt) throw new GuestUseError("Pemakaian tamu tidak ditemukan atau sudah dibatalkan");
  if (reason.trim().length < 3) throw new GuestUseError("Tuliskan alasan pembatalan");
  await prisma.$transaction([
    prisma.reservation.updateMany({ where: { guestUseId: id, releasedAt: null }, data: { releasedAt: new Date(), releaseReason: "GUEST_CANCELLED" } }),
    prisma.guestUse.update({ where: { id }, data: { cancelledAt: new Date(), cancelReason: reason.trim() } }),
  ]);
  await audit({ actor, action: "GUEST_USE_CANCELLED", targetType: "GuestUse", targetId: id, message: reason.trim(), metadata: { guestName: g.guestName, jadwal: fmtRange(g.startAt, g.endAt) } });
}
