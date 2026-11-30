/**
 * Penugasan instruktur otomatis menghormati pola kerja, kualifikasi, cuti, dan beban;
 * penolakan memicu pengganti otomatis.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { holdSeats } from "@/lib/reservations";
import { acceptAssignment, autoAssignInstructor, declineAssignment } from "@/lib/instructors";
import { addDaysKey, sessionRange, todayWib, wibToDate } from "@/lib/time";
import { wib } from "@/lib/instructor-availability";
import type { CurrentUser } from "@/lib/auth";

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);

// Cari tanggal Senin ≥ 10 hari ke depan supaya hari kerja bisa diuji pasti.
let DATE = addDaysKey(todayWib(), 10);
while (wib(wibToDate(DATE, "12:00")).getUTCDay() !== 1) DATE = addDaysKey(DATE, 1);

let sim = "";
let userId = "";

async function mkInstructor(username: string, setting?: { workDays?: number[]; sessions?: string[]; categories?: ("BOEING" | "AIRBUS")[]; maxSessionsPerWeek?: number }) {
  const u = await prisma.user.create({ data: { username, email: `${username}@test.local`, passwordHash: "x", role: "INSTRUCTOR", profile: { create: { fullName: username } } } });
  if (setting) await prisma.instructorSetting.create({ data: { userId: u.id, ...setting } });
  return u.id;
}

async function mkBooking(date = DATE, session: "MORNING" | "AFTERNOON" = "MORNING") {
  const range = sessionRange(date, session);
  const b = await prisma.booking.create({ data: { code: `T-${Math.random().toString(36).slice(2, 9)}`, userId, createdById: userId, simulatorId: sim, leaseType: "WET", personCount: 1, status: "CONFIRMED", ...range } });
  await prisma.$transaction((tx) => holdSeats(tx, { simulatorId: sim, range, seats: 1, bookingId: b.id }));
  return b;
}

const actorOf = (id: string): CurrentUser => ({ id, role: "INSTRUCTOR", fullName: id, username: id, email: `${id}@x` }) as unknown as CurrentUser;
const assignee = async (bookingId: string) => (await prisma.instructorBlock.findFirst({ where: { bookingId, releasedAt: null } }))?.instructorId ?? null;

d("penugasan instruktur otomatis", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE "Reservation","InstructorBlock","InstructorSetting","Booking","Simulator","SimulatorUnit","Notification","AuditLog","Profile","User" RESTART IDENTITY CASCADE`);
    sim = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unit: { connectOrCreate: { where: { code: "BOEING-1" }, create: { code: "BOEING-1", name: "Unit BOEING", category: "BOEING" } } } } })).id;
    userId = (await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x" } })).id;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("melewati instruktur yang bukan hari kerjanya / tidak berkualifikasi / cuti", async () => {
    await mkInstructor("a-weekend", { workDays: [0, 6] });
    await mkInstructor("b-airbus", { categories: ["AIRBUS"] });
    const leave = await mkInstructor("c-cuti");
    await prisma.instructorBlock.create({ data: { instructorId: leave, kind: "UNAVAILABLE", startAt: wibToDate(DATE, "00:00"), endAt: wibToDate(DATE, "23:59") } });
    await mkInstructor("d-afternoon", { sessions: ["AFTERNOON"] });
    const ok = await mkInstructor("e-ok", { workDays: [1, 2, 3], categories: ["BOEING"] });
    const b = await mkBooking();
    await autoAssignInstructor(b.id);
    expect(await assignee(b.id)).toBe(ok);
  });

  it("memilih yang bebannya paling ringan dan menghormati batas per minggu", async () => {
    const busy = await mkInstructor("a-busy", { maxSessionsPerWeek: 1 });
    const free = await mkInstructor("b-free");
    const first = await mkBooking(DATE, "AFTERNOON");
    await prisma.instructorBlock.create({ data: { instructorId: busy, bookingId: first.id, kind: "ASSIGNMENT", startAt: first.startAt, endAt: first.endAt } });
    const b = await mkBooking();
    await autoAssignInstructor(b.id);
    expect(await assignee(b.id)).toBe(free);
  });

  it("tidak ada yang cocok → admin diberi tahu, booking tanpa instruktur", async () => {
    await mkInstructor("a-weekend", { workDays: [6] });
    const admin = await prisma.user.create({ data: { username: "adm", email: "adm@test.local", passwordHash: "x", role: "ADMIN" } });
    const b = await mkBooking();
    expect(await autoAssignInstructor(b.id)).toBeNull();
    expect(await assignee(b.id)).toBeNull();
    expect(await prisma.notification.count({ where: { userId: admin.id } })).toBe(1);
  });

  it("terima → acceptedAt terisi; tolak → dilepas dan diganti instruktur lain", async () => {
    const a = await mkInstructor("a");
    const bId = await mkInstructor("b");
    const b = await mkBooking();
    await autoAssignInstructor(b.id);
    const first = await assignee(b.id);
    expect(first).toBe(a);
    const blk = await prisma.instructorBlock.findFirstOrThrow({ where: { bookingId: b.id, releasedAt: null } });
    await acceptAssignment(actorOf(a), blk.id);
    expect((await prisma.instructorBlock.findUniqueOrThrow({ where: { id: blk.id } })).acceptedAt).not.toBeNull();
    const repl = await declineAssignment(actorOf(a), blk.id, "Sakit");
    expect(repl?.id).toBe(bId);
    expect(await assignee(b.id)).toBe(bId);
  });

  it("instruktur lain tidak bisa menerima/menolak penugasan orang lain", async () => {
    await mkInstructor("a");
    const other = await mkInstructor("z", { workDays: [6] });
    const b = await mkBooking();
    await autoAssignInstructor(b.id);
    const blk = await prisma.instructorBlock.findFirstOrThrow({ where: { bookingId: b.id, releasedAt: null } });
    await expect(declineAssignment(actorOf(other), blk.id, "iseng")).rejects.toThrow();
  });
});
