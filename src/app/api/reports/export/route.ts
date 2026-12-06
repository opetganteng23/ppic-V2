import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { addDaysKey, fmtDateTime, todayWib, wibToDate } from "@/lib/time";
import { audit } from "@/lib/audit";
import { isSuperAdmin, isUnlocked } from "@/lib/log-gate";

const esc = (v: unknown) => {
  let s = v == null ? "" : v instanceof Date ? fmtDateTime(v) : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; // cegah formula injection di Excel
  return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const csv = (head: string[], rows: unknown[][]) => "﻿" + [head, ...rows].map((r) => r.map(esc).join(",")).join("\r\n");

export async function GET(req: NextRequest) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const type = req.nextUrl.searchParams.get("type") ?? "";
  const allowed: Record<string, string[]> = { bookings: ["ADMIN", "FINANCE", "REPORT"], payments: ["ADMIN", "FINANCE", "REPORT"], users: ["ADMIN"], audit: ["ADMIN"], "audit-basic": ["ADMIN"] };
  if (!allowed[type]) return NextResponse.json({ ok: false, error: "Jenis ekspor tidak dikenal" }, { status: 400 });
  if (!allowed[type].includes(me.role)) return NextResponse.json({ ok: false, error: "Peran Anda tidak boleh mengekspor data ini" }, { status: 403 });
  // Detail audit (target, IP, keterangan) sengaja dilindungi: hanya super admin yang sudah membuka kunci log.
  if (type === "audit" && !(isSuperAdmin(me) && (await isUnlocked(me.id))))
    return NextResponse.json({ ok: false, error: "Ekspor detail audit hanya untuk super admin setelah membuka kunci log. Admin biasa: gunakan type=audit-basic (tanpa target/IP/keterangan)." }, { status: 403 });
  const dateOk = (v: string | null) => v == null || /^\d{4}-\d{2}-\d{2}$/.test(v);
  if (!dateOk(req.nextUrl.searchParams.get("from")) || !dateOk(req.nextUrl.searchParams.get("to"))) return NextResponse.json({ ok: false, error: "Format tanggal harus YYYY-MM-DD" }, { status: 400 });
  const to = req.nextUrl.searchParams.get("to") ?? todayWib();
  const from = req.nextUrl.searchParams.get("from") ?? addDaysKey(to, -365);
  const range = { gte: wibToDate(from, "00:00"), lt: wibToDate(addDaysKey(to, 1), "00:00") };
  let body = "";
  if (type === "bookings") {
    const rows = await prisma.booking.findMany({ where: { startAt: range }, include: { user: { include: { profile: true } }, simulator: true, program: true, company: true }, orderBy: { startAt: "asc" } });
    body = csv(["Kode", "Peserta", "Perusahaan", "Pesawat", "Jenis", "Program", "Simulator", "Mulai", "Selesai", "Orang", "Total", "Diskon", "Status"], rows.map((b) => [b.code, b.user.profile?.fullName, b.company?.name ?? b.user.profile?.companyName, b.simulator.category, b.leaseType, b.program?.name, b.simulator.name, b.startAt, b.endAt, b.personCount, b.priceAmount, b.discountAmount, b.status]));
  } else if (type === "payments") {
    // Dikelompokkan menurut tanggal BAYAR (WIB), sama seperti "Kas masuk" di laporan; yang belum dibayar menurut tanggal dibuat.
    const [rows, invoices] = await Promise.all([
      prisma.payment.findMany({ where: { OR: [{ paidAt: range }, { paidAt: null, createdAt: range }] }, include: { booking: { include: { user: { include: { profile: true } } } } }, orderBy: [{ paidAt: "asc" }, { createdAt: "asc" }] }),
      prisma.companyInvoice.findMany({ where: { status: "PAID", paidAt: range }, include: { company: true }, orderBy: { paidAt: "asc" } }),
    ]);
    body = csv(
      ["Invoice", "Booking", "Peserta / perusahaan", "Jenis", "Metode", "Jumlah", "Status", "Dibuat (WIB)", "Dibayar (WIB)", "Divalidasi (WIB)", "Ref gateway", "Faktur pajak"],
      [
        ...rows.map((p) => [p.invoiceNumber, p.booking.code, p.booking.user.profile?.fullName, p.kind, p.method, p.amount, p.status, p.createdAt, p.paidAt, p.validatedAt, p.externalRef, p.taxInvoiceNumber]),
        ...invoices.map((i) => [i.number, "", i.company.name, "INVOICE_PERUSAHAAN", i.method, i.total, i.status, i.issuedAt, i.paidAt, i.validatedAt, "", i.taxInvoiceNumber]),
      ],
    );
  } else if (type === "users") {
    const rows = await prisma.user.findMany({ include: { profile: true, company: true }, orderBy: { createdAt: "asc" } });
    body = csv(["Username", "Email", "Nama", "Peran", "Perusahaan", "Status profil", "Aktif", "Dibuat"], rows.map((u) => [u.username, u.email, u.profile?.fullName, u.role, u.company?.name ?? u.profile?.companyName, u.profile?.status, u.isActive ? "ya" : "tidak", u.createdAt]));
  } else if (type === "audit-basic") {
    const rows = await prisma.auditLog.findMany({ where: { createdAt: range }, select: { createdAt: true, action: true, actorRole: true, actor: { select: { username: true, profile: { select: { fullName: true } } } } }, orderBy: { createdAt: "asc" }, take: 50000 });
    body = csv(["Waktu (WIB)", "Pelaku", "Username", "Peran", "Aksi"], rows.map((l) => [l.createdAt, l.actor?.profile?.fullName ?? (l.actor ? "" : "sistem"), l.actor?.username, l.actorRole, l.action]));
  } else {
    const rows = await prisma.auditLog.findMany({ where: { createdAt: range }, include: { actor: true }, orderBy: { createdAt: "asc" }, take: 50000 });
    body = csv(["Waktu", "Pelaku", "Peran", "Aksi", "Target", "ID target", "Pesan", "IP"], rows.map((l) => [l.createdAt, l.actor?.username, l.actorRole, l.action, l.targetType, l.targetId, l.message, l.ip]));
  }
  await audit({ actor: me, action: "REPORT_EXPORTED", metadata: { type, from, to } });
  return new NextResponse(body, { headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${type}-${from}_${to}.csv"`, "Cache-Control": "no-store" } });
}
