"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { assertRole } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { fail, success, type ActionState } from "@/lib/form";
import { createCompanyInvoice, InvoiceError, setTaxInvoiceNumber, settleInvoice, voidCompanyInvoice } from "@/lib/company-invoices";
import { addDaysKey, wibToDate } from "@/lib/time";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const handle = (e: unknown) => {
  if (e instanceof InvoiceError) return fail(e.message);
  throw e;
};

export async function createInvoiceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const until = str(fd, "until");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(until)) return fail("Pilih tanggal batas sesi");
  let id: string | null = null;
  try {
    const inv = await createCompanyInvoice(me, str(fd, "companyId"), { cutoff: wibToDate(addDaysKey(until, 1), "00:00"), note: str(fd, "note") || undefined });
    if (!inv) return fail("Tidak ada sesi yang bisa ditagih sampai tanggal itu");
    id = inv.id;
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/finance/invoices");
  redirect(`/finance/invoices/${id}`);
}

export async function settleInvoiceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const id = str(fd, "invoiceId");
  const action = str(fd, "decision");
  if (action !== "APPROVE" && action !== "REJECT" && action !== "MARK_PAID") return fail("Aksi tidak valid");
  try {
    await settleInvoice(me, id, action, str(fd, "note") || undefined);
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/finance/invoices/${id}`);
  revalidatePath("/finance/invoices");
  return success(action === "REJECT" ? "Bukti ditolak, perusahaan diminta mengirim ulang." : "Invoice lunas.");
}

export async function setCompanyTaxInvoiceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const id = str(fd, "invoiceId");
  await setTaxInvoiceNumber(me, id, str(fd, "taxInvoiceNumber"));
  revalidatePath(`/finance/invoices/${id}`);
  return success("Nomor faktur pajak disimpan; muncul di PDF.");
}

export async function voidInvoiceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const id = str(fd, "invoiceId");
  try {
    await voidCompanyInvoice(me, id, str(fd, "reason"));
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/finance/invoices/${id}`);
  revalidatePath("/finance/invoices");
  return success("Invoice dibatalkan. Sesinya kembali ke daftar belum ditagih.");
}

/** Terbitkan invoice untuk satu sesi yang belum berlangsung (manual oleh finance). */
export async function issueUpcomingInvoiceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const booking = await prisma.booking.findFirst({
    where: { id: str(fd, "bookingId"), billedToCompany: true, companyInvoiceId: null, status: "CONFIRMED" },
    select: { id: true, companyId: true },
  });
  if (!booking?.companyId) return fail("Sesi ini tidak bisa ditagih (sudah diinvoice atau tidak terkonfirmasi)");
  let id: string;
  try {
    const inv = await createCompanyInvoice(me, booking.companyId, { bookingIds: [booking.id], note: "Diterbitkan sebelum sesi berlangsung" });
    if (!inv) return fail("Sesi ini sudah tidak bisa ditagih");
    id = inv.id;
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/finance/invoices");
  redirect(`/finance/invoices/${id}`);
}
