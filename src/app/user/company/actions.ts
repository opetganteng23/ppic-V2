"use server";

import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { assertRole } from "@/lib/auth";
import { fail, success, type ActionState } from "@/lib/form";
import { rateLimit, tooMany } from "@/lib/rate-limit";
import { CompanyError, submitCompanyForReview, updateCompanyProfile, uploadCompanyDocument } from "@/lib/company";
import { InvoiceError, submitInvoiceProof } from "@/lib/company-invoices";
import { UploadError } from "@/lib/upload";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();

async function myCompanyId(userId: string) {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: userId }, select: { companyId: true } });
  if (!u.companyId) throw new CompanyError("Akun belum terhubung ke perusahaan");
  return u.companyId;
}

function handle(e: unknown) {
  if (e instanceof CompanyError || e instanceof UploadError || e instanceof InvoiceError) return fail(e.message);
  throw e;
}

export async function saveCompanyProfileAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  try {
    const kind = str(fd, "kind");
    await updateCompanyProfile(me, await myCompanyId(me.id), {
      name: str(fd, "name") || undefined,
      kind: kind === "AIRLINE" || kind === "ATO" || kind === "OTHER" ? kind : undefined,
      npwp: str(fd, "npwp") || null,
      address: str(fd, "address") || null,
      billingEmail: str(fd, "billingEmail") || null,
      picName: str(fd, "picName") || null,
      picTitle: str(fd, "picTitle") || null,
      picPhone: str(fd, "picPhone") || null,
    });
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/user/company");
  return success("Data perusahaan disimpan.");
}

export async function uploadCompanyDocAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const rl = await rateLimit(`upload:${me.id}`, 30, 3600);
  if (!rl.ok) return fail(tooMany(rl.retryAfter));
  const file = fd.get("file");
  if (!(file instanceof File)) return fail("File belum dipilih");
  const exp = str(fd, "expiresAt");
  try {
    await uploadCompanyDocument(me, await myCompanyId(me.id), { type: str(fd, "type"), file, documentNumber: str(fd, "documentNumber") || undefined, expiresAt: exp ? new Date(`${exp}T00:00:00Z`) : null });
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/user/company");
  return success("Dokumen diunggah.");
}

export async function submitCompanyAction(): Promise<ActionState> {
  const me = await assertRole("USER");
  try {
    await submitCompanyForReview(me, await myCompanyId(me.id));
  } catch (e) {
    return handle(e);
  }
  revalidatePath("/user/company");
  return success("Diajukan. Admin akan memeriksa dokumen perusahaan Anda.");
}

export async function payInvoiceAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("USER");
  const file = fd.get("file");
  if (!(file instanceof File)) return fail("Pilih file bukti transfer");
  const id = str(fd, "invoiceId");
  try {
    await submitInvoiceProof(me, id, file, str(fd, "method") === "QRIS" ? "QRIS" : "TRANSFER");
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/user/company/invoices/${id}`);
  return success("Bukti transfer terkirim. Finance akan memvalidasi.");
}
