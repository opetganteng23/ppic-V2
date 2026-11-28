import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { fmtIdr, WET_SESSIONS } from "@/lib/time";
import { PublicHeader } from "@/components/public-header";
import { getBusinessSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

export default async function Home() {
  const tax = await getBusinessSettings();
  const [programs, simulators] = await Promise.all([
    prisma.trainingProgram.findMany({ where: { isActive: true }, orderBy: [{ category: "asc" }, { sortOrder: "asc" }] }),
    prisma.simulator.findMany({ where: { isActive: true }, orderBy: { code: "asc" } }),
  ]);
  const categories = Array.from(new Set([...simulators.map((s) => s.category), ...programs.map((p) => p.category)])).sort((a, b) => (a === "BOEING" ? -1 : b === "BOEING" ? 1 : a.localeCompare(b)));

  return (
    <>
      <PublicHeader />
      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-10">
        <section className="mb-10">
          <h1 className="text-3xl font-semibold tracking-tight">Sewa Simulator Penerbangan PPI Curug</h1>
          <p className="mt-2 max-w-2xl text-zinc-600 dark:text-zinc-400">
            Full Flight Simulator dan Flight Training Device Boeing & Airbus. Sewa mandiri (dry lease) per jam, atau program training dengan instruktur (wet lease) per orang per sesi.
          </p>
          <div className="mt-5 flex flex-wrap gap-3">
            <Link href="/register" className="rounded-md bg-blue-700 px-4 py-2 text-sm font-medium text-white">Booking sekarang</Link>
            <Link href="/jadwal" className="rounded-md border border-zinc-300 px-4 py-2 text-sm font-medium dark:border-zinc-700">Lihat slot kosong</Link>
          </div>
        </section>

        <div className="grid gap-6 md:grid-cols-2">
          {categories.map((cat) => (
            <section key={cat} className="rounded-xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
              <h2 className="mb-3 text-xl font-semibold">{cat === "BOEING" ? "Boeing" : cat === "AIRBUS" ? "Airbus" : cat}</h2>
              <h3 className="text-sm font-semibold text-zinc-500">Dry Leased (tanpa instruktur, per jam)</h3>
              <ul className="mb-4 mt-1 space-y-1 text-sm">
                {simulators.filter((s) => s.category === cat).map((s) => (
                  <li key={s.id} className="flex justify-between gap-2"><span>{s.name} ({s.deviceType})</span><span className="tabular-nums">{fmtIdr(s.dryRatePerHour)}/jam</span></li>
                ))}
              </ul>
              <h3 className="text-sm font-semibold text-zinc-500">Wet Leased (dengan instruktur, per orang per sesi)</h3>
              <ul className="mt-1 space-y-1 text-sm">
                {programs.filter((p) => p.category === cat).map((p) => (
                  <li key={p.id} className="flex justify-between gap-2"><span>{p.name}</span><span className="tabular-nums">{fmtIdr(p.pricePerPersonSession)}</span></li>
                ))}
              </ul>
            </section>
          ))}
        </div>

        <section className="mt-10 grid gap-4 text-sm md:grid-cols-3">
          <div><h3 className="font-semibold">Sesi</h3><p className="text-zinc-600 dark:text-zinc-400">{Object.values(WET_SESSIONS).map((s) => s.label).join(", ")} WIB. Maks 2 orang per sesi.</p></div>
          <div><h3 className="font-semibold">Dokumen</h3><p className="text-zinc-600 dark:text-zinc-400">Wet lease: lisensi, medical, KTP/paspor yang berlaku. Dry lease: KTP/paspor.</p></div>
          <div><h3 className="font-semibold">Pembayaran</h3><p className="text-zinc-600 dark:text-zinc-400">DOKU (VA, QRIS, kartu) atau transfer manual. Batas bayar 24 jam.</p></div>
        </section>
        <p className="mt-8 text-xs text-zinc-500">{tax.pricesIncludeTax ? "Harga sudah termasuk PPN." : `Harga belum termasuk PPN ${tax.ppnPercent}%.`} Jadwal dan harga dapat berubah.</p>
      </main>
    </>
  );
}
