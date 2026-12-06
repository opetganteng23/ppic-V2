/**
 * Kunci pembanding nama perusahaan: abaikan huruf besar/kecil, spasi, titik, koma, tanda hubung, dsb.
 * "PT Garuda  Maintenance", "pt. garuda maintenance", dan "PTGarudaMaintenance" dianggap perusahaan yang sama.
 * Sengaja tanpa kolom DB baru: tabel perusahaan kecil, jadi dibandingkan di aplikasi.
 */
export function companyNameKey(name: string): string {
  return name
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, "");
}

/** Nama yang disimpan: spasi ganda dirapikan. */
export function tidyCompanyName(name: string): string {
  return name.normalize("NFKC").replace(/\s+/g, " ").trim();
}

export function findDuplicateCompany<T extends { id: string; name: string }>(name: string, existing: T[], ignoreId?: string): T | undefined {
  const key = companyNameKey(name);
  if (!key) return undefined;
  return existing.find((c) => c.id !== ignoreId && companyNameKey(c.name) === key);
}
