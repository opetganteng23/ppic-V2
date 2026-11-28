"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { fail, success, type ActionState } from "@/lib/form";
import { PaymentError, validatePayment } from "@/lib/payments";
import { processRefund } from "@/lib/refunds";
import { storeUpload, UploadError } from "@/lib/upload";
import { audit } from "@/lib/audit";
import { notify } from "@/lib/notify";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

export async function validatePaymentAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const approve = str(fd, "decision") === "approve";
  const note = str(fd, "note");
  if (!approve && note.length < 5) return fail("Tulis alasan penolakan");
  try {
    await validatePayment(me, str(fd, "paymentId"), approve, note || undefined);
  } catch (e) {
    if (e instanceof PaymentError) return fail(e.message);
    throw e;
  }
  revalidatePath("/finance/payments");
  return success(approve ? "Pembayaran divalidasi, booking terkonfirmasi." : "Pembayaran ditolak, pengguna diminta unggah ulang.");
}

export async function setTaxInvoiceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const id = str(fd, "paymentId");
  await prisma.payment.update({ where: { id }, data: { taxInvoiceNumber: str(fd, "taxInvoiceNumber") || null } });
  await audit({ actor: me, action: "TAX_INVOICE_SET", targetType: "Payment", targetId: id });
  revalidatePath("/finance/payments");
  return success("Nomor faktur pajak disimpan; muncul di kuitansi PDF.");
}

export async function refundAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  try {
    await processRefund(me, str(fd, "refundId"), str(fd, "action") as "APPROVED" | "PAID" | "REJECTED");
  } catch (e) {
    if (e instanceof Error) return fail(e.message);
    throw e;
  }
  revalidatePath("/finance/refunds");
  return success("Status refund diperbarui.");
}

/** Terbitkan dokumen legal (PKS / Berita Acara) dengan file PDF hasil tanda tangan. */
export async function issueLegalAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("FINANCE", "ADMIN");
  const bookingId = str(fd, "bookingId");
  const type = str(fd, "type") === "PKS" ? "PKS" : "BERITA_ACARA";
  const file = fd.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Pilih file PDF");
  try {
    const stored = await storeUpload(file, `legal/${bookingId}`);
    await prisma.legalDocument.upsert({
      where: { bookingId_type: { bookingId, type } },
      update: { storageKey: stored.storageKey, fileName: stored.fileName, status: "ISSUED", issuedAt: new Date() },
      create: { bookingId, type, storageKey: stored.storageKey, fileName: stored.fileName, status: "ISSUED", issuedAt: new Date() },
    });
  } catch (e) {
    if (e instanceof UploadError) return fail(e.message);
    throw e;
  }
  const b = await prisma.booking.findUniqueOrThrow({ where: { id: bookingId } });
  await audit({ actor: me, action: "LEGAL_ISSUED", targetType: "Booking", targetId: bookingId, metadata: { type } });
  await notify({ userId: b.userId, kind: "legal", link: `/user/bookings/${bookingId}`, title: `${type === "PKS" ? "PKS" : "Berita Acara"} ${b.code} terbit`, body: "Dokumen bisa diunduh dari halaman booking." });
  revalidatePath("/finance/legal");
  return success("Dokumen legal diterbitkan.");
}
