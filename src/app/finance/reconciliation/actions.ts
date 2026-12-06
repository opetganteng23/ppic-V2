"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertRole } from "@/lib/auth";
import { fail, success, type ActionState } from "@/lib/form";
import { PaymentError } from "@/lib/payments";
import { parseStatementCsv, reconcile, resolveReconItem, statementPeriod } from "@/lib/payments/reconcile";
import { simulateSilentPayment, simulateVaPayment, type SimulateMode } from "@/lib/payments/mandiri/mock-bank";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const DATE = /^\d{4}-\d{2}-\d{2}$/;

/** Impor file mutasi bank (CSV) lalu cocokkan dengan pembayaran VA. */
export async function uploadStatementAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Pilih file mutasi (CSV)");
  if (file.size > 5 * 1024 * 1024) return fail("File maksimal 5 MB");
  const text = await file.text();
  if (/[\u0000-\u0008]/.test(text.slice(0, 2000))) return fail("File harus berupa teks CSV (simpan dari Excel sebagai CSV)");
  let runId: string;
  try {
    const parsed = parseStatementCsv(text);
    if (parsed.lines.length === 0) return fail(`Tidak ada baris dana masuk yang terbaca${parsed.skipped.length ? ` (${parsed.skipped.length} baris dilewati)` : ""}`);
    const auto = statementPeriod(parsed.lines)!;
    const start = DATE.test(str(fd, "periodStart")) ? str(fd, "periodStart") : auto.start;
    const end = DATE.test(str(fd, "periodEnd")) ? str(fd, "periodEnd") : auto.end;
    if (end < start) return fail("Tanggal akhir sebelum tanggal awal");
    const run = await reconcile({ lines: parsed.lines, periodStart: start, periodEnd: end, source: "upload", fileName: file.name.slice(0, 200), fileText: text, actor: me });
    runId = run.id;
  } catch (e) {
    if (e instanceof PaymentError) return fail(e.message);
    throw e;
  }
  revalidatePath("/finance/reconciliation");
  redirect(`/finance/reconciliation?run=${runId}`);
}

export async function resolveReconItemAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const action = str(fd, "action") === "apply-payment" ? "apply-payment" : "note";
  try {
    const r = await resolveReconItem(me, str(fd, "itemId"), action, str(fd, "note"));
    revalidatePath("/finance/reconciliation");
    return success(action === "apply-payment" ? `Pembayaran diterapkan (${r}).` : "Selisih ditandai selesai.");
  } catch (e) {
    if (e instanceof PaymentError) return fail(e.message);
    throw e;
  }
}

/** Simulator bank (MANDIRI_MODE=mock saja). */
export async function simulateVaAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const mode = str(fd, "mode");
  const amount = Number(str(fd, "amount").replace(/\D/g, "")) || undefined;
  try {
    if (mode === "silent") {
      await simulateSilentPayment(me, str(fd, "paymentId"), amount);
      revalidatePath("/finance/sandbox-bank");
      return success("Dana dicatat di bank tiruan TANPA notifikasi (meniru callback hilang). Coba 'Cek status' di sisi pengguna, job sinkronisasi, atau rekonsiliasi.");
    }
    const res = await simulateVaPayment(me, str(fd, "paymentId"), mode as SimulateMode, amount);
    revalidatePath("/finance/sandbox-bank");
    const body = res.body as { responseCode?: string; responseMessage?: string };
    return res.status === 200 ? success(`Callback diterima: HTTP ${res.status} · ${body.responseCode} ${body.responseMessage}`) : fail(`Callback ditolak: HTTP ${res.status} · ${body.responseCode} ${body.responseMessage}`);
  } catch (e) {
    if (e instanceof PaymentError) return fail(e.message);
    throw e;
  }
}

export async function sandboxReconcileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const day = str(fd, "date");
  if (!DATE.test(day)) return fail("Tanggal tidak valid");
  const { mockStatement, assertMock } = await import("@/lib/payments/mandiri/mock-bank");
  let runId: string;
  try {
    assertMock();
    const run = await reconcile({ lines: await mockStatement(day), periodStart: day, periodEnd: day, source: "sandbox", actor: me });
    runId = run.id;
  } catch (e) {
    if (e instanceof PaymentError) return fail(e.message);
    throw e;
  }
  redirect(`/finance/reconciliation?run=${runId}`);
}
