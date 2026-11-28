import "server-only";
import { cache } from "react";
import { prisma } from "./prisma";
import { audit } from "./audit";
import type { CurrentUser } from "./auth";
import { storeUpload, UploadError } from "./upload";

/**
 * Logo pabrikan pesawat (Boeing/Airbus) diunggah admin dari file resmi milik PPI Curug.
 * Tanpa unggahan, tampil wordmark teks.
 */
export type LogoMap = Partial<Record<"BOEING" | "AIRBUS", { key: string; v: number }>>;

export const getAircraftLogos = cache(async (): Promise<LogoMap> => {
  const row = await prisma.appSetting.findUnique({ where: { key: "aircraftLogos" } });
  return (row?.value ?? {}) as LogoMap;
});

export async function saveAircraftLogo(actor: CurrentUser, category: "BOEING" | "AIRBUS", file: File | null) {
  const cur = { ...(await getAircraftLogos()) };
  if (file) {
    const stored = await storeUpload(file, "branding");
    if (stored.mimeType === "application/pdf") throw new UploadError("Logo harus PNG atau JPG (latar transparan PNG paling bagus)");
    cur[category] = { key: stored.storageKey, v: Date.now() };
  } else delete cur[category];
  await prisma.appSetting.upsert({ where: { key: "aircraftLogos" }, update: { value: cur }, create: { key: "aircraftLogos", value: cur } });
  await audit({ actor, action: "SETTINGS_UPDATED", targetType: "AppSetting", targetId: "aircraftLogos", metadata: { changed: { [`Logo ${category}`]: { dari: "-", ke: file ? "logo baru diunggah" : "dihapus" } } } });
}
