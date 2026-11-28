import "server-only";
import { cache } from "react";
import { z } from "zod";
import { prisma } from "./prisma";
import { audit } from "./audit";
import type { CurrentUser } from "./auth";

/**
 * Pengaturan bisnis yang diatur admin di /admin/settings (bukan di kode).
 * Setiap perubahan dicatat di audit log lengkap dengan nilai sebelum & sesudah.
 */
export const businessSchema = z
  .object({
    /** Batal ≥ N hari sebelum sesi → refund penuh (refundFullPercent). */
    refundFullDays: z.coerce.number().int().min(0).max(365),
    refundFullPercent: z.coerce.number().int().min(0).max(100),
    /** Batal ≥ N hari (tapi < refundFullDays) → refundPartialPercent. */
    refundPartialDays: z.coerce.number().int().min(0).max(365),
    refundPartialPercent: z.coerce.number().int().min(0).max(100),
    /** Batal lebih mepet dari refundPartialDays. */
    refundLatePercent: z.coerce.number().int().min(0).max(100),
    /** Dibatalkan oleh PPI Curug (staf). */
    staffCancelRefundPercent: z.coerce.number().int().min(0).max(100),
    ppnPercent: z.coerce.number().int().min(0).max(100),
    pricesIncludeTax: z.boolean(),
  })
  .refine((v) => v.refundPartialDays <= v.refundFullDays, { message: "Batas hari refund sebagian harus ≤ batas refund penuh", path: ["refundPartialDays"] });

export type BusinessSettings = z.infer<typeof businessSchema>;

export const DEFAULT_BUSINESS: BusinessSettings = {
  refundFullDays: 7,
  refundFullPercent: 100,
  refundPartialDays: 3,
  refundPartialPercent: 50,
  refundLatePercent: 0,
  staffCancelRefundPercent: 100,
  ppnPercent: 11,
  pricesIncludeTax: true,
};

const KEY = "business";

export const getBusinessSettings = cache(async (): Promise<BusinessSettings> => {
  const row = await prisma.appSetting.findUnique({ where: { key: KEY } });
  const parsed = businessSchema.safeParse({ ...DEFAULT_BUSINESS, ...((row?.value as object | null) ?? {}) });
  return parsed.success ? parsed.data : DEFAULT_BUSINESS;
});

export async function saveBusinessSettings(actor: CurrentUser, next: BusinessSettings) {
  const before = await getBusinessSettings();
  await prisma.appSetting.upsert({ where: { key: KEY }, update: { value: next }, create: { key: KEY, value: next } });
  const changed = Object.fromEntries(
    (Object.keys(next) as (keyof BusinessSettings)[]).filter((k) => before[k] !== next[k]).map((k) => [k, { dari: before[k], ke: next[k] }]),
  );
  await audit({ actor, action: "SETTINGS_UPDATED", targetType: "AppSetting", targetId: KEY, metadata: { changed } });
  return changed;
}

/** Persentase refund sesuai pengaturan. daysLeft = hari tersisa sebelum sesi (WIB). */
export function refundPercentFor(s: BusinessSettings, daysLeft: number, cancelledByStaff: boolean) {
  if (cancelledByStaff) return s.staffCancelRefundPercent;
  if (daysLeft >= s.refundFullDays) return s.refundFullPercent;
  if (daysLeft >= s.refundPartialDays) return s.refundPartialPercent;
  return s.refundLatePercent;
}

/** Hitung total akhir & pajak dari harga setelah diskon. */
export function applyTax(net: number, s: Pick<BusinessSettings, "ppnPercent" | "pricesIncludeTax">) {
  const total = s.pricesIncludeTax ? net : Math.round(net * (1 + s.ppnPercent / 100));
  return { total, taxPercent: s.ppnPercent, taxIncluded: s.pricesIncludeTax };
}

/** Kalimat kebijakan refund untuk ditampilkan ke pengguna. */
export function refundPolicyText(s: BusinessSettings) {
  return `Batal ≥ ${s.refundFullDays} hari sebelum sesi: refund ${s.refundFullPercent}%. ${s.refundPartialDays}–${Math.max(s.refundPartialDays, s.refundFullDays - 1)} hari: ${s.refundPartialPercent}%. Kurang dari ${s.refundPartialDays} hari: ${s.refundLatePercent}%.`;
}
