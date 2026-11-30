/**
 * Jalur perusahaan: booking perusahaan terverifikasi (mode invoice) langsung terkonfirmasi tanpa bayar
 * di depan, tunggakan/batas kredit memaksa bayar di depan, invoice gabungan menghitung & mengikat sesi.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { prisma } from "@/lib/prisma";
import { createBooking } from "@/lib/bookings";
import { billingDecision, companyExposure } from "@/lib/company";
import { createCompanyInvoice, voidCompanyInvoice } from "@/lib/company-invoices";
import { DEFAULT_TRAINEE_RULES, requiredDocsFor } from "@/lib/doc-settings";
import { checkDocs } from "@/lib/documents";
import { addDaysKey, todayWib, wibToDate } from "@/lib/time";
import type { CurrentUser } from "@/lib/auth";
import type { DocumentType } from "@/generated/prisma/enums";

const d = describe.skipIf(!process.env.TEST_DATABASE_URL);
const DATE = addDaysKey(todayWib(), 7);
let sim = "";
let companyId = "";
let pilotId = "";
let admin: CurrentUser;

const file = { storageKey: "k", fileName: "f.pdf", mimeType: "application/pdf", sizeBytes: 1, sha256: "x" };

async function mkPilot(username: string, cId: string | null, docs: DocumentType[]) {
  return (
    await prisma.user.create({
      data: {
        username,
        email: `${username}@test.local`,
        passwordHash: "x",
        companyId: cId,
        companyRole: cId ? "MEMBER" : null,
        profile: { create: { fullName: username, status: "APPROVED", documents: { create: docs.map((type) => ({ type, status: "APPROVED", ...file })) } } },
      },
    })
  ).id;
}

const dry = (userId: string, from: string, to: string) => ({ userId, simulatorId: sim, leaseType: "DRY" as const, programId: null, personCount: 1, startAt: wibToDate(DATE, from), endAt: wibToDate(DATE, to) });

d("tagihan perusahaan", () => {
  beforeEach(async () => {
    await prisma.$executeRawUnsafe(`TRUNCATE "CompanyInvoice","CompanyDocument","Reservation","Payment","Booking","Document","Profile","Simulator","SimulatorUnit","Notification","AuditLog","AppSetting","User","Company" RESTART IDENTITY CASCADE`);
    sim = (await prisma.simulator.create({ data: { code: "B737-FFS", name: "B737 FFS", category: "BOEING", deviceType: "FFS", unit: { connectOrCreate: { where: { code: "BOEING-1" }, create: { code: "BOEING-1", name: "Unit BOEING", category: "BOEING" } } }, dryRatePerHour: 1_000_000 } })).id;
    companyId = (await prisma.company.create({ data: { name: "Nusantara Air", kind: "AIRLINE", status: "APPROVED", billingMode: "INVOICE", billingCycle: "MONTHLY", paymentTermDays: 30 } })).id;
    pilotId = await mkPilot("pilot", companyId, ["ID", "NOMINATION_LETTER", "EMPLOYEE_ID"]);
    const a = await prisma.user.create({ data: { username: "adm", email: "adm@test.local", passwordHash: "x", role: "ADMIN" } });
    admin = { id: a.id, role: "ADMIN", username: "adm", email: "adm@test.local" } as unknown as CurrentUser;
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it("perusahaan terverifikasi mode invoice → CONFIRMED tanpa tagihan bayar di depan", async () => {
    const b = await createBooking(admin, dry(pilotId, "08:00", "10:00"));
    expect(b.status).toBe("CONFIRMED");
    expect(b.billedToCompany).toBe(true);
    expect(await prisma.payment.count({ where: { bookingId: b.id } })).toBe(0);
    expect((await companyExposure(companyId)).unbilled).toBe(b.priceAmount);
  });

  it("belum terverifikasi / invoice lewat jatuh tempo / batas kredit → bayar di depan", async () => {
    await prisma.company.update({ where: { id: companyId }, data: { status: "PENDING" } });
    expect((await billingDecision(companyId, 1)).billed).toBe(false);
    const b = await createBooking(admin, dry(pilotId, "08:00", "10:00"));
    expect(b.status).toBe("WAIT_PAYMENT");
    expect(await prisma.payment.count({ where: { bookingId: b.id } })).toBe(1);

    await prisma.company.update({ where: { id: companyId }, data: { status: "APPROVED" } });
    await prisma.companyInvoice.create({ data: { number: "INV-OLD", companyId, dueAt: new Date(Date.now() - 86_400_000), dpp: 1, taxAmount: 0, total: 1 } });
    expect(await billingDecision(companyId, 1)).toMatchObject({ billed: false, reason: expect.stringContaining("jatuh tempo") });

    await prisma.companyInvoice.deleteMany();
    await prisma.company.update({ where: { id: companyId }, data: { creditLimit: 1_500_000 } });
    expect((await billingDecision(companyId, 1_000_000)).billed).toBe(true);
    expect(await billingDecision(companyId, 2_000_000)).toMatchObject({ billed: false, reason: expect.stringContaining("batas kredit") });
  });

  it("invoice gabungan menjumlah sesi, mengikatnya, dan batal melepasnya kembali", async () => {
    const b1 = await createBooking(admin, dry(pilotId, "08:00", "10:00"));
    const b2 = await createBooking(admin, dry(pilotId, "13:00", "14:00"));
    const cutoff = wibToDate(addDaysKey(DATE, 1), "00:00");
    const inv = await createCompanyInvoice(admin, companyId, { cutoff });
    expect(inv).not.toBeNull();
    expect(inv!.total).toBe((b1.priceAmount ?? 0) + (b2.priceAmount ?? 0));
    expect(inv!.dpp + inv!.taxAmount).toBe(inv!.total);
    expect(await prisma.booking.count({ where: { companyInvoiceId: inv!.id } })).toBe(2);
    expect(await createCompanyInvoice(admin, companyId, { cutoff })).toBeNull();

    await voidCompanyInvoice(admin, inv!.id, "salah periode");
    expect(await prisma.booking.count({ where: { companyInvoiceId: null, billedToCompany: true } })).toBe(2);
    expect((await prisma.companyInvoice.findUniqueOrThrow({ where: { id: inv!.id } })).status).toBe("VOID");
  });
});

describe("aturan dokumen peserta", () => {
  it("peserta perusahaan butuh surat penugasan & ID karyawan; perorangan tidak", () => {
    expect(requiredDocsFor(DEFAULT_TRAINEE_RULES, "DRY", true)).toEqual(expect.arrayContaining(["ID", "NOMINATION_LETTER", "EMPLOYEE_ID"]));
    expect(requiredDocsFor(DEFAULT_TRAINEE_RULES, "DRY", false)).toEqual(["ID"]);
    expect(requiredDocsFor(DEFAULT_TRAINEE_RULES, "WET", false)).toEqual(expect.arrayContaining(["ID", "LICENSE", "MEDICAL"]));
    expect(requiredDocsFor(DEFAULT_TRAINEE_RULES, "WET", true)).toEqual(expect.arrayContaining(["LOGBOOK", "ELP"]));
  });

  it("paspor memenuhi syarat KTP/paspor", () => {
    const r = checkDocs([{ type: "PASSPORT", status: "APPROVED", expiresAt: null, supersededAt: null }], ["ID"], new Date());
    expect(r.blocking).toEqual([]);
  });
});
