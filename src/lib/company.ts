import "server-only";
import { prisma } from "./prisma";
import { audit, changes } from "./audit";
import { notify, notifyRole } from "./notify";
import type { CurrentUser } from "./auth";
import { storeUpload } from "./upload";
import { companyDocsFor, getCompanyDocTypes, type CompanyDocType } from "./doc-settings";
import { fmtIdr } from "./time";

/**
 * Jalur perusahaan: data & dokumen legal perusahaan → verifikasi admin → syarat bayar
 * (bayar di depan atau ditagih belakangan lewat invoice perusahaan dengan termin & batas kredit).
 */
export class CompanyError extends Error {}

export const COMPANY_STATUS_LABEL = { DRAFT: "Belum diajukan", PENDING: "Menunggu verifikasi", APPROVED: "Terverifikasi", REJECTED: "Perlu perbaikan" } as const;

export async function companyManagers(companyId: string) {
  return prisma.user.findMany({ where: { companyId, companyRole: "MANAGER", isActive: true }, select: { id: true, email: true } });
}

/** Manajer perusahaan itu sendiri, atau admin. */
export async function assertCompanyManager(actor: CurrentUser, companyId: string) {
  if (actor.role === "ADMIN") return;
  const u = await prisma.user.findUnique({ where: { id: actor.id }, select: { companyId: true, companyRole: true } });
  if (u?.companyId !== companyId || u.companyRole !== "MANAGER") throw new CompanyError("Hanya manajer/PIC perusahaan yang bisa melakukan ini");
}

type DocLite = { type: string; status: string; expiresAt: Date | null; supersededAt: Date | null; id: string; reviewNote?: string | null };

/** Status tiap jenis dokumen perusahaan yang berlaku untuk jenis perusahaan ini. */
export function companyDocChecklist(types: CompanyDocType[], kind: "AIRLINE" | "ATO" | "OTHER", docs: DocLite[], today = new Date()) {
  return companyDocsFor(types, kind).map((t) => {
    const cur = docs.find((d) => d.type === t.key && !d.supersededAt);
    const expired = Boolean(cur?.expiresAt && cur.expiresAt < today);
    const state: "MISSING" | "EXPIRED" | "PENDING" | "APPROVED" | "REJECTED" = !cur ? "MISSING" : expired ? "EXPIRED" : (cur.status as "PENDING" | "APPROVED" | "REJECTED");
    return { ...t, doc: cur ?? null, state };
  });
}

export async function updateCompanyProfile(actor: CurrentUser, companyId: string, data: { name?: string; kind?: "AIRLINE" | "ATO" | "OTHER"; npwp?: string | null; address?: string | null; billingEmail?: string | null; picName?: string | null; picTitle?: string | null; picPhone?: string | null }) {
  await assertCompanyManager(actor, companyId);
  const before = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  // Setelah terverifikasi, identitas legal (nama/jenis/NPWP) hanya bisa diubah admin.
  if (actor.role !== "ADMIN" && before.status === "APPROVED") {
    delete data.name;
    delete data.kind;
    delete data.npwp;
  }
  await prisma.company.update({ where: { id: companyId }, data });
  await audit({ actor, action: "COMPANY_PROFILE_UPDATED", targetType: "Company", targetId: companyId, metadata: changes(before, data) });
}

export async function uploadCompanyDocument(actor: CurrentUser, companyId: string, input: { type: string; file: File; documentNumber?: string; expiresAt?: Date | null }) {
  await assertCompanyManager(actor, companyId);
  const types = await getCompanyDocTypes();
  const t = types.find((x) => x.key === input.type);
  if (!t) throw new CompanyError("Jenis dokumen tidak dikenal");
  if (t.expiry && !input.expiresAt) throw new CompanyError("Tanggal berlaku sampai wajib diisi untuk dokumen ini");
  if (input.expiresAt && input.expiresAt < new Date()) throw new CompanyError("Dokumen sudah kedaluwarsa");
  const stored = await storeUpload(input.file, `company/${companyId}`);
  const doc = await prisma.$transaction(async (tx) => {
    await tx.companyDocument.updateMany({ where: { companyId, type: t.key, supersededAt: null }, data: { supersededAt: new Date() } });
    return tx.companyDocument.create({ data: { companyId, type: t.key, documentNumber: input.documentNumber || null, expiresAt: input.expiresAt ?? null, uploadedById: actor.id, ...stored } });
  });
  await audit({ actor, action: "COMPANY_DOCUMENT_UPLOADED", targetType: "Company", targetId: companyId, metadata: { type: t.key, docId: doc.id } });
  const c = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  if (c.status === "APPROVED") await notifyRole(["ADMIN"], { kind: "company", link: `/admin/companies/${companyId}`, title: `Dokumen baru dari ${c.name}`, body: `${t.label} diperbarui, mohon diperiksa.` });
  return doc;
}

/** Manajer mengajukan verifikasi setelah semua dokumen wajib diunggah. */
export async function submitCompanyForReview(actor: CurrentUser, companyId: string) {
  await assertCompanyManager(actor, companyId);
  const c = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, include: { documents: true } });
  if (c.status === "PENDING" || c.status === "APPROVED") throw new CompanyError("Perusahaan sudah diajukan / terverifikasi");
  if (!c.npwp || !c.address || !c.picName) throw new CompanyError("Lengkapi NPWP, alamat, dan data PIC terlebih dahulu");
  const list = companyDocChecklist(await getCompanyDocTypes(), c.kind, c.documents);
  const missing = list.filter((d) => d.required && (d.state === "MISSING" || d.state === "EXPIRED" || d.state === "REJECTED"));
  if (missing.length) throw new CompanyError(`Dokumen wajib belum lengkap: ${missing.map((d) => d.label).join(", ")}`);
  await prisma.company.update({ where: { id: companyId }, data: { status: "PENDING", submittedAt: new Date(), reviewNote: null } });
  await audit({ actor, action: "COMPANY_SUBMITTED", targetType: "Company", targetId: companyId });
  await notifyRole(["ADMIN"], { kind: "company", link: `/admin/companies/${companyId}`, title: "Perusahaan baru menunggu verifikasi", body: c.name });
}

export async function reviewCompanyDocument(actor: CurrentUser, docId: string, approve: boolean, note?: string) {
  const d = await prisma.companyDocument.findUniqueOrThrow({ where: { id: docId } });
  if (!approve && !note?.trim()) throw new CompanyError("Tuliskan alasan penolakan");
  await prisma.companyDocument.update({ where: { id: docId }, data: { status: approve ? "APPROVED" : "REJECTED", reviewNote: approve ? null : note!.trim(), reviewedById: actor.id, reviewedAt: new Date() } });
  await audit({ actor, action: approve ? "COMPANY_DOCUMENT_APPROVED" : "COMPANY_DOCUMENT_REJECTED", targetType: "Company", targetId: d.companyId, message: note, metadata: { type: d.type, docId } });
}

export type CompanyTerms = { billingMode: "PREPAID" | "INVOICE"; billingCycle: "MONTHLY" | "PER_BOOKING"; paymentTermDays: number; creditLimit: number | null; depositPercent: number | null };

export async function setCompanyTerms(actor: CurrentUser, companyId: string, t: CompanyTerms) {
  if (t.paymentTermDays < 0 || t.paymentTermDays > 120) throw new CompanyError("Termin 0–120 hari");
  if (t.creditLimit !== null && t.creditLimit < 0) throw new CompanyError("Batas kredit tidak valid");
  const before = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
  await prisma.company.update({ where: { id: companyId }, data: t });
  await audit({ actor, action: "COMPANY_TERMS_UPDATED", targetType: "Company", targetId: companyId, metadata: changes(before, t) });
}

/** Setujui perusahaan: semua dokumen wajib harus sudah disetujui. Sekaligus menetapkan syarat bayar. */
export async function approveCompany(actor: CurrentUser, companyId: string, terms: CompanyTerms, overrideReason?: string) {
  const c = await prisma.company.findUniqueOrThrow({ where: { id: companyId }, include: { documents: true } });
  const list = companyDocChecklist(await getCompanyDocTypes(), c.kind, c.documents);
  const notOk = list.filter((d) => d.required && d.state !== "APPROVED");
  // Pengecualian (mis. pelanggan lama dengan kontrak kertas) wajib beralasan dan tercatat di log.
  if (notOk.length && !overrideReason?.trim()) throw new CompanyError(`Setujui dulu dokumen wajib: ${notOk.map((d) => d.label).join(", ")} (atau isi alasan pengecualian)`);
  await setCompanyTerms(actor, companyId, terms);
  await prisma.company.update({ where: { id: companyId }, data: { status: "APPROVED", reviewedById: actor.id, reviewedAt: new Date(), reviewNote: null } });
  await audit({ actor, action: "COMPANY_APPROVED", targetType: "Company", targetId: companyId, message: notOk.length ? overrideReason : undefined, metadata: notOk.length ? { override: true, missing: notOk.map((d) => d.key) } : undefined });
  const terms_ = terms.billingMode === "INVOICE" ? `Booking ditagihkan lewat invoice ${terms.billingCycle === "MONTHLY" ? "bulanan" : "per booking"}, termin ${terms.paymentTermDays} hari${terms.creditLimit ? `, batas kredit ${fmtIdr(terms.creditLimit)}` : ""}.` : "Pembayaran booking dilakukan di depan.";
  for (const m of await companyManagers(companyId)) await notify({ userId: m.id, kind: "company", link: "/user/company", title: `${c.name} terverifikasi`, body: terms_ });
}

export async function rejectCompany(actor: CurrentUser, companyId: string, note: string) {
  if (!note.trim()) throw new CompanyError("Tuliskan apa yang perlu diperbaiki");
  const c = await prisma.company.update({ where: { id: companyId }, data: { status: "REJECTED", reviewNote: note.trim(), reviewedById: actor.id, reviewedAt: new Date() } });
  await audit({ actor, action: "COMPANY_REJECTED", targetType: "Company", targetId: companyId, message: note });
  for (const m of await companyManagers(companyId)) await notify({ userId: m.id, kind: "company", link: "/user/company", title: `Verifikasi ${c.name} perlu perbaikan`, body: note });
}

const OPEN_INVOICE = ["ISSUED", "PENDING_VALIDATION"] as const;

/** Total tagihan berjalan perusahaan: sesi ditagihkan yang belum diinvoice + invoice yang belum lunas. */
export async function companyExposure(companyId: string) {
  const [unbilled, open] = await Promise.all([
    prisma.booking.aggregate({ where: { companyId, billedToCompany: true, companyInvoiceId: null, OR: [{ status: { in: ["PENDING_REVIEW", "CONFIRMED", "COMPLETED"] } }, { status: "CANCELLED", priceAmount: { gt: 0 } }] }, _sum: { priceAmount: true } }),
    prisma.companyInvoice.aggregate({ where: { companyId, status: { in: [...OPEN_INVOICE] } }, _sum: { total: true } }),
  ]);
  return { unbilled: unbilled._sum.priceAmount ?? 0, invoiced: open._sum.total ?? 0, total: (unbilled._sum.priceAmount ?? 0) + (open._sum.total ?? 0) };
}

/**
 * Boleh ditagih belakangan? Hanya perusahaan terverifikasi dengan mode INVOICE,
 * tanpa invoice lewat jatuh tempo, dan tidak melewati batas kredit.
 */
export async function billingDecision(companyId: string | null, amount: number, now = new Date()): Promise<{ billed: boolean; reason?: string }> {
  if (!companyId) return { billed: false };
  const c = await prisma.company.findUnique({ where: { id: companyId } });
  if (!c || c.billingMode !== "INVOICE") return { billed: false };
  if (c.status !== "APPROVED") return { billed: false, reason: "perusahaan belum terverifikasi" };
  const overdue = await prisma.companyInvoice.count({ where: { companyId, status: { in: [...OPEN_INVOICE] }, dueAt: { lt: now } } });
  if (overdue) return { billed: false, reason: `${overdue} invoice perusahaan sudah lewat jatuh tempo` };
  if (c.creditLimit != null) {
    const ex = await companyExposure(companyId);
    if (ex.total + amount > c.creditLimit) return { billed: false, reason: `batas kredit ${fmtIdr(c.creditLimit)} terlampaui (tagihan berjalan ${fmtIdr(ex.total)})` };
  }
  return { billed: true };
}
