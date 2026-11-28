import { prisma } from "@/lib/prisma";
import { PublicHeader } from "@/components/public-header";
import { PublicCalendar } from "./calendar";

export const dynamic = "force-dynamic";
export const metadata = { title: "Jadwal Simulator — PPI Curug" };

export default async function JadwalPage() {
  const simulators = await prisma.simulator.findMany({ where: { isActive: true }, orderBy: { code: "asc" }, select: { id: true, name: true, category: true, deviceType: true } });
  return (
    <>
      <PublicHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8">
        <h1 className="text-2xl font-semibold tracking-tight">Ketersediaan simulator</h1>
        <p className="mt-1 text-sm text-zinc-500">Kursi kosong per sesi. Login untuk booking.</p>
        <PublicCalendar simulators={simulators} />
      </main>
    </>
  );
}
