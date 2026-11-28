import type { DocumentType } from "@/generated/prisma/enums";

export const DOC_LABEL: Record<DocumentType, string> = {
  ID: "KTP / Paspor",
  PASSPORT: "Paspor",
  LICENSE: "Lisensi Pilot (CPL/ATPL)",
  MEDICAL: "Medical Certificate",
  LOGBOOK: "Logbook / buku terbang",
  NOMINATION_LETTER: "Surat penugasan perusahaan",
  EMPLOYEE_ID: "ID card karyawan",
  TYPE_RATING: "Type rating",
  ELP: "English proficiency (ELP)",
  VISA: "Visa / KITAS (WNA)",
  NPWP: "NPWP pribadi",
  PHOTO: "Pas Foto",
  CV: "CV",
};

/** Urutan tampil jenis dokumen peserta. Aturan wajib/opsional diatur admin (lib/doc-settings.ts). */
export const TRAINEE_DOC_TYPES = Object.keys(DOC_LABEL) as DocumentType[];

/** Default dokumen bermasa berlaku (dipakai sebagai petunjuk; aturan aktif ada di Pengaturan). */
export const DOC_HAS_EXPIRY: DocumentType[] = ["LICENSE", "MEDICAL", "ID", "PASSPORT", "ELP", "VISA", "NOMINATION_LETTER"];

/** Syarat "KTP / Paspor" terpenuhi oleh KTP maupun paspor. */
const SATISFIES: Partial<Record<DocumentType, DocumentType[]>> = { ID: ["ID", "PASSPORT"] };

/** Hari sebelum kedaluwarsa saat pengingat dikirim. */
export const EXPIRY_REMINDER_DAYS = [30, 14, 7, 1];

type DocLite = { type: DocumentType; status: string; expiresAt: Date | null; supersededAt: Date | null };

/**
 * Cek dokumen untuk sesi pada tanggal tertentu.
 * - blocking: belum diunggah / ditolak / kedaluwarsa → booking tidak bisa disubmit
 * - pending: sudah diunggah tapi belum diperiksa admin → booking masuk PENDING_REVIEW
 */
export function checkDocs(docs: DocLite[], required: DocumentType[], sessionDate: Date) {
  const blocking: string[] = [];
  const pending: string[] = [];
  for (const t of required) {
    const ok = SATISFIES[t] ?? [t];
    const current = docs.filter((d) => ok.includes(d.type) && !d.supersededAt && d.status !== "REJECTED");
    const valid = (d: DocLite) => !d.expiresAt || d.expiresAt >= sessionDate;
    const approved = current.find((d) => d.status === "APPROVED" && valid(d));
    const waiting = current.find((d) => d.status === "PENDING" && valid(d));
    if (approved) continue;
    if (waiting) pending.push(`${DOC_LABEL[t]} menunggu pemeriksaan admin`);
    else if (current.some((d) => !valid(d))) blocking.push(`${DOC_LABEL[t]} sudah kedaluwarsa pada tanggal sesi`);
    else blocking.push(`${DOC_LABEL[t]} belum diunggah atau ditolak`);
  }
  return { blocking, pending };
}
