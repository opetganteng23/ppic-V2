import "server-only";
import PptxGenJS from "pptxgenjs";
import type { Report } from "./reports";
import { SEGMENT_LABEL } from "./reports-shared";

/**
 * Executive summary .pptx otomatis dari data laporan yang sama dengan dashboard & Excel.
 * 16:9, chart native PowerPoint (bisa diedit), palet biru-oranye yang aman buta warna.
 */
const C = { navy: "0B2A5B", ink: "14213D", soft: "5B6577", card: "EEF3FB", line: "D6DEEA", blue: "257DE0", orange: "F47230", aqua: "00B894", yellow: "F2A600", white: "FFFFFF", cloud: "F8FAFD", green: "2E7D32", red: "C2412D" };
const FONT = "Calibri";
const SERIES = [C.blue, C.orange, C.aqua, C.yellow];

const ID = (n: number, d = 0) => n.toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
const RP = (n: number) => `Rp ${ID(Math.round(n))}`;
const RPc = (n: number) => (Math.abs(n) >= 1e9 ? `Rp ${ID(n / 1e9, 1)} M` : Math.abs(n) >= 1e6 ? `Rp ${ID(n / 1e6, 1)} jt` : RP(n));
const tgl = (key: string) => new Date(`${key}T00:00:00+07:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });

export async function buildReportPptx(r: Report) {
  const p = new PptxGenJS();
  p.layout = "LAYOUT_WIDE"; // 13.33 × 7.5 in
  p.author = "SAFE AI Flight Training & Assessment System";
  p.company = "Politeknik Penerbangan Indonesia Curug";
  const period = `${tgl(r.filter.from)} – ${tgl(r.filter.to)}`;
  p.title = `Executive Summary Simulator ${period}`;
  p.theme = { headFontFace: FONT, bodyFontFace: FONT };

  p.defineSlideMaster({
    title: "CONTENT",
    background: { color: C.cloud },
    objects: [
      { rect: { x: 0, y: 7.1, w: 13.33, h: 0.4, fill: { color: C.navy } } },
      { text: { text: `SAFE AI Flight Training & Assessment System · PPI Curug · Executive Summary · ${period} · ${r.filterLabel}`, options: { x: 0.5, y: 7.12, w: 11, h: 0.36, fontFace: FONT, fontSize: 9, color: C.white, valign: "middle", margin: 0 } } },
    ],
    slideNumber: { x: 12.3, y: 7.14, w: 0.6, h: 0.3, fontFace: FONT, fontSize: 9, color: C.white, align: "right" },
  });

  const T = (s: PptxGenJS.Slide, text: string | PptxGenJS.TextProps[], o: PptxGenJS.TextPropsOptions) => s.addText(text as never, { fontFace: FONT, color: C.ink, margin: 0, valign: "top", ...o });
  const slide = (head: string, sub?: string) => {
    const s = p.addSlide({ masterName: "CONTENT" });
    s.addShape(p.ShapeType.rect, { x: 0.5, y: 0.45, w: 0.09, h: 0.6, fill: { color: C.orange }, line: { color: C.orange, width: 0 } });
    T(s, head, { x: 0.75, y: 0.38, w: 12, h: 0.5, fontSize: 26, bold: true, color: C.navy, valign: "middle" });
    if (sub) T(s, sub, { x: 0.75, y: 0.88, w: 12, h: 0.3, fontSize: 12, color: C.blue, valign: "middle" });
    return s;
  };
  const card = (s: PptxGenJS.Slide, x: number, y: number, w: number, h: number, value: string, label: string, hint?: string, hintColor = C.soft) => {
    s.addShape(p.ShapeType.roundRect, { x, y, w, h, fill: { color: C.white }, line: { color: C.line, width: 0.75 }, rectRadius: 0.08 });
    T(s, label.toUpperCase(), { x: x + 0.18, y: y + 0.14, w: w - 0.36, h: 0.25, fontSize: 9, bold: true, color: C.soft, charSpacing: 1 });
    T(s, value, { x: x + 0.18, y: y + 0.4, w: w - 0.36, h: 0.5, fontSize: 22, bold: true, color: C.navy, fit: "shrink" });
    if (hint) T(s, hint, { x: x + 0.18, y: y + h - 0.38, w: w - 0.36, h: 0.25, fontSize: 9.5, color: hintColor });
  };
  const delta = (v: number | null) => (v == null ? { t: "tidak ada data periode lalu", c: C.soft } : { t: `${v >= 0 ? "▲" : "▼"} ${ID(Math.abs(v), 1)}% vs periode lalu`, c: v >= 0 ? C.green : C.red });
  const head = (cols: string[], align: PptxGenJS.HAlign[] = []) => cols.map((t, i) => ({ text: t, options: { bold: true, color: C.white, fill: { color: C.navy }, align: align[i] ?? "left" } }));
  const tbl = (s: PptxGenJS.Slide, cols: string[], rows: string[][], o: { x: number; y: number; w: number; colW?: number[]; align?: PptxGenJS.HAlign[]; fontSize?: number }) => {
    const body = rows.map((row, i) => row.map((t, j) => ({ text: t, options: { align: o.align?.[j] ?? "left", fill: { color: i % 2 ? C.card : C.white } } })));
    s.addTable([head(cols, o.align), ...body], { x: o.x, y: o.y, w: o.w, colW: o.colW, fontFace: FONT, fontSize: o.fontSize ?? 10, color: C.ink, valign: "middle", rowH: 0.3, border: { type: "solid", color: C.line, pt: 0.5 }, margin: [0.03, 0.08, 0.03, 0.08] });
  };
  const empty = (s: PptxGenJS.Slide, x: number, y: number, w: number, text = "Belum ada data pada periode ini.") => T(s, text, { x, y, w, h: 0.4, fontSize: 13, color: C.soft, italic: true });
  const barH = (s: PptxGenJS.Slide, rows: { label: string; value: number }[], o: { x: number; y: number; w: number; h: number; color?: string; fmt?: string; title?: string }) => {
    if (!rows.length || rows.every((x) => !x.value)) return empty(s, o.x, o.y + 0.4, o.w);
    const data = [...rows].reverse();
    s.addChart(p.ChartType.bar, [{ name: o.title ?? "Nilai", labels: data.map((x) => x.label), values: data.map((x) => x.value) }], {
      x: o.x, y: o.y, w: o.w, h: o.h, barDir: "bar", chartColors: [o.color ?? C.blue], barGapWidthPct: 60,
      showValue: true, dataLabelFormatCode: o.fmt ?? "#,##0", dataLabelFontSize: 9, dataLabelColor: C.ink, dataLabelPosition: "outEnd",
      catAxisLabelFontSize: 10, catAxisLabelColor: C.ink, catAxisLabelFontFace: FONT, valAxisHidden: true, valGridLine: { style: "none" }, catGridLine: { style: "none" },
      showTitle: !!o.title, title: o.title, titleFontSize: 12, titleColor: C.navy, titleFontFace: FONT, showLegend: false,
    });
  };
  const k = r.kpi;
  const IDRFMT = '#,##0.0,," jt"';

  // 1. Sampul
  {
    const s = p.addSlide();
    s.background = { color: C.navy };
    s.addShape(p.ShapeType.rect, { x: 0, y: 0, w: 0.25, h: 7.5, fill: { color: C.orange }, line: { color: C.orange, width: 0 } });
    T(s, "SAFE AI FLIGHT TRAINING & ASSESSMENT SYSTEM · PPI CURUG", { x: 0.9, y: 1.4, w: 11, h: 0.35, fontSize: 13, bold: true, color: C.orange, charSpacing: 3 });
    T(s, "Executive Summary", { x: 0.9, y: 2.0, w: 11, h: 0.9, fontSize: 44, bold: true, color: C.white });
    T(s, "Laporan Finance & Operasional Simulator", { x: 0.9, y: 2.9, w: 11, h: 0.6, fontSize: 26, color: "C9D6EA" });
    T(s, period, { x: 0.9, y: 3.8, w: 11, h: 0.5, fontSize: 22, bold: true, color: C.white });
    T(s, r.filterLabel, { x: 0.9, y: 4.3, w: 11, h: 0.4, fontSize: 14, color: "C9D6EA" });
    T(s, [
      { text: `${RPc(k.serviceValue)} nilai layanan`, options: { bold: true, color: C.white, breakLine: true } },
      { text: `${ID(k.sessions)} sesi · ${ID(k.simHours, 1)} jam simulator · utilisasi ${ID(k.utilization, 1)}%`, options: { color: "C9D6EA" } },
    ], { x: 0.9, y: 5.2, w: 11, h: 0.8, fontSize: 16 });
    T(s, `Dibuat otomatis oleh sistem booking simulator pada ${r.generatedAt.toLocaleString("id-ID", { day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Jakarta" })} WIB`, { x: 0.9, y: 6.7, w: 11, h: 0.3, fontSize: 10, italic: true, color: "9FB2D0" });
  }

  // 2. Ringkasan eksekutif
  {
    const s = slide("Ringkasan eksekutif", `${r.days} hari · dibanding ${r.days} hari sebelumnya`);
    const cards: [string, string, { t: string; c: string } | string][] = [
      [RPc(k.serviceValue), "Nilai layanan (incl. PPN)", delta(k.change.serviceValue)],
      [RPc(k.cashIn), "Kas masuk", delta(k.change.cashIn)],
      [RPc(k.outstanding), "Piutang berjalan", `${r.receivables.length} tagihan`],
      [RPc(k.refundPaid), "Refund dibayar", k.refundPending ? `${RPc(k.refundPending)} diproses` : `${r.refundRows.length} pengajuan`],
      [ID(k.sessions), "Sesi terkonfirmasi/selesai", delta(k.change.sessions)],
      [`${ID(k.simHours, 1)} jam`, "Jam simulator", delta(k.change.simHours)],
      [`${ID(k.utilization, 1)}%`, "Utilisasi rata-rata", "8 jam operasional/hari/unit"],
      [`${k.cancellations} / ${k.expiredBookings}`, "Batal / kedaluwarsa", `${k.rejected} ditolak`],
    ];
    cards.forEach(([v, l, h], i) => {
      const hh = typeof h === "string" ? { t: h, c: C.soft } : h;
      card(s, 0.5 + (i % 4) * 3.1, 1.4 + Math.floor(i / 4) * 1.45, 2.95, 1.3, v, l, hh.t, hh.c);
    });
    s.addShape(p.ShapeType.roundRect, { x: 0.5, y: 4.4, w: 12.33, h: 2.5, fill: { color: C.navy }, line: { color: C.navy, width: 0 }, rectRadius: 0.08 });
    T(s, "Poin utama", { x: 0.8, y: 4.55, w: 11, h: 0.35, fontSize: 14, bold: true, color: C.orange });
    T(s, r.notes.slice(0, 5).map((n) => ({ text: n, options: { bullet: true, breakLine: true } })), { x: 0.8, y: 4.95, w: 11.8, h: 1.85, fontSize: 12.5, color: C.white, paraSpaceAfter: 4, fit: "shrink" });
  }

  // 3. Tren
  {
    const s = slide(`Tren ${r.trend.granularity === "month" ? "bulanan" : "harian"}`, "Nilai layanan (jadwal sesi) dan kas masuk (tanggal bayar)");
    const pts = r.trend.points;
    if (pts.some((x) => x.value || x.cash)) {
      s.addChart(p.ChartType.bar, [{ name: "Nilai layanan", labels: pts.map((x) => x.label), values: pts.map((x) => x.value) }, { name: "Kas masuk", labels: pts.map((x) => x.label), values: pts.map((x) => x.cash) }], {
        x: 0.5, y: 1.35, w: 8.6, h: 5.5, barDir: "col", barGrouping: "clustered", chartColors: [C.blue, C.orange], barGapWidthPct: 50,
        showLegend: true, legendPos: "t", legendFontSize: 11, legendFontFace: FONT,
        valAxisLabelFormatCode: '#,##0,,"jt"', valAxisLabelFontSize: 9, catAxisLabelFontSize: pts.length > 20 ? 7 : 9, valGridLine: { color: "E5E9F0", size: 0.5 }, catGridLine: { style: "none" },
      });
    } else empty(s, 0.5, 1.6, 8.6);
    tbl(s, ["Indikator", "Periode ini", "Periode lalu"], [
      ["Nilai layanan", RPc(k.serviceValue), RPc(k.prev.serviceValue)],
      ["Kas masuk", RPc(k.cashIn), RPc(k.prev.cashIn)],
      ["Sesi", ID(k.sessions), ID(k.prev.sessions)],
      ["Jam simulator", ID(k.simHours, 1), ID(k.prev.simHours, 1)],
      ["Rata-rata/sesi", RPc(k.avgValuePerSession), "-"],
    ], { x: 9.4, y: 1.5, w: 3.45, colW: [1.25, 1.1, 1.1], align: ["left", "right", "right"], fontSize: 9.5 });
    T(s, [{ text: "DPP ", options: { bold: true } }, { text: `${RP(k.dpp)}`, options: { breakLine: true } }, { text: "PPN ", options: { bold: true } }, { text: RP(k.ppn) }], { x: 9.4, y: 3.6, w: 3.45, h: 0.7, fontSize: 11 });
  }

  // 4. Komposisi per jenis pelanggan & program
  {
    const s = slide("Komposisi pendapatan", "Siapa yang membeli dan produk apa yang dibeli");
    if (r.bySegment.length) {
      s.addChart(p.ChartType.doughnut, [{ name: "Jenis pelanggan", labels: r.bySegment.map((x) => x.label), values: r.bySegment.map((x) => x.value) }], {
        x: 0.4, y: 1.3, w: 4.6, h: 3.6, holeSize: 58, chartColors: SERIES, showLegend: true, legendPos: "b", legendFontSize: 10, legendFontFace: FONT,
        showPercent: true, showValue: false, dataLabelColor: C.white, dataLabelFontSize: 10, showTitle: true, title: "Per jenis pelanggan", titleFontSize: 12, titleColor: C.navy, titleFontFace: FONT,
      });
      tbl(s, ["Jenis", "Sesi", "Nilai"], r.bySegment.map((x) => [x.label, ID(x.sessions), RPc(x.value)]), { x: 0.5, y: 5.05, w: 4.5, colW: [2.2, 0.8, 1.5], align: ["left", "right", "right"], fontSize: 9.5 });
    } else empty(s, 0.5, 1.6, 4.5);
    barH(s, r.byProduct.slice(0, 8).map((x) => ({ label: x.label, value: x.value })), { x: 5.4, y: 1.3, w: 7.5, h: 5.6, title: "Per program / produk (juta Rp)", fmt: IDRFMT });
  }

  // 5. Pesawat, perangkat, jenis sewa
  {
    const s = slide("Pesawat, perangkat & jenis sewa");
    barH(s, r.byAircraft.map((x) => ({ label: x.label, value: x.value })), { x: 0.5, y: 1.3, w: 4.0, h: 2.6, title: "Per pesawat (juta Rp)", fmt: IDRFMT });
    barH(s, r.byDevice.map((x) => ({ label: x.label, value: x.value })), { x: 4.7, y: 1.3, w: 4.0, h: 2.6, title: "Per perangkat (juta Rp)", fmt: IDRFMT, color: C.orange });
    barH(s, r.byLease.map((x) => ({ label: x.label, value: x.value })), { x: 8.9, y: 1.3, w: 4.0, h: 2.6, title: "Dry vs wet (juta Rp)", fmt: IDRFMT, color: C.aqua });
    const rows = [...r.byAircraft, ...r.byDevice, ...r.byLease];
    if (rows.length) tbl(s, ["Kelompok", "Sesi", "Peserta", "Jam", "Nilai"], rows.map((x) => [x.label, ID(x.sessions), ID(x.persons), ID(x.hours, 1), RP(x.value)]), { x: 0.5, y: 4.15, w: 12.33, colW: [4.5, 1.6, 1.6, 1.6, 3.03], align: ["left", "right", "right", "right", "right"], fontSize: 10 });
  }

  // 6. Pelanggan
  {
    const cs = r.customerStats;
    const s = slide("Pelanggan teratas", `${cs.total} pelanggan aktif · ${cs.newCustomers} baru · ${cs.returning} repeat`);
    T(s, "Maskapai / perusahaan", { x: 0.5, y: 1.3, w: 6, h: 0.3, fontSize: 13, bold: true, color: C.navy });
    if (r.topCompanies.length) tbl(s, ["#", "Pelanggan", "Jenis", "Sesi", "Nilai"], r.topCompanies.slice(0, 10).map((c, i) => [String(i + 1), c.label, SEGMENT_LABEL[c.segment], ID(c.sessions), RPc(c.value)]), { x: 0.5, y: 1.65, w: 6.05, colW: [0.35, 2.35, 1.45, 0.6, 1.3], align: ["center", "left", "left", "right", "right"], fontSize: 9.5 });
    else empty(s, 0.5, 1.7, 6);
    T(s, "Perorangan", { x: 6.8, y: 1.3, w: 6, h: 0.3, fontSize: 13, bold: true, color: C.navy });
    if (r.topIndividuals.length) tbl(s, ["#", "Nama", "Sesi", "Jam", "Nilai"], r.topIndividuals.slice(0, 10).map((c, i) => [String(i + 1), c.label, ID(c.sessions), ID(c.hours, 1), RPc(c.value)]), { x: 6.8, y: 1.65, w: 6.05, colW: [0.35, 2.8, 0.7, 0.8, 1.4], align: ["center", "left", "right", "right", "right"], fontSize: 9.5 });
    else empty(s, 6.8, 1.7, 6);
    if (r.quotaUse.length) {
      T(s, "Kuota kontrak", { x: 0.5, y: 5.35, w: 6, h: 0.3, fontSize: 12, bold: true, color: C.navy });
      T(s, r.quotaUse.slice(0, 4).map((q) => ({ text: `${q.company}: ${ID(q.used, 1)} dari ${q.quota} jam (${ID(q.pct, 0)}%) · ${q.period}`, options: { bullet: true, breakLine: true } })), { x: 0.5, y: 5.7, w: 12.3, h: 1.2, fontSize: 10.5 });
    }
  }

  // 7. Piutang
  {
    const pi = r.paymentsInfo;
    const s = slide("Piutang & pembayaran", `Posisi saat laporan dibuat · ${pi.openInvoices} invoice perusahaan terbuka (${pi.overdueInvoices} lewat jatuh tempo) · ${pi.waitingPayment} menunggu bayar · ${pi.waitingValidation} menunggu validasi`);
    card(s, 0.5, 1.35, 3, 1.25, RPc(k.outstanding), "Piutang berjalan", `${r.receivables.length} tagihan`);
    card(s, 0.5, 2.75, 3, 1.25, RPc(k.cashIn), "Kas masuk periode", delta(k.change.cashIn).t, delta(k.change.cashIn).c);
    card(s, 0.5, 4.15, 3, 1.25, RPc(k.unbilled), "Belum diinvoice", `${k.unbilledSessions} sesi perusahaan · ${pi.expiredCount} tagihan kedaluwarsa`);
    barH(s, r.agingBuckets.map((a) => ({ label: a.label, value: a.amount })), { x: 3.8, y: 1.3, w: 4.4, h: 2.9, title: "Umur piutang (juta Rp)", fmt: IDRFMT, color: C.orange });
    barH(s, r.byMethod.map((a) => ({ label: a.label, value: a.value })), { x: 8.4, y: 1.3, w: 4.4, h: 2.9, title: "Kas masuk per metode (juta Rp)", fmt: IDRFMT, color: C.aqua });
    const top = [...r.receivables].sort((a, b) => b.overdueDays - a.overdueDays || b.amount - a.amount).slice(0, 6);
    if (top.length) tbl(s, ["Invoice", "Pelanggan", "Status", "Lewat", "Nilai"], top.map((x) => [x.invoice, x.customer, x.status, x.overdueDays ? `${x.overdueDays} hr` : "-", RPc(x.amount)]), { x: 3.8, y: 4.35, w: 9.03, colW: [2.2, 2.9, 1.7, 0.8, 1.43], align: ["left", "left", "left", "right", "right"], fontSize: 9 });
  }

  // 8. Refund & pembatalan
  {
    const s = slide("Refund & pembatalan");
    card(s, 0.5, 1.35, 3, 1.25, ID(r.refundRows.length), "Refund diajukan");
    card(s, 3.65, 1.35, 3, 1.25, RPc(k.refundPaid), "Refund dibayar");
    card(s, 6.8, 1.35, 3, 1.25, RPc(k.refundPending), "Refund diproses");
    card(s, 9.95, 1.35, 2.88, 1.25, ID(k.cancellations), "Booking dibatalkan");
    barH(s, r.cancelReasons.slice(0, 6).map((c) => ({ label: c.label.slice(0, 40), value: c.sessions })), { x: 0.5, y: 2.85, w: 6, h: 4.0, title: "Alasan pembatalan (jumlah booking)", color: C.orange });
    if (r.refundRows.length) tbl(s, ["Booking", "Pelanggan", "Status", "Nilai"], r.refundRows.slice(-10).map((x) => [x.booking, x.customer, x.status, RPc(x.amount)]), { x: 6.8, y: 3.0, w: 6.03, colW: [1.9, 2.0, 0.9, 1.23], align: ["left", "left", "left", "right"], fontSize: 9 });
    else empty(s, 6.8, 3.1, 6, "Tidak ada refund pada periode ini.");
  }

  // 9. Simulator
  {
    const s = slide("Utilisasi simulator", `Kapasitas ${r.days} hari × 8 jam operasional per unit`);
    if (r.units.length) {
      s.addChart(p.ChartType.bar, [{ name: "Utilisasi (%)", labels: [...r.units].reverse().map((x) => x.name), values: [...r.units].reverse().map((x) => Math.round(x.utilization * 10) / 10) }], {
        x: 0.5, y: 1.3, w: 5.6, h: 5.5, barDir: "bar", chartColors: [C.blue], showValue: true, dataLabelFormatCode: '0.0"%"', dataLabelFontSize: 10, dataLabelPosition: "outEnd",
        valAxisMinVal: 0, valAxisMaxVal: 100, valAxisHidden: true, valGridLine: { style: "none" }, catAxisLabelFontSize: 10, showLegend: false, showTitle: true, title: "Utilisasi per unit", titleFontSize: 12, titleColor: C.navy, titleFontFace: FONT,
      });
      tbl(s, ["Unit (mode)", "Sesi", "Jam", "Downtime", "Nilai"], r.units.map((x) => [`${x.name} (${x.modes})`, ID(x.sessions), `${ID(x.used, 1)}/${x.capacity}`, `${ID(x.downtime, 1)} j`, RPc(x.value)]), { x: 6.4, y: 1.4, w: 6.43, colW: [2.2, 0.7, 1.2, 1.05, 1.28], align: ["left", "right", "right", "right", "right"], fontSize: 9.5 });
      const sess = r.bySession.map((x) => `${x.label}: ${x.sessions}`).join(" · ");
      const busiest = [...r.byWeekday].sort((a, b) => b.sessions - a.sessions)[0];
      T(s, [{ text: "Pola pemakaian: ", options: { bold: true } }, { text: `${sess || "-"}${busiest?.sessions ? `. Hari tersibuk ${busiest.label} (${busiest.sessions} sesi).` : ""}` }], { x: 6.4, y: 5.9, w: 6.43, h: 0.8, fontSize: 11 });
    } else empty(s, 0.5, 1.6, 12);
  }

  // 10. Instruktur
  {
    const s = slide("Instruktur", r.wetWithoutInstructor ? `${r.wetWithoutInstructor} sesi wet lease belum punya instruktur` : "Jam mengajar pada sesi terkonfirmasi/selesai");
    barH(s, r.instructors.slice(0, 10).map((i) => ({ label: i.name, value: Math.round(i.hours * 10) / 10 })), { x: 0.5, y: 1.3, w: 6.2, h: 5.5, title: "Jam mengajar", fmt: '0.0" jam"' });
    if (r.instructors.length) tbl(s, ["Instruktur", "Sesi", "Selesai", "Jam", "Menolak"], r.instructors.slice(0, 12).map((i) => [i.name, ID(i.sessions), ID(i.completed), ID(i.hours, 1), ID(i.declines)]), { x: 7.0, y: 1.4, w: 5.83, colW: [2.43, 0.8, 0.85, 0.85, 0.9], align: ["left", "right", "right", "right", "right"], fontSize: 9.5 });
  }

  // 11. Catatan & tindak lanjut
  {
    const s = slide("Catatan & tindak lanjut", "Dihasilkan otomatis dari data periode ini");
    T(s, r.notes.map((n) => ({ text: n, options: { bullet: { code: "25A0" }, breakLine: true } })), { x: 0.6, y: 1.4, w: 12.1, h: 4.6, fontSize: 14, paraSpaceAfter: 8, fit: "shrink" });
    T(s, "Definisi: nilai layanan = harga sesi terkonfirmasi/selesai (termasuk PPN) yang jadwalnya di periode; kas masuk = pembayaran lunas pada periode; piutang = tagihan aktif + bukti transfer menunggu validasi; utilisasi = jam terpakai ÷ (hari × 8 jam × unit).", { x: 0.6, y: 6.2, w: 12.1, h: 0.7, fontSize: 9.5, italic: true, color: C.soft });
  }

  // 12. Penutup
  {
    const s = p.addSlide();
    s.background = { color: C.navy };
    T(s, "Terima kasih", { x: 0.9, y: 2.6, w: 11.5, h: 0.9, fontSize: 40, bold: true, color: C.white });
    T(s, "Data lengkap tersedia di menu Laporan dan file Excel dengan filter yang sama.", { x: 0.9, y: 3.6, w: 11.5, h: 0.5, fontSize: 16, color: "C9D6EA" });
    T(s, "SAFE AI Flight Training & Assessment System", { x: 0.9, y: 6.4, w: 11.5, h: 0.4, fontSize: 12, bold: true, color: C.orange });
  }

  const out = (await p.write({ outputType: "nodebuffer", compression: true })) as Buffer;
  return out;
}
