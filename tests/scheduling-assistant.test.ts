/**
 * Asisten jadwal: FFS penuh/dipakai FTD/maintenance → slot kosong terdekat di unit & mode yang sama + instruktur.
 * Tidak pernah menyarankan ganti FFS ke FTD atau pindah unit.
 * Butuh TEST_DATABASE_URL (database kosong khusus test, sudah dimigrasi).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { holdSeats } from "@/lib/reservations";
import { suggestSchedule } from "@/lib/scheduling-assistant";
import { sessionAvailability, unitAvailability } from "@/lib/availability";
import { addDaysKey, sessionRange, todayWib } from "@/lib/time";

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);
const DATE = addDaysKey(todayWib(), 10);

let ffs = "";
let ftd = "";
let userId = "";

/** Jadwal kosong secara default: buka sesi wet pagi & siang di semua unit untuk rentang uji. */
async function openWet(fromKey = addDaysKey(DATE, -12), days = 40) {
  const units = await prisma.simulatorUnit.findMany();
  const data = units.flatMap((u) =>
    Array.from({ length: days }, (_, i) => addDaysKey(fromKey, i)).flatMap((k) =>
      (["MORNING", "AFTERNOON"] as const).map((s) => ({ unitId: u.id, leaseType: "WET" as const, ...sessionRange(k, s) })),
    ),
  );
  await prisma.scheduleOpening.createMany({ data, skipDuplicates: true });
}

async function fill(simulatorId: string, kind: "BOOKING" | "MAINTENANCE" = "BOOKING") {
  const range = sessionRange(DATE, "MORNING");
  if (kind === "MAINTENANCE") {
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId, range, seats: "ALL", kind: "MAINTENANCE", note: "test" }));
    return;
  }
  const b = await prisma.booking.create({ data: { code: `T-${Math.random().toString(36).slice(2, 9)}`, userId, createdById: userId, simulatorId, leaseType: "WET", personCount: 2, ...range } });
  await prisma.$transaction((tx) => holdSeats(tx, { simulatorId, range, seats: 2, bookingId: b.id }));
  return b;
}

d("asisten jadwal", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE "ScheduleOpening","GuestUse","Reservation","InstructorBlock","Booking","Simulator","SimulatorUnit","User" RESTART IDENTITY CASCADE`);
    ffs = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unit: { connectOrCreate: { where: { code: "BOEING-1" }, create: { code: "BOEING-1", name: "Unit BOEING", category: "BOEING" } } } } })).id;
    // FTD = mode lain pada unit fisik Boeing yang sama
    ftd = (await prisma.simulator.create({ data: { code: "B737-FTD", name: "B737 FTD", category: "BOEING", deviceType: "FTD", unit: { connect: { code: "BOEING-1" } } } })).id;
    userId = (await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x" } })).id;
    await prisma.user.create({ data: { username: "ins1", email: "ins1@test.local", passwordHash: "x", role: "INSTRUCTOR" } });
    await openWet();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("sesi kosong dilaporkan tersedia", async () => {
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: true });
    expect(r.requested).toMatchObject({ available: true, reason: "OK", free: 2 });
  });

  it("FFS penuh → slot FFS terdekat (siang hari yang sama), dengan instruktur, tanpa FTD", async () => {
    await fill(ffs);
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: true });
    expect(r.requested.reason).toBe("FULL");
    expect(r.suggestions[0]).toMatchObject({ simulatorId: ffs, date: DATE, session: "AFTERNOON", kind: "NEAREST_TIME" });
    expect(r.suggestions[0].instructor?.id).toBeTruthy();
    expect(r.suggestions.every((s) => s.simulatorId !== ftd)).toBe(true);
  });

  it("sesi dipakai FTD → FFS dianggap penuh (OTHER_MODE), disarankan slot FFS terdekat di unit yang sama", async () => {
    await fill(ftd);
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(r.requested).toMatchObject({ available: false, reason: "OTHER_MODE", busyMode: "FTD" });
    expect(r.suggestions[0]).toMatchObject({ simulatorId: ffs, date: DATE, session: "AFTERNOON" });
    expect(r.suggestions.every((s) => s.simulatorId === ffs)).toBe(true);
  });

  it("FTD 1 orang di sesi itu juga membuat FFS penuh walau kursi kedua kosong", async () => {
    const range = sessionRange(DATE, "MORNING");
    const b = await prisma.booking.create({ data: { code: "T-FTD1", userId, createdById: userId, simulatorId: ftd, leaseType: "WET", personCount: 1, ...range } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ftd, range, seats: 1, bookingId: b.id }));
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(r.requested.reason).toBe("OTHER_MODE");
    const self = await suggestSchedule({ simulatorId: ftd, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(self.requested).toMatchObject({ available: true, free: 1 });
  });

  it("kalender per unit: 1/2 terisi FTD; untuk FFS sesi itu penuh, untuk FTD sisa 1", async () => {
    const range = sessionRange(DATE, "MORNING");
    const b = await prisma.booking.create({ data: { code: "T-CAL", userId, createdById: userId, simulatorId: ftd, leaseType: "WET", personCount: 1, ...range } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ftd, range, seats: 1, bookingId: b.id }));
    const unitId = (await prisma.simulator.findUniqueOrThrow({ where: { id: ffs } })).unitId;
    const unit = (await unitAvailability(unitId, DATE, 1))[0].sessions.find((x) => x.session === "MORNING")!;
    expect(unit).toMatchObject({ taken: 1, total: 2, free: 1, mode: "FTD", dry: false });
    const forFfs = (await sessionAvailability(ffs, DATE, 1))[0].sessions.find((x) => x.session === "MORNING")!;
    expect(forFfs.free).toBe(0);
    const forFtd = (await sessionAvailability(ftd, DATE, 1))[0].sessions.find((x) => x.session === "MORNING")!;
    expect(forFtd.free).toBe(1);
  });

  it("tidak pernah menyarankan unit lain, walau ada unit FFS kedua yang kosong", async () => {
    const ffs2 = (await prisma.simulator.create({ data: { code: "B737-FFS-2", name: "B737 FFS 2", category: "BOEING", deviceType: "FFS", unit: { create: { code: "BOEING-2", name: "Unit Boeing 2", category: "BOEING" } } } })).id;
    await fill(ffs);
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(r.suggestions.length).toBeGreaterThan(0);
    expect(r.suggestions.every((s) => s.simulatorId === ffs && s.simulatorId !== ffs2)).toBe(true);
  });

  it("maintenance unit terdeteksi sebagai MAINTENANCE untuk FFS maupun FTD", async () => {
    await fill(ffs, "MAINTENANCE");
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(r.requested.reason).toBe("MAINTENANCE");
    expect(r.suggestions.length).toBeGreaterThan(0);
    const t = await suggestSchedule({ simulatorId: ftd, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(t.requested.reason).toBe("MAINTENANCE");
  });

  it("FFS pagi & siang penuh → hari terdekat (sebelum/sesudah), tetap FFS", async () => {
    await fill(ffs);
    const range = sessionRange(DATE, "AFTERNOON");
    const b = await prisma.booking.create({ data: { code: "T-PM", userId, createdById: userId, simulatorId: ffs, leaseType: "WET", personCount: 2, ...range } });
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: ffs, range, seats: 2, bookingId: b.id }));
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(r.suggestions[0].simulatorId).toBe(ffs);
    expect(Math.abs(new Date(r.suggestions[0].date).getTime() - new Date(DATE).getTime())).toBe(86_400_000);
    expect(r.suggestions[0].session).toBe("MORNING");
  });

  it("wet lease tanpa instruktur bebas tidak disarankan", async () => {
    await fill(ffs);
    await prisma.user.updateMany({ where: { role: "INSTRUCTOR" }, data: { isActive: false } });
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: true });
    expect(r.suggestions).toHaveLength(0);
  });

  it("booking yang dipindah tidak menghalangi dirinya sendiri", async () => {
    const b = await fill(ffs);
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 2, needInstructor: false, excludeBookingId: b!.id });
    expect(r.requested.available).toBe(true);
  });
});
