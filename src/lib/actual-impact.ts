import "server-only";
import { prisma } from "./prisma";
import { audit } from "./audit";
import { notify } from "./notify";
import { fmtRange } from "./time";
import { ACTIVE_STATUSES, moveBooking } from "./bookings";
import { moveGuestUse } from "./guest-use";
import { activeOpenings } from "./openings";
import { findActualConflicts, type ActualConflict, type ActualTarget } from "./actual-hours";
import { computeDeviation, fmtDiff, IMPACT_ACTION_LABEL, nextSessionPlan, overlapMin, remainderPlan, type ImpactAction, type RemainderPlan } from "./usage-deviation";
import type { CurrentUser } from "./auth";

/**
 * DAMPAK JAM AKTUAL KE SESI LAIN (OPET 2026-12-19).
 * Jadwal booking tetap komitmen; jam aktual hanya catatan. Sesi lain TIDAK PERNAH diubah otomatis:
 *  - Molor / mulai lebih awal menabrak sesi lain di unit yang sama → 142 memilih sendiri (tanpa lapor admin):
 *    geser sesi berikutnya, potong awal sesi berikutnya, atau catat lembur tanpa mengubah jadwal.
 *    Peserta sesi yang diubah selalu diberi notifikasi; semua tercatat di audit + tabel ActualImpact.
 *  - Selesai lebih cepat: sisa tidak dilepas otomatis. DRY dengan sisa ≥ 1 jam penuh bisa dibuka lagi
 *    sebagai slot tersedia dengan satu klik. WET/tamu: sisa hanya dicatat.
 *  - Tagihan tidak berubah (dry tetap dibayar penuh sesuai jam booking); menit disimpan untuk biaya nanti.
 */
export class ActualImpactError extends Error {}

type Source = {
  type: ActualTarget["type"];
  id: string;
  label: string;
  unitId: string;
  simulatorId: string;
  leaseType: "WET" | "DRY" | null;
  status: string | null;
  startAt: Date;
  endAt: Date;
  actual: { startAt: Date; endAt: Date } | null;
  remainderReleasedAt: Date | null;
};

function assertScheduler(actor: CurrentUser) {
  if (actor.role !== "OPS142" && actor.role !== "ADMIN") throw new ActualImpactError("Hanya petugas 142 / admin yang bisa menindaklanjuti dampak jam aktual");
}

async function loadSource(target: ActualTarget): Promise<Source> {
  if (target.type === "booking") {
    const b = await prisma.booking.findUnique({ where: { id: target.id }, include: { simulator: { select: { unitId: true } } } });
    if (!b) throw new ActualImpactError("Booking tidak ditemukan");
    return {
      type: "booking", id: b.id, label: `Booking ${b.code}`, unitId: b.simulator.unitId, simulatorId: b.simulatorId, leaseType: b.leaseType, status: b.status,
      startAt: b.startAt, endAt: b.endAt, actual: b.actualStartAt && b.actualEndAt ? { startAt: b.actualStartAt, endAt: b.actualEndAt } : null, remainderReleasedAt: b.remainderReleasedAt,
    };
  }
  const g = await prisma.guestUse.findUnique({ where: { id: target.id } });
  if (!g || g.cancelledAt) throw new ActualImpactError("Pemakaian tamu tidak ditemukan");
  return {
    type: "guest", id: g.id, label: `Tamu ${g.guestName}`, unitId: g.unitId, simulatorId: g.simulatorId, leaseType: null, status: null,
    startAt: g.startAt, endAt: g.endAt, actual: g.actualStartAt && g.actualEndAt ? { startAt: g.actualStartAt, endAt: g.actualEndAt } : null, remainderReleasedAt: null,
  };
}

const sourceWhere = (s: Pick<Source, "type" | "id">) => (s.type === "booking" ? { sourceBookingId: s.id } : { sourceGuestUseId: s.id });
const affectedKey = (c: Pick<ActualConflict, "kind" | "id">) =>
  c.kind === "BOOKING" ? { affectedBookingId: c.id } : c.kind === "GUEST_USE" ? { affectedGuestUseId: c.id } : { affectedKey: `MAINTENANCE:${c.id}` };

export type ImpactConflict = ActualConflict & {
  /** Menit tumpang tindih dengan jam aktual. */
  overlapMin: number;
  /** Sesi SESUDAH sesi ini (bisa digeser/dipotong). Yang sebelumnya / maintenance hanya bisa dicatat lembur. */
  isNext: boolean;
  shift: { startAt: Date; endAt: Date; minutes: number } | null;
  trim: { startAt: Date; endAt: Date; minutes: number } | null;
  /** Sudah dicatat lembur oleh 142 (jadwal tidak diubah). */
  overtimeAt: Date | null;
};
export type ImpactRow = { id: string; action: ImpactAction; label: string; minutes: number; note: string | null; at: Date; by: string };
export type ImpactState = { conflicts: ImpactConflict[]; remainder: RemainderPlan | null; remainderReleasedAt: Date | null; impacts: ImpactRow[] };

async function editableNext(c: ActualConflict) {
  if (c.kind === "BOOKING") {
    const b = await prisma.booking.findUnique({ where: { id: c.id }, select: { status: true } });
    return Boolean(b && (ACTIVE_STATUSES as readonly string[]).includes(b.status));
  }
  return c.kind === "GUEST_USE";
}

/** Kondisi dampak sebuah sesi: tabrakan yang perlu ditindaklanjuti, sisa jam, dan riwayat tindak lanjut. */
export async function actualImpactState(actor: CurrentUser, target: ActualTarget): Promise<ImpactState> {
  assertScheduler(actor);
  const s = await loadSource(target);
  const rows = await prisma.actualImpact.findMany({ where: sourceWhere(s), orderBy: { createdAt: "desc" }, take: 30 });
  const actorIds = [...new Set(rows.map((r) => r.actorId).filter((x): x is string => Boolean(x)))];
  const users = actorIds.length ? await prisma.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, username: true, profile: { select: { fullName: true } } } }) : [];
  const nameOf = (id: string | null) => {
    const u = users.find((x) => x.id === id);
    return u ? (u.profile?.fullName ?? u.username) : "sistem";
  };
  const impacts: ImpactRow[] = rows.map((r) => ({
    id: r.id, action: r.action, minutes: r.minutes, note: r.note, at: r.createdAt, by: nameOf(r.actorId),
    label: r.toStartAt && r.toEndAt ? `${IMPACT_ACTION_LABEL[r.action]}: ${fmtRange(r.fromStartAt ?? r.toStartAt, r.fromEndAt ?? r.toEndAt)} → ${fmtRange(r.toStartAt, r.toEndAt)}` : IMPACT_ACTION_LABEL[r.action],
  }));
  if (!s.actual) return { conflicts: [], remainder: null, remainderReleasedAt: s.remainderReleasedAt, impacts };

  const raw = await findActualConflicts(s.unitId, s, s.actual, s.type === "booking" ? { bookingId: s.id } : { guestUseId: s.id });
  const conflicts: ImpactConflict[] = [];
  for (const c of raw) {
    const isNext = c.startAt > s.startAt && c.kind !== "MAINTENANCE" && (await editableNext(c));
    const plan = isNext ? nextSessionPlan(s.actual.endAt, c) : { shift: null, trim: null };
    const key = affectedKey(c);
    const ot = rows.find((r) => r.action === "OVERTIME" && r.affectedBookingId === (key.affectedBookingId ?? null) && r.affectedGuestUseId === (key.affectedGuestUseId ?? null) && r.affectedKey === (key.affectedKey ?? null));
    conflicts.push({ ...c, overlapMin: overlapMin(s.actual, c), isNext, shift: plan.shift, trim: plan.trim, overtimeAt: ot?.createdAt ?? null });
  }
  const remainder = s.remainderReleasedAt ? null : remainderPlan(s.leaseType, s, s.actual);
  return { conflicts, remainder, remainderReleasedAt: s.remainderReleasedAt, impacts };
}

export type ResolveAction = "SHIFT_NEXT" | "TRIM_NEXT" | "OVERTIME";

/**
 * Tindak lanjut 142 atas sesi lain yang tertabrak jam aktual. Tanpa persetujuan admin (keputusan OPET),
 * tetapi selalu: peserta yang jadwalnya berubah diberi notifikasi, dan tercatat di audit + ActualImpact.
 */
export async function resolveActualConflict(actor: CurrentUser, target: ActualTarget, affected: { kind: ActualConflict["kind"]; id: string }, action: ResolveAction, note?: string | null) {
  assertScheduler(actor);
  const s = await loadSource(target);
  if (!s.actual) throw new ActualImpactError("Catat jam aktual sesi ini dulu");
  const state = await actualImpactState(actor, target);
  const c = state.conflicts.find((x) => x.kind === affected.kind && x.id === affected.id);
  if (!c) throw new ActualImpactError("Jadwal tersebut sudah tidak bertabrakan dengan jam aktual sesi ini");
  const cleanNote = note?.trim() || null;
  const base = { ...sourceWhere(s), ...affectedKey(c), note: cleanNote, actorId: actor.id };
  const why = `${s.label} memakai alat sampai ${fmtRange(s.actual.startAt, s.actual.endAt)} (di luar jadwal)`;

  if (action === "OVERTIME") {
    if (c.overtimeAt) throw new ActualImpactError("Tabrakan ini sudah dicatat sebagai lembur");
    const row = await prisma.actualImpact.create({ data: { ...base, action, minutes: c.overlapMin } });
    await audit({
      actor, action: "ACTUAL_IMPACT_OVERTIME", targetType: s.type === "booking" ? "Booking" : "GuestUse", targetId: s.id,
      message: `Lembur ${c.overlapMin} menit dicatat: ${s.label} menabrak ${c.label} (jadwal tidak diubah)`,
      metadata: { impactId: row.id, terdampak: { kind: c.kind, id: c.id, label: c.label, startAt: c.startAt.toISOString(), endAt: c.endAt.toISOString() }, menit: c.overlapMin, catatan: cleanNote },
    });
    return { message: `Lembur ${c.overlapMin} menit dicatat. Jadwal ${c.label} tidak diubah.` };
  }

  const plan = action === "SHIFT_NEXT" ? c.shift : c.trim;
  if (!c.isNext || !plan) {
    throw new ActualImpactError(action === "SHIFT_NEXT" ? "Hanya sesi sesudahnya yang masih aktif yang bisa digeser" : "Sesi ini tidak bisa dipotong (sisa waktunya habis). Pilih geser atau catat lembur.");
  }
  const from = { startAt: c.startAt, endAt: c.endAt };

  if (action === "SHIFT_NEXT") {
    // Lapisan geser yang sudah ada: cek bentrok di DB, notifikasi peserta/instruktur, audit BOOKING_RESCHEDULED / GUEST_USE_MOVED.
    if (c.kind === "BOOKING") await moveBooking(actor, c.id, { startAt: plan.startAt, endAt: plan.endAt });
    else await moveGuestUse(actor, c.id, { startAt: plan.startAt, endAt: plan.endAt });
  } else if (c.kind === "BOOKING") {
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: c.id }, include: { instructorBlocks: { where: { releasedAt: null, kind: "ASSIGNMENT" } } } });
    await prisma.$transaction(async (tx) => {
      // Memperpendek tidak bisa menabrak apa pun, jadi cukup ubah awal reservasi & penugasan instruktur.
      await tx.reservation.updateMany({ where: { bookingId: b.id, releasedAt: null }, data: { startAt: plan.startAt } });
      await tx.instructorBlock.updateMany({ where: { bookingId: b.id, releasedAt: null, kind: "ASSIGNMENT" }, data: { startAt: plan.startAt } });
      const dev = b.actualStartAt && b.actualEndAt ? computeDeviation({ startAt: plan.startAt, endAt: b.endAt }, { startAt: b.actualStartAt, endAt: b.actualEndAt }) : null;
      await tx.booking.update({
        where: { id: b.id },
        data: { startAt: plan.startAt, ...(dev ? { actualStartDiffMin: dev.startDiffMin, actualEndDiffMin: dev.endDiffMin, actualDurationDiffMin: dev.durationDiffMin } : {}) },
      });
    });
    const body = `${why}. Jadwal Anda menjadi ${fmtRange(plan.startAt, plan.endAt)} (dipotong ${plan.minutes} menit di awal). Tagihan tidak berubah; hubungi kami bila ada pertanyaan.`;
    await notify({ userId: b.userId, kind: "booking", link: `/user/bookings/${b.id}`, title: `Jadwal ${b.code} dimulai lebih lambat`, body });
    await Promise.all(b.instructorBlocks.map((blk) => notify({ userId: blk.instructorId, kind: "instructor", link: "/instructor", title: `Jadwal ${b.code} dimulai lebih lambat`, body: `Sesi menjadi ${fmtRange(plan.startAt, plan.endAt)}.` })));
  } else {
    await prisma.$transaction(async (tx) => {
      await tx.reservation.updateMany({ where: { guestUseId: c.id, releasedAt: null }, data: { startAt: plan.startAt } });
      await tx.guestUse.update({ where: { id: c.id }, data: { startAt: plan.startAt } });
    });
  }

  const row = await prisma.actualImpact.create({ data: { ...base, action, minutes: plan.minutes, fromStartAt: from.startAt, fromEndAt: from.endAt, toStartAt: plan.startAt, toEndAt: plan.endAt } });
  const verb = action === "SHIFT_NEXT" ? `digeser ${fmtDiff(plan.minutes)}` : `dipotong ${plan.minutes} menit di awal`;
  await audit({
    actor, action: action === "SHIFT_NEXT" ? "ACTUAL_IMPACT_SHIFT" : "ACTUAL_IMPACT_TRIM", targetType: c.kind === "BOOKING" ? "Booking" : "GuestUse", targetId: c.id,
    message: `${c.label} ${verb} karena ${s.label} molor: ${fmtRange(from.startAt, from.endAt)} → ${fmtRange(plan.startAt, plan.endAt)}`,
    metadata: {
      impactId: row.id, sumber: { type: s.type, id: s.id, label: s.label, aktual: { startAt: s.actual.startAt.toISOString(), endAt: s.actual.endAt.toISOString() } },
      dari: { startAt: from.startAt.toISOString(), endAt: from.endAt.toISOString() }, ke: { startAt: plan.startAt.toISOString(), endAt: plan.endAt.toISOString() },
      menit: plan.minutes, catatan: cleanNote, tagihanTidakBerubah: true,
    },
  });
  return { message: `${c.label} ${verb}.${c.kind === "BOOKING" ? " Peserta sudah diberi notifikasi." : ""}` };
}

/** Bagian `range` yang belum tertutup pembukaan aktif (untuk membuka sisa tanpa menabrak pembukaan lain). */
export function uncovered(openings: { startAt: Date; endAt: Date }[], range: { startAt: Date; endAt: Date }) {
  const out: { startAt: Date; endAt: Date }[] = [];
  let cur = range.startAt.getTime();
  for (const o of [...openings].sort((a, b) => a.startAt.getTime() - b.startAt.getTime())) {
    if (o.endAt.getTime() <= cur) continue;
    if (o.startAt.getTime() >= range.endAt.getTime()) break;
    if (o.startAt.getTime() > cur) out.push({ startAt: new Date(cur), endAt: o.startAt });
    cur = Math.max(cur, o.endAt.getTime());
  }
  if (cur < range.endAt.getTime()) out.push({ startAt: new Date(cur), endAt: range.endAt });
  return out;
}

/**
 * Dry selesai lebih cepat: buka sisa jam (≥ 1 jam penuh) sebagai slot tersedia, satu klik.
 * Reservasi booking dipendekkan sampai `releaseFrom`, sisa ditutup pembukaan DRY. Jam booking & tagihan
 * tidak berubah (dibayar penuh); remainderReleasedAt menandai sejak kapan unit dilepas.
 */
export async function releaseRemainder(actor: CurrentUser, target: ActualTarget, note?: string | null) {
  assertScheduler(actor);
  if (target.type !== "booking") throw new ActualImpactError("Sisa pemakaian tamu hanya dicatat");
  const s = await loadSource(target);
  if (!s.actual) throw new ActualImpactError("Catat jam aktual sesi ini dulu");
  if (s.remainderReleasedAt) throw new ActualImpactError("Sisa jam sesi ini sudah dibuka");
  if (!s.status || !["CONFIRMED", "COMPLETED"].includes(s.status)) throw new ActualImpactError("Sisa hanya bisa dibuka untuk booking yang sudah terkonfirmasi / selesai");
  const plan = remainderPlan(s.leaseType, s, s.actual);
  if (!plan.eligible) throw new ActualImpactError(plan.reason);
  const range = { startAt: plan.releaseFrom, endAt: plan.releaseTo };

  const openingIds = await prisma.$transaction(async (tx) => {
    const list = await activeOpenings(tx, s.unitId, range.startAt, range.endAt);
    if (list.some((o) => o.leaseType !== "DRY")) throw new ActualImpactError("Sebagian sisa jam sudah dibuka untuk wet lease. Atur pembukaannya di kalender.");
    await tx.reservation.updateMany({ where: { bookingId: s.id, releasedAt: null }, data: { endAt: range.startAt } });
    await tx.booking.update({ where: { id: s.id }, data: { remainderReleasedAt: range.startAt } });
    const ids: string[] = [];
    for (const gap of uncovered(list, range)) {
      const o = await tx.scheduleOpening.create({ data: { unitId: s.unitId, leaseType: "DRY", startAt: gap.startAt, endAt: gap.endAt, note: `Sisa ${s.label} (selesai lebih cepat)`, createdById: actor.id } });
      ids.push(o.id);
    }
    return ids;
  });

  const row = await prisma.actualImpact.create({
    data: { ...sourceWhere(s), action: "RELEASE_REMAINDER", minutes: plan.minutes, fromStartAt: s.startAt, fromEndAt: s.endAt, toStartAt: range.startAt, toEndAt: range.endAt, openingId: openingIds[0] ?? null, note: note?.trim() || null, actorId: actor.id },
  });
  await audit({
    actor, action: "ACTUAL_REMAINDER_RELEASED", targetType: "Booking", targetId: s.id,
    message: `Sisa ${plan.minutes} menit ${s.label} dibuka lagi: ${fmtRange(range.startAt, range.endAt)} (tagihan tetap penuh)`,
    metadata: { impactId: row.id, sisa: { startAt: range.startAt.toISOString(), endAt: range.endAt.toISOString() }, menit: plan.minutes, pembukaanBaru: openingIds, tagihanTidakBerubah: true },
  });
  const { offerToWaitlist } = await import("./waitlist");
  await offerToWaitlist(s.simulatorId, range.startAt, range.endAt);
  return { message: `Sisa ${plan.minutes} menit (${fmtRange(range.startAt, range.endAt)}) dibuka sebagai slot dry tersedia. Tagihan booking tetap penuh.` };
}
