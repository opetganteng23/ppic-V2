import "server-only";
import ExcelJS from "exceljs";
import type { Report } from "./reports";
import { STATUS_ID } from "./reports";
import { SEGMENT_LABEL, type Segment } from "./reports-shared";
import { actualHours, wibDateKey } from "./time";

const NAVY = "FF0B2A5B";
const BAND = "FFEEF3FB";
const IDR = '"Rp" #,##0';
const NUM1 = "#,##0.0";
const PCT = '0.0"%"';

type Col = { header: string; key: string; width?: number; fmt?: string };

/** Ekspor Excel multi-sheet: angka sama persis dengan halaman laporan dan PPT. */
export async function buildReportXlsx(r: Report) {
  const wb = new ExcelJS.Workbook();
  wb.creator = "SAFE AI Flight Training & Assessment System";
  wb.created = r.generatedAt;

  const title = (ws: ExcelJS.Worksheet, text: string, sub?: string) => {
    ws.addRow([text]).font = { bold: true, size: 14, color: { argb: NAVY } };
    ws.addRow([sub ?? `Periode ${r.filter.from} s/d ${r.filter.to} · ${r.filterLabel}`]).font = { italic: true, color: { argb: "FF5B6577" } };
    ws.addRow([]);
  };

  /** Tabel berformat: header gelap, baris berselang, format angka per kolom. */
  const table = (ws: ExcelJS.Worksheet, cols: Col[], rows: Record<string, unknown>[], opts: { heading?: string; total?: string[] } = {}) => {
    if (opts.heading) {
      ws.addRow([opts.heading]).font = { bold: true, size: 12, color: { argb: NAVY } };
    }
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
      tr.eachCell((c) => (c.border = { top: { style: "thin" } }));
    }
    cols.forEach((c, j) => {
      const col = ws.getColumn(j + 1);
      col.width = Math.max(col.width ?? 10, c.width ?? Math.max(12, c.header.length + 2));
    });
    ws.addRow([]);
    return first;
  };

  const aggCols = (first: string): Col[] => [
    { header: first, key: "label", width: 34 },
    { header: "Sesi", key: "sessions", fmt: "#,##0" },
    { header: "Peserta", key: "persons", fmt: "#,##0" },
    { header: "Jam", key: "hours", fmt: NUM1 },
    { header: "Nilai (Rp)", key: "value", fmt: IDR, width: 18 },
  ];
  const aggTotal = ["sessions", "persons", "hours", "value"];

  // 1. Ringkasan
  {
    const ws = wb.addWorksheet("Ringkasan", { views: [{ showGridLines: false }] });
    title(ws, "Laporan Finance & Operasional SAFE AI Flight Training & Assessment System · PPI Curug");
    const k = r.kpi;
    const ch = (v: number | null) => (v == null ? "-" : `${v >= 0 ? "+" : ""}${v.toFixed(1)}%`);
    table(ws, [{ header: "Indikator", key: "k", width: 36 }, { header: "Nilai", key: "v", width: 22 }, { header: "Periode lalu", key: "p", width: 20 }, { header: "Perubahan", key: "c", width: 14 }], [
      { k: "Nilai layanan (incl. PPN)", v: k.serviceValue, p: k.prev.serviceValue, c: ch(k.change.serviceValue) },
      { k: "DPP", v: k.dpp },
      { k: "PPN", v: k.ppn },
      { k: "Kas masuk", v: k.cashIn, p: k.prev.cashIn, c: ch(k.change.cashIn) },
      { k: "Piutang berjalan (posisi saat ini)", v: k.outstanding },
      { k: "Sesi perusahaan belum diinvoice (posisi saat ini)", v: k.unbilled },
      { k: "Refund dibayar", v: k.refundPaid },
      { k: "Refund masih diproses", v: k.refundPending },
      { k: "Rata-rata nilai per sesi", v: Math.round(k.avgValuePerSession) },
    ].map((x) => x), {});
    ws.eachRow((row, n) => { if (n > 4 && n < 13) { row.getCell(2).numFmt = IDR; row.getCell(3).numFmt = IDR; } });
    table(ws, [{ header: "Operasional", key: "k", width: 36 }, { header: "Nilai", key: "v" }, { header: "Periode lalu", key: "p" }, { header: "Perubahan", key: "c" }], [
      { k: "Sesi terkonfirmasi/selesai", v: k.sessions, p: k.prev.sessions, c: ch(k.change.sessions) },
      { k: "Peserta", v: k.participants },
      { k: "Jam simulator terpakai", v: Math.round(k.simHours * 10) / 10, p: Math.round(k.prev.simHours * 10) / 10, c: ch(k.change.simHours) },
      { k: "Utilisasi rata-rata (%)", v: Math.round(k.utilization * 10) / 10 },
      { k: "Dibatalkan", v: k.cancellations },
      { k: "Kedaluwarsa (tidak dibayar)", v: k.expiredBookings },
      { k: "Ditolak", v: k.rejected },
    ]);
    ws.addRow(["Catatan"]).font = { bold: true, size: 12, color: { argb: NAVY } };
    r.notes.forEach((n) => (ws.addRow([`• ${n}`]).getCell(1).alignment = { wrapText: false }));
    ws.addRow([]);
    ws.addRow(["Definisi: nilai layanan = harga sesi terkonfirmasi/selesai yang jadwalnya di periode; kas masuk = pembayaran lunas di periode; utilisasi = jam terpakai ÷ (hari × 8 jam × unit)."]).font = { italic: true, size: 9, color: { argb: "FF5B6577" } };
  }

  // 2. Tren
  {
    const ws = wb.addWorksheet("Tren", { views: [{ state: "frozen", ySplit: 4 }] });
    title(ws, `Tren ${r.trend.granularity === "month" ? "bulanan" : "harian"}`);
    table(ws, [{ header: r.trend.granularity === "month" ? "Bulan" : "Tanggal", key: "key", width: 14 }, { header: "Nilai layanan", key: "value", fmt: IDR, width: 18 }, { header: "Kas masuk", key: "cash", fmt: IDR, width: 18 }, { header: "Sesi", key: "sessions" }, { header: "Jam", key: "hours", fmt: NUM1 }], r.trend.points, { total: ["value", "cash", "sessions", "hours"] });
  }

  // 3. Pendapatan
  {
    const ws = wb.addWorksheet("Pendapatan");
    title(ws, "Komposisi pendapatan");
    table(ws, aggCols("Jenis pelanggan"), r.bySegment, { heading: "Per jenis pelanggan", total: aggTotal });
    table(ws, aggCols("Program / produk"), r.byProduct, { heading: "Per program / produk", total: aggTotal });
    table(ws, aggCols("Pesawat"), r.byAircraft, { heading: "Per pesawat", total: aggTotal });
    table(ws, aggCols("Perangkat"), r.byDevice, { heading: "Per perangkat", total: aggTotal });
    table(ws, aggCols("Jenis sewa"), r.byLease, { heading: "Dry vs wet lease", total: aggTotal });
  }

  // 4. Pelanggan
  {
    const ws = wb.addWorksheet("Pelanggan");
    title(ws, "Pelanggan", `Aktif ${r.customerStats.total} · baru ${r.customerStats.newCustomers} · repeat ${r.customerStats.returning}`);
    const cols: Col[] = [{ header: "Pelanggan", key: "label", width: 36 }, { header: "Jenis", key: "seg", width: 24 }, { header: "Sesi", key: "sessions" }, { header: "Peserta", key: "persons" }, { header: "Jam", key: "hours", fmt: NUM1 }, { header: "Nilai (Rp)", key: "value", fmt: IDR, width: 18 }];
    table(ws, cols, r.customers.map((c) => ({ ...c, seg: SEGMENT_LABEL[c.segment] })), { heading: "Semua pelanggan (urut nilai)", total: ["sessions", "persons", "hours", "value"] });
    table(ws, [{ header: "Perusahaan", key: "company", width: 32 }, { header: "Periode", key: "period", width: 26 }, { header: "Kuota (jam)", key: "quota" }, { header: "Terpakai (jam)", key: "used", fmt: NUM1 }, { header: "Terpakai (%)", key: "pct", fmt: PCT }], r.quotaUse, { heading: "Kuota kontrak" });
  }

  // 5. Piutang
  {
    const ws = wb.addWorksheet("Piutang", { views: [{ state: "frozen", ySplit: 4 }] });
    title(ws, "Piutang & pembayaran", `Posisi ${wibDateKey(r.generatedAt)} · ${r.filterLabel}`);
    table(ws, [{ header: "Umur", key: "label", width: 20 }, { header: "Tagihan", key: "count" }, { header: "Nilai (Rp)", key: "amount", fmt: IDR, width: 18 }], r.agingBuckets, { heading: "Umur piutang", total: ["count", "amount"] });
    table(ws, [{ header: "Invoice", key: "invoice", width: 22 }, { header: "Booking", key: "booking", width: 22 }, { header: "Pelanggan", key: "customer", width: 30 }, { header: "Jenis", key: "segment", width: 22 }, { header: "Status", key: "status", width: 18 }, { header: "Dibuat", key: "created", width: 12 }, { header: "Jatuh tempo", key: "due", width: 12 }, { header: "Lewat jatuh tempo (hari)", key: "overdueDays", width: 14 }, { header: "Nilai (Rp)", key: "amount", fmt: IDR, width: 18 }], r.receivables.map((x) => ({ ...x, created: wibDateKey(x.createdAt), due: wibDateKey(x.dueAt) })), { heading: "Daftar piutang", total: ["amount"] });
    table(ws, [{ header: "Metode", key: "label", width: 22 }, { header: "Transaksi", key: "sessions" }, { header: "Kas masuk (Rp)", key: "value", fmt: IDR, width: 18 }], r.byMethod, { heading: "Kas masuk per metode", total: ["sessions", "value"] });
  }

  // 6. Refund & pembatalan
  {
    const ws = wb.addWorksheet("Refund & batal");
    title(ws, "Refund & pembatalan");
    table(ws, [{ header: "Tanggal", key: "date", width: 12 }, { header: "Booking", key: "booking", width: 22 }, { header: "Pelanggan", key: "customer", width: 30 }, { header: "Kebijakan (%)", key: "policyPercent" }, { header: "Status", key: "status" }, { header: "Alasan", key: "reason", width: 36 }, { header: "Nilai (Rp)", key: "amount", fmt: IDR, width: 18 }], r.refundRows.map((x) => ({ ...x, date: wibDateKey(x.date) })), { heading: "Refund", total: ["amount"] });
    table(ws, [{ header: "Alasan pembatalan", key: "label", width: 40 }, { header: "Booking", key: "sessions" }, { header: "Nilai batal (Rp)", key: "value", fmt: IDR, width: 18 }], r.cancelReasons, { heading: "Alasan pembatalan", total: ["sessions", "value"] });
  }

  // 7. Simulator
  {
    const ws = wb.addWorksheet("Simulator");
    title(ws, "Utilisasi simulator", `Kapasitas = ${r.days} hari × 8 jam operasional per unit`);
    table(ws, [{ header: "Unit fisik", key: "name", width: 26 }, { header: "Pesawat", key: "category" }, { header: "Mode", key: "modes" }, { header: "Sesi", key: "sessions" }, { header: "Jam terpakai (aktual)", key: "used", fmt: NUM1 }, { header: "Tamu (jam)", key: "guest", fmt: NUM1 }, { header: "Kapasitas (jam)", key: "capacity" }, { header: "Downtime (jam)", key: "downtime", fmt: NUM1 }, { header: "Utilisasi (%)", key: "utilization", fmt: PCT }, { header: "Utilisasi jam tersedia (%)", key: "availableUtil", fmt: PCT }, { header: "Nilai (Rp)", key: "value", fmt: IDR, width: 18 }], r.units, { heading: "Per unit fisik", total: ["sessions", "used", "guest", "capacity", "downtime", "value"] });
    table(ws, [{ header: "Mode", key: "name", width: 26 }, { header: "Unit", key: "unitName", width: 22 }, { header: "Perangkat", key: "device" }, { header: "Sesi", key: "sessions" }, { header: "Jam terpakai (aktual)", key: "used", fmt: NUM1 }, { header: "Tamu (jam)", key: "guest", fmt: NUM1 }, { header: "Porsi kapasitas unit (%)", key: "share", fmt: PCT }, { header: "Nilai (Rp)", key: "value", fmt: IDR, width: 18 }], r.simulators, { heading: "Rincian per mode (berbagi kapasitas unit)", total: ["sessions", "used", "guest", "value"] });
    table(ws, aggCols("Sesi"), r.bySession, { heading: "Per sesi" });
    table(ws, aggCols("Hari"), r.byWeekday, { heading: "Per hari dalam seminggu" });
  }

  // 8. Instruktur
  {
    const ws = wb.addWorksheet("Instruktur");
    title(ws, "Jam mengajar instruktur", r.wetWithoutInstructor ? `${r.wetWithoutInstructor} sesi wet lease belum punya instruktur` : undefined);
    table(ws, [{ header: "Instruktur", key: "name", width: 30 }, { header: "Sesi", key: "sessions" }, { header: "Selesai", key: "completed" }, { header: "Jam", key: "hours", fmt: NUM1 }, { header: "Menolak penugasan", key: "declines" }], r.instructors, { total: ["sessions", "completed", "hours", "declines"] });
  }

  // 9–10. Data mentah
  {
    const ws = wb.addWorksheet("Data booking", { views: [{ state: "frozen", ySplit: 1 }] });
    const cols: Col[] = [
      { header: "Kode", key: "code", width: 22 }, { header: "Tanggal", key: "date", width: 12 }, { header: "Jam", key: "time", width: 12 }, { header: "Status", key: "status", width: 18 },
      { header: "Pelanggan", key: "customer", width: 30 }, { header: "Jenis pelanggan", key: "segment", width: 22 }, { header: "Pilot", key: "pilot", width: 24 },
      { header: "Pesawat", key: "category" }, { header: "Perangkat", key: "device" }, { header: "Simulator", key: "sim", width: 22 }, { header: "Sewa", key: "lease" }, { header: "Program", key: "program", width: 24 },
      { header: "Peserta", key: "persons" }, { header: "Jam", key: "hours", fmt: NUM1 }, { header: "Diskon (Rp)", key: "discount", fmt: IDR }, { header: "PPN (%)", key: "tax" }, { header: "Nilai (Rp)", key: "value", fmt: IDR, width: 18 }, { header: "Alasan batal", key: "cancel", width: 30 },
    ];
    const first = table(ws, cols, r.raw.bookings.map((b) => {
      const c = b.company ?? b.user.company;
      return {
        code: b.code, date: wibDateKey(b.startAt), time: `${hm(b.startAt)}–${hm(b.endAt)}`, status: STATUS_ID[b.status] ?? b.status,
        customer: c?.name ?? b.user.profile?.fullName ?? b.user.username, segment: SEGMENT_LABEL[(c?.kind ?? "PERSONAL") as Segment], pilot: b.pilotName ?? b.user.profile?.fullName ?? "",
        category: b.simulator.category, device: b.simulator.deviceType, sim: b.simulator.name, lease: b.leaseType, program: b.program?.name ?? "",
        persons: b.personCount, hours: actualHours(b), discount: b.discountAmount, tax: b.taxPercent, value: b.priceAmount ?? 0, cancel: b.cancelReason ?? "",
      };
    }));
    ws.autoFilter = { from: { row: first, column: 1 }, to: { row: first, column: cols.length } };
  }
  {
    const ws = wb.addWorksheet("Data pembayaran", { views: [{ state: "frozen", ySplit: 1 }] });
    const cols: Col[] = [{ header: "Invoice", key: "inv", width: 22 }, { header: "Booking", key: "code", width: 22 }, { header: "Pelanggan", key: "customer", width: 30 }, { header: "Metode", key: "method" }, { header: "Jenis", key: "kind" }, { header: "Dibayar", key: "paid", width: 12 }, { header: "Status", key: "status" }, { header: "No. faktur pajak", key: "tax", width: 22 }, { header: "Nilai (Rp)", key: "amount", fmt: IDR, width: 18 }];
    // Sama dengan kartu "Kas masuk": pembayaran booking + pelunasan invoice perusahaan.
    const invAmount = (i: Report["raw"]["paidInvoices"][number]) => (r.filter.category ? i.bookings.filter((b) => b.simulator.category === r.filter.category).reduce((s, b) => s + (b.priceAmount ?? 0), 0) : i.total);
    const first = table(ws, cols, [
      ...r.raw.cashPayments.map((p) => {
        const c = p.booking.company ?? p.booking.user.company;
        return { inv: p.invoiceNumber, code: p.booking.code, customer: c?.name ?? p.booking.user.profile?.fullName ?? p.booking.user.username, method: p.method, kind: p.kind, paid: p.paidAt ? wibDateKey(p.paidAt) : "", status: p.status, tax: p.taxInvoiceNumber ?? "", amount: p.amount };
      }),
      ...r.raw.paidInvoices.map((i) => ({ inv: i.number, code: "", customer: i.company.name, method: i.method ?? "", kind: "INVOICE PERUSAHAAN", paid: i.paidAt ? wibDateKey(i.paidAt) : "", status: i.status, tax: i.taxInvoiceNumber ?? "", amount: invAmount(i) })),
    ].sort((a, b) => a.paid.localeCompare(b.paid)), { total: ["amount"] });
    ws.autoFilter = { from: { row: first, column: 1 }, to: { row: first, column: cols.length } };
  }

  return Buffer.from(await wb.xlsx.writeBuffer({ useSharedStrings: false, zip: { compression: "DEFLATE", compressionOptions: { level: 1 } } } as ExcelJS.XlsxWriteOptions));
}

function colL(n: number) {
  let s = "";
  while (n > 0) { const m = (n - 1) % 26; s = String.fromCharCode(65 + m) + s; n = Math.floor((n - 1) / 26); }
  return s;
}
const hm = (d: Date) => new Date(d.getTime() + 7 * 3600_000).toISOString().slice(11, 16);
