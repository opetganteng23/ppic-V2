/** Label yang dipakai halaman laporan, Excel, dan PPT (aman di client & server). */
export const COMPANY_KIND_LABEL = { AIRLINE: "Maskapai", ATO: "Sekolah penerbangan / ATO", OTHER: "Perusahaan lain" } as const;
export type Segment = keyof typeof COMPANY_KIND_LABEL | "PERSONAL";
export const SEGMENT_LABEL: Record<Segment, string> = { ...COMPANY_KIND_LABEL, PERSONAL: "Perorangan" };
export const SEGMENTS: Segment[] = ["AIRLINE", "ATO", "OTHER", "PERSONAL"];
