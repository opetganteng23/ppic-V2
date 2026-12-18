/**
 * Dampak jam aktual 142 ke sesi lain (OPET 2026-12-19): jadwal tetap komitmen, aktual hanya catatan.
 * Sesi molor yang menabrak sesi berikutnya → 142 memilih sendiri (tanpa lapor admin) geser / potong /
 * catat lembur; peserta dinotifikasi; audit. Dry selesai lebih cepat dengan sisa ≥ 1 jam penuh → sisa
 * bisa dibuka lagi satu klik. Wet: sisa hanya dicatat. Tagihan tidak berubah (dry dibayar penuh).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { ceilToSlot, nextSessionPlan, overlapMin, remainderPlan } from "@/lib/usage-deviation";

const at = (hm: string) => new Date(`2027-01-04T${hm}:00+07:00`);
const PAST = new Date("2026-01-01T00:00:00Z");

describe("dampak jam aktual (murni)", () => {
  it("rencana geser/potong sesi berikutnya", () => {
    const next = { startAt: at("11:45"), endAt: at("15:45") };
    expect(nextSessionPlan(at("12:15"), next)).toEqual({
      shift: { startAt: at("12:15"), endAt: at("16:15"), minutes: 30 },
      trim: { startAt: at("12:15"), endAt: at("15:45"), minutes: 30 },
    });
    expect(nextSessionPlan(at("11:40"), next)).toEqual({ shift: null, trim: null });
    // Molor melewati seluruh sesi berikutnya: hanya bisa digeser.
    expect(nextSessionPlan(at("16:00"), next).trim).toBeNull();
    expect(overlapMin({ startAt: at("07:30"), endAt: at("12:15") }, next)).toBe(30);
  });

  it("sisa dry ≥ 1 jam penuh mulai kelipatan 30 menit; wet hanya dicatat", () => {
    const sched = { startAt: at("13:00"), endAt: at("17:00") };
    expect(ceilToSlot(at("15:10"))).toEqual(at("15:30"));
    expect(ceilToSlot(at("15:30"))).toEqual(at("15:30"));
    expect(remainderPlan("DRY", sched, { startAt: at("13:00"), endAt: at("15:10") }, PAST)).toEqual({ eligible: true, releaseFrom: at("15:30"), releaseTo: at("17:00"), minutes: 90 });
    // Sisa 50 menit setelah dibulatkan (16:10 → 16:30 = 30 mnt) → tidak bisa dibuka.
    const short = remainderPlan("DRY", sched, { startAt: at("13:00"), endAt: at("16:10") }, PAST);
    expect(short).toMatchObject({ eligible: false, minutes: 50 });
    expect(remainderPlan("WET", sched, { startAt: at("13:00"), endAt: at("15:00") }, PAST)).toMatchObject({ eligible: false, minutes: 120, reason: expect.stringMatching(/hanya dicatat/) });
    expect(remainderPlan("DRY", sched, { startAt: at("13:00"), endAt: at("17:00") }, PAST)).toMatchObject({ eligible: false, minutes: 0 });
    // Jam yang sudah lewat tidak bisa dijual: titik buka mengikuti "sekarang".
    expect(remainderPlan("DRY", sched, { startAt: at("13:00"), endAt: at("14:00") }, at("15:05"))).toMatchObject({ eligible: true, releaseFrom: at("15:30"), minutes: 90 });
  });
});

// ───────────── Dengan database ─────────────
const hasDb = Boolean(process.env.TEST_DATABASE_URL);
const d = describe.skipIf(!hasDb);

d("dampak jam aktual (database)", async () => {
  const { prisma } = await import("@/lib/prisma");
  const { holdSeats, SlotConflictError } = await import("@/lib/reservations");
  const { ActualHoursError, setActualHours } = await import("@/lib/actual-hours");
  const { ActualImpactError, actualImpactState, releaseRemainder, resolveActualConflict, uncovered } = await import("@/lib/actual-impact");
  const { createGuestUse } = await import("@/lib/guest-use");
  const { addDaysKey, sessionRange, todayWib, wibToDate } = await import("@/lib/time");
  type CurrentUser = import("@/lib/auth").CurrentUser;

  const DATE = addDaysKey(todayWib(), 10);
  const MORNING = sessionRange(DATE, "MORNING");
  const AFTERNOON = sessionRange(DATE, "AFTERNOON");
  const h = (hm: string) => wibToDate(DATE, hm);
  const actor = (id: string, role: CurrentUser["role"]): CurrentUser => ({ id, role, fullName: id, username: id, email: `${id}@x`, emailVerified: true });
  let unitId = "", ffs = "", pilot = "", pilot2 = "";
  let ops: CurrentUser, instructor: CurrentUser;

  async function mkBooking(range: { startAt: Date; endAt: Date }, opts: { lease?: "WET" | "DRY"; user?: string } = {}) {
    const lease = opts.lease ?? "WET";
    const b = await prisma.booking.create({ data: { code: `T-${Math.random().toString(36).slice(2, 9)}`, userId: opts.user ?? pilot, createdById: pilot, simulatorId: ffs, leaseType: lease, personCount: 1, status: "CONFIRMED", priceAmount: 5_000_000, ...range } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range, seats: lease === "DRY" ? "ALL" : 1, bookingId: b.id }));
    return b;
  }
  const morningTarget = (id: string) => ({ type: "booking" as const, id });

  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "ActualImpact","ScheduleOpening","GuestUse","Reservation","InstructorBlock","Booking","Simulator","SimulatorUnit","Notification","AuditLog","AppSetting","Profile","User" RESTART IDENTITY CASCADE`,
    );
    unitId = (await prisma.simulatorUnit.create({ data: { code: "B737-1", name: "Simulator Boeing 737", category: "BOEING" } })).id;
    ffs = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unitId, dryRatePerHour: 1_000_000 } })).id;
    const mkUser = async (u: string, role?: "OPS142" | "INSTRUCTOR") => (await prisma.user.create({ data: { username: u, email: `${u}@test.local`, passwordHash: "x", ...(role ? { role } : {}), profile: { create: { fullName: u, status: "APPROVED" } } } })).id;
    pilot = await mkUser("pilot");
    pilot2 = await mkUser("pilot2");
    ops = actor(await mkUser("ops-a", "OPS142"), "OPS142");
    instructor = actor(await mkUser("ins", "INSTRUCTOR"), "INSTRUCTOR");
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("molor: jadwal tidak berubah otomatis; 142 menggeser sesi berikutnya sendiri, peserta dinotifikasi, audit", async () => {
    const morning = await mkBooking(MORNING);
    const afternoon = await mkBooking(AFTERNOON, { user: pilot2 });
    await setActualHours(ops, morningTarget(morning.id), { startAt: h("07:30"), endAt: h("12:15") }, { reason: "TECHNICAL" });
    // Belum ada tindak lanjut → sesi siang masih di jadwal semula.
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: afternoon.id } })).toMatchObject({ startAt: AFTERNOON.startAt, endAt: AFTERNOON.endAt });

    const st = await actualImpactState(ops, morningTarget(morning.id));
    expect(st.conflicts).toHaveLength(1);
    expect(st.conflicts[0]).toMatchObject({ id: afternoon.id, isNext: true, overlapMin: 30, shift: { minutes: 30 }, trim: { minutes: 30 }, overtimeAt: null });

    await expect(resolveActualConflict(instructor, morningTarget(morning.id), { kind: "BOOKING", id: afternoon.id }, "SHIFT_NEXT")).rejects.toThrow(ActualImpactError);
    const r = await resolveActualConflict(ops, morningTarget(morning.id), { kind: "BOOKING", id: afternoon.id }, "SHIFT_NEXT", "peserta dikabari");
    expect(r.message).toMatch(/notifikasi/);
    const moved = await prisma.booking.findUniqueOrThrow({ where: { id: afternoon.id } });
    expect(moved).toMatchObject({ startAt: h("12:15"), endAt: h("16:15"), priceAmount: 5_000_000 });
    const res = await prisma.reservation.findMany({ where: { bookingId: afternoon.id, releasedAt: null } });
    expect(res.map((x) => x.startAt)).toEqual([h("12:15")]);
    expect(await prisma.notification.count({ where: { userId: pilot2 } })).toBeGreaterThan(0);
    expect(await prisma.auditLog.count({ where: { action: "ACTUAL_IMPACT_SHIFT", targetId: afternoon.id, actorId: ops.id } })).toBe(1);
    expect(await prisma.actualImpact.findFirstOrThrow({ where: { sourceBookingId: morning.id } })).toMatchObject({ action: "SHIFT_NEXT", affectedBookingId: afternoon.id, minutes: 30, note: "peserta dikabari", toStartAt: h("12:15") });
    // Setelah digeser, tidak ada lagi tabrakan; riwayat tindak lanjut tercatat.
    const after = await actualImpactState(ops, morningTarget(morning.id));
    expect(after.conflicts).toEqual([]);
    expect(after.impacts[0]).toMatchObject({ action: "SHIFT_NEXT", minutes: 30, by: "ops-a" });
  });

  it("potong awal sesi berikutnya: selesai & tagihan tetap, reservasi ikut, peserta dinotifikasi", async () => {
    const morning = await mkBooking(MORNING);
    const afternoon = await mkBooking(AFTERNOON, { user: pilot2 });
    await setActualHours(ops, morningTarget(morning.id), { startAt: h("07:30"), endAt: h("12:15") }, { reason: "TECHNICAL" });
    await resolveActualConflict(ops, morningTarget(morning.id), { kind: "BOOKING", id: afternoon.id }, "TRIM_NEXT");
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: afternoon.id } })).toMatchObject({ startAt: h("12:15"), endAt: AFTERNOON.endAt, priceAmount: 5_000_000 });
    const res = await prisma.reservation.findFirstOrThrow({ where: { bookingId: afternoon.id, releasedAt: null } });
    expect(res).toMatchObject({ startAt: h("12:15"), endAt: AFTERNOON.endAt });
    expect(await prisma.notification.count({ where: { userId: pilot2, title: { contains: "lebih lambat" } } })).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: "ACTUAL_IMPACT_TRIM", targetId: afternoon.id } })).toBe(1);
  });

  it("catat lembur: jadwal sesi lain tidak diubah, tidak bisa dicatat dua kali", async () => {
    const morning = await mkBooking(MORNING);
    const afternoon = await mkBooking(AFTERNOON, { user: pilot2 });
    await setActualHours(ops, morningTarget(morning.id), { startAt: h("07:30"), endAt: h("12:05") }, { reason: "EXTENDED" });
    await resolveActualConflict(ops, morningTarget(morning.id), { kind: "BOOKING", id: afternoon.id }, "OVERTIME");
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: afternoon.id } })).toMatchObject({ startAt: AFTERNOON.startAt, endAt: AFTERNOON.endAt });
    expect(await prisma.notification.count({ where: { userId: pilot2 } })).toBe(0);
    const st = await actualImpactState(ops, morningTarget(morning.id));
    expect(st.conflicts[0].overtimeAt).toBeInstanceOf(Date);
    expect(st.impacts[0]).toMatchObject({ action: "OVERTIME", minutes: 20 });
    await expect(resolveActualConflict(ops, morningTarget(morning.id), { kind: "BOOKING", id: afternoon.id }, "OVERTIME")).rejects.toThrow(/sudah dicatat/);
  });

  it("sesi tamu berikutnya bisa digeser; maintenance hanya bisa dicatat lembur", async () => {
    const morning = await mkBooking(MORNING);
    const g = await createGuestUse(ops, { unitId, simulatorId: ffs, guestName: "Garuda", purpose: "Kunjungan", startAt: h("11:45"), endAt: h("12:45") });
    await setActualHours(ops, morningTarget(morning.id), { startAt: h("07:30"), endAt: h("12:00") }, { reason: "EXTENDED" });
    const st = await actualImpactState(ops, morningTarget(morning.id));
    expect(st.conflicts[0]).toMatchObject({ kind: "GUEST_USE", isNext: true });
    await resolveActualConflict(ops, morningTarget(morning.id), { kind: "GUEST_USE", id: g.id }, "SHIFT_NEXT");
    expect(await prisma.guestUse.findUniqueOrThrow({ where: { id: g.id } })).toMatchObject({ startAt: h("12:00"), endAt: h("13:00") });

    const dry = await mkBooking({ startAt: h("14:00"), endAt: h("15:00") }, { lease: "DRY" });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range: { startAt: h("15:00"), endAt: h("16:00") }, seats: "ALL", kind: "MAINTENANCE", note: "motion" }));
    await setActualHours(ops, morningTarget(dry.id), { startAt: h("14:00"), endAt: h("15:20") }, { reason: "EXTENDED" });
    const m = (await actualImpactState(ops, morningTarget(dry.id))).conflicts[0];
    expect(m).toMatchObject({ kind: "MAINTENANCE", isNext: false, shift: null, trim: null, overlapMin: 20 });
    await expect(resolveActualConflict(ops, morningTarget(dry.id), { kind: "MAINTENANCE", id: m.id }, "SHIFT_NEXT")).rejects.toThrow(ActualImpactError);
    await resolveActualConflict(ops, morningTarget(dry.id), { kind: "MAINTENANCE", id: m.id }, "OVERTIME");
    expect((await actualImpactState(ops, morningTarget(dry.id))).conflicts[0].overtimeAt).toBeInstanceOf(Date);
  });

  it("dry selesai lebih cepat: sisa ≥ 1 jam dibuka satu klik, tagihan tetap penuh, slot bisa dibooking lagi", async () => {
    await prisma.scheduleOpening.create({ data: { unitId, leaseType: "DRY", startAt: h("13:00"), endAt: h("16:00") } });
    const dry = await mkBooking({ startAt: h("13:00"), endAt: h("17:00") }, { lease: "DRY" });
    // Belum dicatat → tidak ada yang dilepas otomatis.
    await expect(releaseRemainder(ops, morningTarget(dry.id))).rejects.toThrow(/Catat jam aktual/);
    await setActualHours(ops, morningTarget(dry.id), { startAt: h("13:00"), endAt: h("15:10") }, { reason: "FINISHED_EARLY" });
    expect(await prisma.reservation.findFirstOrThrow({ where: { bookingId: dry.id, releasedAt: null } })).toMatchObject({ endAt: h("17:00") });
    const st = await actualImpactState(ops, morningTarget(dry.id));
    expect(st.remainder).toMatchObject({ eligible: true, minutes: 90 });

    await expect(releaseRemainder(instructor, morningTarget(dry.id))).rejects.toThrow(ActualImpactError);
    const r = await releaseRemainder(ops, morningTarget(dry.id));
    expect(r.message).toMatch(/90 menit/);
    expect(await prisma.booking.findUniqueOrThrow({ where: { id: dry.id } })).toMatchObject({ startAt: h("13:00"), endAt: h("17:00"), priceAmount: 5_000_000, remainderReleasedAt: h("15:30") });
    const held = await prisma.reservation.findMany({ where: { bookingId: dry.id, releasedAt: null } });
    expect(held.every((x) => x.endAt.getTime() === h("15:30").getTime())).toBe(true);
    // Pembukaan baru hanya untuk bagian yang belum dibuka (16:00–17:00).
    const openings = await prisma.scheduleOpening.findMany({ where: { unitId, closedAt: null }, orderBy: { startAt: "asc" } });
    expect(openings.map((o) => [o.startAt, o.endAt])).toEqual([[h("13:00"), h("16:00")], [h("16:00"), h("17:00")]]);
    // Sisa bisa dipakai pengguna lain.
    const other = await prisma.booking.create({ data: { code: "T-OTHER", userId: pilot2, createdById: pilot2, simulatorId: ffs, leaseType: "DRY", personCount: 1, status: "CONFIRMED", startAt: h("15:30"), endAt: h("17:00") } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range: { startAt: h("15:30"), endAt: h("17:00") }, seats: "ALL", bookingId: other.id }));
    // Sebelum titik buka masih terkunci.
    await expect(prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range: { startAt: h("15:00"), endAt: h("15:30") }, seats: "ALL" }))).rejects.toThrow(SlotConflictError);
    // Jam aktual tidak boleh lagi melewati titik buka; tidak bisa dibuka dua kali.
    await expect(setActualHours(ops, morningTarget(dry.id), { startAt: h("13:00"), endAt: h("16:00") }, { reason: "EXTENDED" })).rejects.toThrow(ActualHoursError);
    await expect(releaseRemainder(ops, morningTarget(dry.id))).rejects.toThrow(/sudah dibuka/);
    expect(await prisma.auditLog.count({ where: { action: "ACTUAL_REMAINDER_RELEASED", targetId: dry.id, actorId: ops.id } })).toBe(1);
  });

  it("wet selesai lebih cepat dan dry dengan sisa < 1 jam: hanya dicatat", async () => {
    const wet = await mkBooking(MORNING);
    await setActualHours(ops, morningTarget(wet.id), { startAt: h("07:30"), endAt: h("10:30") }, { reason: "FINISHED_EARLY" });
    expect((await actualImpactState(ops, morningTarget(wet.id))).remainder).toMatchObject({ eligible: false, minutes: 60 });
    await expect(releaseRemainder(ops, morningTarget(wet.id))).rejects.toThrow(/hanya dicatat/);

    const dry = await mkBooking({ startAt: h("13:00"), endAt: h("15:00") }, { lease: "DRY" });
    await setActualHours(ops, morningTarget(dry.id), { startAt: h("13:00"), endAt: h("14:10") }, { reason: "FINISHED_EARLY" });
    await expect(releaseRemainder(ops, morningTarget(dry.id))).rejects.toThrow(/minimal 60 menit/);
  });

  it("bagian yang belum tertutup pembukaan", () => {
    expect(uncovered([{ startAt: h("13:00"), endAt: h("14:00") }, { startAt: h("15:00"), endAt: h("16:00") }], { startAt: h("13:30"), endAt: h("17:00") })).toEqual([
      { startAt: h("14:00"), endAt: h("15:00") },
      { startAt: h("16:00"), endAt: h("17:00") },
    ]);
    expect(uncovered([], { startAt: h("13:00"), endAt: h("14:00") })).toEqual([{ startAt: h("13:00"), endAt: h("14:00") }]);
  });
});
