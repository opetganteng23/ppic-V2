import { prisma } from "@/lib/prisma";
import { PublicHeader } from "@/components/public-header";
import { PublicFooter } from "@/components/public-footer";
import { PublicCalendar } from "./calendar";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Jadwal simulator",
  description: "Kalender ketersediaan kursi Full Flight Simulator & FTD Boeing dan Airbus di PPI Curug, 2 minggu ke depan.",
  alternates: { canonical: "/jadwal" },
};

export default async function JadwalPage() {
  const simulators = await prisma.simulator.findMany({ where: { isActive: true }, orderBy: [{ category: "desc" }, { deviceType: "asc" }, { code: "asc" }], select: { id: true, name: true, category: true, deviceType: true } });
  return (
    <>
      <PublicHeader />
      <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-10 sm:px-6">
        <p className="text-sm font-semibold uppercase tracking-[0.18em] text-gold-500">Jadwal</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-navy-900">Ketersediaan simulator</h1>
        <p className="mb-8 mt-2 text-slate-600">Angka menunjukkan kursi terisi per sesi. Masuk untuk booking.</p>
        <PublicCalendar simulators={simulators} />
      </main>
      <PublicFooter />
    </>
  );
}
