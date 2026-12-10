import "server-only";
import { randomBytes } from "node:crypto";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { prisma } from "./prisma";
import { env } from "./env";
import { audit } from "./audit";
import { notify, notifyRole } from "./notify";
import { layoutEmail, sendMail } from "./mailer";
import type { CurrentUser } from "./auth";
import { storeUpload } from "./upload";
import { companyManagers, assertCompanyManager } from "./company";
import { taxSplit } from "./reports";
import { addDaysKey, fmtIdr, fmtRange, fmtShortDate, todayWib, wibDateKey, wibToDate } from "./time";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Invoice perusahaan (tagih belakangan). Sesi yang ditagihkan (Booking.billedToCompany) dikumpulkan
 * per perusahaan, lalu diterbitkan sebagai satu invoice dengan jatuh tempo = terbit + termin.
 */
export class InvoiceError extends Error {}

export const INVOICE_STATUS_LABEL = { ISSUED: "Belum dibayar", PENDING_VALIDATION: "Menunggu validasi", PAID: "Lunas", VOID: "Dibatalkan" } as const;
export const isOverdue = (inv: { status: string; dueAt: Date }, now = new Date()) => (inv.status === "ISSUED" || inv.status === "PENDING_VALIDATION") && inv.dueAt < now;

/** Sesi siap ditagih: terkonfirmasi/selesai yang jadwalnya sebelum cutoff, atau biaya pembatalan. */
export function unbilledWhere(companyId: string | undefined, cutoff: Date): Prisma.BookingWhereInput {
  return {
    ...(companyId ? { companyId } : {}),
    billedToCompany: true,
    companyInvoiceId: null,
    OR: [{ status: { in: ["CONFIRMED", "COMPLETED"] }, startAt: { lt: cutoff } }, { status: "CANCELLED", priceAmount: { gt: 0 } }],
  };
}

function newNumber() {
  return `INV-C-${todayWib().slice(0, 7).replace("-", "")}-${randomBytes(3).toString("hex").toUpperCase()}`;
}

/**
 * Terbitkan invoice untuk satu perusahaan.
 * - cutoff: sesi dengan jadwal sebelum tanggal ini (WIB, eksklusif) ikut ditagih.
 * - bookingIds: tagih booking tertentu saja (siklus per booking).
 */
export async function createCompanyInvoice(actor: CurrentUser | null, companyId: string, opts: { cutoff?: Date; bookingIds?: string[]; periodStart?: Date; periodEnd?: Date; note?: string } = {}) {
  const c = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  const where: Prisma.BookingWhereInput = opts.bookingIds
    ? { id: { in: opts.bookingIds }, companyId, billedToCompany: true, companyInvoiceId: null, status: { in: ["CONFIRMED", "COMPLETED", "CANCELLED"] } }
    : unbilledWhere(companyId, opts.cutoff ?? new Date());
  const inv = await prisma.$transaction(async (tx) => {
    const items = await tx.booking.findMany({ where, select: { id: true, priceAmount: true, taxPercent: true, taxIncluded: true, startAt: true } });
    if (!items.length) return null;
    const sums = items.reduce((a, b) => { const t = taxSplit(b.priceAmount ?? 0, b.taxPercent, b.taxIncluded); a.dpp += t.dpp; a.ppn += t.ppn; a.total += b.priceAmount ?? 0; return a; }, { dpp: 0, ppn: 0, total: 0 });
    const issuedAt = new Date();
    const created = await tx.companyInvoice.create({
      data: {
        number: newNumber(),
        companyId,
        periodStart: opts.periodStart ?? new Date(Math.min(...items.map((i) => i.startAt.getTime()))),
        periodEnd: opts.periodEnd ?? new Date(Math.max(...items.map((i) => i.startAt.getTime()))),
        issuedAt,
        dueAt: wibToDate(addDaysKey(wibDateKey(issuedAt), c.paymentTermDays), "23:59"),
        dpp: sums.dpp,
        taxAmount: sums.ppn,
        total: sums.total,
        note: opts.note,
        createdById: actor?.id ?? null,
      },
    });
    const n = await tx.booking.updateMany({ where: { id: { in: items.map((i) => i.id) }, companyInvoiceId: null }, data: { companyInvoiceId: created.id } });
    if (n.count !== items.length) throw new InvoiceError("Sebagian sesi sudah masuk invoice lain, coba lagi");
    return created;
  });
  if (!inv) return null;
  await audit({ actor, action: "COMPANY_INVOICE_ISSUED", targetType: "CompanyInvoice", targetId: inv.id, metadata: { number: inv.number, company: c.name, total: inv.total, dueAt: inv.dueAt.toISOString() } });
  const body = `Invoice ${inv.number} sebesar ${fmtIdr(inv.total)} jatuh tempo ${fmtShortDate(inv.dueAt)}.`;
  for (const m of await companyManagers(companyId)) await notify({ userId: m.id, kind: "invoice", link: `/user/company/invoices/${inv.id}`, title: `Invoice baru ${inv.number}`, body });
  if (c.billingEmail) {
    const mail = layoutEmail({ title: `Invoice ${inv.number}`, lines: [`Kepada ${c.name},`, body, "Silakan unduh invoice dan unggah bukti transfer melalui menu Perusahaan → Invoice."], cta: { label: "Lihat invoice", url: `${env.appUrl}/user/company/invoices/${inv.id}` } });
    await sendMail({ to: c.billingEmail, subject: `Invoice ${inv.number} — SAFE AI Flight Training & Assessment System PPI Curug`, ...mail }).catch((e) => console.error("[invoice-mail]", e));
  }
  return inv;
}

/**
 * Sesi yang sudah masuk invoice perusahaan lalu dibatalkan: nilai baris invoice harus mengikuti
 * biaya pembatalan sesuai kebijakan (mis. >= 7 hari = 0%), bukan harga penuh.
 * - Invoice belum lunas: baris diganti biaya batal (0 = baris dikeluarkan), total invoice dihitung ulang;
 *   bila tidak ada sesi tersisa, invoice otomatis dibatalkan (VOID).
 * - Invoice sudah lunas: nilai tidak diubah (sudah dibayar); selisihnya dicatat sebagai kredit/refund
 *   yang harus diproses finance.
 */
export async function adjustInvoiceForCancellation(actor: CurrentUser | null, bookingId: string, fee: number) {
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId }, include: { companyInvoice: true } });
  const inv = b.companyInvoice;
  if (!inv) return { kind: "NONE" as const };
  const original = b.priceAmount ?? 0;
  if (inv.status === "PAID" || inv.status === "VOID") {
    const credit = inv.status === "PAID" ? Math.max(0, original - fee) : 0;
    await audit({ actor, action: "COMPANY_INVOICE_CANCEL_CREDIT", targetType: "CompanyInvoice", targetId: inv.id, metadata: { booking: b.code, hargaAwal: original, biayaBatal: fee, kredit: credit, statusInvoice: inv.status } });
    return { kind: "UNCHANGED" as const, status: inv.status, credit };
  }
  const result = await prisma.$transaction(async (tx) => {
    await tx.booking.update({ where: { id: b.id }, data: { priceAmount: fee, ...(fee === 0 ? { companyInvoiceId: null } : {}) } });
    const items = await tx.booking.findMany({ where: { companyInvoiceId: inv.id }, select: { priceAmount: true, taxPercent: true, taxIncluded: true } });
    if (!items.length) {
      await tx.companyInvoice.update({ where: { id: inv.id }, data: { status: "VOID", dpp: 0, taxAmount: 0, total: 0, note: `Otomatis dibatalkan: semua sesi dibatalkan tanpa biaya (${b.code}).` } });
      return { voided: true, total: 0 };
    }
    const sums = items.reduce((a, x) => { const t = taxSplit(x.priceAmount ?? 0, x.taxPercent, x.taxIncluded); a.dpp += t.dpp; a.ppn += t.ppn; a.total += x.priceAmount ?? 0; return a; }, { dpp: 0, ppn: 0, total: 0 });
    await tx.companyInvoice.update({ where: { id: inv.id }, data: { dpp: sums.dpp, taxAmount: sums.ppn, total: sums.total } });
    return { voided: false, total: sums.total };
  });
  await audit({ actor, action: result.voided ? "COMPANY_INVOICE_VOIDED" : "COMPANY_INVOICE_ADJUSTED", targetType: "CompanyInvoice", targetId: inv.id, metadata: { booking: b.code, hargaAwal: original, biayaBatal: fee, totalLama: inv.total, totalBaru: result.total } });
  return { kind: result.voided ? ("VOIDED" as const) : ("ADJUSTED" as const), number: inv.number, oldTotal: inv.total, newTotal: result.total, status: inv.status };
}

export async function voidCompanyInvoice(actor: CurrentUser, id: string, reason: string) {
  if (!reason.trim()) throw new InvoiceError("Tuliskan alasan pembatalan invoice");
  await prisma.$transaction(async (tx) => {
    const n = await tx.companyInvoice.updateMany({ where: { id, status: { in: ["ISSUED", "PENDING_VALIDATION"] } }, data: { status: "VOID", note: reason.trim() } });
    if (!n.count) throw new InvoiceError("Hanya invoice yang belum lunas yang bisa dibatalkan");
    await tx.booking.updateMany({ where: { companyInvoiceId: id }, data: { companyInvoiceId: null } });
  });
  await audit({ actor, action: "COMPANY_INVOICE_VOIDED", targetType: "CompanyInvoice", targetId: id, message: reason });
}

export async function submitInvoiceProof(actor: CurrentUser, id: string, file: File, method: "TRANSFER" | "QRIS") {
  const inv = await prisma.companyInvoice.findUniqueOrThrow({ where: { id } });
  await assertCompanyManager(actor, inv.companyId);
  if (inv.status !== "ISSUED") throw new InvoiceError("Invoice ini tidak menunggu pembayaran");
  const stored = await storeUpload(file, `company/${inv.companyId}/invoice-proof`);
  const n = await prisma.companyInvoice.updateMany({ where: { id, status: "ISSUED" }, data: { status: "PENDING_VALIDATION", proofKey: stored.storageKey, method, paidAt: new Date(), rejectNote: null } });
  if (!n.count) throw new InvoiceError("Status invoice sudah berubah");
  await audit({ actor, action: "COMPANY_INVOICE_PROOF_SUBMITTED", targetType: "CompanyInvoice", targetId: id });
  await notifyRole(["FINANCE"], { kind: "invoice", link: `/finance/invoices/${id}`, title: `Bukti bayar invoice ${inv.number}`, body: `${fmtIdr(inv.total)} menunggu validasi` });
}

/** Finance: validasi bukti, tolak bukti, atau tandai lunas langsung (dana sudah masuk rekening). */
export async function settleInvoice(actor: CurrentUser, id: string, action: "APPROVE" | "REJECT" | "MARK_PAID", note?: string) {
  const inv = await prisma.companyInvoice.findUniqueOrThrow({ where: { id } });
  if (action === "REJECT") {
    if (!note?.trim()) throw new InvoiceError("Tuliskan alasan penolakan bukti");
    const n = await prisma.companyInvoice.updateMany({ where: { id, status: "PENDING_VALIDATION" }, data: { status: "ISSUED", rejectNote: note.trim(), validatedById: actor.id, validatedAt: new Date(), paidAt: null } });
    if (!n.count) throw new InvoiceError("Invoice tidak menunggu validasi");
  } else {
    const from = action === "APPROVE" ? ["PENDING_VALIDATION"] : ["ISSUED", "PENDING_VALIDATION"];
    const n = await prisma.companyInvoice.updateMany({ where: { id, status: { in: from as ("ISSUED" | "PENDING_VALIDATION")[] } }, data: { status: "PAID", validatedById: actor.id, validatedAt: new Date(), paidAt: inv.paidAt ?? new Date(), method: inv.method ?? "TRANSFER" } });
    if (!n.count) throw new InvoiceError("Status invoice sudah berubah");
  }
  await audit({ actor, action: `COMPANY_INVOICE_${action}`, targetType: "CompanyInvoice", targetId: id, message: note });
  const title = action === "REJECT" ? `Bukti bayar ${inv.number} ditolak` : `Invoice ${inv.number} lunas`;
  for (const m of await companyManagers(inv.companyId)) await notify({ userId: m.id, kind: "invoice", link: `/user/company/invoices/${id}`, title, body: action === "REJECT" ? `Alasan: ${note}` : `Terima kasih, pembayaran ${fmtIdr(inv.total)} sudah kami terima.` });
}

export async function setTaxInvoiceNumber(actor: CurrentUser, id: string, number: string) {
  await prisma.companyInvoice.update({ where: { id }, data: { taxInvoiceNumber: number.trim() || null } });
  await audit({ actor, action: "COMPANY_INVOICE_TAX_NUMBER", targetType: "CompanyInvoice", targetId: id, metadata: { taxInvoiceNumber: number.trim() } });
}

/** Cron harian: invoice bulanan (sesi bulan lalu) dan sisa sesi siklus per booking. */
export async function jobCompanyInvoices(now = new Date()) {
  const monthStartKey = `${todayWib().slice(0, 7)}-01`;
  const cutoff = wibToDate(monthStartKey, "00:00");
  const companies = await prisma.company.findMany({ where: { billingMode: "INVOICE", status: "APPROVED" } });
  const issued: string[] = [];
  for (const c of companies) {
    const inv =
      c.billingCycle === "MONTHLY"
        ? await createCompanyInvoice(null, c.id, { cutoff, periodEnd: new Date(cutoff.getTime() - 86_400_000) })
        : await createCompanyInvoice(null, c.id, { cutoff: now });
    if (inv) issued.push(inv.number);
  }
  return { issued };
}

/** Cron harian: pengingat H-7, H-1, dan lewat jatuh tempo (sekali per invoice per tahap). */
export async function jobInvoiceReminders(once: (key: string, fn: () => Promise<void>) => Promise<unknown>, now = new Date()) {
  const open = await prisma.companyInvoice.findMany({ where: { status: "ISSUED" }, include: { company: true } });
  let sent = 0;
  for (const inv of open) {
    const days = Math.ceil((inv.dueAt.getTime() - now.getTime()) / 86_400_000);
    const stage = days < 0 ? "overdue" : days <= 1 ? "h1" : days <= 7 ? "h7" : null;
    if (!stage) continue;
    await once(`invoice:${inv.id}:${stage}`, async () => {
      sent++;
      const title = stage === "overdue" ? `Invoice ${inv.number} lewat jatuh tempo` : `Invoice ${inv.number} jatuh tempo ${fmtShortDate(inv.dueAt)}`;
      for (const m of await companyManagers(inv.companyId)) await notify({ userId: m.id, kind: "invoice", link: `/user/company/invoices/${inv.id}`, title, body: `${fmtIdr(inv.total)}. ${stage === "overdue" ? "Booking baru perusahaan harus dibayar di depan sampai invoice ini lunas." : "Mohon diselesaikan sebelum jatuh tempo."}` });
      if (stage === "overdue") await notifyRole(["FINANCE"], { kind: "invoice", link: `/finance/invoices/${inv.id}`, title, body: `${inv.company.name} · ${fmtIdr(inv.total)}` });
    });
  }
  return { checked: open.length, sent };
}

/** PDF invoice/kuitansi perusahaan dengan rincian sesi. */
export async function renderCompanyInvoicePdf(id: string) {
  const inv = await prisma.companyInvoice.findUniqueOrThrow({
    where: { id },
    include: { company: true, bookings: { include: { simulator: true, program: true, user: { include: { profile: true } } }, orderBy: { startAt: "asc" } } },
  });
  const paid = inv.status === "PAID";
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let page = pdf.addPage([595, 842]);
  let y = 790;
  const text = (t: string, x: number, size = 10, f = font, color = rgb(0.1, 0.1, 0.1)) => page.drawText(t, { x, y, size, font: f, color });
  const right = (t: string, xr: number, size = 10, f = font) => page.drawText(t, { x: xr - f.widthOfTextAtSize(t, size), y, size, font: f });
  const clip = (t: string, w: number, size: number) => { let s = t; while (s.length > 3 && font.widthOfTextAtSize(s, size) > w) s = s.slice(0, -2); return s === t ? t : `${s}…`; };

  text("SAFE AI FLIGHT TRAINING & ASSESSMENT SYSTEM", 50, 14, bold, rgb(0.11, 0.3, 0.85));
  right(paid ? "KUITANSI" : "INVOICE", 545, 18, bold);
  y -= 16;
  text("Politeknik Penerbangan Indonesia Curug, Tangerang, Banten", 50, 9);
  y -= 30;
  const meta: [string, string][] = [["Nomor", inv.number], ["Tanggal", fmtShortDate(inv.issuedAt)], ["Periode", `${fmtShortDate(inv.periodStart)} – ${fmtShortDate(inv.periodEnd)}`], [paid ? "Dibayar" : "Jatuh tempo", fmtShortDate(paid ? inv.paidAt : inv.dueAt)]];
  if (inv.taxInvoiceNumber) meta.push(["No. faktur pajak", inv.taxInvoiceNumber]);
  for (const [k, v] of meta) { text(k, 350, 9); text(v, 440, 9, bold); y -= 14; }
  y = 690;
  text("Ditagihkan kepada", 50, 9, bold);
  y -= 14;
  for (const l of [inv.company.name, inv.company.address, inv.company.npwp ? `NPWP ${inv.company.npwp}` : null, inv.company.picName ? `u.p. ${inv.company.picName}${inv.company.picTitle ? `, ${inv.company.picTitle}` : ""}` : null].filter(Boolean) as string[]) { text(clip(l, 280, 9), 50, 9); y -= 13; }

  y = 600;
  const header = () => {
    page.drawRectangle({ x: 50, y: y - 6, width: 495, height: 20, color: rgb(0.93, 0.95, 1) });
    text("Tanggal", 56, 9, bold); text("Layanan", 130, 9, bold); text("Peserta", 330, 9, bold); right("Jumlah", 539, 9, bold);
    y -= 22;
  };
  header();
  for (const b of inv.bookings) {
    if (y < 120) { page = pdf.addPage([595, 842]); y = 790; header(); }
    const svc = b.status === "CANCELLED" ? `Biaya pembatalan ${b.code}` : b.leaseType === "WET" ? `${b.program?.name} · ${b.simulator.name}` : `Dry lease · ${b.simulator.name}`;
    text(fmtShortDate(b.startAt), 56, 9);
    text(clip(svc, 190, 9), 130, 9);
    text(clip(b.pilotName ?? b.user.profile?.fullName ?? "-", 140, 9), 330, 9);
    right(fmtIdr(b.priceAmount ?? 0), 539, 9);
    y -= 12;
    text(`${b.code} · ${fmtRange(b.startAt, b.endAt)}${b.personCount > 1 ? ` · ${b.personCount} orang` : ""}`, 130, 7, font, rgb(0.45, 0.45, 0.45));
    y -= 14;
  }
  page.drawLine({ start: { x: 300, y: y + 6 }, end: { x: 545, y: y + 6 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
  y -= 10;
  for (const [k, v, strong] of [["DPP", fmtIdr(inv.dpp)], ["PPN", fmtIdr(inv.taxAmount)], ["Total tagihan", fmtIdr(inv.total), true]] as [string, string, boolean?][]) {
    text(k, 330, 10, strong ? bold : font); right(v, 539, 10, strong ? bold : font); y -= 16;
  }
  y -= 16;
  text(paid ? `LUNAS — ${inv.method ?? "TRANSFER"} ${fmtShortDate(inv.paidAt)}` : inv.status === "VOID" ? "DIBATALKAN" : `Mohon dibayar paling lambat ${fmtShortDate(inv.dueAt)} dengan mencantumkan nomor invoice.`, 50, 10, bold, paid ? rgb(0.05, 0.5, 0.25) : rgb(0.8, 0.4, 0));
  page.drawText("Dokumen ini dibuat otomatis oleh sistem dan sah tanpa tanda tangan.", { x: 50, y: 60, size: 8, font, color: rgb(0.5, 0.5, 0.5) });
  return { bytes: await pdf.save(), fileName: `${paid ? "kuitansi" : "invoice"}-${inv.number}.pdf`, companyId: inv.companyId };
}
