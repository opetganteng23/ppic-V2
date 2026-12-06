import "server-only";
import { createHash } from "node:crypto";
import { prisma } from "../prisma";
import { audit } from "../audit";
import { notifyRole } from "../notify";
import { addDaysKey, todayWib, wibDateKey, wibToDate } from "../time";
import type { Role } from "@/generated/prisma/enums";
import type { Prisma } from "@/generated/prisma/client";
import { applyGatewayPayment } from "./core";
import { PaymentError, type StatementLine } from "./types";
import { mandiriConfig } from "./mandiri/config";

/**
 * Rekonsiliasi harian: cocokkan mutasi bank (VA Mandiri) dengan data pembayaran sistem.
 *
 * ⚠️ ASUMSI format laporan: format file mutasi/laporan VA dari Mandiri BELUM diketahui.
 * Importer menerima CSV (pemisah koma atau titik koma) dengan baris judul, dan mengenali
 * nama kolom umum (lihat COLUMN_ALIASES). Bila file asli Mandiri berbeda, cukup tambah
 * alias di sini. Nomor VA juga dicari di kolom keterangan bila tidak ada kolom VA.
 */

export const COLUMN_ALIASES = {
  date: ["tanggal", "tgl", "date", "trx date", "transaction date", "posting date", "tanggal transaksi", "waktu"],
  va: ["no va", "no_va", "va", "nomor va", "virtual account", "va number", "virtual account no", "virtualaccountno", "customer no"],
  amount: ["nominal", "amount", "jumlah", "kredit", "credit", "mutasi kredit", "paid amount"],
  reference: ["referensi", "reference", "ref", "no ref", "no_ref", "reference no", "journal", "no jurnal", "payment request id"],
  description: ["keterangan", "description", "remark", "berita", "uraian"],
} as const;

const norm = (s: string) => s.toLowerCase().replace(/[_\-.]+/g, " ").replace(/\s+/g, " ").trim();

/** Parse satu baris CSV (mendukung tanda kutip). */
function splitCsvLine(line: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "";
  let q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') q = false;
      else cur += c;
    } else if (c === '"') q = true;
    else if (c === sep) {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** "1.500.000,00" / "1,500,000.00" / "1500000" / "Rp 1.500.000" → 1500000 */
export function parseIdr(s: string): number | null {
  let t = s.replace(/rp|idr|\s/gi, "").replace(/(cr|kr)$/i, "");
  if (!t || !/\d/.test(t)) return null;
  const neg = t.startsWith("-") || /^\(.*\)$/.test(t);
  t = t.replace(/[-()]/g, "");
  const lastDot = t.lastIndexOf(".");
  const lastComma = t.lastIndexOf(",");
  const decPos = Math.max(lastDot, lastComma);
  // Pemisah terakhir dianggap desimal hanya bila diikuti 1–2 digit.
  if (decPos >= 0 && t.length - decPos - 1 <= 2) {
    const intPart = t.slice(0, decPos).replace(/[.,]/g, "");
    const frac = t.slice(decPos + 1);
    t = `${intPart}.${frac}`;
  } else t = t.replace(/[.,]/g, "");
  const n = Number(t);
  if (!Number.isFinite(n)) return null;
  return Math.round(neg ? -n : n);
}

/** "2026-12-03", "2026-12-03 10:15:00", "03/12/2026", "03-12-2026 10:15" → Date (WIB) */
export function parseWibDate(s: string): Date | null {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return wibToDate(`${m[1]}-${m[2]}-${m[3]}`, `${m[4] ?? "00"}:${m[5] ?? "00"}`);
  m = t.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?/);
  if (m) return wibToDate(`${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`, `${m[4] ?? "00"}:${m[5] ?? "00"}`);
  return null;
}

export type ParsedStatement = { lines: StatementLine[]; skipped: { row: number; reason: string }[] };

export function parseStatementCsv(text: string, vaPrefix = mandiriConfig().partnerServiceId.trim()): ParsedStatement {
  const rows = text.replace(/^﻿/, "").split(/\r?\n/).filter((l) => l.trim() !== "");
  if (rows.length === 0) throw new PaymentError("File kosong");
  const sep = (rows[0].match(/;/g)?.length ?? 0) > (rows[0].match(/,/g)?.length ?? 0) ? ";" : ",";
  const header = splitCsvLine(rows[0], sep).map(norm);
  const col = (k: keyof typeof COLUMN_ALIASES) => header.findIndex((h) => (COLUMN_ALIASES[k] as readonly string[]).includes(h));
  const ix = { date: col("date"), va: col("va"), amount: col("amount"), reference: col("reference"), description: col("description") };
  if (ix.date < 0 || ix.amount < 0) throw new PaymentError(`Kolom tanggal dan nominal tidak ditemukan. Judul kolom terbaca: ${header.join(", ")}`);
  const vaRe = vaPrefix ? new RegExp(`(${vaPrefix}\\d{4,20})`) : null;
  const lines: StatementLine[] = [];
  const skipped: ParsedStatement["skipped"] = [];
  rows.slice(1).forEach((line, i) => {
    const cells = splitCsvLine(line, sep);
    const raw = Object.fromEntries(header.map((h, j) => [h, cells[j] ?? ""]));
    const txnAt = parseWibDate(cells[ix.date] ?? "");
    const amount = parseIdr(cells[ix.amount] ?? "");
    if (!txnAt) return skipped.push({ row: i + 2, reason: "tanggal tidak terbaca" });
    if (amount == null || amount <= 0) return skipped.push({ row: i + 2, reason: "bukan dana masuk / nominal tidak terbaca" });
    const description = ix.description >= 0 ? cells[ix.description] || null : null;
    let vaNumber = ix.va >= 0 ? (cells[ix.va] ?? "").replace(/\s/g, "") || null : null;
    if (!vaNumber && description && vaRe) vaNumber = description.match(vaRe)?.[1] ?? null;
    lines.push({ txnAt, vaNumber, amount, reference: ix.reference >= 0 ? cells[ix.reference] || null : null, description, raw });
  });
  return { lines, skipped };
}

/** Kolom @db.Date disimpan sebagai tanggal kalender (UTC tengah malam). */
const dateCol = (key: string) => new Date(`${key}T00:00:00Z`);

type ItemDraft = Omit<Prisma.ReconciliationItemCreateManyInput, "runId">;

/**
 * Cocokkan baris mutasi dengan pembayaran VA pada periode (tanggal WIB, inklusif).
 * Tidak mengubah status pembayaran apa pun — selisih hanya ditandai untuk ditindaklanjuti finance.
 */
export async function reconcile(p: {
  lines: StatementLine[];
  periodStart: string;
  periodEnd: string;
  source: "upload" | "api" | "sandbox";
  fileName?: string;
  fileText?: string;
  actor?: { id: string; role: Role } | null;
}) {
  const from = wibToDate(p.periodStart, "00:00");
  const to = wibToDate(addDaysKey(p.periodEnd, 1), "00:00");
  const vas = [...new Set(p.lines.map((l) => l.vaNumber).filter((v): v is string => Boolean(v)))];
  const known = await prisma.payment.findMany({ where: { vaNumber: { in: vas } } });
  const byVa = new Map(known.map((k) => [k.vaNumber!, k]));
  const systemPaid = await prisma.payment.findMany({ where: { method: "MANDIRI_VA", status: { in: ["PAID", "REFUNDED"] }, paidAt: { gte: from, lt: to } } });

  const items: ItemDraft[] = [];
  const seenVa = new Set<string>();
  for (const l of p.lines) {
    const base = { vaNumber: l.vaNumber, bankAmount: l.amount, bankRef: l.reference, bankTxnAt: l.txnAt, raw: (l.raw ?? null) as Prisma.InputJsonValue };
    const pay = l.vaNumber ? byVa.get(l.vaNumber) : undefined;
    if (!pay) {
      items.push({ ...base, status: "BANK_ONLY", description: l.vaNumber ? "Dana masuk ke VA yang tidak dikenal sistem" : "Dana masuk tanpa nomor VA" });
      continue;
    }
    const dup = seenVa.has(pay.vaNumber!);
    seenVa.add(pay.vaNumber!);
    const common = { ...base, paymentId: pay.id, systemAmount: pay.amount };
    if (dup) items.push({ ...common, status: "DUPLICATE", description: "VA yang sama dibayar lebih dari sekali (kemungkinan perlu refund)" });
    else if (l.amount !== pay.amount) items.push({ ...common, status: "AMOUNT_MISMATCH", description: `Nominal bank berbeda ${l.amount - pay.amount > 0 ? "+" : ""}${l.amount - pay.amount}` });
    else if (pay.status !== "PAID" && pay.status !== "REFUNDED") items.push({ ...common, status: "MISSED_CALLBACK", description: `Dana masuk tetapi tagihan di sistem masih ${pay.status}` });
    else items.push({ ...common, status: "MATCHED" });
  }
  for (const s of systemPaid) {
    if (!seenVa.has(s.vaNumber ?? "")) items.push({ status: "SYSTEM_ONLY", paymentId: s.id, vaNumber: s.vaNumber, systemAmount: s.amount, description: "Sistem mencatat lunas via VA, tidak ada di mutasi bank" });
  }

  const matched = items.filter((i) => i.status === "MATCHED").length;
  const run = await prisma.reconciliationRun.create({
    data: {
      periodStart: dateCol(p.periodStart),
      periodEnd: dateCol(p.periodEnd),
      source: p.source,
      fileName: p.fileName,
      fileSha256: p.fileText ? createHash("sha256").update(p.fileText).digest("hex") : null,
      lineCount: p.lines.length,
      matchedCount: matched,
      issueCount: items.length - matched,
      bankTotal: p.lines.reduce((a, l) => a + l.amount, 0),
      systemTotal: systemPaid.reduce((a, s) => a + s.amount, 0),
      createdById: p.actor?.id,
      items: { createMany: { data: items } },
    },
  });
  await audit({ actor: p.actor, action: "RECONCILIATION_RUN", targetType: "ReconciliationRun", targetId: run.id, metadata: { source: p.source, period: `${p.periodStart}..${p.periodEnd}`, lines: p.lines.length, matched, issues: run.issueCount } });
  if (run.issueCount > 0) {
    await notifyRole(["FINANCE"], { kind: "payment", link: `/finance/reconciliation?run=${run.id}`, title: "Rekonsiliasi bank: ada selisih", body: `${run.issueCount} baris perlu dicek (periode ${p.periodStart}${p.periodStart === p.periodEnd ? "" : ` s/d ${p.periodEnd}`})` });
  }
  return run;
}

/** Periode default dari isi file: tanggal WIB paling awal s/d paling akhir. */
export function statementPeriod(lines: StatementLine[]) {
  if (!lines.length) return null;
  const keys = lines.map((l) => wibDateKey(l.txnAt)).sort();
  return { start: keys[0], end: keys[keys.length - 1] };
}

/** Tindak lanjut finance atas satu selisih. */
export async function resolveReconItem(actor: { id: string; role: Role }, itemId: string, action: "note" | "apply-payment", note: string) {
  if (!note.trim()) throw new PaymentError("Catatan tindak lanjut wajib diisi");
  const item = await prisma.reconciliationItem.findUniqueOrThrow({ where: { id: itemId } });
  if (item.resolvedAt) throw new PaymentError("Selisih ini sudah ditindaklanjuti");
  let result: string | null = null;
  if (action === "apply-payment") {
    if (item.status !== "MISSED_CALLBACK" || !item.paymentId) throw new PaymentError("Hanya selisih 'dana masuk, sistem belum lunas' yang bisa diterapkan sebagai pembayaran");
    const r = await applyGatewayPayment({ method: "MANDIRI_VA", paymentId: item.paymentId, externalRef: item.bankRef, amount: item.bankAmount, paidAt: item.bankTxnAt ?? undefined, source: "reconciliation", actor });
    result = r.result;
    if (r.result === "amount-mismatch" || r.result === "unknown-invoice") throw new PaymentError(`Gagal menerapkan pembayaran: ${r.result}`);
  }
  await prisma.reconciliationItem.update({ where: { id: itemId }, data: { resolvedAt: new Date(), resolvedById: actor.id, resolveNote: note.trim() } });
  await audit({ actor, action: "RECONCILIATION_RESOLVED", targetType: "ReconciliationItem", targetId: itemId, message: note.trim(), metadata: { status: item.status, action, result } });
  return result;
}

/** Job harian: tarik mutasi kemarin dari provider (mock / API bila sudah ada) lalu rekonsiliasi. */
export async function runDailyReconciliation(fetchStatement: ((dateKey: string) => Promise<StatementLine[]>) | undefined, source: "api" | "sandbox") {
  if (!fetchStatement) return { skipped: "provider tidak mendukung tarik mutasi" };
  const day = addDaysKey(todayWib(), -1);
  const exists = await prisma.reconciliationRun.findFirst({ where: { source, periodStart: dateCol(day), periodEnd: dateCol(day) } });
  if (exists) return { skipped: "sudah dijalankan", runId: exists.id };
  let lines: StatementLine[];
  try {
    lines = await fetchStatement(day);
  } catch (e) {
    return { skipped: (e as Error).message };
  }
  const run = await reconcile({ lines, periodStart: day, periodEnd: day, source });
  return { runId: run.id, lines: run.lineCount, issues: run.issueCount };
}
