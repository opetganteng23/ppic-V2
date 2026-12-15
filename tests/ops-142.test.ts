/**
 * Role 142: pembukaan slot (jadwal kosong secara default), blok tamu, jam aktual,
 * geser booking oleh 142, dan laporan operasional tanpa data keuangan.
 * Butuh TEST_DATABASE_URL (database kosong khusus test, sudah dimigrasi).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { holdSeats, SlotConflictError } from "@/lib/reservations";
import { assertOpen, covers, isOpenFor, openSlots, closeOpening, SlotClosedError, openingRanges, OpeningError } from "@/lib/openings";
import { cancelGuestUse, createGuestUse, GuestConflictError, moveGuestUse } from "@/lib/guest-use";
import { ActualHoursError, actualHoursHistory, setActualHours } from "@/lib/actual-hours";
import { BookingError, createBooking, moveBooking } from "@/lib/bookings";
import { unitAvailability } from "@/lib/availability";
import { buildOpsReport } from "@/lib/ops-report";
import { buildReport } from "@/lib/reports";
import { addDaysKey, sessionRange, todayWib, wibToDate } from "@/lib/time";
import type { CurrentUser } from "@/lib/auth";

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);
const DATE = addDaysKey(todayWib(), 10);
const MORNING = sessionRange(DATE, "MORNING");
const AFTERNOON = sessionRange(DATE, "AFTERNOON");

let unitId = "";
let ffs = "";
let ftd = "";
let pilot = "";
let ops: CurrentUser;
let instructorId = "";

const actor = (id: string, role: CurrentUser["role"]): CurrentUser => ({ id, role, fullName: id, username: id, email: `${id}@x`, emailVerified: true });

async function mkBooking(range = MORNING, simulatorId = ffs, leaseType: "WET" | "DRY" = "WET", personCount = 1) {
  const b = await prisma.booking.create({ data: { code: `T-${Math.random().toString(36).slice(2, 9)}`, userId: pilot, createdById: pilot, simulatorId, leaseType, personCount, status: "CONFIRMED", ...range } });
  await prisma.$transaction((tx) => holdSeats(tx, { simulatorId, range, seats: leaseType === "DRY" ? "ALL" : personCount, bookingId: b.id }));
  return b;
}

d("role 142", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "ScheduleOpening","GuestUse","Reservation","InstructorBlock","InstructorSetting","Booking","Simulator","SimulatorUnit","Notification","AuditLog","Profile","User" RESTART IDENTITY CASCADE`,
    );
    const unit = await prisma.simulatorUnit.create({ data: { code: "B737-1", name: "Simulator Boeing 737", category: "BOEING" } });
    unitId = unit.id;
    ffs = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unitId, dryRatePerHour: 1_000_000 } })).id;
    ftd = (await prisma.simulator.create({ data: { code: "B737-FTD", name: "B737 FTD", category: "BOEING", deviceType: "FTD", unitId, dryRatePerHour: 500_000 } })).id;
    pilot = (await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x", profile: { create: { fullName: "Pilot Uji", status: "APPROVED" } } } })).id;
    const o = await prisma.user.create({ data: { username: "ops142", email: "ops@test.local", passwordHash: "x", role: "OPS142", profile: { create: { fullName: "Petugas 142" } } } });
    ops = actor(o.id, "OPS142");
    instructorId = (await prisma.user.create({ data: { username: "ins", email: "ins@test.local", passwordHash: "x", role: "INSTRUCTOR", profile: { create: { fullName: "Instruktur" } } } })).id;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // ───────────── Pembukaan slot ─────────────
  it("coverage: celah tidak tertutup, sesi satu hari butuh pagi DAN siang", () => {
    const h = (hm: string) => wibToDate(DATE, hm);
    const list = [
      { leaseType: "DRY" as const, startAt: h("08:00"), endAt: h("10:00") },
      { leaseType: "DRY" as const, startAt: h("10:00"), endAt: h("12:00") },
    ];
    expect(covers(list, { startAt: h("09:00"), endAt: h("11:30") }, "DRY")).toBe(true);
    expect(covers(list, { startAt: h("09:00"), endAt: h("12:30") }, "DRY")).toBe(false);
    expect(covers(list, { startAt: h("09:00"), endAt: h("11:00") }, "WET")).toBe(false);
    const wet = [{ leaseType: "WET" as const, ...MORNING }];
    const full = sessionRange(DATE, "FULL_DAY");
    expect(isOpenFor(wet, full, "WET")).toBe(false);
    expect(isOpenFor([...wet, { leaseType: "WET" as const, ...AFTERNOON }], full, "WET")).toBe(true);
    expect(() => openingRanges({ unitId, leaseType: "DRY", dates: [DATE], startTime: "08:15", endTime: "10:00" })).toThrow(OpeningError);
    expect(() => openingRanges({ unitId, leaseType: "DRY", dates: [DATE], startTime: "05:00", endTime: "10:00" })).toThrow(OpeningError);
  });

  it("jadwal kosong secara default: sesi tidak bisa dibooking sebelum dibuka", async () => {
    const before = (await unitAvailability(unitId, DATE, 1, { forMode: "FFS" }))[0].sessions[0];
    expect(before).toMatchObject({ open: null, free: 0 });
    await expect(assertOpen(prisma, unitId, "WET", MORNING)).rejects.toThrow(SlotClosedError);

    const r = await openSlots(ops, { unitId, leaseType: "WET", dates: [DATE, addDaysKey(DATE, 1)], sessions: ["MORNING"] });
    expect(r).toMatchObject({ created: 2, skipped: [] });
    await assertOpen(prisma, unitId, "WET", MORNING);
    const after = (await unitAvailability(unitId, DATE, 1, { forMode: "FFS" }))[0].sessions;
    expect(after[0]).toMatchObject({ open: "WET", free: 2 });
    expect(after[1]).toMatchObject({ open: null, free: 0 });
    expect(await prisma.auditLog.count({ where: { action: "SCHEDULE_OPENED", actorId: ops.id } })).toBe(1);
  });

  it("membuka ulang dilewati; wet dan dry tidak bisa dibuka di rentang yang sama (constraint DB)", async () => {
    await openSlots(ops, { unitId, leaseType: "WET", dates: [DATE], sessions: ["MORNING"] });
    const again = await openSlots(ops, { unitId, leaseType: "WET", dates: [DATE], sessions: ["MORNING", "AFTERNOON"] });
    expect(again.created).toBe(1);
    expect(again.skipped).toEqual([expect.objectContaining({ reason: "sudah dibuka" })]);
    const dry = await openSlots(ops, { unitId, leaseType: "DRY", dates: [DATE], startTime: "10:00", endTime: "13:00" });
    expect(dry.created).toBe(0);
    expect(dry.skipped[0].reason).toContain("wet");
    await expect(prisma.scheduleOpening.create({ data: { unitId, leaseType: "DRY", ...MORNING } })).rejects.toThrow();
  });

  it("dry: jam dibuka dikurangi pemakaian = jendela kosong; booking user di luar jendela ditolak", async () => {
    await openSlots(ops, { unitId, leaseType: "DRY", dates: [DATE], startTime: "16:00", endTime: "22:00" });
    await mkBooking({ startAt: wibToDate(DATE, "18:00"), endAt: wibToDate(DATE, "19:00") }, ffs, "DRY");
    const day = (await unitAvailability(unitId, DATE, 1))[0];
    expect(day.dryFree).toEqual([{ from: "16:00", to: "18:00" }, { from: "19:00", to: "22:00" }]);
    await assertOpen(prisma, unitId, "DRY", { startAt: wibToDate(DATE, "19:00"), endAt: wibToDate(DATE, "21:00") });
    await expect(assertOpen(prisma, unitId, "DRY", { startAt: wibToDate(DATE, "15:00"), endAt: wibToDate(DATE, "17:00") })).rejects.toThrow(SlotClosedError);
  });

  it("createBooking oleh pengguna ditolak di slot yang belum dibuka; staf tetap bisa", async () => {
    const input = { userId: pilot, simulatorId: ffs, leaseType: "DRY" as const, programId: null, personCount: 1, startAt: wibToDate(DATE, "16:00"), endAt: wibToDate(DATE, "18:00") };
    await expect(createBooking(actor(pilot, "USER"), input)).rejects.toThrow(/belum dibuka/);
    await openSlots(ops, { unitId, leaseType: "DRY", dates: [DATE], startTime: "16:00", endTime: "20:00" });
    // Setelah dibuka, gerbang "slot dibuka" lolos (gagal berikutnya, bila ada, karena dokumen, bukan karena slot).
    const err = await createBooking(actor(pilot, "USER"), input).then(() => null, (e: Error) => e);
    if (err) expect(err.message).not.toMatch(/belum dibuka/);
  });

  it("menutup slot tidak membatalkan booking yang sudah ada", async () => {
    await openSlots(ops, { unitId, leaseType: "WET", dates: [DATE], sessions: ["MORNING"] });
    const b = await mkBooking();
    const o = await prisma.scheduleOpening.findFirstOrThrow();
    expect(await closeOpening(ops, o.id)).toEqual({ bookingsInside: 1 });
    expect(await prisma.reservation.count({ where: { bookingId: b.id, releasedAt: null } })).toBe(1);
    await expect(assertOpen(prisma, unitId, "WET", MORNING)).rejects.toThrow(SlotClosedError);
  });

  // ───────────── Tamu ─────────────
  it("tamu: hanya di unit kosong; bentrok ditolak dengan daftar booking yang bentrok", async () => {
    const b = await mkBooking(MORNING, ftd);
    const g0 = { unitId, simulatorId: ffs, guestName: "Garuda Indonesia", purpose: "Evaluasi simulator" };
    const err = await createGuestUse(ops, { ...g0, startAt: wibToDate(DATE, "10:00"), endAt: wibToDate(DATE, "12:00") }).catch((e) => e);
    expect(err).toBeInstanceOf(GuestConflictError);
    expect((err as GuestConflictError).conflicts).toEqual([expect.objectContaining({ kind: "BOOKING", bookingId: b.id })]);
    expect(await prisma.guestUse.count()).toBe(0); // tidak ada yang tersimpan

    // Rentang bebas (mendadak, tidak terikat sesi) di jam kosong → boleh; memegang semua kursi, mode NULL.
    const g = await createGuestUse(ops, { ...g0, startAt: wibToDate(DATE, "12:10"), endAt: wibToDate(DATE, "13:40") });
    const res = await prisma.reservation.findMany({ where: { guestUseId: g.id } });
    expect(res).toHaveLength(2);
    expect(res.every((r) => r.kind === "GUEST_USE" && r.mode === null)).toBe(true);
    expect(await prisma.auditLog.count({ where: { action: "GUEST_USE_CREATED", targetId: g.id } })).toBe(1);

    // Tidak ada booking yang bisa menimpa pemakaian tamu.
    await expect(prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ftd, range: AFTERNOON, seats: 1 }))).rejects.toThrow(SlotConflictError);
    const cell = (await unitAvailability(unitId, DATE, 1))[0].sessions[1];
    expect(cell).toMatchObject({ guest: true, free: 0 });

    // Batal → unit kosong lagi.
    await cancelGuestUse(ops, g.id, "Kunjungan diundur");
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ftd, range: AFTERNOON, seats: 1 }));
  });

  it("tamu: alasan wajib; geser hanya ke rentang kosong", async () => {
    await expect(createGuestUse(ops, { unitId, simulatorId: ffs, guestName: "X", purpose: "", startAt: wibToDate(DATE, "08:00"), endAt: wibToDate(DATE, "09:00") })).rejects.toThrow();
    const g = await createGuestUse(ops, { unitId, simulatorId: ffs, guestName: "Lion Air", purpose: "Kunjungan kerja", startAt: wibToDate(DATE, "16:00"), endAt: wibToDate(DATE, "17:00") });
    await mkBooking(MORNING);
    await expect(moveGuestUse(ops, g.id, { startAt: wibToDate(DATE, "08:00"), endAt: wibToDate(DATE, "09:00") })).rejects.toThrow(GuestConflictError);
    await moveGuestUse(ops, g.id, { startAt: wibToDate(DATE, "16:30"), endAt: wibToDate(DATE, "18:00") });
    const res = await prisma.reservation.findMany({ where: { guestUseId: g.id, releasedAt: null } });
    expect(res.every((r) => r.startAt.getTime() === wibToDate(DATE, "16:30").getTime())).toBe(true);
  });

  // ───────────── Jam aktual ─────────────
  it("jam aktual: 142 bisa ubah kapan saja, tercatat nilai lama → baru; instruktur hanya sesinya sendiri", async () => {
    const b = await mkBooking();
    const a1 = { startAt: wibToDate(DATE, "07:45"), endAt: wibToDate(DATE, "11:15") };
    await setActualHours(ops, { type: "booking", id: b.id }, a1, { reason: "LATE_TRAINEE" });
    await prisma.booking.update({ where: { id: b.id }, data: { status: "COMPLETED" } });
    const a2 = { startAt: wibToDate(DATE, "07:50"), endAt: wibToDate(DATE, "11:30") };
    await setActualHours(ops, { type: "booking", id: b.id }, a2, { reason: "LATE_TRAINEE" }); // tetap bisa setelah selesai (tanpa penguncian)
    const logs = await prisma.auditLog.findMany({ where: { action: "ACTUAL_HOURS_UPDATED", targetId: b.id }, orderBy: { createdAt: "asc" } });
    expect(logs).toHaveLength(2);
    expect(logs[1].actorId).toBe(ops.id);
    expect(logs[1].metadata).toMatchObject({ actualStartAt: { dari: a1.startAt.toISOString(), ke: a2.startAt.toISOString() } });

    await expect(setActualHours(actor(instructorId, "INSTRUCTOR"), { type: "booking", id: b.id }, a1)).rejects.toThrow(ActualHoursError);
    await prisma.instructorBlock.create({ data: { instructorId, bookingId: b.id, kind: "ASSIGNMENT", startAt: b.startAt, endAt: b.endAt } });
    await setActualHours(actor(instructorId, "INSTRUCTOR"), { type: "booking", id: b.id }, a1, { reason: "LATE_TRAINEE" });
    expect(await actualHoursHistory(actor(instructorId, "INSTRUCTOR"), { type: "booking", id: b.id })).toHaveLength(3);
    // Penugasan dilepas/diganti: tidak bisa mengubah maupun melihat riwayat.
    await prisma.instructorBlock.updateMany({ where: { instructorId, bookingId: b.id }, data: { releasedAt: new Date() } });
    await expect(setActualHours(actor(instructorId, "INSTRUCTOR"), { type: "booking", id: b.id }, a2)).rejects.toThrow(ActualHoursError);
    await expect(actualHoursHistory(actor(instructorId, "INSTRUCTOR"), { type: "booking", id: b.id })).rejects.toThrow(ActualHoursError);
    await expect(setActualHours(ops, { type: "booking", id: b.id }, { startAt: a1.endAt, endAt: a1.startAt })).rejects.toThrow(ActualHoursError);
    await expect(setActualHours(ops, { type: "booking", id: b.id }, { startAt: wibToDate(addDaysKey(DATE, 3), "08:00"), endAt: wibToDate(addDaysKey(DATE, 3), "09:00") })).rejects.toThrow(/terlalu jauh/);
    // Kembalikan ke jadwal
    await setActualHours(ops, { type: "booking", id: b.id }, null);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: b.id } })).toMatchObject({ actualStartAt: null, actualEndAt: null });
  });

  // ───────────── Geser booking ─────────────
  it("142 menggeser booking di unit yang sama: slot lama langsung kosong, user dinotifikasi, audit tercatat", async () => {
    const b = await mkBooking(MORNING, ffs, "WET", 2);
    await moveBooking(ops, b.id, AFTERNOON);
    const morning = (await unitAvailability(unitId, DATE, 1))[0].sessions[0];
    expect(morning.taken).toBe(0); // bukan "abu-abu": langsung tersedia lagi
    expect(await prisma.reservation.count({ where: { bookingId: b.id, releasedAt: null, startAt: AFTERNOON.startAt } })).toBe(2);
    expect(await prisma.notification.count({ where: { userId: pilot, title: { contains: "dipindah" } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "BOOKING_RESCHEDULED", actorId: ops.id, targetId: b.id } })).toBe(1);
  });

  it("142 tidak bisa memindah booking ke unit lain", async () => {
    const other = await prisma.simulator.create({ data: { code: "A320-FFS", name: "A320 FFS", category: "AIRBUS", deviceType: "FFS", unit: { create: { code: "A320-1", name: "Airbus", category: "AIRBUS" } } } });
    const b = await mkBooking();
    await expect(moveBooking(ops, b.id, AFTERNOON, other.id)).rejects.toThrow(BookingError);
  });

  // ───────────── Laporan ─────────────
  it("laporan operasional memakai jam aktual, ada kategori Tamu, dan tanpa data keuangan", async () => {
    const past = addDaysKey(todayWib(), -3);
    const r1 = sessionRange(past, "MORNING");
    const b = await prisma.booking.create({ data: { code: "T-PAST", userId: pilot, createdById: pilot, simulatorId: ffs, leaseType: "WET", personCount: 1, status: "COMPLETED", priceAmount: 9_999_999, actualStartAt: wibToDate(past, "08:00"), actualEndAt: wibToDate(past, "11:00"), ...r1 } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range: r1, seats: 1, bookingId: b.id }));
    await createGuestUse(ops, { unitId, simulatorId: ftd, guestName: "Citilink", purpose: "Kunjungan", startAt: wibToDate(past, "13:00"), endAt: wibToDate(past, "15:00") });

    const rep = await buildOpsReport({ from: addDaysKey(past, -1), to: addDaysKey(past, 1) });
    expect(rep.kpi.wetHours).toBeCloseTo(3); // jadwal 4 jam, aktual 3 jam
    expect(rep.kpi.guestHours).toBeCloseTo(2);
    expect(rep.byCategory.find((c) => c.key === "GUEST")).toMatchObject({ label: "Tamu", sessions: 1 });
    const json = JSON.stringify(rep);
    expect(json).not.toMatch(/9999999|priceAmount|"amount"|invoice|payment/i);

    const fin = await buildReport({ from: addDaysKey(past, -1), to: addDaysKey(past, 1) });
    expect(fin.kpi.simHours).toBeCloseTo(3);
    expect(fin.kpi.guestHours).toBeCloseTo(2);
  });
});
