import "server-only";
import { prisma } from "./prisma";
import { actualHours, addDaysKey, dayDiff, sessionOf, todayWib, wibDateKey, wibToDate } from "./time";
import { SEGMENT_LABEL, type Segment } from "./reports-shared";
import type { Prisma } from "@/generated/prisma/client";

/**
 * Mesin laporan finance & operasional. Satu fungsi menghasilkan semua angka, lalu dipakai
 * halaman /report, ekspor Excel, dan executive summary PPT, jadi ketiganya selalu sama.
 *
 * Definisi:
 *  - Nilai layanan  = harga booking (termasuk PPN) untuk sesi terkonfirmasi/selesai yang jadwalnya di periode.
 *  - Kas masuk      = pembayaran lunas yang dibayar di periode (dasar kas).
 *  - Piutang        = tagihan belum dibayar yang masih berlaku + bukti transfer menunggu validasi (posisi saat ini).
 *  - Utilisasi      = jam terpakai ÷ (hari × 8 jam operasional) per unit simulator.
 */
export type ReportFilter = { from: string; to: string; segment?: Segment; category?: "BOEING" | "AIRBUS"; companyId?: string };

const ACTIVE = ["CONFIRMED", "COMPLETED"] as const;
const OPS_HOURS_PER_DAY = 8;
const DAY_NAMES = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const SESSION_LABEL: Record<string, string> = { MORNING: "Sesi pagi", AFTERNOON: "Sesi siang", FULL_DAY: "Satu hari", OTHER: "Jam lain (dry)" };

/** Jam terpakai = JAM AKTUAL di perangkat (diisi instruktur/142); kosong = sama dengan jadwal. */
const hoursOf = (b: { startAt: Date; endAt: Date; actualStartAt?: Date | null; actualEndAt?: Date | null }) => actualHours(b);
const wib = (d: Date) => new Date(d.getTime() + 7 * 3600_000);

export function taxSplit(gross: number, taxPercent: number, taxIncluded: boolean) {
  // priceAmount selalu total yang ditagih; pecah jadi DPP + PPN memakai snapshot tarif booking.
  if (!taxPercent) return { dpp: gross, ppn: 0 };
  const dpp = Math.round((gross * 100) / (100 + taxPercent));
  return { dpp, ppn: gross - dpp, taxIncluded };
}

export function parseFilter(sp: Record<string, string | string[] | undefined>): ReportFilter {
  const s = (k: string) => (typeof sp[k] === "string" ? (sp[k] as string) : "");
  const date = (v: string) => (/^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
  const to = date(s("to")) || todayWib();
  let from = date(s("from")) || addDaysKey(to, -29);
  if (from > to) from = to;
  if (dayDiff(from, to) > 731) from = addDaysKey(to, -731);
  const seg = s("segment");
  const cat = s("category");
  return {
    from,
    to,
    segment: (["AIRLINE", "ATO", "OTHER", "PERSONAL"] as const).find((x) => x === seg),
    category: cat === "BOEING" || cat === "AIRBUS" ? cat : undefined,
    companyId: s("company") || undefined,
  };
}

export function filterQuery(f: ReportFilter) {
  const q = new URLSearchParams({ from: f.from, to: f.to });
  if (f.segment) q.set("segment", f.segment);
  if (f.category) q.set("category", f.category);
  if (f.companyId) q.set("company", f.companyId);
  return q.toString();
}

/** Filter booking (tanpa periode) sesuai segmen/pesawat/perusahaan. */
function bookingWhere(f: ReportFilter): Prisma.BookingWhereInput {
  const and: Prisma.BookingWhereInput[] = [];
  if (f.category) and.push({ simulator: { category: f.category } });
  if (f.companyId) and.push({ OR: [{ companyId: f.companyId }, { companyId: null, user: { companyId: f.companyId } }] });
  if (f.segment === "PERSONAL") and.push({ companyId: null, user: { companyId: null } });
  else if (f.segment) and.push({ OR: [{ company: { kind: f.segment } }, { companyId: null, user: { company: { kind: f.segment } } }] });
  return and.length ? { AND: and } : {};
}

type Agg = { key: string; label: string; sessions: number; persons: number; hours: number; value: number };
function group<T>(items: T[], key: (x: T) => [string, string], val: (x: T) => { hours: number; value: number; persons: number }) {
  const m = new Map<string, Agg>();
  for (const it of items) {
    const [k, label] = key(it);
    const a = m.get(k) ?? { key: k, label, sessions: 0, persons: 0, hours: 0, value: 0 };
    const v = val(it);
    a.sessions++;
    a.hours += v.hours;
    a.value += v.value;
    a.persons += v.persons;
    m.set(k, a);
  }
  return [...m.values()].sort((a, b) => b.value - a.value || b.sessions - a.sessions);
}

const pctChange = (now: number, before: number) => (before ? ((now - before) / before) * 100 : null);

export async function buildReport(f: ReportFilter, now = new Date()) {
  const start = wibToDate(f.from, "00:00");
  const end = wibToDate(addDaysKey(f.to, 1), "00:00");
  const days = dayDiff(f.from, f.to) + 1;
  const prevStart = wibToDate(addDaysKey(f.from, -days), "00:00");
  const bw = bookingWhere(f);
  const simWhere: Prisma.SimulatorWhereInput = f.category ? { category: f.category } : {};

  const include = { simulator: true, program: true, company: true, user: { include: { company: true, profile: true } } } as const;
  const [bookings, prevBookings, cashPayments, prevCash, openPayments, expiredPayments, refunds, sims, maint, blocks, declines, quotas, companies] = await Promise.all([
    prisma.booking.findMany({ where: { AND: [bw, { startAt: { gte: start, lt: end } }] }, include, orderBy: { startAt: "asc" } }),
    prisma.booking.findMany({ where: { AND: [bw, { startAt: { gte: prevStart, lt: start } }, { status: { in: [...ACTIVE] } }] }, select: { startAt: true, endAt: true, actualStartAt: true, actualEndAt: true, priceAmount: true } }),
    prisma.payment.findMany({ where: { status: { in: ["PAID", "REFUNDED"] }, paidAt: { gte: start, lt: end }, booking: bw }, include: { booking: { include } } }),
    prisma.payment.aggregate({ where: { status: { in: ["PAID", "REFUNDED"] }, paidAt: { gte: prevStart, lt: start }, booking: bw }, _sum: { amount: true } }),
    prisma.payment.findMany({ where: { OR: [{ status: "UNPAID", expiresAt: { gt: now } }, { status: "PENDING_VALIDATION" }], booking: bw }, include: { booking: { include } }, orderBy: { createdAt: "asc" } }),
    prisma.payment.findMany({ where: { status: "EXPIRED", expiresAt: { gte: start, lt: end }, booking: bw }, select: { amount: true } }),
    prisma.refund.findMany({ where: { createdAt: { gte: start, lt: end }, payment: { booking: bw } }, include: { payment: { include: { booking: { include } } } }, orderBy: { createdAt: "asc" } }),
    prisma.simulator.findMany({ where: { isActive: true, ...simWhere }, include: { unit: { select: { name: true, code: true } } }, orderBy: [{ category: "asc" }, { deviceType: "asc" }, { name: "asc" }] }),
    prisma.reservation.findMany({ where: { kind: "MAINTENANCE", releasedAt: null, startAt: { lt: end }, endAt: { gt: start }, simulator: simWhere }, select: { unitId: true, startAt: true, endAt: true, note: true } }),
    prisma.instructorBlock.findMany({
      where: { kind: "ASSIGNMENT", releasedAt: null, startAt: { gte: start, lt: end }, booking: { AND: [bw, { status: { in: [...ACTIVE] } }] } },
      include: { instructor: { include: { profile: true } }, booking: { select: { status: true, startAt: true, endAt: true, actualStartAt: true, actualEndAt: true } } },
    }),
    prisma.auditLog.findMany({ where: { action: "INSTRUCTOR_ASSIGNMENT_DECLINED", createdAt: { gte: start, lt: end } }, select: { actorId: true } }),
    prisma.companyQuota.findMany({ where: { periodStart: { lt: end }, periodEnd: { gte: start }, ...(f.companyId ? { companyId: f.companyId } : {}) }, include: { company: true }, orderBy: { periodStart: "asc" } }),
    prisma.company.findMany({ where: { isActive: true }, orderBy: { name: "asc" }, select: { id: true, name: true, kind: true } }),
  ]);

  // Pemakaian tamu/maskapai (dicatat petugas 142): tanpa nilai rupiah, masuk jam simulator kategori "Tamu".
  // Tidak punya segmen pelanggan/perusahaan, jadi hanya dihitung bila filter segmen/perusahaan kosong.
  const guestUses = f.segment || f.companyId
    ? []
    : await prisma.guestUse.findMany({ where: { cancelledAt: null, startAt: { gte: start, lt: end }, simulator: simWhere }, select: { simulatorId: true, startAt: true, endAt: true, actualStartAt: true, actualEndAt: true } });
  const guestHours = guestUses.reduce((h, g) => h + hoursOf(g), 0);

  // Invoice perusahaan (ditagih belakangan). Filter pesawat dihitung dari sesi di dalam invoice.
  const invWhere: Prisma.CompanyInvoiceWhereInput =
    f.segment === "PERSONAL" ? { id: "__none__" } : { ...(f.companyId ? { companyId: f.companyId } : {}), ...(f.segment ? { company: { kind: f.segment } } : {}) };
  const invInclude = { company: { select: { id: true, name: true, kind: true } }, bookings: { select: { priceAmount: true, simulator: { select: { category: true } } } } } as const;
  const [paidInvoices, prevPaidInvoices, openInvoices, unbilledBookings] = await Promise.all([
    prisma.companyInvoice.findMany({ where: { ...invWhere, status: "PAID", paidAt: { gte: start, lt: end } }, include: invInclude }),
    prisma.companyInvoice.findMany({ where: { ...invWhere, status: "PAID", paidAt: { gte: prevStart, lt: start } }, include: invInclude }),
    prisma.companyInvoice.findMany({ where: { ...invWhere, status: { in: ["ISSUED", "PENDING_VALIDATION"] } }, include: invInclude, orderBy: { dueAt: "asc" } }),
    prisma.booking.findMany({ where: { AND: [bw, { billedToCompany: true, companyInvoiceId: null }, { OR: [{ status: { in: ["CONFIRMED", "COMPLETED"] }, startAt: { lt: now } }, { status: "CANCELLED", priceAmount: { gt: 0 } }] }] }, select: { priceAmount: true } }),
  ]);
  const invAmount = (i: (typeof paidInvoices)[number]) => (f.category ? i.bookings.filter((b) => b.simulator.category === f.category).reduce((s, b) => s + (b.priceAmount ?? 0), 0) : i.total);
  const invCash = paidInvoices.reduce((s, i) => s + invAmount(i), 0);

  type B = (typeof bookings)[number];
  const companyOf = (b: Pick<B, "company" | "user">) => b.company ?? b.user.company;
  const segmentOf = (b: Pick<B, "company" | "user">): Segment => companyOf(b)?.kind ?? "PERSONAL";
  const customerOf = (b: Pick<B, "company" | "user" | "pilotName">) => {
    const c = companyOf(b);
    return c ? { key: `c:${c.id}`, name: c.name, segment: c.kind as Segment } : { key: `u:${b.user.id}`, name: b.user.profile?.fullName ?? b.user.username, segment: "PERSONAL" as Segment };
  };
  const productOf = (b: B): [string, string] =>
    b.leaseType === "WET" ? [`wet:${b.program?.code ?? "?"}`, `${b.program?.name ?? "Program"} (${b.simulator.category === "BOEING" ? "Boeing" : "Airbus"})`] : [`dry:${b.simulator.category}:${b.simulator.deviceType}`, `Dry lease ${b.simulator.category === "BOEING" ? "Boeing" : "Airbus"} ${b.simulator.deviceType}`];

  const active = bookings.filter((b) => (ACTIVE as readonly string[]).includes(b.status));
  const value = (b: { priceAmount: number | null }) => b.priceAmount ?? 0;
  const v = (b: B) => ({ hours: hoursOf(b), value: value(b), persons: b.personCount });

  // ─── KPI ───
  const serviceValue = active.reduce((s, b) => s + value(b), 0);
  const tax = active.reduce((acc, b) => { const t = taxSplit(value(b), b.taxPercent, b.taxIncluded); acc.dpp += t.dpp; acc.ppn += t.ppn; return acc; }, { dpp: 0, ppn: 0 });
  const cashIn = cashPayments.reduce((s, p) => s + p.amount, 0) + invCash;
  const simHours = active.reduce((s, b) => s + hoursOf(b), 0);
  // Kapasitas dihitung per UNIT FISIK (FFS & FTD hanya mode di unit yang sama, tidak bisa jalan bersamaan).
  const unitIds = [...new Set(sims.map((s) => s.unitId))];
  const capacity = unitIds.length * days * OPS_HOURS_PER_DAY;
  const outstanding = openPayments.reduce((s, p) => s + p.amount, 0) + openInvoices.reduce((s, i) => s + invAmount(i), 0);
  const unbilled = unbilledBookings.reduce((s, b) => s + (b.priceAmount ?? 0), 0);
  const refundPaid = refunds.filter((r) => r.status === "PAID").reduce((s, r) => s + r.amount, 0);
  const refundPending = refunds.filter((r) => r.status === "REQUESTED" || r.status === "APPROVED").reduce((s, r) => s + r.amount, 0);
  const cancelled = bookings.filter((b) => b.status === "CANCELLED");
  const prev = {
    serviceValue: prevBookings.reduce((s, b) => s + value(b), 0),
    cashIn: (prevCash._sum.amount ?? 0) + prevPaidInvoices.reduce((s, i) => s + invAmount(i), 0),
    sessions: prevBookings.length,
    simHours: prevBookings.reduce((s, b) => s + hoursOf(b), 0),
  };
  const kpi = {
    serviceValue,
    dpp: tax.dpp,
    ppn: tax.ppn,
    cashIn,
    outstanding,
    unbilled,
    unbilledSessions: unbilledBookings.length,
    sessions: active.length,
    participants: active.reduce((s, b) => s + b.personCount, 0),
    simHours,
    /** Jam aktual pemakaian tamu (kategori "Tamu", tanpa nilai rupiah). */
    guestHours,
    guestUses: guestUses.length,
    utilization: capacity ? ((simHours + guestHours) / capacity) * 100 : 0,
    refundPaid,
    refundPending,
    cancellations: cancelled.length,
    expiredBookings: bookings.filter((b) => b.status === "EXPIRED").length,
    rejected: bookings.filter((b) => b.status === "REJECTED").length,
    avgValuePerSession: active.length ? serviceValue / active.length : 0,
    change: { serviceValue: pctChange(serviceValue, prev.serviceValue), cashIn: pctChange(cashIn, prev.cashIn), sessions: pctChange(active.length, prev.sessions), simHours: pctChange(simHours, prev.simHours) },
    prev,
  };

  // ─── Tren (harian bila ≤ 62 hari, selain itu bulanan) ───
  const monthly = days > 62;
  const bucketOf = (d: Date) => {
    const k = wibDateKey(d);
    return monthly ? k.slice(0, 7) : k;
  };
  const buckets: string[] = [];
  if (monthly) {
    for (let k = f.from.slice(0, 7); k <= f.to.slice(0, 7); ) {
      buckets.push(k);
      const [y, m] = k.split("-").map(Number);
      k = m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
    }
  } else for (let k = f.from; k <= f.to; k = addDaysKey(k, 1)) buckets.push(k);
  const bucketLabel = (k: string) => (monthly ? `${MONTHS[Number(k.slice(5, 7)) - 1]} ${k.slice(2, 4)}` : `${Number(k.slice(8))} ${MONTHS[Number(k.slice(5, 7)) - 1]}`);
  const trendMap = new Map(buckets.map((k) => [k, { key: k, label: bucketLabel(k), value: 0, cash: 0, sessions: 0, hours: 0 }]));
  for (const b of active) { const t = trendMap.get(bucketOf(b.startAt)); if (t) { t.value += value(b); t.sessions++; t.hours += hoursOf(b); } }
  for (const p of cashPayments) { const t = p.paidAt && trendMap.get(bucketOf(p.paidAt)); if (t) t.cash += p.amount; }
  // Pelunasan invoice perusahaan juga kas masuk (sama dengan kartu "Kas masuk").
  for (const i of paidInvoices) { const t = i.paidAt && trendMap.get(bucketOf(i.paidAt)); if (t) t.cash += invAmount(i); }
  const trend = { granularity: monthly ? ("month" as const) : ("day" as const), points: [...trendMap.values()] };

  // ─── Komposisi pendapatan ───
  const bySegment = group(active, (b) => [segmentOf(b), SEGMENT_LABEL[segmentOf(b)]], v);
  const byAircraft = group(active, (b) => [b.simulator.category, b.simulator.category === "BOEING" ? "Boeing" : "Airbus"], v);
  const byDevice = group(active, (b) => [b.simulator.deviceType, b.simulator.deviceType], v);
  const byLease = group(active, (b) => [b.leaseType, b.leaseType === "WET" ? "Wet lease (dengan instruktur)" : "Dry lease"], v);
  const byProduct = group(active, productOf, v);

  // ─── Pelanggan ───
  const customers = group(active, (b) => { const c = customerOf(b); return [c.key, c.name]; }, v).map((a) => {
    const sample = active.find((b) => customerOf(b).key === a.key)!;
    return { ...a, segment: customerOf(sample).segment };
  });
  const keys = [...new Set(active.map((b) => customerOf(b).key))];
  // Pelanggan baru = booking aktif pertamanya (sepanjang masa) jatuh di periode ini.
  const firsts = keys.length
    ? await prisma.booking.findMany({ where: { status: { in: [...ACTIVE] }, startAt: { lt: start }, OR: [{ companyId: { in: keys.filter((k) => k.startsWith("c:")).map((k) => k.slice(2)) } }, { userId: { in: keys.filter((k) => k.startsWith("u:")).map((k) => k.slice(2)) }, companyId: null }] }, select: { companyId: true, userId: true, user: { select: { companyId: true } } } })
    : [];
  const returning = new Set(firsts.map((x) => (x.companyId ?? x.user.companyId ? `c:${x.companyId ?? x.user.companyId}` : `u:${x.userId}`)));
  const custKeys = new Set(customers.map((c) => c.key));
  const newCustomers = [...custKeys].filter((k) => !returning.has(k)).length;
  const quotaUse = quotas.map((q) => {
    const used = active.filter((b) => companyOf(b)?.id === q.companyId && b.startAt >= q.periodStart && b.startAt < new Date(q.periodEnd.getTime() + 86_400_000)).reduce((s, b) => s + hoursOf(b), 0);
    return { company: q.company.name, period: `${wibDateKey(q.periodStart)} s/d ${wibDateKey(q.periodEnd)}`, quota: q.hours, used, pct: q.hours ? (used / q.hours) * 100 : 0 };
  });

  // ─── Piutang & pembayaran ───
  const overdueDays = (due: Date | null) => (due ? Math.max(0, Math.floor((now.getTime() - due.getTime()) / 86_400_000)) : 0);
  const receivables = [
    ...openInvoices.map((i) => ({
      invoice: i.number,
      booking: `${i.bookings.length} sesi`,
      customer: i.company.name,
      segment: SEGMENT_LABEL[i.company.kind as Segment],
      amount: invAmount(i),
      status: i.status === "PENDING_VALIDATION" ? "Menunggu validasi" : "Invoice terbit",
      kind: "INVOICE",
      createdAt: i.issuedAt,
      dueAt: i.dueAt,
      overdueDays: i.status === "PENDING_VALIDATION" ? 0 : overdueDays(i.dueAt),
    })),
    ...openPayments.map((p) => ({
      invoice: p.invoiceNumber,
      booking: p.booking.code,
      customer: customerOf(p.booking).name,
      segment: SEGMENT_LABEL[segmentOf(p.booking)],
      amount: p.amount,
      status: p.status === "PENDING_VALIDATION" ? "Menunggu validasi" : "Menunggu bayar",
      kind: p.kind as string,
      createdAt: p.createdAt,
      dueAt: p.expiresAt,
      overdueDays: p.status === "PENDING_VALIDATION" ? 0 : overdueDays(p.expiresAt),
    })),
  ].filter((x) => x.amount > 0);
  const agingBuckets = [
    { label: "Belum jatuh tempo", min: 0, max: 0 },
    { label: "Lewat 1–30 hari", min: 1, max: 30 },
    { label: "Lewat 31–60 hari", min: 31, max: 60 },
    { label: "Lewat > 60 hari", min: 61, max: Infinity },
  ].map((a) => {
    const rs = receivables.filter((x) => x.overdueDays >= a.min && x.overdueDays <= a.max);
    return { label: a.label, count: rs.length, amount: rs.reduce((s, x) => s + x.amount, 0) };
  });
  const methodLabel = (m: string | null) => (m === "DOKU" ? "DOKU (VA/kartu)" : m === "MANDIRI_VA" ? "VA Mandiri" : m === "QRIS" ? "QRIS" : "Transfer manual");
  const byMethod = group(
    [...cashPayments.map((p) => ({ m: p.method as string, a: p.amount, inv: false })), ...paidInvoices.map((i) => ({ m: i.method ?? "TRANSFER", a: invAmount(i), inv: true }))],
    (x) => (x.inv ? [`inv:${x.m}`, `Invoice perusahaan (${methodLabel(x.m).toLowerCase()})`] : [x.m, methodLabel(x.m)]),
    (x) => ({ hours: 0, value: x.a, persons: 0 }),
  );
  const paymentsInfo = {
    waitingPayment: openPayments.filter((p) => p.status === "UNPAID").length,
    waitingValidation: openPayments.filter((p) => p.status === "PENDING_VALIDATION").length + openInvoices.filter((i) => i.status === "PENDING_VALIDATION").length,
    openInvoices: openInvoices.length,
    overdueInvoices: openInvoices.filter((i) => i.status === "ISSUED" && i.dueAt < now).length,
    expiredCount: expiredPayments.length,
    expiredAmount: expiredPayments.reduce((s, p) => s + p.amount, 0),
  };

  // ─── Refund & pembatalan ───
  const refundRows = refunds.map((r) => ({
    date: r.createdAt,
    booking: r.payment.booking.code,
    customer: customerOf(r.payment.booking).name,
    amount: r.amount,
    policyPercent: r.policyPercent,
    status: { REQUESTED: "Diajukan", APPROVED: "Disetujui", PAID: "Dibayar", REJECTED: "Ditolak" }[r.status],
    reason: r.reason ?? "-",
  }));
  const cancelReasons = group(cancelled, (b) => { const r = (b.cancelReason ?? "Tanpa alasan").trim(); return [r.toLowerCase(), r]; }, v);

  // ─── Simulator ───
  const maintSeen = new Set<string>();
  const downtime = new Map<string, number>();
  for (const m of maint) {
    const k = `${m.unitId}|${m.startAt.getTime()}|${m.endAt.getTime()}`; // satu baris per kursi → dedup
    if (maintSeen.has(k)) continue;
    maintSeen.add(k);
    const s0 = Math.max(m.startAt.getTime(), start.getTime());
    const e0 = Math.min(m.endAt.getTime(), end.getTime());
    // hanya jam operasional yang dihitung (maks 8 jam per hari)
    const h = Math.min((e0 - s0) / 3_600_000, Math.ceil((e0 - s0) / 86_400_000) * OPS_HOURS_PER_DAY);
    // maintenance mengunci unit fisik → berlaku untuk semua mode (FFS & FTD) unit itu
    downtime.set(m.unitId, (downtime.get(m.unitId) ?? 0) + h);
  }
  const simulators = sims.map((s) => {
    const list = active.filter((b) => b.simulatorId === s.id);
    const guest = guestUses.filter((g) => g.simulatorId === s.id).reduce((h, g) => h + hoursOf(g), 0);
    const used = list.reduce((h, b) => h + hoursOf(b), 0) + guest;
    // Per mode (FFS/FTD): kapasitas milik unit fisiknya (dipakai bersama), jadi "share" = porsi mode
    // ini dari kapasitas unit. Jangan dijumlahkan; total kapasitas ada di `units`.
    const unitCap = days * OPS_HOURS_PER_DAY;
    return { id: s.id, unitId: s.unitId, unitName: s.unit.name, name: s.name, category: s.category, device: s.deviceType, sessions: list.length, used, guest, share: unitCap ? (used / unitCap) * 100 : 0, value: list.reduce((x, b) => x + value(b), 0) };
  });
  const units = unitIds.map((uid) => {
    const modes = simulators.filter((m) => m.unitId === uid);
    const cap = days * OPS_HOURS_PER_DAY;
    const used = modes.reduce((h, m) => h + m.used, 0);
    const down = Math.min(downtime.get(uid) ?? 0, cap);
    return {
      id: uid,
      name: modes[0].unitName,
      category: modes[0].category,
      modes: modes.map((m) => m.device).join(" + "),
      sessions: modes.reduce((n, m) => n + m.sessions, 0),
      used,
      guest: modes.reduce((h, m) => h + m.guest, 0),
      capacity: cap,
      downtime: down,
      utilization: cap ? (used / cap) * 100 : 0,
      availableUtil: cap - down > 0 ? (used / (cap - down)) * 100 : 0,
      value: modes.reduce((x, m) => x + m.value, 0),
    };
  });
  const bySession = group(active, (b) => { const k = sessionOf(b.startAt, b.endAt) ?? "OTHER"; return [k, SESSION_LABEL[k]]; }, v);
  const byWeekday = [1, 2, 3, 4, 5, 6, 0].map((d) => {
    const list = active.filter((b) => wib(b.startAt).getUTCDay() === d);
    return { key: String(d), label: DAY_NAMES[d], sessions: list.length, hours: list.reduce((h, b) => h + hoursOf(b), 0), value: list.reduce((x, b) => x + value(b), 0), persons: list.reduce((n, b) => n + b.personCount, 0) };
  });

  // ─── Instruktur ───
  const insMap = new Map<string, { id: string; name: string; sessions: number; hours: number; completed: number; declines: number }>();
  for (const blk of blocks) {
    const a = insMap.get(blk.instructorId) ?? { id: blk.instructorId, name: blk.instructor.profile?.fullName ?? blk.instructor.username, sessions: 0, hours: 0, completed: 0, declines: 0 };
    a.sessions++;
    a.hours += hoursOf(blk.booking ?? blk);
    if (blk.booking?.status === "COMPLETED") a.completed++;
    insMap.set(blk.instructorId, a);
  }
  for (const d of declines) {
    const a = d.actorId ? insMap.get(d.actorId) : undefined;
    if (a) a.declines++;
    else if (d.actorId) {
      const u = await prisma.user.findUnique({ where: { id: d.actorId }, include: { profile: true } });
      if (u) insMap.set(u.id, { id: u.id, name: u.profile?.fullName ?? u.username, sessions: 0, hours: 0, completed: 0, declines: 1 });
    }
  }
  const instructors = [...insMap.values()].sort((a, b) => b.hours - a.hours);
  const wetWithoutInstructor = active.filter((b) => b.leaseType === "WET" && !blocks.some((x) => x.bookingId === b.id)).length;

  // ─── Catatan otomatis untuk executive summary ───
  const notes: string[] = [];
  const idr = (n: number) => `Rp ${Math.round(n).toLocaleString("id-ID")}`;
  const pct = (n: number) => `${n.toLocaleString("id-ID", { maximumFractionDigits: 1 })}%`;
  if (kpi.change.serviceValue != null) notes.push(`Nilai layanan ${kpi.change.serviceValue >= 0 ? "naik" : "turun"} ${pct(Math.abs(kpi.change.serviceValue))} dibanding periode sebelumnya (${idr(prev.serviceValue)} → ${idr(serviceValue)}).`);
  if (bySegment[0] && serviceValue) notes.push(`${bySegment[0].label} menyumbang ${pct((bySegment[0].value / serviceValue) * 100)} nilai layanan (${bySegment[0].sessions} sesi).`);
  if (customers[0]) notes.push(`Pelanggan terbesar: ${customers[0].label} dengan ${idr(customers[0].value)} dari ${customers[0].sessions} sesi.`);
  const topSim = [...units].sort((a, b) => b.utilization - a.utilization)[0];
  if (topSim) notes.push(`Utilisasi tertinggi ${topSim.name} (${pct(topSim.utilization)}); rata-rata semua unit ${pct(kpi.utilization)}.`);
  const lowSim = units.filter((s) => s.utilization < 20);
  if (lowSim.length) notes.push(`${lowSim.length} unit di bawah 20% utilisasi: ${lowSim.map((s) => s.name).join(", ")}. Pertimbangkan promosi atau paket dry lease.`);
  const totalDown = units.reduce((s, x) => s + x.downtime, 0);
  if (totalDown) notes.push(`Downtime maintenance ${Math.round(totalDown)} jam operasional di periode ini.`);
  if (outstanding) notes.push(`Piutang berjalan ${idr(outstanding)} dari ${receivables.length} tagihan (${openInvoices.length} invoice perusahaan); ${agingBuckets[1].count + agingBuckets[2].count + agingBuckets[3].count} sudah lewat jatuh tempo, ${agingBuckets[2].count + agingBuckets[3].count} di antaranya lebih dari 30 hari.`);
  if (unbilled) notes.push(`${unbilledBookings.length} sesi perusahaan senilai ${idr(unbilled)} sudah berjalan tetapi belum diinvoice.`);
  if (paymentsInfo.expiredCount) notes.push(`${paymentsInfo.expiredCount} tagihan kedaluwarsa tidak dibayar (${idr(paymentsInfo.expiredAmount)}); slotnya sudah dilepas kembali.`);
  if (refunds.length) notes.push(`${refunds.length} refund diajukan (${idr(refunds.reduce((s, r) => s + r.amount, 0))}); ${idr(refundPaid)} sudah dibayarkan.`);
  if (wetWithoutInstructor) notes.push(`${wetWithoutInstructor} sesi wet lease belum punya instruktur, perlu ditugaskan.`);
  if (!active.length) notes.push("Belum ada sesi terkonfirmasi pada periode dan filter ini.");

  const filterLabel = [
    f.segment ? SEGMENT_LABEL[f.segment] : "Semua pelanggan",
    f.category ? (f.category === "BOEING" ? "Boeing" : "Airbus") : "Semua pesawat",
    f.companyId ? companies.find((c) => c.id === f.companyId)?.name : null,
  ].filter(Boolean).join(" · ");

  return {
    filter: f,
    filterLabel,
    days,
    generatedAt: now,
    kpi,
    trend,
    bySegment,
    byAircraft,
    byDevice,
    byLease,
    byProduct,
    customers,
    topCompanies: customers.filter((c) => c.segment !== "PERSONAL").slice(0, 10),
    topIndividuals: customers.filter((c) => c.segment === "PERSONAL").slice(0, 10),
    customerStats: { total: customers.length, newCustomers, returning: customers.length - newCustomers },
    quotaUse,
    agingBuckets,
    receivables,
    byMethod,
    paymentsInfo,
    refundRows,
    cancelReasons,
    simulators,
    units,
    bySession,
    byWeekday,
    instructors,
    wetWithoutInstructor,
    notes,
    companies,
    raw: { bookings, cashPayments, paidInvoices },
  };
}

export type Report = Awaited<ReturnType<typeof buildReport>>;
export { SEGMENT_LABEL };
export const STATUS_ID: Record<string, string> = {
  DRAFT: "Draft", PENDING_REVIEW: "Menunggu verifikasi", WAIT_PAYMENT: "Menunggu bayar", PAYMENT_VALIDATION: "Validasi bayar", CONFIRMED: "Terkonfirmasi", COMPLETED: "Selesai", CANCELLED: "Dibatalkan", REJECTED: "Ditolak", EXPIRED: "Kedaluwarsa",
};
export function segmentOfBooking(b: { company: { kind: Segment } | null; user: { company: { kind: Segment } | null } }): Segment {
  return (b.company ?? b.user.company)?.kind ?? "PERSONAL";
}
