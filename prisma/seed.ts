/**
 * Data awal: simulator, tarif default, dan akun staf.
 * Aman dijalankan berulang (upsert). Password staf diambil dari env
 * SEED_ADMIN_PASSWORD (wajib) — tidak ada password default di kode.
 */
import { config } from "dotenv";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client";

config({ path: ".env.local", quiet: true });
config({ quiet: true });

const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL belum diset");
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

// PPI Curug punya 2 unit simulator fisik: 1 Boeing, 1 Airbus (keputusan OPET 2026-11-30).
// FFS dan FTD adalah MODE booking pada unit yang sama, jadi berbagi kursi & jadwal.
const units = [
  { code: "B737-1", name: "Simulator Boeing 737", category: "BOEING" },
  { code: "A320-1", name: "Simulator Airbus A320", category: "AIRBUS" },
] as const;

// TODO(OPET): sesuaikan tarif dry lease per mode dengan tarif PPI Curug yang sebenarnya (bisa diubah di admin).
const simulators = [
  { code: "B737-FFS", unit: "B737-1", name: "Boeing 737 FFS", category: "BOEING", deviceType: "FFS", dryRatePerHour: 1_500_000 },
  { code: "B737-FTD", unit: "B737-1", name: "Boeing 737 FTD", category: "BOEING", deviceType: "FTD", dryRatePerHour: 500_000 },
  { code: "A320-FFS", unit: "A320-1", name: "Airbus A320 FFS", category: "AIRBUS", deviceType: "FFS", dryRatePerHour: 1_500_000 },
  { code: "A320-FTD", unit: "A320-1", name: "Airbus A320 FTD", category: "AIRBUS", deviceType: "FTD", dryRatePerHour: 500_000 },
] as const;

// Katalog wet lease (sesuai situs PPI Curug): Boeing = PPC, Initial Type Rating, Differences;
// Airbus = PPC, Initial Type Rating. Harga per orang per sesi (placeholder dari sistem lama).
const programs = [
  { code: "B737-PPC", name: "PPC (Proficiency Check)", category: "BOEING", pricePerPersonSession: 3_000_000, sortOrder: 1 },
  { code: "B737-ITR", name: "Initial Type Rating", category: "BOEING", pricePerPersonSession: 5_000_000, sortOrder: 2 },
  { code: "B737-DIFF", name: "Differences", category: "BOEING", pricePerPersonSession: 2_500_000, sortOrder: 3 },
  { code: "A320-PPC", name: "PPC (Proficiency Check)", category: "AIRBUS", pricePerPersonSession: 3_000_000, sortOrder: 1 },
  { code: "A320-ITR", name: "Initial Type Rating", category: "AIRBUS", pricePerPersonSession: 5_000_000, sortOrder: 2 },
] as const;

async function main() {
  const unitIds: Record<string, string> = {};
  for (const u of units) {
    // Unit hasil migrasi sudah ada dengan kode yang sama; jangan timpa perubahan admin.
    unitIds[u.code] = (await prisma.simulatorUnit.upsert({ where: { code: u.code }, update: {}, create: { ...u, seatCount: 2 } })).id;
  }
  for (const { unit, ...s } of simulators) {
    await prisma.simulator.upsert({ where: { code: s.code }, update: {}, create: { ...s, unitId: unitIds[unit] } });
    // Isi tarif dry lease untuk simulator lama yang belum punya tarif.
    await prisma.simulator.updateMany({ where: { code: s.code, dryRatePerHour: 0 }, data: { dryRatePerHour: s.dryRatePerHour } });
  }
  for (const p of programs) {
    await prisma.trainingProgram.upsert({ where: { code: p.code }, update: {}, create: { ...p, deviceType: "FFS" } });
  }

  const email = process.env.SEED_ADMIN_EMAIL;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (email && password) {
    if (password.length < 12) throw new Error("SEED_ADMIN_PASSWORD minimal 12 karakter");
    await prisma.user.upsert({
      where: { email },
      update: {},
      create: {
        username: "admin",
        email,
        emailVerifiedAt: new Date(),
        passwordHash: await bcrypt.hash(password, 12),
        role: "ADMIN",
        profile: { create: { fullName: "Administrator", status: "APPROVED" } },
      },
    });
    console.log(`Akun admin siap: ${email}`);
  } else {
    console.log("SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD tidak diset — akun admin dilewati.");
  }
  console.log(`Seed selesai: ${units.length} unit simulator (${simulators.length} mode FFS/FTD), ${programs.length} program wet lease.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
