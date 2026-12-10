import "server-only";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { prisma } from "./prisma";
import { fmtDateTime, fmtIdr, fmtRange, fmtShortDate } from "./time";

const KIND: Record<string, string> = { FULL: "Pembayaran penuh", DEPOSIT: "Uang muka (DP)", BALANCE: "Pelunasan" };

/** Invoice (belum bayar) atau kuitansi (sudah bayar) dalam PDF. */
export async function renderInvoicePdf(paymentId: string) {
  const p = await prisma.payment.findUniqueOrThrow({
    where: { id: paymentId },
    include: { booking: { include: { simulator: true, program: true, user: { include: { profile: true } }, company: true } } },
  });
  const b = p.booking;
  const paid = p.status === "PAID" || p.status === "REFUNDED";
  const pdf = await PDFDocument.create();
  const page = pdf.addPage([595, 842]); // A4
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  let y = 790;
  const text = (t: string, x: number, size = 10, f = font, color = rgb(0.1, 0.1, 0.1)) => page.drawText(t, { x, y, size, font: f, color });
  const right = (t: string, xr: number, size = 10, f = font) => page.drawText(t, { x: xr - f.widthOfTextAtSize(t, size), y, size, font: f });

  text("SAFE AI FLIGHT TRAINING & ASSESSMENT SYSTEM", 50, 14, bold, rgb(0.11, 0.3, 0.85));
  right(paid ? "KUITANSI" : "INVOICE", 545, 18, bold);
  y -= 16;
  text("Politeknik Penerbangan Indonesia Curug, Tangerang, Banten", 50, 9);
  y -= 30;
  const meta: [string, string][] = [
    ["Nomor", p.invoiceNumber],
    ["Tanggal", fmtShortDate(p.createdAt)],
    ["Booking", b.code],
    [paid ? "Dibayar" : "Jatuh tempo", paid ? fmtDateTime(p.paidAt ?? p.validatedAt) : fmtDateTime(p.expiresAt)],
  ];
  if (p.taxInvoiceNumber) meta.push(["No. faktur pajak", p.taxInvoiceNumber]);
  for (const [k, v] of meta) {
    text(k, 350, 9);
    text(v, 440, 9, bold);
    y -= 14;
  }
  y = 690;
  text("Ditagihkan kepada", 50, 9, bold);
  y -= 14;
  const billTo = [b.company?.name ?? b.user.profile?.companyName, b.user.profile?.fullName ?? b.user.username, b.user.email, b.company?.npwp ?? b.user.profile?.npwp ? `NPWP ${b.company?.npwp ?? b.user.profile?.npwp}` : null].filter(Boolean) as string[];
  for (const l of billTo) {
    text(l, 50, 9);
    y -= 13;
  }

  y = 600;
  page.drawRectangle({ x: 50, y: y - 6, width: 495, height: 20, color: rgb(0.93, 0.95, 1) });
  text("Deskripsi", 56, 9, bold);
  right("Jumlah", 539, 9, bold);
  y -= 24;
  const service = b.leaseType === "WET" ? `Wet lease – ${b.program?.name} (${b.personCount} orang)` : `Dry lease – ${b.simulator.name}`;
  text(service, 56, 10);
  // PPN diambil dari snapshot di booking (bukan pengaturan saat ini) agar invoice lama tidak berubah.
  const PPN = b.taxPercent;
  const total = b.priceAmount ?? 0;
  const dpp = PPN > 0 ? Math.round(total / (1 + PPN / 100)) : total;
  right(fmtIdr((b.taxIncluded ? total : dpp) + b.discountAmount), 539, 10);
  y -= 13;
  text(`${b.simulator.name} · ${fmtRange(b.startAt, b.endAt)}`, 56, 8, font, rgb(0.4, 0.4, 0.4));
  y -= 20;
  if (b.discountAmount > 0) {
    text(`Diskon ${b.discountCode ?? ""}`, 56, 10);
    right(`- ${fmtIdr(b.discountAmount)}`, 539, 10);
    y -= 18;
  }
  page.drawLine({ start: { x: 50, y: y + 6 }, end: { x: 545, y: y + 6 }, thickness: 0.5, color: rgb(0.8, 0.8, 0.8) });
  y -= 8;
  const rows: [string, string, boolean?][] = [];
  if (PPN > 0 && !b.taxIncluded) rows.push(["Subtotal (DPP)", fmtIdr(dpp)], [`PPN ${PPN}%`, fmtIdr(total - dpp)], ["Total booking", fmtIdr(total)]);
  else {
    rows.push(["Total booking", fmtIdr(total)]);
    if (PPN > 0) rows.push([`  DPP`, fmtIdr(dpp)], [`  PPN ${PPN}% (termasuk)`, fmtIdr(total - dpp)]);
  }
  rows.push([`${KIND[p.kind]} — tagihan ini`, fmtIdr(p.amount), true]);
  // Label & nominal tidak boleh bertumpuk: label mulai lebih ke kiri, dan bila tetap tidak muat,
  // nominal turun ke baris berikutnya.
  for (const [k, v, strong] of rows) {
    const f = strong ? bold : font;
    const labelX = 260;
    text(k, labelX, 10, f);
    if (labelX + f.widthOfTextAtSize(k, 10) > 539 - f.widthOfTextAtSize(v, 10) - 12) y -= 13;
    right(v, 539, 10, f);
    y -= 16;
  }
  y -= 20;
  text(paid ? `LUNAS — ${p.method}${p.externalRef ? ` (${p.externalRef})` : ""}` : "Status: BELUM DIBAYAR", 50, 11, bold, paid ? rgb(0.05, 0.5, 0.25) : rgb(0.8, 0.4, 0));
  y = 80;
  text("Dokumen ini dibuat otomatis oleh sistem dan sah tanpa tanda tangan.", 50, 8, font, rgb(0.5, 0.5, 0.5));
  return { bytes: await pdf.save(), fileName: `${paid ? "kuitansi" : "invoice"}-${p.invoiceNumber}.pdf`, ownerId: b.userId, createdById: b.createdById };
}
