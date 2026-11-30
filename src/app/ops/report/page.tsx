import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Stat, Table, Td } from "@/components/ui";
import { BarList } from "@/components/ops/bars";
import { buildOpsReport, CATEGORY_LABEL, parseOpsFilter } from "@/lib/ops-report";
import { opsUnits } from "@/lib/ops-calendar";
import { fmtTime } from "@/lib/time";

export const metadata = { title: "Laporan operasional" };

const n1 = (n: number) => n.toLocaleString("id-ID", { maximumFractionDigits: 1 });

/** Laporan operasional petugas 142: tanpa harga/pembayaran/invoice; jam = jam aktual. */
export default async function OpsReportPage({ searchParams }: PageProps<"/ops/report">) {
  await requireRole("OPS142", "ADMIN");
  const sp = await searchParams;
  const f = parseOpsFilter(sp);
  const [r, units] = await Promise.all([buildOpsReport(f), opsUnits()]);
  const qs = new URLSearchParams({ from: f.from, to: f.to, ...(f.unitId ? { unit: f.unitId } : {}) }).toString();
  const k = r.kpi;
  const inputCls = "rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
  return (
    <>
      <PageHeader
        title="Laporan operasional"
        subtitle="Pemakaian simulator berdasarkan jam aktual di perangkat. Tidak memuat data keuangan."
        actions={
          <>
            <a href={`/api/ops/report/xlsx?${qs}`} className="rounded-xl bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800">Unduh Excel</a>
            <a href={`/api/ops/report/pptx?${qs}`} className="rounded-xl bg-gold-500 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:brightness-95">Unduh ringkasan PPT</a>
          </>
        }
      />
      <form className="mb-6 flex flex-wrap items-end gap-2 rounded-2xl bg-white p-4 shadow-[0_1px_2px_rgb(15_23_42/0.04)] ring-1 ring-slate-200">
        <label className="text-xs font-medium text-slate-600">Dari<input type="date" name="from" defaultValue={f.from} className={`block ${inputCls}`} /></label>
        <label className="text-xs font-medium text-slate-600">Sampai<input type="date" name="to" defaultValue={f.to} className={`block ${inputCls}`} /></label>
        <label className="text-xs font-medium text-slate-600">Unit
          <select name="unit" defaultValue={f.unitId ?? ""} className={`block ${inputCls}`}>
            <option value="">Semua unit</option>
            {units.map((u) => <option key={u.id} value={u.id}>{u.code} · {u.name}</option>)}
          </select>
        </label>
        <button className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white">Terapkan</button>
      </form>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Jam terpakai (aktual)" value={`${n1(k.totalHours)} jam`} hint={`Jadwal ${n1(k.scheduledHours)} jam`} />
        <Stat label="Sesi booking" value={k.sessions} hint={`${k.wetSessions} training · ${k.drySessions} dry · ${k.persons} peserta`} />
        <Stat label="Tamu" value={k.guestUses} hint={`${n1(k.guestHours)} jam`} />
        <Stat label="Utilisasi" value={`${n1(k.utilization)}%`} hint={`Slot dibuka ${n1(k.openedHours)} jam · terisi ${n1(k.fillRate)}%`} />
      </div>
      {r.notes.length > 0 && (
        <ul className="mb-6 list-disc space-y-1 rounded-2xl bg-brand-50 py-3 pl-8 pr-4 text-sm text-brand-900">
          {r.notes.map((x) => <li key={x}>{x}</li>)}
        </ul>
      )}
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card title="Per kategori (jam aktual)">
          <BarList rows={r.byCategory.map((c) => ({ label: `${c.label} · ${c.sessions}×`, value: c.hours, tone: c.key === "WET" ? "bg-brand-600" : c.key === "DRY" ? "bg-sky-500" : "bg-violet-600" }))} unit="jam" />
        </Card>
        <Card title="Per unit">
          <Table head={["Unit", "Training", "Dry", "Tamu", "Maint.", "Utilisasi"]}>
            {r.byUnit.map((u) => (
              <tr key={u.key}><Td className="font-medium">{u.label}</Td><Td>{n1(u.wet)}</Td><Td>{n1(u.dry)}</Td><Td>{n1(u.guest)}</Td><Td>{n1(u.maintenance)}</Td><Td>{n1(u.utilization)}%</Td></tr>
            ))}
          </Table>
        </Card>
      </div>
      <div className="mb-6 grid gap-6 lg:grid-cols-2">
        <Card title={`Tren ${r.trendMonthly ? "bulanan" : "harian"}`}>
          <BarList rows={r.trend.map((t) => ({ label: t.label, value: t.wet + t.dry + t.guest, tone: "bg-brand-600" }))} unit="jam" />
        </Card>
        <Card title="Instruktur">
          <Table head={["Instruktur", "Sesi", "Peserta", "Jam"]} empty="Belum ada sesi berinstruktur.">
            {r.instructors.map((i) => <tr key={i.name}><Td className="font-medium">{i.name}</Td><Td>{i.sessions}</Td><Td>{i.persons}</Td><Td>{n1(i.hours)}</Td></tr>)}
          </Table>
        </Card>
      </div>
      <Card title={`Detail pemakaian (${r.sessions.length})`}>
        <Table head={["Tanggal", "Unit", "Kategori", "Pemesan / tamu", "Program / tujuan", "Jadwal", "Aktual", "Jam", "Instruktur"]} empty="Belum ada pemakaian pada periode ini.">
          {r.sessions.slice(0, 300).map((s) => (
            <tr key={s.id}>
              <Td className="whitespace-nowrap">{s.date}</Td>
              <Td>{s.unit} {s.mode}</Td>
              <Td>{CATEGORY_LABEL[s.category]}</Td>
              <Td>{s.who}{s.company && <div className="text-xs text-slate-500">{s.company}</div>}</Td>
              <Td>{s.what}</Td>
              <Td className="whitespace-nowrap">{fmtTime(s.scheduledStart)}–{fmtTime(s.scheduledEnd)}</Td>
              <Td className={`whitespace-nowrap ${s.edited ? "font-semibold text-brand-800" : ""}`}>{fmtTime(s.actualStart)}–{fmtTime(s.actualEnd)}{s.startDeltaMin >= 15 && <div className="text-xs text-amber-700">+{s.startDeltaMin} mnt</div>}</Td>
              <Td>{n1(s.hours)}</Td>
              <Td className="text-xs">{s.instructor ?? "-"}</Td>
            </tr>
          ))}
        </Table>
        {r.sessions.length > 300 && <p className="mt-2 text-xs text-slate-500">Menampilkan 300 baris pertama. Data lengkap ada di file Excel.</p>}
      </Card>
    </>
  );
}
