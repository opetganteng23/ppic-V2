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
          <Link key={k} href={`${base}?status=${k}`} className={`rounded-full px-3 py-1 text-sm ${current === k ? "bg-brand-700 text-white" : "bg-white text-slate-700 ring-1 ring-slate-200 dark:bg-slate-900 dark:text-slate-300 dark:ring-slate-700"}`}>{label}</Link>
        ))}
        <form className="flex w-full min-w-0 gap-2 sm:ml-auto sm:w-auto" action={base}>
          <input type="hidden" name="status" value={current} />
          <input name="q" defaultValue={searchParams.q ?? ""} placeholder="Cari nama / email" className="min-w-0 flex-1 rounded-md border border-slate-300 px-2 py-1 text-sm dark:border-slate-700 dark:bg-slate-900" />
          <button className="shrink-0 rounded-md border px-3 text-sm">Cari</button>
        </form>
      </div>
      {cards.length === 0 && <p className="text-sm text-slate-500">Tidak ada percakapan.</p>}
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
        {cards.map((c) => (
          <Link key={c.id} href={`${base}/${c.id}`} className={`block rounded-xl border bg-white p-4 shadow-sm transition hover:border-brand-400 dark:bg-slate-900 ${c.unread ? "border-brand-500 ring-1 ring-brand-500" : "border-slate-200 dark:border-slate-800"}`}>
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <div className="truncate font-semibold">{c.name}</div>
                <div className="truncate text-xs text-slate-500">{c.email}</div>
              </div>
              <div className="flex shrink-0 gap-1">
                {c.unread && <Badge tone="blue">Baru</Badge>}
                {c.guest && <Badge tone="gray">Tamu</Badge>}
                {c.role === "INSTRUCTOR" && <Badge tone="amber">Instruktur</Badge>}
                {c.status === "CLOSED" && <Badge tone="green">Selesai</Badge>}
              </div>
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-1 text-xs">
              <div><dt className="text-slate-500">Perusahaan</dt><dd className="truncate">{c.company ?? "-"}</dd></div>
              <div><dt className="text-slate-500">Rating</dt><dd className="truncate">{c.rating ?? "-"}</dd></div>
              <div><dt className="text-slate-500">Jam terbang</dt><dd>{c.flightHours != null ? `${c.flightHours} j` : "-"}{c.simHours ? ` (+${c.simHours} sim)` : ""}</dd></div>
            </dl>
            <p className="mt-2 line-clamp-2 text-sm text-slate-700 dark:text-slate-300">{c.lastPreview}</p>
            <p className="mt-1 text-[11px] text-slate-500">{fmtDateTime(c.lastMessageAt)}</p>
          </Link>
        ))}
      </div>
    </>
  );
}
