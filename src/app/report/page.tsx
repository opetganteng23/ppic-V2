import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Stat, Table, Td, cn } from "@/components/ui";
import { HBar, Meter, ShareBar, TrendColumns, compactIdr } from "@/components/charts";
import { buildReport, filterQuery, parseFilter, type Report } from "@/lib/reports";
import { SEGMENT_LABEL, SEGMENTS } from "@/lib/reports-shared";
import { addDaysKey, fmtIdr, fmtShortDate, wibToDate } from "@/lib/time";

export const metadata = { title: "Laporan" };

const TABS = [
  ["ringkasan", "Ringkasan"],
  ["pendapatan", "Pendapatan"],
  ["pelanggan", "Pelanggan"],
  ["piutang", "Piutang & pembayaran"],
  ["refund", "Refund & pembatalan"],
  ["simulator", "Simulator"],
  ["instruktur", "Instruktur"],
] as const;
type Tab = (typeof TABS)[number][0];

const h1 = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });
const sel = "rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-sm dark:border-slate-700 dark:bg-slate-900";

function Delta({ v }: { v: number | null }) {
  if (v == null) return <span className="text-slate-500">tidak ada data periode lalu</span>;
  return <span className={v >= 0 ? "text-emerald-700 dark:text-emerald-400" : "text-red-700 dark:text-red-400"}>{v >= 0 ? "▲" : "▼"} {h1(Math.abs(v))}% vs periode lalu</span>;
}

export default async function ReportPage(props: PageProps<"/report">) {
  await requireRole("REPORT", "FINANCE", "ADMIN");
  const sp = await props.searchParams;
  const f = parseFilter(sp);
  const tab: Tab = TABS.find(([k]) => k === sp.tab)?.[0] ?? "ringkasan";
  const r = await buildReport(f);
  const q = filterQuery(f);
  const withFrom = (from: string) => {
    const u = new URLSearchParams(q);
    u.set("from", from);
    u.set("tab", tab);
    return `?${u}`;
  };

  return (
    <>
      <PageHeader
        title="Laporan finance & operasional"
        subtitle={`${fmtShortDate(wibToDate(f.from, "00:00"))} – ${fmtShortDate(wibToDate(f.to, "00:00"))} · ${r.days} hari · ${r.filterLabel}`}
        actions={
          <div className="flex flex-wrap gap-2 text-sm">
            <a href={`/api/reports/xlsx?${q}`} className="rounded-lg bg-emerald-700 px-3 py-2 font-medium text-white hover:bg-emerald-800">Unduh Excel</a>
            <a href={`/api/reports/pptx?${q}`} className="rounded-lg bg-orange-600 px-3 py-2 font-medium text-white hover:bg-orange-700">Executive summary (PPT)</a>
          </div>
        }
      />

      <form key={`${f.from}|${f.to}|${f.segment ?? ""}|${f.category ?? ""}|${f.companyId ?? ""}`} className="mb-4 flex flex-wrap items-end gap-2 rounded-xl border border-slate-200 bg-white p-3 dark:border-slate-800 dark:bg-slate-900">
        <input type="hidden" name="tab" value={tab} />
        <label className="text-xs text-slate-500">Dari<input type="date" name="from" defaultValue={f.from} className={cn(sel, "mt-1 block")} /></label>
        <label className="text-xs text-slate-500">Sampai<input type="date" name="to" defaultValue={f.to} className={cn(sel, "mt-1 block")} /></label>
        <label className="text-xs text-slate-500">Pelanggan
          <select name="segment" defaultValue={f.segment ?? ""} className={cn(sel, "mt-1 block")}>
            <option value="">Semua</option>
            {SEGMENTS.map((s) => <option key={s} value={s}>{SEGMENT_LABEL[s]}</option>)}
          </select>
        </label>
        <label className="text-xs text-slate-500">Pesawat
          <select name="category" defaultValue={f.category ?? ""} className={cn(sel, "mt-1 block")}>
            <option value="">Semua</option>
            <option value="BOEING">Boeing</option>
            <option value="AIRBUS">Airbus</option>
          </select>
        </label>
        <label className="text-xs text-slate-500">Perusahaan
          <select name="company" defaultValue={f.companyId ?? ""} className={cn(sel, "mt-1 block max-w-56")}>
            <option value="">Semua</option>
            {r.companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </label>
        <button className="rounded-lg bg-slate-900 px-3 py-2 text-sm font-medium text-white dark:bg-slate-100 dark:text-slate-900">Terapkan</button>
        <div className="ml-auto flex flex-wrap gap-1 text-xs">
          {([["7 hari", 6], ["30 hari", 29], ["90 hari", 89], ["12 bulan", 364]] as const).map(([l, d]) => (
            <Link key={l} href={withFrom(addDaysKey(f.to, -d))} className="rounded-full border border-slate-300 px-2.5 py-1 dark:border-slate-700">{l}</Link>
          ))}
        </div>
      </form>

      <nav className="mb-6 flex flex-wrap gap-1 border-b border-slate-200 dark:border-slate-800">
        {TABS.map(([k, l]) => (
          <Link key={k} href={`?${q}&tab=${k}`} className={cn("-mb-px border-b-2 px-3 py-2 text-sm", k === tab ? "border-brand-600 font-medium text-brand-700 dark:text-brand-400" : "border-transparent text-slate-600 hover:text-slate-900 dark:text-slate-400")}>{l}</Link>
        ))}
      </nav>

      {tab === "ringkasan" && <Summary r={r} />}
      {tab === "pendapatan" && <Revenue r={r} />}
      {tab === "pelanggan" && <Customers r={r} />}
      {tab === "piutang" && <Receivables r={r} />}
      {tab === "refund" && <Refunds r={r} />}
      {tab === "simulator" && <Simulators r={r} />}
      {tab === "instruktur" && <Instructors r={r} />}

      <Card title="Data mentah (CSV)" className="mt-8">
        <div className="flex flex-wrap gap-4 text-sm">
          {[["bookings", "Booking"], ["payments", "Pembayaran"], ["users", "Pengguna"], ["audit", "Audit log"]].map(([t, l]) => (
            <a key={t} href={`/api/reports/export?type=${t}&from=${f.from}&to=${f.to}`} className="text-brand-700 hover:underline">{l}</a>
          ))}
        </div>
      </Card>
    </>
  );
}

function Summary({ r }: { r: Report }) {
  const k = r.kpi;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat label="Nilai layanan (incl. PPN)" value={fmtIdr(k.serviceValue)} hint={<Delta v={k.change.serviceValue} />} />
        <Stat label="Kas masuk" value={fmtIdr(k.cashIn)} hint={<Delta v={k.change.cashIn} />} />
        <Stat label="Piutang berjalan" value={fmtIdr(k.outstanding)} hint={`${r.receivables.length} tagihan`} />
        <Stat label="Refund dibayar" value={fmtIdr(k.refundPaid)} hint={k.refundPending ? `${fmtIdr(k.refundPending)} masih diproses` : undefined} />
        <Stat label="Sesi terkonfirmasi/selesai" value={k.sessions} hint={<Delta v={k.change.sessions} />} />
        <Stat label="Jam simulator terpakai (aktual)" value={`${h1(k.simHours)} jam`} hint={<>{k.guestHours > 0 && <span className="mr-1">+ tamu {h1(k.guestHours)} jam ·</span>}<Delta v={k.change.simHours} /></>} />
        <Stat label="Utilisasi rata-rata" value={`${h1(k.utilization)}%`} hint="dari 8 jam operasional/hari/unit" />
        <Stat label="Batal / kedaluwarsa / ditolak" value={`${k.cancellations} / ${k.expiredBookings} / ${k.rejected}`} />
      </div>
      <div className="grid gap-6 xl:grid-cols-[3fr_2fr]">
        <Card title={`Tren ${r.trend.granularity === "month" ? "bulanan" : "harian"}: nilai layanan vs kas masuk`}>
          <TrendColumns points={r.trend.points.map((p) => ({ label: p.label, values: [p.value, p.cash] }))} series={["Nilai layanan", "Kas masuk"]} />
        </Card>
        <Card title="Komposisi per jenis pelanggan">
          <ShareBar parts={r.bySegment.map((s) => ({ label: s.label, value: s.value }))} />
          <div className="mt-4"><AggTable rows={r.bySegment} first="Pelanggan" /></div>
        </Card>
      </div>
      <Card title="Catatan otomatis">
        <ul className="list-disc space-y-1 pl-5 text-sm">{r.notes.map((n) => <li key={n}>{n}</li>)}</ul>
      </Card>
    </div>
  );
}

/** Tabel ringkas untuk kartu setengah lebar: angka rata kanan, tidak terpotong. */
function MiniTable({ head, rows, empty = "Belum ada data" }: { head: string[]; rows: (string | number)[][]; empty?: string }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 text-xs uppercase text-slate-500 dark:border-slate-800">
          <tr>{head.map((h, i) => <th key={h} className={cn("py-2 pr-3 font-medium", i ? "text-right" : "text-left")}>{h}</th>)}</tr>
        </thead>
        <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
          {rows.length ? rows.map((r, i) => (
            <tr key={i}>{r.map((c, j) => <td key={j} className={cn("py-2 pr-3", j ? "whitespace-nowrap text-right tabular-nums" : "")}>{c}</td>)}</tr>
          )) : <tr><td colSpan={head.length} className="py-6 text-center text-slate-500">{empty}</td></tr>}
        </tbody>
      </table>
    </div>
  );
}

function AggTable({ rows, first = "Kelompok" }: { rows: Report["bySegment"]; first?: string }) {
  return <MiniTable head={[first, "Sesi", "Peserta", "Jam", "Nilai"]} rows={rows.map((a) => [a.label, a.sessions, a.persons, h1(a.hours), fmtIdr(a.value)])} />;
}

const bars = (rows: Report["bySegment"]) => rows.map((a) => ({ label: a.label, value: a.value, display: compactIdr(a.value), hint: `${a.label}: ${fmtIdr(a.value)} · ${a.sessions} sesi · ${h1(a.hours)} jam` }));

function Revenue({ r }: { r: Report }) {
  const k = r.kpi;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Nilai layanan" value={fmtIdr(k.serviceValue)} />
        <Stat label="DPP" value={fmtIdr(k.dpp)} />
        <Stat label="PPN" value={fmtIdr(k.ppn)} />
        <Stat label="Rata-rata per sesi" value={fmtIdr(k.avgValuePerSession)} />
      </div>
      <Card title={`Nilai layanan per ${r.trend.granularity === "month" ? "bulan" : "hari"}`}>
        <TrendColumns points={r.trend.points.map((p) => ({ label: p.label, values: [p.value] }))} series={["Nilai layanan"]} />
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Per program / produk"><HBar rows={bars(r.byProduct)} /><div className="mt-4"><AggTable rows={r.byProduct} first="Produk" /></div></Card>
        <Card title="Per jenis pelanggan"><HBar rows={bars(r.bySegment)} /><div className="mt-4"><AggTable rows={r.bySegment} first="Pelanggan" /></div></Card>
        <Card title="Per pesawat"><HBar rows={bars(r.byAircraft)} /><div className="mt-4"><AggTable rows={r.byAircraft} first="Pesawat" /></div></Card>
        <Card title="Per perangkat & jenis sewa">
          <HBar rows={bars(r.byDevice)} />
          <div className="mt-4"><HBar rows={bars(r.byLease)} slot={1} /></div>
          <div className="mt-4"><AggTable rows={[...r.byDevice, ...r.byLease]} /></div>
        </Card>
      </div>
    </div>
  );
}

function Customers({ r }: { r: Report }) {
  const cs = r.customerStats;
  const table = (rows: Report["customers"]) => <MiniTable head={["Pelanggan", "Sesi", "Jam", "Nilai"]} rows={rows.map((c) => [c.label, c.sessions, h1(c.hours), fmtIdr(c.value)])} empty="Belum ada" />;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label="Pelanggan aktif" value={cs.total} />
        <Stat label="Pelanggan baru" value={cs.newCustomers} hint="booking pertamanya di periode ini" />
        <Stat label="Pelanggan repeat" value={cs.returning} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Maskapai / perusahaan teratas"><HBar rows={r.topCompanies.map((c) => ({ label: c.label, value: c.value, display: compactIdr(c.value) }))} /><div className="mt-4">{table(r.topCompanies)}</div></Card>
        <Card title="Perorangan teratas"><HBar rows={r.topIndividuals.map((c) => ({ label: c.label, value: c.value, display: compactIdr(c.value) }))} slot={1} /><div className="mt-4">{table(r.topIndividuals)}</div></Card>
      </div>
      <Card title="Pemakaian kuota kontrak perusahaan">
        <Table head={["Perusahaan", "Periode", "Kuota (jam)", "Terpakai", ""]} empty="Tidak ada kuota di periode ini">
          {r.quotaUse.map((x) => <tr key={x.company + x.period}><Td>{x.company}</Td><Td>{x.period}</Td><Td>{x.quota}</Td><Td>{h1(x.used)}</Td><Td className="w-48"><Meter pct={x.pct} /></Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

function Receivables({ r }: { r: Report }) {
  const p = r.paymentsInfo;
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <Stat label="Piutang berjalan" value={fmtIdr(r.kpi.outstanding)} />
        <Stat label="Sesi perusahaan belum diinvoice" value={fmtIdr(r.kpi.unbilled)} hint={`${r.kpi.unbilledSessions} sesi`} />
        <Stat label="Invoice perusahaan terbuka" value={p.openInvoices} hint={p.overdueInvoices ? `${p.overdueInvoices} lewat jatuh tempo` : "tidak ada yang lewat"} />
        <Stat label="Menunggu bayar" value={p.waitingPayment} />
        <Stat label="Menunggu validasi finance" value={p.waitingValidation} />
        <Stat label="Kedaluwarsa (periode ini)" value={p.expiredCount} hint={fmtIdr(p.expiredAmount)} />
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Umur piutang"><HBar rows={r.agingBuckets.map((a) => ({ label: a.label, value: a.amount, display: `${compactIdr(a.amount)} · ${a.count} tagihan` }))} /></Card>
        <Card title="Kas masuk per metode bayar"><HBar rows={bars(r.byMethod)} slot={2} /></Card>
      </div>
      <Card title="Daftar piutang">
        <Table head={["Invoice", "Booking", "Pelanggan", "Jenis", "Status", "Jatuh tempo", "Lewat", "Nilai"]} empty="Tidak ada piutang">
          {r.receivables.map((x) => <tr key={x.invoice}><Td>{x.invoice}</Td><Td>{x.booking}</Td><Td>{x.customer}</Td><Td>{x.segment}</Td><Td>{x.status}</Td><Td>{fmtShortDate(x.dueAt)}</Td><Td>{x.overdueDays ? `${x.overdueDays} hari` : "-"}</Td><Td>{fmtIdr(x.amount)}</Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

function Refunds({ r }: { r: Report }) {
  return (
    <div className="space-y-6">
      <div className="grid gap-4 sm:grid-cols-4">
        <Stat label="Refund diajukan" value={r.refundRows.length} />
        <Stat label="Refund dibayar" value={fmtIdr(r.kpi.refundPaid)} />
        <Stat label="Refund diproses" value={fmtIdr(r.kpi.refundPending)} />
        <Stat label="Booking dibatalkan" value={r.kpi.cancellations} />
      </div>
      <Card title="Alasan pembatalan"><HBar rows={r.cancelReasons.map((c) => ({ label: c.label, value: c.sessions, display: `${c.sessions}` }))} slot={1} empty="Tidak ada pembatalan" /></Card>
      <Card title="Daftar refund">
        <Table head={["Tanggal", "Booking", "Pelanggan", "Kebijakan", "Status", "Alasan", "Nilai"]} empty="Tidak ada refund">
          {r.refundRows.map((x, i) => <tr key={i}><Td>{fmtShortDate(x.date)}</Td><Td>{x.booking}</Td><Td>{x.customer}</Td><Td>{x.policyPercent}%</Td><Td>{x.status}</Td><Td>{x.reason}</Td><Td>{fmtIdr(x.amount)}</Td></tr>)}
        </Table>
      </Card>
    </div>
  );
}

function Simulators({ r }: { r: Report }) {
  return (
    <div className="space-y-6">
      <Card title="Utilisasi per unit simulator">
        <Table head={["Unit", "Mode", "Sesi", "Jam terpakai / kapasitas", "Tamu", "Downtime", "Utilisasi", "Utilisasi jam tersedia", "Nilai"]} empty="Tidak ada simulator">
          {r.units.map((s) => (
            <tr key={s.id}><Td>{s.name}</Td><Td>{s.modes}</Td><Td>{s.sessions}</Td><Td>{h1(s.used)} / {s.capacity}</Td><Td>{h1(s.guest)} jam</Td><Td>{h1(s.downtime)} jam</Td><Td className="w-40"><Meter pct={s.utilization} /></Td><Td>{h1(s.availableUtil)}%</Td><Td>{fmtIdr(s.value)}</Td></tr>
          ))}
        </Table>
        <p className="mt-2 text-xs text-slate-500">Jam = jam aktual di perangkat (termasuk pemakaian tamu). Kapasitas = jumlah hari × 8 jam operasional per unit fisik; FFS dan FTD adalah mode di unit yang sama sehingga berbagi kapasitas. &quot;Utilisasi jam tersedia&quot; tidak menghitung jam maintenance.</p>
      </Card>
      <Card title="Rincian per mode (FFS/FTD)">
        <Table head={["Mode", "Unit", "Sesi", "Jam terpakai", "Tamu", "Porsi dari kapasitas unit", "Nilai"]} empty="Tidak ada simulator">
          {r.simulators.map((s) => (
            <tr key={s.id}><Td>{s.name}</Td><Td>{s.unitName}</Td><Td>{s.sessions}</Td><Td>{h1(s.used)} jam</Td><Td>{h1(s.guest)} jam</Td><Td>{h1(s.share)}%</Td><Td>{fmtIdr(s.value)}</Td></tr>
          ))}
        </Table>
      </Card>
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="Per sesi"><HBar rows={r.bySession.map((s) => ({ label: s.label, value: s.sessions, display: `${s.sessions} sesi` }))} /></Card>
        <Card title="Per hari dalam seminggu"><HBar rows={r.byWeekday.map((s) => ({ label: s.label, value: s.sessions, display: `${s.sessions} sesi` }))} slot={2} /></Card>
      </div>
    </div>
  );
}

function Instructors({ r }: { r: Report }) {
  return (
    <div className="space-y-6">
      {r.wetWithoutInstructor > 0 && <p className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200">{r.wetWithoutInstructor} sesi wet lease di periode ini belum punya instruktur.</p>}
      <Card title="Jam mengajar per instruktur">
        <HBar rows={r.instructors.map((i) => ({ label: i.name, value: i.hours, display: `${h1(i.hours)} jam` }))} />
        <div className="mt-4">
          <Table head={["Instruktur", "Sesi", "Selesai", "Jam", "Menolak penugasan"]} empty="Belum ada">
            {r.instructors.map((i) => <tr key={i.id}><Td>{i.name}</Td><Td>{i.sessions}</Td><Td>{i.completed}</Td><Td>{h1(i.hours)}</Td><Td>{i.declines}</Td></tr>)}
          </Table>
        </div>
      </Card>
    </div>
  );
}
