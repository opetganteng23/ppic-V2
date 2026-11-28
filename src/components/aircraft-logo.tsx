import type { LogoMap } from "@/lib/aircraft-logos";
import { cn } from "./ui";

/** Logo pabrikan: unggahan admin bila ada, selain itu file bawaan di /public/brand. */
export function AircraftLogo({ category, logos, className }: { category: string; logos: LogoMap; className?: string }) {
  const l = logos[category as "BOEING" | "AIRBUS"];
  const name = category === "BOEING" ? "Boeing" : category === "AIRBUS" ? "Airbus" : category;
  const src = l ? `/api/aircraft-logo/${category.toLowerCase()}?v=${l.v}` : `/brand/${category.toLowerCase()}.svg`;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={name} className={cn("h-8 w-auto object-contain", className)} />;
}
