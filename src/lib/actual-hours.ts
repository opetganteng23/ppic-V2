import "server-only";
import { prisma } from "./prisma";
import { audit, changes } from "./audit";
import { fmtRange, fmtTime, wibDateKey } from "./time";
import { notify } from "./notify";
import { getOpsSettings } from "./settings";
import { checkReason, computeDeviation, extensionWindows, fmtDiff, USAGE_REASON_LABEL, type Deviation, type UsageReason } from "./usage-deviation";
import type { CurrentUser } from "./auth";

/**
 * LOG AKTUAL PENGGUNAAN ALAT. Jam aktual pemakaian simulator (mulai/selesai di perangkat). Berbeda dari jam jadwal:
 * sesi bisa mulai terlambat atau selesai lebih cepat. Instruktur (untuk sesi yang ia ajar),
 * petugas 142, dan admin bisa mengubahnya KAPAN SAJA (tanpa penguncian); setiap perubahan
 * tercatat di audit log (siapa, kapan, nilai lama → baru). Laporan jam simulator & flight hours
 * memakai jam aktual (lihat actualHours di time.ts).
 */
export class ActualHoursError extends Error {}

export type ActualTarget = { type: "booking" | "guest"; id: string };

const EDITABLE_STATUSES = ["PENDING_REVIEW", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "CONFIRMED", "COMPLETED"];
const MAX_HOURS = 16;
const WINDOW_MS = 24 * 3_600_000;

export function validateActual(scheduled: { startAt: Date; endAt: Date }, actual: { startAt: Date; endAt: Date }) {
  if (Number.isNaN(actual.startAt.getTime()) || Number.isNaN(actual.endAt.getTime())) throw new ActualHoursError("Tanggal/jam tidak valid");
  if (actual.endAt <= actual.startAt) throw new ActualHoursError("Jam selesai aktual harus setelah jam mulai");
  if (actual.endAt.getTime() - actual.startAt.getTime() > MAX_HOURS * 3_600_000) throw new ActualHoursError(`Durasi aktual maksimal ${MAX_HOURS} jam`);
  // Penjaga salah ketik tanggal: jam aktual harus di sekitar jadwal (±24 jam).
  if (Math.abs(actual.startAt.getTime() - scheduled.startAt.getTime()) > WINDOW_MS) throw new ActualHoursError("Jam mulai aktual terlalu jauh dari jadwal (maks. ±24 jam). Bila jadwalnya pindah, geser booking-nya.");
}

async function canEditBooking(actor: CurrentUser, bookingId: string) {
  if (actor.role === "ADMIN" || actor.role === "OPS142") return true;
  if (actor.role !== "INSTRUCTOR") return false;
  // Instruktur: hanya sesi yang saat ini ditugaskan kepadanya (penugasan yang ditolak/dilepas/diganti tidak berlaku).
  const blk = await prisma.instructorBlock.findFirst({ where: { bookingId, instructorId: actor.id, kind: "ASSIGNMENT", releasedAt: null } });
  return Boolean(blk);
}

export type ActualLogInput = { reason?: UsageReason | null; note?: string | null };
export type ActualConflict = { kind: "BOOKING" | "GUEST_USE" | "MAINTENANCE"; id: string; label: string; startAt: Date; endAt: Date };
export type ActualSaveResult = { changed: boolean; deviation: Deviation | null; conflicts: ActualConflict[]; unitId: string };

/**
 * Slot lain di unit yang sama yang tertabrak bagian aktual DI LUAR jadwal (mulai lebih awal / molor).
 * Dipakai untuk memperingatkan 142 supaya slot berikutnya bisa digeser.
 */
export async function findActualConflicts(
  unitId: string,
  scheduled: { startAt: Date; endAt: Date },
  actual: { startAt: Date; endAt: Date },
  own: { bookingId?: string; guestUseId?: string },
): Promise<ActualConflict[]> {
  const windows = extensionWindows(scheduled, actual);
  if (!windows.length) return [];
  const rows = await prisma.reservation.findMany({
    where: {
      unitId,
      releasedAt: null,
      AND: [
        { OR: windows.map((w) => ({ startAt: { lt: w.endAt }, endAt: { gt: w.startAt } })) },
        // NOT { bookingId: X } di SQL ikut membuang baris ber-bookingId NULL (tamu/maintenance), jadi NULL diizinkan eksplisit.
        own.bookingId ? { OR: [{ bookingId: null }, { bookingId: { not: own.bookingId } }] } : { OR: [{ guestUseId: null }, { guestUseId: { not: own.guestUseId } }] },
      ],
    },
    include: {
      booking: { select: { id: true, code: true, user: { select: { username: true, profile: { select: { fullName: true } } } } } },
      guestUse: { select: { id: true, guestName: true } },
    },
    orderBy: { startAt: "asc" },
  });
  const seen = new Map<string, ActualConflict>();
  for (const r of rows) {
    const c: ActualConflict = r.booking
      ? { kind: "BOOKING", id: r.booking.id, label: `Booking ${r.booking.code} · ${r.booking.user.profile?.fullName ?? r.booking.user.username}`, startAt: r.startAt, endAt: r.endAt }
      : r.guestUse
        ? { kind: "GUEST_USE", id: r.guestUse.id, label: `Tamu ${r.guestUse.guestName}`, startAt: r.startAt, endAt: r.endAt }
        : { kind: "MAINTENANCE", id: `${r.startAt.getTime()}-${r.endAt.getTime()}`, label: `Maintenance${r.note ? ` · ${r.note}` : ""}`, startAt: r.startAt, endAt: r.endAt };
    seen.set(`${c.kind}:${c.id}`, c);
  }
  return [...seen.values()];
}

/** Peringatan in-app ke semua petugas 142 (selain pencatat) bila sesi molor menabrak slot yang belum lewat. */
async function warnOps142(actor: CurrentUser, what: string, unitId: string, actual: { startAt: Date; endAt: Date }, conflicts: ActualConflict[]) {
  const upcoming = conflicts.filter((c) => c.endAt > new Date());
  if (!upcoming.length) return;
  const staff = await prisma.user.findMany({ where: { role: "OPS142", isActive: true, id: { not: actor.id } }, select: { id: true } });
  const body = `${what} memakai alat ${fmtTime(actual.startAt)}–${fmtTime(actual.endAt)} WIB (di luar jadwal) dan menabrak: ${upcoming.map((c) => `${c.label} (${fmtRange(c.startAt, c.endAt)})`).join("; ")}. Pertimbangkan menggeser jadwal tersebut.`;
  await Promise.all(staff.map((u) => notify({ userId: u.id, title: "Sesi molor menabrak jadwal berikutnya", body, kind: "OPS_ACTUAL_CONFLICT", link: `/ops?unit=${unitId}&date=${wibDateKey(upcoming[0].startAt)}`, email: false })));
}

type LogData = {
  actualStartAt: Date | null; actualEndAt: Date | null;
  actualStartDiffMin: number | null; actualEndDiffMin: number | null; actualDurationDiffMin: number | null;
  actualReason: UsageReason | null; actualNote: string | null; actualRecordedAt: Date | null; actualRecordedById: string | null;
};
const CLEARED: LogData = { actualStartAt: null, actualEndAt: null, actualStartDiffMin: null, actualEndDiffMin: null, actualDurationDiffMin: null, actualReason: null, actualNote: null, actualRecordedAt: null, actualRecordedById: null };
/** Data kosong untuk mereset log aktual (dipakai juga saat booking/tamu digeser). */
export const CLEARED_ACTUAL_LOG = CLEARED;

/**
 * Simpan log aktual penggunaan alat. `actual = null` mengembalikan ke jam jadwal (semua kolom log dikosongkan).
 * Tanpa persetujuan admin; alasan wajib bila selisih melebihi ambang (Pengaturan → Operasional).
 * Tagihan tidak diubah; selisih menit disimpan untuk kebutuhan biaya nanti.
 */
export async function setActualHours(actor: CurrentUser, target: ActualTarget, actual: { startAt: Date; endAt: Date } | null, log: ActualLogInput = {}): Promise<ActualSaveResult> {
  const reason = log.reason ?? null;
  const note = log.note?.trim() || null;
  let rec: { id: string; startAt: Date; endAt: Date; unitId: string; label: string; before: Record<string, unknown> };
  if (target.type === "booking") {
    const b = await prisma.booking.findUnique({ where: { id: target.id }, include: { simulator: { select: { unitId: true } } } });
    if (!b) throw new ActualHoursError("Booking tidak ditemukan");
    if (!(await canEditBooking(actor, b.id))) throw new ActualHoursError("Anda tidak punya akses mengubah jam aktual sesi ini");
    if (!EDITABLE_STATUSES.includes(b.status)) throw new ActualHoursError("Jam aktual hanya untuk booking aktif atau selesai");
    if (b.remainderReleasedAt && (!actual || actual.endAt > b.remainderReleasedAt)) {
      // Sisa jam sudah dibuka lagi untuk pengguna lain; jam aktual tidak boleh melewati titik itu.
      throw new ActualHoursError(`Sisa jam sesi ini sudah dibuka lagi mulai ${fmtTime(b.remainderReleasedAt)} WIB. Jam selesai aktual tidak boleh melewatinya.`);
    }
    rec = { id: b.id, startAt: b.startAt, endAt: b.endAt, unitId: b.simulator.unitId, label: `Booking ${b.code}`, before: b };
  } else {
    if (actor.role !== "ADMIN" && actor.role !== "OPS142") throw new ActualHoursError("Hanya petugas 142 / admin yang bisa mengubah jam pemakaian tamu");
    const g = await prisma.guestUse.findUnique({ where: { id: target.id } });
    if (!g || g.cancelledAt) throw new ActualHoursError("Pemakaian tamu tidak ditemukan");
    rec = { id: g.id, startAt: g.startAt, endAt: g.endAt, unitId: g.unitId, label: `Tamu ${g.guestName}`, before: g };
  }

  let deviation: Deviation | null = null;
  let data: LogData = CLEARED;
  if (actual) {
    validateActual(rec, actual);
    deviation = computeDeviation(rec, actual);
    const { actualReasonThresholdMin } = await getOpsSettings();
    const err = checkReason(deviation, actualReasonThresholdMin, reason, note);
    if (err) throw new ActualHoursError(err);
    data = {
      actualStartAt: actual.startAt,
      actualEndAt: actual.endAt,
      actualStartDiffMin: deviation.startDiffMin,
      actualEndDiffMin: deviation.endDiffMin,
      actualDurationDiffMin: deviation.durationDiffMin,
      actualReason: reason,
      actualNote: note,
      actualRecordedAt: new Date(),
      actualRecordedById: actor.id,
    };
  }
  // Waktu & pencatat tidak dibandingkan: simpan ulang nilai yang sama = tidak ada perubahan.
  const comparable: Record<string, unknown> = { ...data };
  delete comparable.actualRecordedAt;
  delete comparable.actualRecordedById;
  const diff = changes(rec.before, comparable);
  if (!Object.keys(diff).length) return { changed: false, deviation, conflicts: [], unitId: rec.unitId };

  if (target.type === "booking") await prisma.booking.update({ where: { id: rec.id }, data });
  else await prisma.guestUse.update({ where: { id: rec.id }, data });

  const conflicts = actual ? await findActualConflicts(rec.unitId, rec, actual, target.type === "booking" ? { bookingId: rec.id } : { guestUseId: rec.id }) : [];
  await audit({
    actor,
    action: "ACTUAL_HOURS_UPDATED",
    targetType: target.type === "booking" ? "Booking" : "GuestUse",
    targetId: rec.id,
    message: actual
      ? `Jam aktual ${rec.label}: ${fmtRange(actual.startAt, actual.endAt)} (durasi ${fmtDiff(deviation!.durationDiffMin)}${reason ? `, ${USAGE_REASON_LABEL[reason]}` : ""})`
      : `Jam aktual ${rec.label} dikembalikan ke jadwal`,
    metadata: {
      ...diff,
      jadwal: { startAt: rec.startAt.toISOString(), endAt: rec.endAt.toISOString() },
      selisihMenit: deviation,
      alasan: reason,
      catatan: note,
      ...(conflicts.length ? { menabrak: conflicts.map((c) => ({ kind: c.kind, id: c.id, label: c.label, startAt: c.startAt.toISOString(), endAt: c.endAt.toISOString() })) } : {}),
    },
  });
  if (actual && conflicts.length) await warnOps142(actor, rec.label, rec.unitId, actual, conflicts);
  return { changed: true, deviation, conflicts, unitId: rec.unitId };
}

/** Riwayat perubahan jam aktual (dari audit log) untuk ditampilkan di detail. */
export async function actualHoursHistory(actor: CurrentUser, target: ActualTarget) {
  const allowed = target.type === "booking" ? await canEditBooking(actor, target.id) : actor.role === "ADMIN" || actor.role === "OPS142";
  if (!allowed) throw new ActualHoursError("Anda tidak punya akses melihat riwayat jam aktual ini");
  return prisma.auditLog.findMany({
    where: { action: "ACTUAL_HOURS_UPDATED", targetType: target.type === "booking" ? "Booking" : "GuestUse", targetId: target.id },
    include: { actor: { select: { username: true, profile: { select: { fullName: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 20,
  });
}
