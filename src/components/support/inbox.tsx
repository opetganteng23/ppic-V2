import Link from "next/link";
import { PageHeader, Badge } from "@/components/ui";
import { staffThreadCards } from "@/lib/support";
import { fmtDateTime } from "@/lib/time";
import { AutoRefresh } from "./auto-refresh";

/** Dashboard chat staf: satu kartu per orang. Dipakai admin & finance. */
export async function SupportInbox({ base, searchParams }: { base: string; searchParams: { status?: string; q?: string } }) {
  const status = searchParams.status === "CLOSED" ? "CLOSED" : searchParams.status === "ALL" ? undefined : "OPEN";
  const cards = await staffThreadCards({ status, q: searchParams.q });
  const tabs = [
    ["OPEN", "Terbuka"],
    ["CLOSED", "Selesai"],
    ["ALL", "Semua"],
  ] as const;
  const current = searchParams.status ?? "OPEN";
  return (
    <>
      <AutoRefresh seconds={15} />
      <PageHeader title="Chat" subtitle="Pesan dari pengguna dan tamu website. Halaman ini diperbarui otomatis." />
      <div className="mb-4 flex flex-wrap items-center gap-2">
        {tabs.map(([k, label]) => (
          <Link key={k} href={`${base}?status=${k}`} className={`rounded-full px-3 py-1 text-sm ${current === k ? "bg-blue-700 text-white" : "bg-white text-zinc-700 ring-1 ring-zinc-200 dark:bg-zinc-900 dark:text-zinc-300 dark:ring-zinc-700"}`}>{label}</Link>
        ))}
        <form className="ml-auto flex gap-2" action={base}>
          <input type="hidden" name="status" value={current} />
          <input name="q" defaultValue={searchParams.q ?? ""} placeholder="Cari nama / email" className="rounded-md border border-zinc-300 px-2 py-1 text-sm dark:border-zinc-700 dark:bg-zinc-900" />
          <button className="rounded-md border px-3 text-sm">Cari</button>
        </form>
      </div>
      {cards.length === 0 && <p className="text-sm text-zinc-500">Tidak ada percakapan.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <Link key={c.id} href={`${base}/${c.id}`} className={`block rounded-xl border bg-white p-4 shadow-sm transition hover:border-blue-400 dark:bg-zinc-900 ${c.unread ? "border-blue-500 ring-1 ring-blue-500" : "border-zinc-200 dark:border-zinc-800"}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-semibold">{c.name}</div>
                <div className="truncate text-xs text-zinc-500">{c.email}</div>
              </div>
              <div className="flex shrink-0 gap-1">
                {c.unread && <Badge tone="blue">Baru</Badge>}
                {c.guest && <Badge tone="gray">Tamu</Badge>}
                {c.role === "INSTRUCTOR" && <Badge tone="amber">Instruktur</Badge>}
                {c.status === "CLOSED" && <Badge tone="green">Selesai</Badge>}
              </div>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-1 text-xs">
              <div><dt className="text-zinc-500">Perusahaan</dt><dd className="truncate">{c.company ?? "-"}</dd></div>
              <div><dt className="text-zinc-500">Rating</dt><dd className="truncate">{c.rating ?? "-"}</dd></div>
              <div><dt className="text-zinc-500">Jam terbang</dt><dd>{c.flightHours != null ? `${c.flightHours} j` : "-"}{c.simHours ? ` (+${c.simHours} sim)` : ""}</dd></div>
            </dl>
            <p className="mt-2 line-clamp-2 text-sm text-zinc-700 dark:text-zinc-300">{c.lastPreview}</p>
            <p className="mt-1 text-[11px] text-zinc-500">{fmtDateTime(c.lastMessageAt)}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
