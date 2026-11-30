/**
 * Data dummy 12 bulan ke belakang + 4 minggu ke depan, untuk demo & uji laporan.
 *
 *   npx tsx scripts/dummy-data.ts            → pratinjau (tidak menulis apa pun)
 *   npx tsx scripts/dummy-data.ts --apply    → tulis ke database
 *   npx tsx scripts/dummy-data.ts --clean    → hapus semua data dummy
 *
 * Penanda dummy: email *@dummy.ppic.test, kode booking/invoice "DMY-", nama perusahaan "(Dummy)",
 * catatan maintenance / slot dibuka / pemakaian tamu "[DUMMY]". Akun dummy tidak bisa dipakai login (password acak).
 * Termasuk: slot yang dibuka petugas 142 (jadwal kosong secara default), pemakaian tamu, dan jam aktual.
 * Data asli tidak disentuh.
 */
import { config } from "dotenv";
import { randomBytes, randomUUID } from "node:crypto";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient, type Prisma } from "../src/generated/prisma/client";

config({ path: ".env.local", quiet: true });
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL belum diset");
const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });

const DOMAIN = "@dummy.ppic.test";
const COMPETENCIES = ["APK", "COM", "FPA", "FPM", "KNO", "LTW", "PSD", "SAW", "WLM"];
const DAY = 86_400_000;
const TAX = 11;

// Acak yang bisa diulang (hasil sama setiap dijalankan).
let seed = 20261128;
const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
function pick<T>(a: readonly T[]): T {
  return a[Math.floor(rnd() * a.length)];
}
const chance = (p: number) => rnd() < p;

const todayKey = new Date(Date.now() + 7 * 3_600_000).toISOString().slice(0, 10);
const today = new Date(`${todayKey}T00:00:00+07:00`);
const wibKey = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10);
const at = (key: string, hm: string) => new Date(`${key}T${hm}:00+07:00`);
const SESSIONS = [["07:30", "11:30"], ["11:45", "15:45"]] as const;

const FIRST = ["Andi", "Budi", "Citra", "Dewi", "Eko", "Fajar", "Gita", "Hendra", "Indah", "Joko", "Kartika", "Lukman", "Maya", "Nanda", "Oka", "Putri", "Rizal", "Sari", "Teguh", "Umar", "Vina", "Wahyu", "Yoga", "Zahra", "Bayu", "Dimas", "Rina", "Surya", "Tari", "Agus"];
const LAST = ["Pratama", "Santoso", "Wijaya", "Lestari", "Nugroho", "Saputra", "Hidayat", "Permana", "Kusuma", "Ramadhan", "Siregar", "Utomo", "Maharani", "Setiawan", "Anggraini"];

const COMPANIES = [
  { name: "PT Nusantara Airways (Dummy)", kind: "AIRLINE", billingMode: "INVOICE" },
  { name: "PT Garis Langit Air (Dummy)", kind: "AIRLINE", billingMode: "INVOICE" },
  { name: "Akademi Penerbang Cakrawala (Dummy)", kind: "ATO", billingMode: "INVOICE" },
  { name: "Sekolah Pilot Bhakti Angkasa (Dummy)", kind: "ATO", billingMode: "PREPAID" },
  { name: "PT Survei Udara Mandiri (Dummy)", kind: "OTHER", billingMode: "PREPAID" },
] as const;

async function clean() {
  const users = (await db.user.findMany({ where: { email: { endsWith: DOMAIN } }, select: { id: true } })).map((u) => u.id);
  // cascade: payment, refund, reservasi, jadwal instruktur, logbook, nilai, sertifikat
  const bookings = await db.booking.deleteMany({ where: { code: { startsWith: "DMY-" } } });
  await db.reservation.deleteMany({ where: { note: { startsWith: "[DUMMY]" } } });
  // Tabel role 142 (bisa belum ada bila migrasi ops_142 belum dijalankan).
  await db.guestUse.deleteMany({ where: { note: { startsWith: "[DUMMY]" } } }).catch(() => undefined); // reservasi tamu ikut terhapus (cascade)
  await db.scheduleOpening.deleteMany({ where: { note: { startsWith: "[DUMMY]" } } }).catch(() => undefined);
  await db.companyInvoice.deleteMany({ where: { number: { startsWith: "DMY-" } } });
  await db.instructorBlock.deleteMany({ where: { instructorId: { in: users } } });
  await db.notification.deleteMany({ where: { userId: { in: users } } });
  await db.auditLog.deleteMany({ where: { actorId: { in: users } } });
  const u = await db.user.deleteMany({ where: { id: { in: users } } });
  const c = await db.company.deleteMany({ where: { name: { endsWith: "(Dummy)" } } });
  console.log(`Dihapus: ${bookings.count} booking, ${u.count} user, ${c.count} perusahaan.`);
}

async function main() {
  const mode = process.argv[2];
  if (mode === "--clean") return clean();
  if (await db.user.count({ where: { email: { endsWith: DOMAIN } } })) throw new Error("Data dummy sudah ada. Jalankan --clean dulu.");

  const sims = await db.simulator.findMany({ where: { isActive: true }, orderBy: { code: "asc" }, include: { unit: true } });
  const programs = await db.trainingProgram.findMany({ where: { isActive: true }, orderBy: { code: "asc" } });
  if (!sims.length) throw new Error("Simulator belum ada. Jalankan npm run db:seed dulu.");

  const passwordHash = await bcrypt.hash(randomBytes(32).toString("hex"), 12);
  const users: Prisma.UserCreateManyInput[] = [];
  const profiles: Prisma.ProfileCreateManyInput[] = [];
  const companies: Prisma.CompanyCreateManyInput[] = [];
  let n = 0;
  const addUser = (
    role: "USER" | "INSTRUCTOR" | "FINANCE" | "OPS142",
    extra: Partial<Prisma.UserCreateManyInput> = {},
    reg: "PERSONAL" | "COMPANY" = "PERSONAL",
    companyName?: string,
  ) => {
    n++;
    const id = randomUUID();
    const fullName = `${FIRST[n % FIRST.length]} ${LAST[(n * 7) % LAST.length]}`;
    const joined = new Date(today.getTime() - int(30, 400) * DAY);
    const staff = role === "FINANCE" || role === "OPS142";
    users.push({ id, username: `dummy${n}`, email: `dummy${n}${DOMAIN}`, passwordHash, role, emailVerifiedAt: joined, createdAt: joined, ...extra });
    profiles.push({
      userId: id, fullName, registrationType: reg, companyName, phone: `08${int(1000000000, 1999999999)}`,
      licenseNo: staff ? null : `PPL-${int(10000, 99999)}`, flightHours: staff ? null : int(40, 6000),
      typeRating: pick(["B737", "A320", null]), status: "APPROVED", createdAt: joined,
    });
    return { id, fullName };
  };

  const finance = addUser("FINANCE");
  const ops142 = addUser("OPS142");
  const instructors = Array.from({ length: 6 }, () => addUser("INSTRUCTOR"));
  const personal = Array.from({ length: 30 }, () => ({ ...addUser("USER"), companyId: null as string | null, mode: "PREPAID" as string }));
  const members = COMPANIES.flatMap((c, idx) => {
    const companyId = randomUUID();
    companies.push({
      id: companyId, name: c.name, kind: c.kind, billingMode: c.billingMode, status: "APPROVED",
      address: "Jakarta (data dummy)", billingEmail: `billing${idx + 1}${DOMAIN}`, npwp: `00.000.000.0-000.00${idx}`,
      picName: "PIC Dummy", picTitle: "Training Manager", picPhone: "081200000000", paymentTermDays: 30,
      creditLimit: c.billingMode === "INVOICE" ? 500_000_000 : null,
      submittedAt: new Date(today.getTime() - 380 * DAY), reviewedAt: new Date(today.getTime() - 375 * DAY), createdAt: new Date(today.getTime() - 390 * DAY),
    });
    return Array.from({ length: 6 }, (_, i) => ({
      ...addUser("USER", { companyId, companyRole: i === 0 ? "MANAGER" : "MEMBER" }, "COMPANY", c.name),
      companyId: companyId as string | null,
      mode: c.billingMode as string,
    }));
  });

  const bookings: Prisma.BookingCreateManyInput[] = [];
  const reservations: Prisma.ReservationCreateManyInput[] = [];
  const payments: Prisma.PaymentCreateManyInput[] = [];
  const refunds: Prisma.RefundCreateManyInput[] = [];
  const blocks: Prisma.InstructorBlockCreateManyInput[] = [];
  const logbooks: Prisma.LogbookEntryCreateManyInput[] = [];
  const grades: Prisma.CompetencyGradeCreateManyInput[] = [];
  const certificates: Prisma.CertificateCreateManyInput[] = [];
  const openings: Prisma.ScheduleOpeningCreateManyInput[] = [];
  const guestUses: Prisma.GuestUseCreateManyInput[] = [];
  const DUMMY = "[DUMMY]";

  // Reservasi asli yang masih aktif tidak boleh ditimpa.
  // FFS & FTD satu unit fisik: cek per unit, bukan per mode.
  const real = await db.reservation.findMany({ where: { releasedAt: null }, select: { unitId: true, startAt: true, endAt: true } });
  const blocked = (unitId: string, s: Date, e: Date) => real.some((r) => r.unitId === unitId && r.startAt < e && r.endAt > s);
  const units = [...new Set(sims.map((x) => x.unitId))].map((id) => sims.filter((x) => x.unitId === id));

  const start = today.getTime() - 365 * DAY;
  for (let t = start; t <= today.getTime() + 28 * DAY; t += DAY) {
    const key = wibKey(new Date(t));
    const dow = new Date(`${key}T00:00:00Z`).getUTCDay();
    if (dow === 0) continue;
    const past = t < today.getTime();
    const month = Number(key.slice(5, 7));
    const growth = 0.8 + ((t - start) / (365 * DAY)) * 0.3; // tren naik
    const season = [6, 7, 9, 10].includes(month) ? 1.2 : [1, 4].includes(month) ? 0.75 : 1;

    for (const [from, to] of SESSIONS) {
      const busy = new Set<string>(); // instruktur yang sudah dipakai di sesi ini
      for (const modes of units) {
        // Satu unit hanya satu mode per sesi: FFS lebih sering dipakai daripada FTD.
        const sessStart = at(key, from);
        const sessEnd = at(key, to);
        const openWet = () => openings.push({ unitId: modes[0].unitId, leaseType: "WET", startAt: sessStart, endAt: sessEnd, note: DUMMY, createdById: ops142.id, createdAt: new Date(sessStart.getTime() - int(10, 40) * DAY) });
        if (!chance(0.7 * growth * season * (dow === 6 ? 0.5 : 1) * (past ? 1 : 0.6))) {
          // Sesi kosong: sebagian tetap dibuka petugas 142 (tampil "tersedia" di kalender publik).
          if (!blocked(modes[0].unitId, sessStart, sessEnd) && chance(past ? 0.5 : 0.75)) openWet();
          continue;
        }
        const ffs = modes.find((x) => x.deviceType === "FFS");
        const sim = ffs && (modes.length === 1 || chance(0.62)) ? ffs : pick(modes.filter((x) => x !== ffs).length ? modes.filter((x) => x !== ffs) : modes);
        const seatCount = sim.unit.seatCount;
        const startAt = at(key, from);
        const endAt = at(key, to);
        if (blocked(sim.unitId, startAt, endAt)) continue;

        // sesekali maintenance (mengunci semua kursi)
        if (chance(0.012)) {
          for (let seat = 1; seat <= seatCount; seat++)
            reservations.push({ simulatorId: sim.id, unitId: sim.unitId, mode: null, seat, startAt, endAt, kind: "MAINTENANCE", note: "[DUMMY] Perawatan berkala" });
          continue;
        }

        const cust = chance(0.55) ? pick(members) : pick(personal);
        const options = programs.filter((p) => p.category === sim.category && p.deviceType === sim.deviceType);
        const wet = options.length > 0 && chance(0.65);
        const program = wet ? pick(options) : null;
        const persons = wet && chance(0.4) ? Math.min(2, seatCount) : 1;
        const price = program ? program.pricePerPersonSession * persons : sim.dryRatePerHour * 4;
        // Booking hanya bisa dibuat di slot yang dibuka 142: wet per sesi, dry sebagai rentang jam.
        openings.push({ unitId: sim.unitId, leaseType: wet ? "WET" : "DRY", startAt, endAt, note: DUMMY, createdById: ops142.id, createdAt: new Date(startAt.getTime() - int(20, 60) * DAY) });

        const status = past
          ? chance(0.86) ? ("COMPLETED" as const) : pick(["CANCELLED", "CANCELLED", "EXPIRED", "REJECTED"] as const)
          : cust.mode === "INVOICE" ? ("CONFIRMED" as const) : pick(["CONFIRMED", "CONFIRMED", "CONFIRMED", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "PENDING_REVIEW"] as const);

        const id = randomUUID();
        const created = new Date(Math.min(startAt.getTime() - int(3, 30) * DAY, Date.now() - int(1, 72) * 3_600_000));
        // Jam aktual di perangkat untuk sesi selesai: kadang mulai terlambat / selesai lebih cepat.
        const actual = status === "COMPLETED" && chance(0.6) ? { actualStartAt: new Date(startAt.getTime() + int(0, 25) * 60_000), actualEndAt: new Date(endAt.getTime() + int(-20, 10) * 60_000) } : {};
        const code = `DMY-${key.slice(2).replace(/-/g, "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
        const billed = cust.mode === "INVOICE" && status !== "EXPIRED" && status !== "REJECTED";
        const confirmed = status === "COMPLETED" || status === "CONFIRMED" || status === "CANCELLED";
        const released = status === "CANCELLED" || status === "EXPIRED" || status === "REJECTED";
        const holdUntil = new Date(Date.now() + 3 * DAY);
        bookings.push({
          id, code, userId: cust.id, createdById: cust.id, simulatorId: sim.id,
          leaseType: wet ? "WET" : "DRY", programId: program?.id, personCount: persons, startAt, endAt, status, ...actual,
          priceAmount: status === "CANCELLED" && billed ? Math.round(price * 0.25) : price,
          taxPercent: TAX, taxIncluded: true, companyId: cust.companyId, billedToCompany: billed,
          submittedAt: created, createdAt: created,
          confirmedAt: confirmed ? new Date(created.getTime() + 3_600_000) : null,
          cancelledAt: status === "CANCELLED" ? new Date(created.getTime() + 2 * 3_600_000) : null,
          cancelReason: status === "CANCELLED" ? "Perubahan jadwal peserta" : status === "REJECTED" ? "Dokumen tidak lengkap" : null,
          holdExpiresAt: status === "WAIT_PAYMENT" || status === "PENDING_REVIEW" ? holdUntil : null,
        });

        // wet memakai kursi sejumlah peserta; dry menyewa seluruh perangkat
        const used = wet ? persons : seatCount;
        for (let seat = 1; seat <= used; seat++)
          reservations.push({
            simulatorId: sim.id, unitId: sim.unitId, mode: sim.deviceType, seat, startAt, endAt, bookingId: id, createdAt: created,
            releasedAt: released ? new Date(created.getTime() + 2 * 3_600_000) : null,
            releaseReason: released ? (status as "CANCELLED" | "EXPIRED" | "REJECTED") : null,
          });

        if (!billed && status !== "PENDING_REVIEW" && status !== "REJECTED") {
          const method = pick(["TRANSFER", "TRANSFER", "DOKU", "QRIS"] as const);
          const payId = randomUUID();
          const paidAt = confirmed ? new Date(Math.min(created.getTime() + int(1, 30) * 3_600_000, Date.now() - 60_000)) : null;
          const refunded = status === "CANCELLED";
          payments.push({
            id: payId, bookingId: id, amount: price, method,
            status: refunded ? "REFUNDED" : confirmed ? "PAID" : status === "EXPIRED" ? "EXPIRED" : status === "PAYMENT_VALIDATION" ? "PENDING_VALIDATION" : "UNPAID",
            invoiceNumber: `DMY-INV-${randomBytes(5).toString("hex").toUpperCase()}`,
            expiresAt: status === "WAIT_PAYMENT" || status === "PAYMENT_VALIDATION" ? holdUntil : new Date(created.getTime() + 2 * DAY),
            paidAt, validatedAt: paidAt, validatedById: confirmed && method !== "DOKU" ? finance.id : null, createdAt: created,
          });
          if (refunded)
            refunds.push({
              paymentId: payId, amount: Math.round(price * 0.75), policyPercent: 75, status: "PAID", reason: "Pembatalan sesuai kebijakan",
              processedById: finance.id, processedAt: new Date(Math.min(created.getTime() + 4 * DAY, Date.now() - 60_000)), createdAt: new Date(created.getTime() + 2 * 3_600_000),
            });
        }

        if (program && (status === "COMPLETED" || status === "CONFIRMED")) {
          const free = instructors.filter((i) => !busy.has(i.id));
          if (!free.length) continue;
          const ins = pick(free);
          busy.add(ins.id);
          blocks.push({ instructorId: ins.id, kind: "ASSIGNMENT", startAt, endAt, bookingId: id, acceptedAt: new Date(created.getTime() + 3_600_000), createdAt: created });
          if (status !== "COMPLETED") continue;
          const entryId = randomUUID();
          const pass = chance(0.94);
          logbooks.push({ id: entryId, bookingId: id, instructorId: ins.id, notes: pass ? "Sesi berjalan baik, prosedur dikuasai." : "Perlu pengulangan pada manajemen beban kerja.", result: pass ? "Satisfactory" : "Unsatisfactory", createdAt: endAt });
          for (const competency of COMPETENCIES) grades.push({ logbookEntryId: entryId, competency, score: pass ? int(3, 5) : int(2, 4) });
          if (pass && chance(0.7))
            certificates.push({
              bookingId: id, qrValue: randomBytes(12).toString("base64url"), issuedAt: endAt,
              data: { participant: cust.fullName, program: program.name, aircraft: sim.category === "BOEING" ? "Boeing" : "Airbus", device: sim.deviceType, date: key, result: "Satisfactory", instructor: ins.fullName },
            });
        }
      }
    }
  }

  // Pemakaian tamu/maskapai (dicatat 142): sore hari 16:30–18:30 di luar sesi wet, ±2–3 per bulan per unit.
  const GUESTS = [["Garuda Indonesia (Dummy)", "Evaluasi simulator oleh tim training"], ["Lion Air (Dummy)", "Kunjungan kerja"], ["DKPPU (Dummy)", "Inspeksi / audit perangkat"], ["Citilink (Dummy)", "Familiarisasi instruktur"], ["Kunjungan sekolah (Dummy)", "Pengenalan simulator untuk siswa"]] as const;
  for (let t = start; t <= today.getTime() + 28 * DAY; t += DAY) {
    const key = wibKey(new Date(t));
    if (new Date(`${key}T00:00:00Z`).getUTCDay() === 0) continue;
    for (const modes of units) {
      if (!chance(0.11)) continue;
      const s = at(key, "16:30");
      const e = at(key, pick(["17:30", "18:00", "18:30"] as const));
      if (blocked(modes[0].unitId, s, e)) continue;
      const [guestName, purpose] = pick(GUESTS);
      const id = randomUUID();
      const sim = modes.find((x) => x.deviceType === "FFS") ?? modes[0];
      const pastGuest = e.getTime() < Date.now();
      guestUses.push({
        id, unitId: sim.unitId, simulatorId: sim.id, guestName, purpose, note: DUMMY, startAt: s, endAt: e, createdById: ops142.id, createdAt: new Date(s.getTime() - int(0, 5) * DAY),
        ...(pastGuest && chance(0.5) ? { actualStartAt: new Date(s.getTime() + int(0, 15) * 60_000), actualEndAt: new Date(e.getTime() + int(-15, 20) * 60_000) } : {}),
      });
      for (let seat = 1; seat <= sim.unit.seatCount; seat++) reservations.push({ simulatorId: sim.id, unitId: sim.unitId, mode: null, seat, startAt: s, endAt: e, kind: "GUEST_USE", guestUseId: id, note: `${DUMMY} Tamu` });
    }
  }

  // Invoice bulanan perusahaan (mode INVOICE): satu per perusahaan per bulan yang sudah lewat.
  const invoices: Prisma.CompanyInvoiceCreateManyInput[] = [];
  const groups = new Map<string, Prisma.BookingCreateManyInput[]>();
  const thisMonth = todayKey.slice(0, 7);
  for (const b of bookings) {
    const month = wibKey(b.startAt as Date).slice(0, 7);
    if (!b.billedToCompany || month >= thisMonth || (b.status !== "COMPLETED" && b.status !== "CANCELLED")) continue;
    const k = `${b.companyId}|${month}`;
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  let seq = 0;
  for (const [k, list] of groups) {
    const [companyId, month] = k.split("|");
    const [y, m] = month.split("-").map(Number);
    const periodEnd = new Date(Date.UTC(y, m, 0));
    const issuedAt = new Date(periodEnd.getTime() + DAY);
    const dueAt = new Date(issuedAt.getTime() + 30 * DAY);
    const total = list.reduce((s, b) => s + (b.priceAmount ?? 0), 0);
    const dpp = Math.round((total * 100) / (100 + TAX));
    const age = (Date.now() - dueAt.getTime()) / DAY; // >0 = sudah lewat jatuh tempo
    const paid = age > 15 || (age > -20 && chance(0.5));
    const id = randomUUID();
    invoices.push({
      id, number: `DMY-CINV-${month.replace("-", "")}-${String(++seq).padStart(3, "0")}`, companyId,
      periodStart: new Date(Date.UTC(y, m - 1, 1)), periodEnd, issuedAt, dueAt, dpp, taxAmount: total - dpp, total,
      status: paid ? "PAID" : "ISSUED", method: paid ? "TRANSFER" : null,
      paidAt: paid ? new Date(Math.min(issuedAt.getTime() + int(10, 35) * DAY, Date.now() - 60_000)) : null,
      validatedById: paid ? finance.id : null, createdAt: issuedAt,
    });
    for (const b of list) b.companyInvoiceId = id;
  }

  const count = (s: string) => bookings.filter((b) => b.status === s).length;
  console.log({
    user: users.length,
    perusahaan: companies.length,
    booking: bookings.length,
    status: Object.fromEntries(["COMPLETED", "CONFIRMED", "WAIT_PAYMENT", "PAYMENT_VALIDATION", "PENDING_REVIEW", "CANCELLED", "EXPIRED", "REJECTED"].map((s) => [s, count(s)])),
    pembayaran: payments.length,
    refund: refunds.length,
    invoicePerusahaan: invoices.length,
    logbook: logbooks.length,
    sertifikat: certificates.length,
    slotDibuka: openings.length,
    pemakaianTamu: guestUses.length,
    nilaiLayananRp: bookings.filter((b) => b.status === "COMPLETED" || b.status === "CONFIRMED").reduce((s, b) => s + (b.priceAmount ?? 0), 0).toLocaleString("id-ID"),
  });
  if (mode !== "--apply") return console.log("Pratinjau saja. Tambahkan --apply untuk menulis ke database.");

  // Slot yang sudah dibuka petugas 142 sungguhan tidak boleh ditumpuk (constraint ScheduleOpening_no_overlap).
  const realOpen = await db.scheduleOpening.findMany({ where: { closedAt: null }, select: { unitId: true, startAt: true, endAt: true } });
  const openData = openings.filter((o) => !realOpen.some((r) => r.unitId === o.unitId && r.startAt < (o.endAt as Date) && r.endAt > (o.startAt as Date)));

  function chunks<T>(a: T[], size = 500): T[][] {
    return Array.from({ length: Math.ceil(a.length / size) }, (_, i) => a.slice(i * size, (i + 1) * size));
  }
  await db.$transaction(
    async (tx) => {
      await tx.company.createMany({ data: companies });
      await tx.user.createMany({ data: users });
      await tx.profile.createMany({ data: profiles });
      await tx.companyInvoice.createMany({ data: invoices });
      for (const c of chunks(openData, 1000)) await tx.scheduleOpening.createMany({ data: c });
      for (const c of chunks(guestUses)) await tx.guestUse.createMany({ data: c });
      for (const c of chunks(bookings)) await tx.booking.createMany({ data: c });
      for (const c of chunks(reservations)) await tx.reservation.createMany({ data: c });
      for (const c of chunks(payments)) await tx.payment.createMany({ data: c });
      if (refunds.length) await tx.refund.createMany({ data: refunds });
      for (const c of chunks(blocks)) await tx.instructorBlock.createMany({ data: c });
      for (const c of chunks(logbooks)) await tx.logbookEntry.createMany({ data: c });
      for (const c of chunks(grades, 2000)) await tx.competencyGrade.createMany({ data: c });
      for (const c of chunks(certificates)) await tx.certificate.createMany({ data: c });
    },
    { timeout: 180_000, maxWait: 20_000 },
  );
  console.log("Data dummy berhasil ditulis.");
}

main()
  .then(() => db.$disconnect())
  .catch(async (e) => {
    console.error(e.message ?? e);
    await db.$disconnect();
    process.exit(1);
  });
