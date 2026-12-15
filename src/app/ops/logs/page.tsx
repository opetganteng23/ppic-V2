import Link from "next/link";
import { requireRole } from "@/lib/auth";
import { Badge, Card, PageHeader, Stat, Table, Td } from "@/components/ui";
import { buildOpsReport, CATEGORY_LABEL, parseOpsFilter, type SessionRow } from "@/lib/ops-report";
import { opsUnits } from "@/lib/ops-calendar";
import { fmtDateTime, fmtTime, wibDateKey } from "@/lib/time";
import { DEVIATION_KIND_LABEL, fmtDiff, USAGE_REASON_LABEL, USAGE_REASONS } from "@/lib/usage-deviation";

export const metadata = { title: "Log aktual penggunaan alat" };

const STATUS = [
  { value: "", label: "Semua sesi" },
  { value: "recorded", label: "Sudah dicatat" },
  { value: "unrecorded", label: "Sudah lewat, belum dicatat" },
  { value: "over", label: "Pemakaian lebih" },
  { value: "under", label: "Pemakaian kurang" },
  { value: "beyond", label: "Selisih di atas ambang" },
  { value: "conflict", label: "Menabrak jadwal lain" },
] as const;

function matches(r: SessionRow, status: string, cat: string, reason: string) {
  if (cat && r.category !== cat) return false;
  if (reason && (reason === "NONE" ? r.reason !== null || !r.edited : r.reason !== reason)) return false;
  switch (status) {
    case "recorded": return r.edited;
    case "unrecorded": return r.unrecordedPast;
    case "over": return r.edited && r.kind === "OVER";
    case "under": return r.edited && r.kind === "UNDER";
    case "beyond": return r.edited && r.beyondThreshold;
    case "conflict": return r.conflicts.length > 0;
    default: return true;
  }
}

const diffCls = (m: number) => (m > 0 ? "text-amber-700" : m < 0 ? "text-sky-700" : "text-slate-500");

/**
 * Log aktual penggunaan alat (petugas 142 & admin): jam booking vs jam aktual per sesi, selisih menit,
 * alasan, siapa yang mencatat. Tanpa data keuangan. Pencatatan dilakukan dari kalender (klik sesi).
 */
export default async function OpsLogsPage({ searchParams }: PageProps<"/ops/logs">) {
  await requireRole("OPS142", "ADMIN");
  const sp = await searchParams;
  const f = parseOpsFilter(sp);
  const v = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const status = STATUS.some((s) => s.value === v("status")) ? v("status") : "";
  const cat = ["WET", "DRY", "GUEST"].includes(v("cat")) ? v("cat") : "";
  const reason = [...USAGE_REASONS, "NONE"].includes(v("reason") as never) ? v("reason") : "";
  const [r, units] = await Promise.all([buildOpsReport(f), opsUnits()]);
  const rows = r.sessions.filter((s) => matches(s, status, cat, reason));
  const d = r.deviation;
  const qs = new URLSearchParams({ from: f.from, to: f.to, ...(f.unitId ? { unit: f.unitId } : {}) }).toString();
  const inputCls = "rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm";
  return (
    <>
      <PageHeader
        title="Log aktual penggunaan alat"
        subtitle={`Jam booking vs jam aktual di perangkat per sesi. Dicatat petugas 142 tanpa persetujuan admin; setiap perubahan tercatat di jejak audit. Alasan wajib bila selisih lebih dari ${d.thresholdMin} menit. Tagihan tidak berubah.`}
        actions={<a href={`/api/ops/report/xlsx?${qs}`} className="rounded-xl bg-emerald-700 px-3.5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-emerald-800">Unduh Excel</a>}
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
        <label className="text-xs font-medium text-slate-600">Kategori
          <select name="cat" defaultValue={cat} className={`block ${inputCls}`}>
            <option value="">Semua</option>
            {(["WET", "DRY", "GUEST"] as const).map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-600">Status
          <select name="status" defaultValue={status} className={`block ${inputCls}`}>
            {STATUS.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
          </select>
        </label>
        <label className="text-xs font-medium text-slate-600">Alasan
          <select name="reason" defaultValue={reason} className={`block ${inputCls}`}>
            <option value="">Semua</option>
            {USAGE_REASONS.map((x) => <option key={x} value={x}>{USAGE_REASON_LABEL[x]}</option>)}
            <option value="NONE">Tanpa alasan</option>
          </select>
        </label>
        <button className="rounded-xl bg-brand-700 px-4 py-2 text-sm font-semibold text-white">Terapkan</button>
      </form>

      <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Sesi dicatat" value={`${d.recorded} / ${d.sessions}`} hint={`${d.unrecordedPast} sesi lewat belum dicatat`} />
        <Stat label="Pemakaian lebih" value={fmtDiff(d.overMin)} hint={`${d.over} sesi`} />
        <Stat label="Pemakaian kurang" value={fmtDiff(-d.underMin)} hint={`${d.under} sesi`} />
        <Stat label={`Di atas ambang ${d.thresholdMin} mnt`} value={d.beyond} hint={`${d.conflicts} menabrak jadwal lain`} />
      </div>

      <Card title={`Daftar log (${rows.length})`}>
        <Table head={["Tanggal", "Unit", "Kategori", "Pemesan / tamu", "Jadwal", "Aktual", "Selisih mulai / selesai", "Durasi", "Alasan & catatan", "Dicatat", ""]} empty="Tidak ada sesi yang cocok dengan filter.">
          {rows.slice(0, 500).map((s) => (
            <tr key={s.id} className={s.conflicts.length ? "bg-amber-50/60" : undefined}>
              <Td className="whitespace-nowrap">{s.date}</Td>
              <Td className="whitespace-nowrap">{s.unit} {s.mode}</Td>
              <Td>{CATEGORY_LABEL[s.category]}</Td>
              <Td>{s.who}{s.company && <div className="text-xs text-slate-500">{s.company}</div>}</Td>
              <Td className="whitespace-nowrap">{fmtTime(s.scheduledStart)}–{fmtTime(s.scheduledEnd)}</Td>
              <Td className="whitespace-nowrap">
                {s.edited ? <b className="text-brand-800">{fmtTime(s.actualStart)}–{fmtTime(s.actualEnd)}</b> : s.unrecordedPast ? <Badge tone="amber">Belum dicatat</Badge> : <span className="text-slate-400">= jadwal</span>}
                {s.edited && wibDateKey(s.actualStart) !== s.date && <div className="text-xs text-slate-500">mulai {wibDateKey(s.actualStart)}</div>}
              </Td>
              <Td className="whitespace-nowrap text-xs">{s.edited ? <><span className={diffCls(s.startDiffMin)}>{fmtDiff(s.startDiffMin)}</span> / <span className={diffCls(s.endDiffMin)}>{fmtDiff(s.endDiffMin)}</span></> : "-"}</Td>
              <Td className="whitespace-nowrap">
                {s.edited ? <><b className={diffCls(s.durationDiffMin)}>{fmtDiff(s.durationDiffMin)}</b> <span className="text-xs text-slate-500">{DEVIATION_KIND_LABEL[s.kind]}</span></> : "-"}
                {s.edited && s.beyondThreshold && <div><Badge tone="amber">&gt; {d.thresholdMin} mnt</Badge></div>}
              </Td>
              <Td className="text-xs">
                {s.reason ? <b>{USAGE_REASON_LABEL[s.reason]}</b> : s.edited && s.beyondThreshold ? <span className="text-red-600">Tanpa alasan (data lama)</span> : null}
                {s.note && <div className="text-slate-600">{s.note}</div>}
                {s.conflicts.length > 0 && <div className="mt-1 text-amber-800">Menabrak: {s.conflicts.join("; ")}</div>}
              </Td>
              <Td className="whitespace-nowrap text-xs">{s.recordedBy ?? (s.edited ? "-" : "")}{s.recordedAt && <div className="text-slate-500">{fmtDateTime(s.recordedAt)}</div>}</Td>
              <Td><Link className="text-xs font-medium text-brand-700 hover:underline" href={`/ops?unit=${s.unitId}&date=${s.date}&open=${s.id}`}>{s.edited ? "Ubah" : "Catat"}</Link></Td>
            </tr>
          ))}
        </Table>
        {rows.length > 500 && <p className="mt-2 text-xs text-slate-500">Menampilkan 500 baris pertama. Data lengkap ada di file Excel.</p>}
        <p className="mt-3 text-xs text-slate-500">Selisih mulai/selesai: + berarti lebih lambat dari jadwal. Durasi: + pemakaian lebih lama dari booking, − lebih singkat. Riwayat perubahan tiap sesi (siapa, kapan, nilai sebelum/sesudah) ada di tombol &quot;Riwayat perubahan&quot; saat mencatat.</p>
      </Card>
    </>
  );
}
