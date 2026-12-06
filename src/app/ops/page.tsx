import { requireRole } from "@/lib/auth";
import { PageHeader } from "@/components/ui";
import { opsUnits } from "@/lib/ops-calendar";
import { OpsCalendarView } from "@/components/ops/ops-calendar";

export const metadata = { title: "Kalender penjadwalan" };

export default async function OpsCalendarPage({ searchParams }: PageProps<"/ops">) {
  const me = await requireRole("OPS142", "ADMIN");
  const sp = await searchParams;
  const units = await opsUnits();
  return (
    <>
      <PageHeader
        title="Kalender penjadwalan"
        subtitle="Jadwal kosong secara default: pengguna hanya bisa booking pada slot yang Anda buka. Kalender per unit fisik; FFS dan FTD memakai unit yang sama."
      />
      {units.length ? (
        <OpsCalendarView units={units} initialUnitId={typeof sp.unit === "string" ? sp.unit : undefined} initialDate={typeof sp.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(sp.date) ? sp.date : undefined} initialOpenId={typeof sp.open === "string" ? sp.open : undefined} isAdmin={me.role === "ADMIN"} />
      ) : (
        <p className="text-sm text-slate-500">Belum ada unit simulator aktif.</p>
      )}
    </>
  );
}
