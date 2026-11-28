/**
 * Test integrasi penjadwalan. Butuh database Postgres KOSONG khusus test
 * (jangan pakai database utama): set TEST_DATABASE_URL lalu `npm test`.
 * Migrasi harus sudah dijalankan ke database test tersebut.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@/generated/prisma/client";
import {
  InstructorConflictError,
  SlotConflictError,
  assignInstructor,
  freeSeats,
  holdSeats,
  releaseBooking,
  rescheduleBooking,
} from "@/lib/reservations";

const url = process.env.TEST_DATABASE_URL;
const prisma = url ? new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) }) : (null as never);
const d = describe.skipIf(!url);

const at = (iso: string) => new Date(iso);
// Sesi WET pagi 07:30–11:30 WIB = 00:30–04:30 UTC
const MORNING = { startAt: at("2027-01-10T00:30:00Z"), endAt: at("2027-01-10T04:30:00Z") };
const AFTERNOON = { startAt: at("2027-01-10T04:45:00Z"), endAt: at("2027-01-10T08:45:00Z") };

let simId = "";
let userId = "";

async function newBooking(personCount = 1, range = MORNING) {
  const b = await prisma.booking.create({
    data: {
      code: `T-${Math.random().toString(36).slice(2, 10)}`,
      userId,
      createdById: userId,
      simulatorId: simId,
      leaseType: "WET",
      personCount,
      ...range,
    },
  });
  return b;
}

d("reservasi simulator", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(
      `TRUNCATE "Reservation","InstructorBlock","Booking","Simulator","User" RESTART IDENTITY CASCADE`,
    );
    const sim = await prisma.simulator.create({
      data: { code: "A320-FFS-1", name: "A320 FFS", category: "AIRBUS", deviceType: "FFS", seatCount: 2 },
    });
    const user = await prisma.user.create({ data: { username: "pilot", email: "pilot@test.local", passwordHash: "x" } });
    simId = sim.id;
    userId = user.id;
  });

  afterAll(async () => {
    await prisma?.$disconnect();
  });

  it("dua booking 1 orang boleh berbagi sesi 2 kursi, yang ketiga ditolak", async () => {
    const a = await newBooking();
    const b = await newBooking();
    const c = await newBooking();
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id });
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: b.id });
    await expect(holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: c.id })).rejects.toBeInstanceOf(
      SlotConflictError,
    );
  });

  it("database menolak overlap walau pengecekan aplikasi dilewati (race condition)", async () => {
    const a = await newBooking();
    const b = await newBooking();
    await prisma.reservation.create({ data: { simulatorId: simId, seat: 1, bookingId: a.id, ...MORNING } });
    await expect(
      prisma.reservation.create({
        data: { simulatorId: simId, seat: 1, bookingId: b.id, startAt: at("2027-01-10T02:00:00Z"), endAt: at("2027-01-10T03:00:00Z") },
      }),
    ).rejects.toThrow();
  });

  it("permintaan bersamaan untuk kursi terakhir: hanya satu yang berhasil", async () => {
    const bookings = await Promise.all(Array.from({ length: 5 }, () => newBooking(2)));
    const results = await Promise.allSettled(
      bookings.map((b) =>
        prisma.$transaction((tx) => holdSeats(tx, { simulatorId: simId, range: MORNING, seats: 2, bookingId: b.id })),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(await prisma.reservation.count({ where: { releasedAt: null } })).toBe(2);
  });

  it("BUG LAMA: pindah jadwal membuat slot lama kembali tersedia", async () => {
    const a = await newBooking(2);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, bookingId: a.id });
    expect(await freeSeats(prisma, simId, MORNING)).toEqual([]);

    await rescheduleBooking(prisma, a.id, AFTERNOON);

    expect(await freeSeats(prisma, simId, MORNING)).toEqual([1, 2]);
    expect(await freeSeats(prisma, simId, AFTERNOON)).toEqual([]);
    // Slot lama bisa langsung dibooking orang lain
    const b = await newBooking(2);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, bookingId: b.id });
  });

  it("pindah ke jadwal yang bentrok: tidak ada yang berubah", async () => {
    const a = await newBooking(2, MORNING);
    const b = await newBooking(2, AFTERNOON);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, bookingId: a.id });
    await holdSeats(prisma, { simulatorId: simId, range: AFTERNOON, seats: 2, bookingId: b.id });

    await expect(rescheduleBooking(prisma, a.id, AFTERNOON)).rejects.toBeInstanceOf(SlotConflictError);

    expect(await freeSeats(prisma, simId, MORNING)).toEqual([]);
    const fresh = await prisma.booking.findUniqueOrThrow({ where: { id: a.id } });
    expect(fresh.startAt.toISOString()).toBe(MORNING.startAt.toISOString());
  });

  it("batal booking melepas slot", async () => {
    const a = await newBooking(1);
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id });
    await releaseBooking(prisma, a.id, "CANCELLED");
    expect(await freeSeats(prisma, simId, MORNING)).toEqual([1, 2]);
  });

  it("maintenance mengunci semua kursi", async () => {
    await holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 2, kind: "MAINTENANCE", note: "servis" });
    const a = await newBooking();
    await expect(holdSeats(prisma, { simulatorId: simId, range: MORNING, seats: 1, bookingId: a.id })).rejects.toBeInstanceOf(
      SlotConflictError,
    );
  });

  it("kursi di luar kapasitas simulator ditolak database", async () => {
    await expect(prisma.reservation.create({ data: { simulatorId: simId, seat: 3, ...MORNING } })).rejects.toThrow();
  });

  it("instruktur tidak bisa ditugaskan ke dua sesi yang overlap", async () => {
    const ins = await prisma.user.create({ data: { username: "ins", email: "ins@test.local", passwordHash: "x", role: "INSTRUCTOR" } });
    const a = await newBooking(1, MORNING);
    const b = await newBooking(1, { startAt: at("2027-01-10T03:00:00Z"), endAt: at("2027-01-10T05:00:00Z") });
    const c = await newBooking(1, AFTERNOON);
    await assignInstructor(prisma, a.id, ins.id);
    await expect(assignInstructor(prisma, b.id, ins.id)).rejects.toBeInstanceOf(InstructorConflictError);
    await expect(assignInstructor(prisma, c.id, ins.id)).resolves.toBeTruthy();
  });
});
