import Image from "next/image";
import Link from "next/link";

/** Logo resmi PPI Curug (CURUG 1952) + label aplikasi. */
export function BrandMark({ href = "/", compact = false, invert = false, label = true }: { href?: string; compact?: boolean; invert?: boolean; label?: boolean }) {
  return (
    <Link href={href} className="group inline-flex items-center gap-3" aria-label="Simulator PPI Curug, beranda">
      {compact ? (
        <Image src="/brand/ppi-curug-emblem.png" alt="PPI Curug" width={218} height={195} priority className="h-8 w-auto transition group-hover:scale-105" />
      ) : (
        <Image src="/brand/ppi-curug-logo.png" alt="PPI Curug" width={562} height={195} priority className={`h-9 w-auto transition group-hover:scale-[1.03] ${invert ? "rounded-lg bg-white px-2 py-1" : ""}`} />
      )}
      {!compact && label && (
        <span className={`hidden border-l pl-3 leading-tight sm:block ${invert ? "border-white/20" : "border-slate-200"}`}>
          <span className={`block text-[13px] font-semibold ${invert ? "text-white" : "text-navy-900"}`}>Flight Simulator</span>
          <span className={`block text-[11px] font-medium ${invert ? "text-brand-200" : "text-slate-500"}`}>Booking Center</span>
        </span>
      )}
    </Link>
  );
}
