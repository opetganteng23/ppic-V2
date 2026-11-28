/**
 * Asisten jadwal: FFS penuh/maintenance → slot kosong terdekat di jenis simulator yang sama + instruktur.
 * Tidak pernah menyarankan ganti FFS ke FTD.
 * Butuh TEST_DATABASE_URL (database kosong khusus test, sudah dimigrasi).
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { holdSeats } from "@/lib/reservations";
import { suggestSchedule } from "@/lib/scheduling-assistant";
import { addDaysKey, sessionRange, todayWib } from "@/lib/time";

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);
const DATE = addDaysKey(todayWib(), 10);

let ffs = "";
let ftd = "";
let userId = "";

async function fill(simulatorId: string, kind: "BOOKING" | "MAINTENANCE" = "BOOKING") {
  const range = sessionRange(DATE, "MORNING");
  if (kind === "MAINTENANCE") {
    await prisma.$transaction((tx) => holdSeats(tx, { simulatorId, range, seats: 2, kind: "MAINTENANCE", note: "test" }));
    return;
  }
  const b = await prisma.booking.create({ data: { code: `T-${Math.random().toString(36).slice(2, 9)}`, userId, createdById: userId, simulatorId, leaseType: "WET", personCount: 2, ...range } });
  await prisma.$transaction((tx) => holdSeats(tx, { simulatorId, range, seats: 2, bookingId: b.id }));
  return b;
}

d("asisten jadwal", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE "Reservation","InstructorBlock","Booking","Simulator","User" RESTART IDENTITY CASCADE`);
    ffs = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", seatCount: 2 } })).id;
    ftd = (await prisma.simulator.create({ data: { code: "B737-FTD", name: "B737 FTD", category: "BOEING", deviceType: "FTD", seatCount: 2 } })).id;
    userId = (await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x" } })).id;
    await prisma.user.create({ data: { username: "ins1", email: "ins1@test.local", passwordHash: "x", role: "INSTRUCTOR" } });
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

  it("ada unit FFS kedua yang kosong → disarankan di jam yang sama", async () => {
    const ffs2 = (await prisma.simulator.create({ data: { code: "B737-FFS-2", name: "B737 FFS 2", category: "BOEING", deviceType: "FFS", seatCount: 2 } })).id;
    await fill(ffs);
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(r.suggestions[0]).toMatchObject({ simulatorId: ffs2, date: DATE, session: "MORNING", kind: "SAME_TIME_OTHER_UNIT" });
  });

  it("FFS maintenance terdeteksi sebagai MAINTENANCE", async () => {
    await fill(ffs, "MAINTENANCE");
    const r = await suggestSchedule({ simulatorId: ffs, date: DATE, session: "MORNING", personCount: 1, needInstructor: false });
    expect(r.requested.reason).toBe("MAINTENANCE");
    expect(r.suggestions.length).toBeGreaterThan(0);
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
