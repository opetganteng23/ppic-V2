"use server";

import { revalidatePath } from "next/cache";
import { assertRole } from "@/lib/auth";
import { fail, success, type ActionState } from "@/lib/form";
import { approveCompany, CompanyError, rejectCompany, reviewCompanyDocument, setCompanyTerms, uploadCompanyDocument, type CompanyTerms } from "@/lib/company";
import { UploadError } from "@/lib/upload";

const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const handle = (e: unknown) => {
  if (e instanceof CompanyError || e instanceof UploadError) return fail(e.message);
  throw e;
};

function terms(fd: FormData): CompanyTerms {
  const num = (k: string) => (str(fd, k) === "" ? null : Math.round(Number(str(fd, k))));
  const dp = num("depositPercent");
  // Tolak dengan pesan jelas (jangan diam-diam dikosongkan) bila nilai di luar batas.
  if (dp != null && (!Number.isFinite(dp) || dp < 1 || dp > 100)) throw new CompanyError("Uang muka (DP) harus 1–100%, atau kosongkan bila bayar penuh");
  return {
    billingMode: str(fd, "billingMode") === "INVOICE" ? "INVOICE" : "PREPAID",
    billingCycle: str(fd, "billingCycle") === "PER_BOOKING" ? "PER_BOOKING" : "MONTHLY",
    paymentTermDays: num("paymentTermDays") ?? 30,
    creditLimit: num("creditLimit"),
    depositPercent: dp,
  };
}

export async function reviewCompanyDocAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  try {
    await reviewCompanyDocument(me, str(fd, "docId"), str(fd, "decision") === "approve", str(fd, "note"));
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/admin/companies/${str(fd, "companyId")}`);
  return success("Tersimpan.");
}

export async function adminUploadCompanyDocAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const file = fd.get("file");
  if (!(file instanceof File)) return fail("File belum dipilih");
  const companyId = str(fd, "companyId");
  const exp = str(fd, "expiresAt");
  try {
    await uploadCompanyDocument(me, companyId, { type: str(fd, "type"), file, documentNumber: str(fd, "documentNumber") || undefined, expiresAt: exp ? new Date(`${exp}T00:00:00Z`) : null });
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/admin/companies/${companyId}`);
  return success("Dokumen diunggah.");
}

export async function setCompanyTermsAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "companyId");
  try {
    await setCompanyTerms(me, id, terms(fd));
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/admin/companies/${id}`);
  return success("Syarat pembayaran disimpan.");
}

export async function approveCompanyAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "companyId");
  try {
    await approveCompany(me, id, terms(fd), str(fd, "overrideReason") || undefined);
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/admin/companies/${id}`);
  revalidatePath("/admin/companies");
  return success("Perusahaan disetujui.");
}

export async function rejectCompanyAction(_: ActionState, fd: FormData): Promise<ActionState> {
  const me = await assertRole("ADMIN");
  const id = str(fd, "companyId");
  try {
    await rejectCompany(me, id, str(fd, "note"));
  } catch (e) {
    return handle(e);
  }
  revalidatePath(`/admin/companies/${id}`);
  revalidatePath("/admin/companies");
  return success("Dikembalikan ke perusahaan untuk diperbaiki.");
}
