import type { LeaseType } from "@/generated/prisma/enums";
import { hoursBetween } from "./time";

/**
 * Katalog: Pesawat (Boeing/Airbus) → Dry Lease (FFS/FTD, tarif per jam per simulator)
 * atau Wet Lease (program dengan instruktur, harga per orang per sesi).
 * Harga kontrak perusahaan menimpa tarif lewat key "dry:<kode simulator>" / "program:<kode program>".
 */
export type PriceOverrides = Record<string, number>;

export interface PriceInput {
  leaseType: LeaseType;
  personCount: number;
  startAt: Date;
  endAt: Date;
  simulator: { code: string; name: string; dryRatePerHour: number };
  program?: { code: string; name: string; pricePerPersonSession: number } | null;
}

export interface PriceLine {
  label: string;
  qty: number;
  unit: string;
  unitPrice: number;
  total: number;
}

export function basePrice(input: PriceInput, overrides: PriceOverrides = {}): { total: number; lines: PriceLine[] } {
  if (input.leaseType === "DRY") {
    const hours = Math.max(1, Math.round(hoursBetween(input.startAt, input.endAt)));
    const unitPrice = overrides[`dry:${input.simulator.code}`] ?? input.simulator.dryRatePerHour;
    return { total: unitPrice * hours, lines: [{ label: `Dry lease ${input.simulator.name}`, qty: hours, unit: "jam", unitPrice, total: unitPrice * hours }] };
  }
  if (!input.program) throw new Error("Program wet lease wajib dipilih");
  const unitPrice = overrides[`program:${input.program.code}`] ?? input.program.pricePerPersonSession;
  const total = unitPrice * input.personCount;
  return { total, lines: [{ label: `Wet lease – ${input.program.name}`, qty: input.personCount, unit: "orang", unitPrice, total }] };
}
