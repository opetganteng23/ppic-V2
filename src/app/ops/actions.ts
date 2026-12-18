"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { assertRole, AuthError } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { BookingError, moveBooking } from "@/lib/bookings";
import { InstructorConflictError, SlotConflictError } from "@/lib/reservations";
import { assignToBooking, availableInstructors, unassignFromBooking } from "@/lib/instructors";
import { closeOpening, OpeningError, openSlots } from "@/lib/openings";
import { cancelGuestUse, createGuestUse, GuestConflictError, GuestUseError, moveGuestUse, updateGuestInfo, type Conflict } from "@/lib/guest-use";
import { ActualHoursError, actualHoursHistory, setActualHours } from "@/lib/actual-hours";
import { ActualImpactError, actualImpactState, releaseRemainder, resolveActualConflict } from "@/lib/actual-impact";
import { loadOpsCalendar } from "@/lib/ops-calendar";
import { fmtDateTime } from "@/lib/time";
import { USAGE_REASONS } from "@/lib/usage-deviation";

/**
 * Aksi kalender petugas 142 (admin juga boleh sebagai cadangan). Semua aksi mengembalikan
 * hasil berbentuk { ok, message | error, conflicts? } supaya kalender bisa menampilkan
 * pesan tanpa reload. Semua perubahan tercatat di audit log oleh lapisan lib.
 */
export type OpsResult = { ok: true; message: string; data?: unknown } | { ok: false; error: string; conflicts?: Conflict[] };

const SCHEDULERS = ["OPS142", "ADMIN"] as const;
const iso = z.iso.datetime({ offset: true }).transform((s) => new Date(s));
const dateKey = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function run(fn: () => Promise<string | { message: string; data?: unknown }>, roles: readonly ("OPS142" | "ADMIN" | "INSTRUCTOR")[] = SCHEDULERS): Promise<OpsResult> {
  try {
    await assertRole(...roles);
    const r = await fn();
    revalidatePath("/ops");
    return typeof r === "string" ? { ok: true, message: r } : { ok: true, ...r };
  } catch (e) {
    if (e instanceof GuestConflictError) return { ok: false, error: "Unit tidak kosong di rentang ini. Pemakaian tamu tidak boleh menimpa jadwal lain.", conflicts: e.conflicts };
    if (e instanceof z.ZodError) return { ok: false, error: e.issues[0]?.message ?? "Isian tidak valid" };
    if (
      e instanceof AuthError || e instanceof BookingError || e instanceof SlotConflictError || e instanceof InstructorConflictError ||
      e instanceof OpeningError || e instanceof GuestUseError || e instanceof ActualHoursError || e instanceof ActualImpactError
    ) return { ok: false, error: e.message };
    if (e instanceof Error && /tidak valid|tidak aktif|tidak ditemukan/i.test(e.message)) return { ok: false, error: e.message };
    console.error("[ops]", e);
    return { ok: false, error: "Terjadi kesalahan. Coba lagi." };
  }
}

export async function loadCalendarAction(unitId: string, from: string, days: number) {
  await assertRole(...SCHEDULERS);
  const f = dateKey.parse(from);
  return loadOpsCalendar(z.string().min(1).parse(unitId), f, z.number().int().min(1).max(62).parse(days));
}

// ───────────── Ketersediaan ─────────────
const openSchema = z.object({
  unitId: z.string().min(1),
  leaseType: z.enum(["WET", "DRY"]),
  dates: z.array(dateKey).min(1, "Pilih minimal satu tanggal").max(200),
  sessions: z.array(z.enum(["MORNING", "AFTERNOON"])).optional(),
  startTime: z.string().optional(),
  endTime: z.string().optional(),
  note: z.string().max(300).optional(),
});

export async function openSlotsAction(input: z.input<typeof openSchema>) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    const r = await openSlots(me, openSchema.parse(input));
    const skipped = r.skipped.length ? ` ${r.skipped.length} dilewati (${[...new Set(r.skipped.map((s) => s.reason))].join(", ")}).` : "";
    if (!r.created) return { message: `Tidak ada slot baru yang dibuka.${skipped}`, data: r };
    return { message: `${r.created} slot dibuka.${skipped}`, data: r };
  });
}

export async function closeOpeningAction(openingId: string) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    const r = await closeOpening(me, openingId);
    return `Slot ditutup.${r.bookingsInside ? ` ${r.bookingsInside} booking di dalamnya tetap berlaku.` : ""}`;
  });
}

// ───────────── Booking ─────────────
export async function moveBookingAction(bookingId: string, startAt: string, endAt: string) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    await moveBooking(me, bookingId, { startAt: iso.parse(startAt), endAt: iso.parse(endAt) });
    return `Jadwal digeser ke ${fmtDateTime(new Date(startAt))}. Pengguna sudah diberi notifikasi.`;
  });
}

export async function instructorOptionsAction(bookingId: string) {
  await assertRole(...SCHEDULERS);
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { simulator: { select: { category: true } } } });
  return availableInstructors(b.startAt, b.endAt, { category: b.simulator.category, excludeBookingId: b.id });
}

export async function assignInstructorOpsAction(bookingId: string, instructorId: string) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
    if (b.leaseType !== "WET") throw new BookingError("Instruktur hanya untuk sesi wet lease (training)");
    await assignToBooking(me, bookingId, instructorId);
    return "Instruktur ditugaskan dan diberi notifikasi.";
  });
}

export async function unassignInstructorOpsAction(bookingId: string, instructorId: string) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    await unassignFromBooking(me, bookingId, instructorId);
    return "Penugasan instruktur dilepas.";
  });
}

// ───────────── Jam aktual ─────────────
export type ActualSaveData = {
  deviation: { startDiffMin: number; endDiffMin: number; durationDiffMin: number } | null;
  conflicts: { kind: string; id: string; label: string; startAt: string; endAt: string }[];
  unitId: string;
};

export async function setActualHoursAction(
  target: { type: "booking" | "guest"; id: string },
  startAt: string | null,
  endAt: string | null,
  log?: { reason?: string | null; note?: string | null },
) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS, "INSTRUCTOR");
    const actual = startAt && endAt ? { startAt: iso.parse(startAt), endAt: iso.parse(endAt) } : null;
    const reason = log?.reason ? z.enum(USAGE_REASONS).parse(log.reason) : null;
    const note = z.string().max(300, "Catatan maksimal 300 karakter").optional().nullable().parse(log?.note);
    const r = await setActualHours(me, z.object({ type: z.enum(["booking", "guest"]), id: z.string().min(1) }).parse(target), actual, { reason, note });
    revalidatePath("/instructor/sessions");
    revalidatePath("/ops/logs");
    const data: ActualSaveData = { deviation: r.deviation, unitId: r.unitId, conflicts: r.conflicts.map((c) => ({ ...c, startAt: c.startAt.toISOString(), endAt: c.endAt.toISOString() })) };
    const msg = r.changed ? (actual ? "Log aktual disimpan." : "Jam aktual dikembalikan ke jadwal.") : "Tidak ada perubahan.";
    return { message: r.conflicts.length ? `${msg} Perhatian: pemakaian menabrak ${r.conflicts.length} jadwal lain di unit ini.` : msg, data };
  }, [...SCHEDULERS, "INSTRUCTOR"]);
}

export async function actualHistoryAction(target: { type: "booking" | "guest"; id: string }) {
  const me = await assertRole(...SCHEDULERS, "INSTRUCTOR");
  const rows = await actualHoursHistory(me, target);
  return rows.map((r) => ({ at: r.createdAt.toISOString(), by: r.actor?.profile?.fullName ?? r.actor?.username ?? "sistem", message: r.message, metadata: r.metadata }));
}

// ───────────── Dampak jam aktual ke sesi lain ─────────────
const targetSchema = z.object({ type: z.enum(["booking", "guest"]), id: z.string().min(1) });
const iso2 = (d: Date) => d.toISOString();
const range2 = (r: { startAt: Date; endAt: Date; minutes: number } | null) => (r ? { startAt: iso2(r.startAt), endAt: iso2(r.endAt), minutes: r.minutes } : null);

export type ImpactStateData = {
  conflicts: {
    kind: "BOOKING" | "GUEST_USE" | "MAINTENANCE"; id: string; label: string; startAt: string; endAt: string; overlapMin: number; isNext: boolean;
    shift: { startAt: string; endAt: string; minutes: number } | null; trim: { startAt: string; endAt: string; minutes: number } | null; overtimeAt: string | null;
  }[];
  remainder: { eligible: true; releaseFrom: string; releaseTo: string; minutes: number } | { eligible: false; reason: string; minutes: number } | null;
  remainderReleasedAt: string | null;
  impacts: { id: string; action: string; label: string; minutes: number; note: string | null; at: string; by: string }[];
};

/** Tabrakan, sisa jam, dan riwayat tindak lanjut sebuah sesi (hanya 142 / admin). */
export async function actualImpactStateAction(target: { type: "booking" | "guest"; id: string }): Promise<ImpactStateData> {
  const me = await assertRole(...SCHEDULERS);
  const s = await actualImpactState(me, targetSchema.parse(target));
  const rem = s.remainder;
  return {
    conflicts: s.conflicts.map((c) => ({ ...c, startAt: iso2(c.startAt), endAt: iso2(c.endAt), shift: range2(c.shift), trim: range2(c.trim), overtimeAt: c.overtimeAt ? iso2(c.overtimeAt) : null })),
    remainder: rem ? (rem.eligible ? { eligible: true, releaseFrom: iso2(rem.releaseFrom), releaseTo: iso2(rem.releaseTo), minutes: rem.minutes } : rem) : null,
    remainderReleasedAt: s.remainderReleasedAt ? iso2(s.remainderReleasedAt) : null,
    impacts: s.impacts.map((i) => ({ ...i, at: iso2(i.at) })),
  };
}

/** 142 menindaklanjuti sesi yang tertabrak: geser / potong / catat lembur. Tanpa lapor admin; peserta dinotifikasi. */
export async function resolveActualConflictAction(
  target: { type: "booking" | "guest"; id: string },
  affected: { kind: "BOOKING" | "GUEST_USE" | "MAINTENANCE"; id: string },
  action: "SHIFT_NEXT" | "TRIM_NEXT" | "OVERTIME",
  note?: string | null,
) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    const r = await resolveActualConflict(
      me,
      targetSchema.parse(target),
      z.object({ kind: z.enum(["BOOKING", "GUEST_USE", "MAINTENANCE"]), id: z.string().min(1) }).parse(affected),
      z.enum(["SHIFT_NEXT", "TRIM_NEXT", "OVERTIME"]).parse(action),
      z.string().max(300, "Catatan maksimal 300 karakter").optional().nullable().parse(note),
    );
    revalidatePath("/ops/logs");
    return r.message;
  });
}

/** Dry selesai lebih cepat: buka sisa (≥ 1 jam penuh) sebagai slot tersedia. Tagihan tetap penuh. */
export async function releaseRemainderAction(bookingId: string) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    const r = await releaseRemainder(me, { type: "booking", id: z.string().min(1).parse(bookingId) });
    revalidatePath("/jadwal");
    return r.message;
  });
}

// ───────────── Tamu / kunjungan ─────────────
const guestSchema = z.object({
  unitId: z.string().min(1),
  simulatorId: z.string().min(1, "Pilih mode FFS/FTD"),
  startAt: iso,
  endAt: iso,
  guestName: z.string().trim().min(2, "Isi nama tamu / maskapai").max(120),
  purpose: z.string().trim().min(3, "Isi tujuan pemakaian (wajib)").max(300),
  note: z.string().max(500).optional(),
});

export async function createGuestUseAction(input: z.input<typeof guestSchema>) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    const g = await createGuestUse(me, guestSchema.parse(input));
    return { message: `Pemakaian tamu ${g.guestName} dicatat.`, data: { id: g.id } };
  });
}

export async function moveGuestUseAction(id: string, startAt: string, endAt: string) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    await moveGuestUse(me, id, { startAt: iso.parse(startAt), endAt: iso.parse(endAt) });
    return "Pemakaian tamu digeser.";
  });
}

export async function updateGuestInfoAction(id: string, info: { guestName: string; purpose: string; note?: string }) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    await updateGuestInfo(me, id, info);
    return "Keterangan tamu disimpan.";
  });
}

export async function cancelGuestUseAction(id: string, reason: string) {
  return run(async () => {
    const me = await assertRole(...SCHEDULERS);
    await cancelGuestUse(me, id, reason);
    revalidatePath("/ops/guests");
    return "Pemakaian tamu dibatalkan. Unit kosong kembali.";
  });
}
