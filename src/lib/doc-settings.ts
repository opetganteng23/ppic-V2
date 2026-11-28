import "server-only";
import { cache } from "react";
import { z } from "zod";
import { prisma } from "./prisma";
import { audit } from "./audit";
import type { CurrentUser } from "./auth";
import type { CompanyKind, DocumentType, LeaseType } from "@/generated/prisma/enums";
import { TRAINEE_DOC_TYPES } from "./documents";

/**
 * Daftar dokumen yang diatur admin di /admin/settings:
 *  - dokumen peserta (per orang): wajib untuk perorangan / peserta dari perusahaan, untuk wet saja atau semua;
 *  - dokumen perusahaan (sekali saat pendaftaran perusahaan), bisa khusus maskapai/ATO.
 */
export const RuleLevel = z.enum(["NONE", "WET", "ALL"]);
const traineeRule = z.object({ personal: RuleLevel, company: RuleLevel, expiry: z.boolean() });
export type TraineeRule = z.infer<typeof traineeRule>;
export type TraineeRules = Record<DocumentType, TraineeRule>;

export const DEFAULT_TRAINEE_RULES: TraineeRules = {
  ID: { personal: "ALL", company: "ALL", expiry: true },
  PASSPORT: { personal: "NONE", company: "NONE", expiry: true },
  LICENSE: { personal: "WET", company: "WET", expiry: true },
  MEDICAL: { personal: "WET", company: "WET", expiry: true },
  LOGBOOK: { personal: "NONE", company: "WET", expiry: false },
  NOMINATION_LETTER: { personal: "NONE", company: "ALL", expiry: true },
  EMPLOYEE_ID: { personal: "NONE", company: "ALL", expiry: false },
  TYPE_RATING: { personal: "NONE", company: "NONE", expiry: false },
  ELP: { personal: "NONE", company: "WET", expiry: true },
  VISA: { personal: "NONE", company: "NONE", expiry: true },
  NPWP: { personal: "NONE", company: "NONE", expiry: false },
  PHOTO: { personal: "NONE", company: "NONE", expiry: false },
  CV: { personal: "NONE", company: "NONE", expiry: false },
};

export const getTraineeRules = cache(async (): Promise<TraineeRules> => {
  const row = await prisma.appSetting.findUnique({ where: { key: "traineeDocs" } });
  const saved = (row?.value ?? {}) as Record<string, unknown>;
  const out = { ...DEFAULT_TRAINEE_RULES };
  for (const t of TRAINEE_DOC_TYPES) {
    const p = traineeRule.safeParse(saved[t]);
    if (p.success) out[t] = p.data;
  }
  return out;
});

export async function saveTraineeRules(actor: CurrentUser, next: TraineeRules) {
  const before = await getTraineeRules();
  await prisma.appSetting.upsert({ where: { key: "traineeDocs" }, update: { value: next }, create: { key: "traineeDocs", value: next } });
  const fmt = (r: TraineeRule) => `perorangan ${r.personal}, perusahaan ${r.company}${r.expiry ? ", bermasa berlaku" : ""}`;
  const changed = Object.fromEntries(TRAINEE_DOC_TYPES.filter((t) => JSON.stringify(before[t]) !== JSON.stringify(next[t])).map((t) => [`Dokumen peserta ${t}`, { dari: fmt(before[t]), ke: fmt(next[t]) }]));
  await audit({ actor, action: "SETTINGS_UPDATED", targetType: "AppSetting", targetId: "traineeDocs", metadata: { changed } });
}

export function requiredDocsFor(rules: TraineeRules, leaseType: LeaseType, viaCompany: boolean): DocumentType[] {
  return TRAINEE_DOC_TYPES.filter((t) => {
    const lvl = viaCompany ? rules[t].company : rules[t].personal;
    return lvl === "ALL" || (lvl === "WET" && leaseType === "WET");
  });
}

/** Dokumen wajib peserta untuk satu booking. viaCompany = booking atas nama perusahaan. */
export async function requiredDocs(leaseType: LeaseType, viaCompany: boolean) {
  return requiredDocsFor(await getTraineeRules(), leaseType, viaCompany);
}

export async function expiryDocTypes() {
  const r = await getTraineeRules();
  return TRAINEE_DOC_TYPES.filter((t) => r[t].expiry);
}

// ───────────── Dokumen perusahaan ─────────────
const companyDoc = z.object({
  key: z.string().regex(/^[a-z0-9_]{2,40}$/),
  label: z.string().trim().min(2).max(120),
  /** Berlaku untuk jenis perusahaan mana. */
  appliesTo: z.enum(["ALL", "AIRLINE", "ATO", "OTHER"]),
  required: z.boolean(),
  expiry: z.boolean(),
});
export type CompanyDocType = z.infer<typeof companyDoc>;

export const DEFAULT_COMPANY_DOCS: CompanyDocType[] = [
  { key: "company_letter", label: "Surat keterangan perusahaan / company profile", appliesTo: "ALL", required: true, expiry: false },
  { key: "nib", label: "NIB (Nomor Induk Berusaha)", appliesTo: "ALL", required: true, expiry: false },
  { key: "npwp", label: "NPWP perusahaan", appliesTo: "ALL", required: true, expiry: false },
  { key: "deed", label: "Akta pendirian + SK Kemenkumham", appliesTo: "ALL", required: true, expiry: false },
  { key: "pic_letter", label: "Surat penunjukan PIC (bertanda tangan & stempel)", appliesTo: "ALL", required: true, expiry: true },
  { key: "pic_ktp", label: "KTP PIC", appliesTo: "ALL", required: true, expiry: false },
  { key: "aoc", label: "AOC (Air Operator Certificate)", appliesTo: "AIRLINE", required: true, expiry: true },
  { key: "ato_cert", label: "Sertifikat ATO (CASR 141/142)", appliesTo: "ATO", required: true, expiry: true },
  { key: "fstd_user_approval", label: "FSTD user approval dari otoritas (bila diwajibkan)", appliesTo: "AIRLINE", required: false, expiry: true },
  { key: "contract", label: "Kontrak / PKS / PO", appliesTo: "ALL", required: false, expiry: true },
];

export const getCompanyDocTypes = cache(async (): Promise<CompanyDocType[]> => {
  const row = await prisma.appSetting.findUnique({ where: { key: "companyDocs" } });
  const p = z.array(companyDoc).min(1).safeParse(row?.value);
  return p.success ? p.data : DEFAULT_COMPANY_DOCS;
});

export async function saveCompanyDocTypes(actor: CurrentUser, list: CompanyDocType[]) {
  const parsed = z.array(companyDoc).min(1).parse(list);
  if (new Set(parsed.map((d) => d.key)).size !== parsed.length) throw new Error("Kode dokumen dobel");
  const before = await getCompanyDocTypes();
  await prisma.appSetting.upsert({ where: { key: "companyDocs" }, update: { value: parsed }, create: { key: "companyDocs", value: parsed } });
  const fmt = (d?: CompanyDocType) => (d ? `${d.label} (${d.appliesTo}, ${d.required ? "wajib" : "opsional"}${d.expiry ? ", bermasa berlaku" : ""})` : "—");
  const keys = [...new Set([...before.map((d) => d.key), ...parsed.map((d) => d.key)])];
  const changed = Object.fromEntries(
    keys
      .map((k) => [k, before.find((d) => d.key === k), parsed.find((d) => d.key === k)] as const)
      .filter(([, a, b]) => JSON.stringify(a) !== JSON.stringify(b))
      .map(([k, a, b]) => [`Dokumen perusahaan ${k}`, { dari: fmt(a), ke: fmt(b) }]),
  );
  await audit({ actor, action: "SETTINGS_UPDATED", targetType: "AppSetting", targetId: "companyDocs", metadata: { changed } });
}

export function companyDocsFor(list: CompanyDocType[], kind: CompanyKind) {
  return list.filter((d) => d.appliesTo === "ALL" || d.appliesTo === kind);
}
