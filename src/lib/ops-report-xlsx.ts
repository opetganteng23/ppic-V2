import "server-only";
import ExcelJS from "exceljs";
import type { OpsReport } from "./ops-report";
import { CATEGORY_LABEL } from "./ops-report";
import { fmtTime, wibDateKey } from "./time";
import { DEVIATION_KIND_LABEL, USAGE_REASON_LABEL } from "./usage-deviation";

const NAVY = "FF0B2A5B";
const BAND = "FFEEF3FB";
const NUM1 = "#,##0.0";
const NUM2 = "#,##0.00";
const PCT = '0.0"%"';

type Col = { header: string; key: string; width?: number; fmt?: string };

/** Excel operasional (tanpa data keuangan). Semua jam = jam aktual di perangkat. */
export async function buildOpsXlsx(r: OpsReport) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SAFE AI Flight Training & Assessment System";
  wb.created = r.generatedAt;

  const title = (ws: ExcelJS.Worksheet, text: string) => {
    ws.addRow([text]).font = { bold: true, size: 14, color: { argb: NAVY } };
    ws.addRow([`Periode ${r.filter.from} s/d ${r.filter.to} · ${r.filterLabel} · jam = jam aktual di perangkat`]).font = { italic: true, color: { argb: "FF5B6577" } };
    ws.addRow([]);
  };
  const table = (ws: ExcelJS.Worksheet, cols: Col[], rows: Record<string, unknown>[], opts: { heading?: string; total?: string[] } = {}) => {
    if (opts.heading) ws.addRow([opts.heading]).font = { bold: true, size: 12, color: { argb: NAVY } };
    const head = ws.addRow(cols.map((c) => c.header));
    head.eachCell((c) => {
      c.font = { bold: true, color: { argb: "FFFFFFFF" } };
      c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: NAVY } };
      c.alignment = { vertical: "middle", wrapText: true };
    });
    const first = head.number;
    rows.forEach((row, i) => {
      const r0 = ws.addRow(cols.map((c) => row[c.key] ?? ""));
      cols.forEach((c, j) => {
        const cell = r0.getCell(j + 1);
        if (c.fmt) cell.numFmt = c.fmt;
        if (i % 2) cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BAND } };
      });
    });
    if (opts.total && rows.length) {
      const tr = ws.addRow(cols.map((c, j) => (j === 0 ? "Total" : opts.total!.includes(c.key) ? { formula: `SUM(${colL(j + 1)}${first + 1}:${colL(j + 1)}${first + rows.length})` } : "")));
      tr.font = { bold: true };
      cols.forEach((c, j) => { if (c.fmt) tr.getCell(j + 1).numFmt = c.fmt; });
    }
    cols.forEach((c, j) => {
      const col = ws.getColumn(j + 1);
      col.width = Math.max(col.width ?? 10, c.width ?? Math.max(12, c.header.length + 2));
    });
    ws.addRow([]);
  };
  const k = r.kpi;

  {
    const ws = wb.addWorksheet("Ringkasan", { views: [{ showGridLines: false }] });
    title(ws, "Laporan Operasional SAFE AI Flight Training & Assessment System · PPI Curug");
    table(ws, [{ header: "Indikator", key: "k", width: 44 }, { header: "Nilai", key: "v", width: 16 }], [
      { k: "Sesi booking (terkonfirmasi/selesai)", v: k.sessions },
      { k: "  · Training (wet)", v: k.wetSessions },
      { k: "  · Dry lease", v: k.drySessions },
      { k: "Peserta training", v: k.persons },
      { k: "Pemakaian tamu", v: k.guestUses },
      { k: "Jam terpakai (aktual) – total", v: Number(k.totalHours.toFixed(2)) },
      { k: "  · Training (wet)", v: Number(k.wetHours.toFixed(2)) },
      { k: "  · Dry lease", v: Number(k.dryHours.toFixed(2)) },
      { k: "  · Tamu", v: Number(k.guestHours.toFixed(2)) },
      { k: "Jam sesuai jadwal", v: Number(k.scheduledHours.toFixed(2)) },
      { k: "Jam maintenance", v: Number(k.maintenanceHours.toFixed(2)) },
      { k: "Jam slot dibuka", v: Number(k.openedHours.toFixed(2)) },
      { k: "Keterisian slot dibuka (%)", v: Number(k.fillRate.toFixed(1)) },
      { k: `Utilisasi (%) = jam aktual ÷ (hari × 8 jam × unit)`, v: Number(k.utilization.toFixed(1)) },
      { k: "Sesi dengan jam aktual diubah", v: k.edited },
      { k: "Sesi mulai terlambat ≥15 menit", v: k.lateStarts },
      { k: "Log aktual: sesi dicatat", v: r.deviation.recorded },
      { k: "Log aktual: menit pemakaian lebih", v: r.deviation.overMin },
      { k: "Log aktual: menit pemakaian kurang", v: r.deviation.underMin },
      { k: `Log aktual: selisih di atas ambang (> ${r.deviation.thresholdMin} mnt)`, v: r.deviation.beyond },
      { k: "Log aktual: menabrak jadwal lain", v: r.deviation.conflicts },
    ]);
    if (r.notes.length) {
      ws.addRow(["Catatan"]).font = { bold: true, color: { argb: NAVY } };
      for (const n of r.notes) ws.addRow([`• ${n}`]);
    }
  }
  {
    const ws = wb.addWorksheet("Per unit");
    title(ws, "Jam aktual per unit");
    table(ws, [
      { header: "Unit", key: "label", width: 34 }, { header: "Sesi", key: "sessions", fmt: "#,##0" },
      { header: "Training (jam)", key: "wet", fmt: NUM1 }, { header: "Dry (jam)", key: "dry", fmt: NUM1 }, { header: "Tamu (jam)", key: "guest", fmt: NUM1 },
      { header: "FFS (jam)", key: "ffs", fmt: NUM1 }, { header: "FTD (jam)", key: "ftd", fmt: NUM1 },
      { header: "Total (jam)", key: "total", fmt: NUM1 }, { header: "Maintenance (jam)", key: "maintenance", fmt: NUM1 }, { header: "Utilisasi", key: "utilization", fmt: PCT },
    ], r.byUnit as unknown as Record<string, unknown>[], { total: ["sessions", "wet", "dry", "guest", "ffs", "ftd", "total", "maintenance"] });
    table(ws, [{ header: "Kategori", key: "label", width: 24 }, { header: "Sesi", key: "sessions", fmt: "#,##0" }, { header: "Jam aktual", key: "hours", fmt: NUM1 }], r.byCategory, { heading: "Per kategori", total: ["sessions", "hours"] });
  }
  {
    const ws = wb.addWorksheet("Tren");
    title(ws, `Tren jam aktual ${r.trendMonthly ? "bulanan" : "harian"}`);
    table(ws, [{ header: r.trendMonthly ? "Bulan" : "Tanggal", key: "label", width: 16 }, { header: "Training", key: "wet", fmt: NUM1 }, { header: "Dry", key: "dry", fmt: NUM1 }, { header: "Tamu", key: "guest", fmt: NUM1 }], r.trend, { total: ["wet", "dry", "guest"] });
  }
  {
    const ws = wb.addWorksheet("Instruktur");
    title(ws, "Jam mengajar instruktur (jam aktual)");
    table(ws, [{ header: "Instruktur", key: "name", width: 30 }, { header: "Sesi", key: "sessions", fmt: "#,##0" }, { header: "Peserta", key: "persons", fmt: "#,##0" }, { header: "Jam", key: "hours", fmt: NUM1 }], r.instructors, { total: ["sessions", "persons", "hours"] });
  }
  {
    const ws = wb.addWorksheet("Detail sesi");
    title(ws, "Detail pemakaian (booking & tamu)");
    table(ws, [
      { header: "Tanggal", key: "date", width: 12 }, { header: "Unit", key: "unit", width: 10 }, { header: "Mode", key: "mode", width: 7 },
      { header: "Kategori", key: "cat", width: 16 }, { header: "Pemesan / tamu", key: "who", width: 26 }, { header: "Perusahaan", key: "company", width: 24 },
      { header: "Program / tujuan", key: "what", width: 28 }, { header: "Peserta", key: "persons", fmt: "#,##0" },
      { header: "Jadwal", key: "sched", width: 13 }, { header: "Aktual", key: "actual", width: 13 }, { header: "Jam jadwal", key: "scheduledHours", fmt: NUM2 }, { header: "Jam aktual", key: "hours", fmt: NUM2 },
      { header: "Selisih mulai (mnt)", key: "startDeltaMin", fmt: "#,##0" }, { header: "Instruktur", key: "instructor", width: 24 }, { header: "Status", key: "status", width: 14 },
    ], r.sessions.map((s) => ({
      ...s,
      cat: CATEGORY_LABEL[s.category],
      sched: `${fmtTime(s.scheduledStart)}–${fmtTime(s.scheduledEnd)}`,
      actual: `${fmtTime(s.actualStart)}–${fmtTime(s.actualEnd)}${wibDateKey(s.actualStart) !== s.date ? ` (${wibDateKey(s.actualStart)})` : ""}`,
      company: s.company ?? "",
      instructor: s.instructor ?? "",
      persons: s.category === "GUEST" ? "" : s.persons,
    })), { total: ["scheduledHours", "hours"] });
  }
  {
    const dv = r.deviation;
    const ws = wb.addWorksheet("Log aktual");
    title(ws, "Log aktual penggunaan alat: selisih jam aktual vs booking");
    ws.addRow([`Ambang alasan wajib: lebih dari ${dv.thresholdMin} menit. Lebih/kurang = selisih durasi (menit). Tagihan tidak berubah; data disiapkan untuk dampak biaya.`]).font = { italic: true, color: { argb: "FF5B6577" } };
    ws.addRow([]);
    const unitCols: Col[] = [
      { header: "Unit", key: "label", width: 34 }, { header: "Sesi", key: "sessions", fmt: "#,##0" }, { header: "Dicatat", key: "recorded", fmt: "#,##0" },
      { header: "Sesi lebih", key: "over", fmt: "#,##0" }, { header: "Sesi kurang", key: "under", fmt: "#,##0" },
      { header: "Menit lebih", key: "overMin", fmt: "#,##0" }, { header: "Menit kurang", key: "underMin", fmt: "#,##0" }, { header: "Netto (mnt)", key: "netMin", fmt: "#,##0" },
      { header: "Di atas ambang", key: "beyond", fmt: "#,##0" }, { header: "Menabrak jadwal", key: "conflicts", fmt: "#,##0" }, { header: "Lewat, belum dicatat", key: "unrecordedPast", fmt: "#,##0" },
    ];
    table(ws, unitCols, dv.byUnit as unknown as Record<string, unknown>[], { heading: "Per unit", total: ["sessions", "recorded", "over", "under", "overMin", "underMin", "netMin", "beyond", "conflicts", "unrecordedPast"] });
    table(ws, [{ header: "Alasan", key: "label", width: 34 }, { header: "Sesi", key: "count", fmt: "#,##0" }, { header: "Menit lebih", key: "overMin", fmt: "#,##0" }, { header: "Menit kurang", key: "underMin", fmt: "#,##0" }], dv.byReason, { heading: "Per alasan", total: ["count", "overMin", "underMin"] });
    table(ws, [{ header: r.trendMonthly ? "Bulan" : "Tanggal", key: "label", width: 16 }, { header: "Dicatat", key: "recorded", fmt: "#,##0" }, { header: "Menit lebih", key: "overMin", fmt: "#,##0" }, { header: "Menit kurang", key: "underMin", fmt: "#,##0" }, { header: "Netto (mnt)", key: "netMin", fmt: "#,##0" }], dv.trend, { heading: `Per periode (${r.trendMonthly ? "bulanan" : "harian"})`, total: ["recorded", "overMin", "underMin", "netMin"] });
    table(ws, [
      { header: "Tanggal", key: "date", width: 12 }, { header: "Unit", key: "unit", width: 10 }, { header: "Mode", key: "mode", width: 7 }, { header: "Kategori", key: "cat", width: 16 },
      { header: "Pemesan / tamu", key: "who", width: 26 }, { header: "Jadwal", key: "sched", width: 13 }, { header: "Aktual", key: "actual", width: 16 },
      { header: "Selisih mulai (mnt)", key: "startDiffMin", fmt: "#,##0" }, { header: "Selisih selesai (mnt)", key: "endDiffMin", fmt: "#,##0" }, { header: "Selisih durasi (mnt)", key: "durationDiffMin", fmt: "#,##0" },
      { header: "Lebih/kurang", key: "kindLabel", width: 12 }, { header: "Di atas ambang", key: "beyondLabel", width: 10 }, { header: "Alasan", key: "reasonLabel", width: 20 }, { header: "Catatan", key: "note", width: 32 },
      { header: "Menabrak", key: "conflictLabel", width: 32 }, { header: "Dicatat oleh", key: "recordedBy", width: 20 }, { header: "Waktu catat", key: "recordedAtLabel", width: 17 },
    ], r.sessions.filter((s) => s.edited || s.unrecordedPast).map((s) => ({
      ...s,
      cat: CATEGORY_LABEL[s.category],
      sched: `${fmtTime(s.scheduledStart)}–${fmtTime(s.scheduledEnd)}`,
      actual: s.edited ? `${fmtTime(s.actualStart)}–${fmtTime(s.actualEnd)}${wibDateKey(s.actualStart) !== s.date ? ` (${wibDateKey(s.actualStart)})` : ""}` : "Belum dicatat",
      startDiffMin: s.edited ? s.startDiffMin : "",
      endDiffMin: s.edited ? s.endDiffMin : "",
      durationDiffMin: s.edited ? s.durationDiffMin : "",
      kindLabel: s.edited ? DEVIATION_KIND_LABEL[s.kind] : "",
      beyondLabel: s.edited && s.beyondThreshold ? "Ya" : "",
      reasonLabel: s.reason ? USAGE_REASON_LABEL[s.reason] : "",
      note: s.note ?? "",
      conflictLabel: s.conflicts.join("; "),
      recordedBy: s.recordedBy ?? "",
      recordedAtLabel: s.recordedAt ? `${wibDateKey(s.recordedAt)} ${fmtTime(s.recordedAt)}` : "",
    })), { heading: "Detail log per sesi (dicatat atau sudah lewat)", total: ["durationDiffMin"] });
  }
  {
    const ws = wb.addWorksheet("Maintenance");
    title(ws, "Downtime maintenance");
    table(ws, [{ header: "Unit", key: "unit", width: 12 }, { header: "Mulai", key: "s", width: 18 }, { header: "Selesai", key: "e", width: 18 }, { header: "Jam (dalam periode)", key: "hours", fmt: NUM1 }, { header: "Catatan", key: "note", width: 36 }],
      r.maintenance.map((m) => ({ ...m, s: `${wibDateKey(m.startAt)} ${fmtTime(m.startAt)}`, e: `${wibDateKey(m.endAt)} ${fmtTime(m.endAt)}`, note: m.note ?? "" })), { total: ["hours"] });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function colL(n: number) {
  let s = "";
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}
