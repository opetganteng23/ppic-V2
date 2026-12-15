import "server-only";
import PptxGenJS from "pptxgenjs";
import type { OpsReport } from "./ops-report";
import { fmtTime } from "./time";
import { fmtDiff } from "./usage-deviation";

/** Ringkasan operasional .pptx (tanpa data keuangan), gaya sama dengan executive summary finance. */
const C = { navy: "0B2A5B", ink: "14213D", soft: "5B6577", card: "EEF3FB", line: "D6DEEA", blue: "257DE0", orange: "F47230", aqua: "00B894", violet: "7C3AED", white: "FFFFFF", cloud: "F8FAFD" };
const FONT = "Calibri";
const ID = (n: number, d = 0) => n.toLocaleString("id-ID", { minimumFractionDigits: d, maximumFractionDigits: d });
const tgl = (key: string) => new Date(`${key}T00:00:00+07:00`).toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Jakarta" });

export async function buildOpsPptx(r: OpsReport) {
  const p = new PptxGenJS();
  p.layout = "LAYOUT_WIDE";
  p.author = "SAFE AI Flight Training & Assessment System";
  const period = `${tgl(r.filter.from)} – ${tgl(r.filter.to)}`;
  p.title = `Ringkasan Operasional Simulator ${period}`;
  p.theme = { headFontFace: FONT, bodyFontFace: FONT };
  p.defineSlideMaster({
    title: "CONTENT",
    background: { color: C.cloud },
    objects: [
      { rect: { x: 0, y: 7.1, w: 13.33, h: 0.4, fill: { color: C.navy } } },
      { text: { text: `SAFE AI Flight Training & Assessment System · PPI Curug · Ringkasan Operasional · ${period} · ${r.filterLabel}`, options: { x: 0.5, y: 7.12, w: 11, h: 0.36, fontFace: FONT, fontSize: 9, color: C.white, valign: "middle", margin: 0 } } },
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
  const card = (s: PptxGenJS.Slide, x: number, y: number, w: number, h: number, value: string, label: string, hint?: string) => {
    s.addShape(p.ShapeType.roundRect, { x, y, w, h, fill: { color: C.white }, line: { color: C.line, width: 0.75 }, rectRadius: 0.08 });
    T(s, label.toUpperCase(), { x: x + 0.18, y: y + 0.14, w: w - 0.36, h: 0.25, fontSize: 9, bold: true, color: C.soft, charSpacing: 1 });
    T(s, value, { x: x + 0.18, y: y + 0.4, w: w - 0.36, h: 0.5, fontSize: 22, bold: true, color: C.navy, fit: "shrink" });
    if (hint) T(s, hint, { x: x + 0.18, y: y + h - 0.38, w: w - 0.36, h: 0.25, fontSize: 9.5, color: C.soft });
  };
  const tbl = (s: PptxGenJS.Slide, cols: string[], rows: string[][], o: { x: number; y: number; w: number; colW?: number[]; align?: PptxGenJS.HAlign[]; fontSize?: number }) => {
    const head = cols.map((t, i) => ({ text: t, options: { bold: true, color: C.white, fill: { color: C.navy }, align: o.align?.[i] ?? "left" } }));
    const body = rows.map((row, i) => row.map((t, j) => ({ text: t, options: { align: o.align?.[j] ?? "left", fill: { color: i % 2 ? C.card : C.white } } })));
    s.addTable([head, ...body], { x: o.x, y: o.y, w: o.w, colW: o.colW, fontFace: FONT, fontSize: o.fontSize ?? 10, color: C.ink, valign: "middle", rowH: 0.3, border: { type: "solid", color: C.line, pt: 0.5 }, margin: [0.03, 0.08, 0.03, 0.08] });
  };
  const empty = (s: PptxGenJS.Slide, x: number, y: number, w: number) => T(s, "Belum ada data pada periode ini.", { x, y, w, h: 0.4, fontSize: 13, color: C.soft, italic: true });
  const k = r.kpi;

  {
    const s = p.addSlide();
    s.background = { color: C.navy };
    s.addShape(p.ShapeType.rect, { x: 0, y: 0, w: 0.25, h: 7.5, fill: { color: C.orange }, line: { color: C.orange, width: 0 } });
    T(s, "SAFE AI FLIGHT TRAINING & ASSESSMENT SYSTEM · PPI CURUG", { x: 0.9, y: 1.4, w: 11, h: 0.35, fontSize: 13, bold: true, color: C.orange, charSpacing: 3 });
    T(s, "Ringkasan Operasional", { x: 0.9, y: 2.0, w: 11, h: 0.9, fontSize: 44, bold: true, color: C.white });
    T(s, "Pemakaian simulator berdasarkan jam aktual", { x: 0.9, y: 2.9, w: 11, h: 0.6, fontSize: 24, color: "C9D6EA" });
    T(s, period, { x: 0.9, y: 3.8, w: 11, h: 0.5, fontSize: 22, bold: true, color: C.white });
    T(s, r.filterLabel, { x: 0.9, y: 4.3, w: 11, h: 0.4, fontSize: 14, color: "C9D6EA" });
    T(s, `${ID(k.totalHours, 1)} jam terpakai · ${ID(k.sessions)} sesi · ${ID(k.guestUses)} tamu · utilisasi ${ID(k.utilization, 1)}%`, { x: 0.9, y: 5.2, w: 11, h: 0.5, fontSize: 16, color: C.white });
  }
  {
    const s = slide("Ringkasan", "Jam = jam aktual di perangkat (bila belum diisi, sama dengan jadwal)");
    const W = 2.9, G = 0.2, X = 0.5;
    card(s, X, 1.4, W, 1.3, `${ID(k.totalHours, 1)} jam`, "Jam terpakai", `jadwal ${ID(k.scheduledHours, 1)} jam`);
    card(s, X + (W + G), 1.4, W, 1.3, ID(k.sessions), "Sesi booking", `${k.wetSessions} training · ${k.drySessions} dry`);
    card(s, X + 2 * (W + G), 1.4, W, 1.3, ID(k.guestUses), "Pemakaian tamu", `${ID(k.guestHours, 1)} jam`);
    card(s, X + 3 * (W + G), 1.4, W, 1.3, `${ID(k.utilization, 1)}%`, "Utilisasi", "hari × 8 jam × unit");
    card(s, X, 2.9, W, 1.3, `${ID(k.openedHours, 1)} jam`, "Slot dibuka", `terisi ${ID(k.fillRate, 1)}%`);
    card(s, X + (W + G), 2.9, W, 1.3, ID(k.persons), "Peserta training");
    card(s, X + 2 * (W + G), 2.9, W, 1.3, `${ID(k.maintenanceHours, 1)} jam`, "Maintenance");
    card(s, X + 3 * (W + G), 2.9, W, 1.3, ID(k.lateStarts), "Mulai terlambat", "≥15 menit dari jadwal");
    if (r.notes.length) T(s, r.notes.map((n) => ({ text: n, options: { bullet: true, breakLine: true } })), { x: 0.6, y: 4.6, w: 12.1, h: 2.2, fontSize: 13, paraSpaceAfter: 6, fit: "shrink" });
  }
  {
    const s = slide("Jam per unit & kategori", "Training (wet), dry lease, dan tamu");
    if (r.byUnit.some((u) => u.total)) {
      s.addChart(p.ChartType.bar, [
        { name: "Training", labels: r.byUnit.map((u) => u.label.split(" · ")[0]), values: r.byUnit.map((u) => Math.round(u.wet * 10) / 10) },
        { name: "Dry", labels: r.byUnit.map((u) => u.label.split(" · ")[0]), values: r.byUnit.map((u) => Math.round(u.dry * 10) / 10) },
        { name: "Tamu", labels: r.byUnit.map((u) => u.label.split(" · ")[0]), values: r.byUnit.map((u) => Math.round(u.guest * 10) / 10) },
      ], { x: 0.5, y: 1.3, w: 6.2, h: 5.4, barDir: "col", barGrouping: "stacked", chartColors: [C.blue, C.aqua, C.violet], showLegend: true, legendPos: "b", showValue: true, dataLabelFontSize: 9, valGridLine: { style: "none" }, catAxisLabelFontSize: 11 });
      tbl(s, ["Unit", "Training", "Dry", "Tamu", "Total", "Utilisasi"], r.byUnit.map((u) => [u.label.split(" · ")[0], ID(u.wet, 1), ID(u.dry, 1), ID(u.guest, 1), ID(u.total, 1), `${ID(u.utilization, 1)}%`]), { x: 7.0, y: 1.4, w: 5.83, colW: [1.3, 0.9, 0.8, 0.8, 0.9, 1.13], align: ["left", "right", "right", "right", "right", "right"] });
    } else empty(s, 0.5, 1.6, 12);
  }
  {
    const s = slide(`Tren ${r.trendMonthly ? "bulanan" : "harian"}`, "Jam aktual per kategori");
    if (r.trend.some((t) => t.wet + t.dry + t.guest)) {
      const labels = r.trend.map((t) => t.label);
      s.addChart(p.ChartType.bar, [
        { name: "Training", labels, values: r.trend.map((t) => Math.round(t.wet * 10) / 10) },
        { name: "Dry", labels, values: r.trend.map((t) => Math.round(t.dry * 10) / 10) },
        { name: "Tamu", labels, values: r.trend.map((t) => Math.round(t.guest * 10) / 10) },
      ], { x: 0.5, y: 1.3, w: 12.3, h: 5.5, barDir: "col", barGrouping: "stacked", chartColors: [C.blue, C.aqua, C.violet], showLegend: true, legendPos: "b", valGridLine: { color: "E5EAF2", style: "solid", size: 0.5 }, catAxisLabelFontSize: 9 });
    } else empty(s, 0.5, 1.6, 12);
  }
  {
    const s = slide("Instruktur", "Jam mengajar pada sesi terkonfirmasi/selesai (jam aktual)");
    if (r.instructors.length) tbl(s, ["Instruktur", "Sesi", "Peserta", "Jam"], r.instructors.slice(0, 15).map((i) => [i.name, ID(i.sessions), ID(i.persons), ID(i.hours, 1)]), { x: 0.5, y: 1.4, w: 8, colW: [4.4, 1.2, 1.2, 1.2], align: ["left", "right", "right", "right"] });
    else empty(s, 0.5, 1.6, 12);
  }
  {
    const dv = r.deviation;
    const s = slide("Log aktual vs booking", `Selisih durasi pemakaian per unit · alasan wajib bila > ${dv.thresholdMin} menit · tagihan tidak berubah`);
    const W = 2.9, G = 0.2, X = 0.5;
    card(s, X, 1.4, W, 1.2, `${ID(dv.recorded)} / ${ID(dv.sessions)}`, "Sesi dicatat", `${ID(dv.unrecordedPast)} lewat belum dicatat`);
    card(s, X + (W + G), 1.4, W, 1.2, fmtDiff(dv.overMin), "Pemakaian lebih", `${ID(dv.over)} sesi`);
    card(s, X + 2 * (W + G), 1.4, W, 1.2, fmtDiff(-dv.underMin), "Pemakaian kurang", `${ID(dv.under)} sesi`);
    card(s, X + 3 * (W + G), 1.4, W, 1.2, ID(dv.beyond), "Di atas ambang", `${ID(dv.conflicts)} menabrak jadwal lain`);
    if (dv.recorded) {
      tbl(s, ["Unit", "Dicatat", "Lebih", "Kurang", "Netto", "> ambang"], dv.byUnit.map((u) => [u.label.split(" · ")[0], `${ID(u.recorded)}/${ID(u.sessions)}`, fmtDiff(u.overMin), fmtDiff(-u.underMin), fmtDiff(u.netMin), ID(u.beyond)]), { x: 0.5, y: 2.9, w: 7.2, colW: [1.6, 1.1, 1.2, 1.2, 1.2, 0.9], align: ["left", "right", "right", "right", "right", "right"] });
      if (dv.byReason.length) tbl(s, ["Alasan", "Sesi", "Lebih", "Kurang"], dv.byReason.map((x) => [x.label, ID(x.count), fmtDiff(x.overMin), fmtDiff(-x.underMin)]), { x: 8.0, y: 2.9, w: 4.83, colW: [2.2, 0.7, 0.95, 0.98], align: ["left", "right", "right", "right"], fontSize: 9.5 });
    } else T(s, "Belum ada jam aktual yang dicatat pada periode ini.", { x: 0.5, y: 3.0, w: 12, h: 0.4, fontSize: 13, color: C.soft, italic: true });
  }
  {
    const guests = r.sessions.filter((x) => x.category === "GUEST");
    const s = slide("Tamu & kunjungan", `${guests.length} pemakaian · ${ID(k.guestHours, 1)} jam aktual`);
    if (guests.length) tbl(s, ["Tanggal", "Unit", "Tamu", "Tujuan", "Jam aktual"], guests.slice(0, 16).map((g) => [g.date, `${g.unit} ${g.mode}`, g.who, g.what, `${fmtTime(g.actualStart)}–${fmtTime(g.actualEnd)} (${ID(g.hours, 1)} j)`]), { x: 0.5, y: 1.4, w: 12.3, colW: [1.4, 1.5, 3, 4.2, 2.2], fontSize: 9.5 });
    else empty(s, 0.5, 1.6, 12);
  }
  return (await p.write({ outputType: "nodebuffer", compression: true })) as Buffer;
}
