import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { canSeeCompany } from "@/lib/company-access";
import { env } from "@/lib/env";
import { Alert, ButtonLink, Card, PageHeader } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { CompanyInvoiceView, loadCompanyInvoice } from "@/components/company/invoice-view";
import { payInvoiceAction } from "../../actions";

export const metadata = { title: "Invoice perusahaan" };

export default async function CompanyInvoicePage({ params }: PageProps<"/user/company/invoices/[id]">) {
  const me = await requireRole("USER");
  const { id } = await params;
  const inv = await loadCompanyInvoice(id);
  if (!inv || !(await canSeeCompany(me, inv.companyId, []))) notFound();
  return (
    <>
      <PageHeader title={`Invoice ${inv.number}`} actions={<ButtonLink href="/user/company" variant="secondary">Kembali</ButtonLink>} />
      {inv.status === "PENDING_VALIDATION" && <div className="mb-4"><Alert tone="blue">Bukti bayar sedang divalidasi finance.</Alert></div>}
      <CompanyInvoiceView inv={inv} showProof />
      {inv.status === "ISSUED" && (
        <Card title="Kirim bukti pembayaran" className="mt-6">
          <p className="mb-3 whitespace-pre-line text-sm text-slate-600 dark:text-slate-400">{env.bankInfo}</p>
          <p className="mb-4 text-sm text-slate-600 dark:text-slate-400">Cantumkan nomor invoice <strong>{inv.number}</strong> pada berita transfer.</p>
          <ActionForm action={payInvoiceAction} resetOnSuccess className="grid gap-3 sm:grid-cols-3">
            <input type="hidden" name="invoiceId" value={inv.id} />
            <Select name="method" label="Metode" options={[{ value: "TRANSFER", label: "Transfer bank" }, { value: "QRIS", label: "QRIS" }]} />
            <Input type="file" name="file" label="Bukti (PDF/PNG/JPG)" accept=".pdf,.png,.jpg,.jpeg" required />
            <div className="self-end"><SubmitButton>Kirim bukti</SubmitButton></div>
          </ActionForm>
        </Card>
      )}
    </>
  );
}
