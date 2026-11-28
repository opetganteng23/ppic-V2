import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { ButtonLink, Card, PageHeader } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { CompanyInvoiceView, loadCompanyInvoice } from "@/components/company/invoice-view";
import { setCompanyTaxInvoiceAction, settleInvoiceAction, voidInvoiceAction } from "../actions";

export const metadata = { title: "Invoice perusahaan" };

export default async function FinanceInvoicePage({ params }: PageProps<"/finance/invoices/[id]">) {
  await requireRole("FINANCE", "ADMIN");
  const { id } = await params;
  const inv = await loadCompanyInvoice(id);
  if (!inv) notFound();
  const open = inv.status === "ISSUED" || inv.status === "PENDING_VALIDATION";
  return (
    <>
      <PageHeader title={`Invoice ${inv.number}`} actions={<ButtonLink href="/finance/invoices" variant="secondary">Kembali</ButtonLink>} />
      <CompanyInvoiceView inv={inv} showProof />
      <div className="mt-6 grid gap-6 lg:grid-cols-3">
        {inv.status === "PENDING_VALIDATION" && (
          <Card title="Validasi bukti bayar">
            <ActionForm action={settleInvoiceAction}>
              <input type="hidden" name="invoiceId" value={inv.id} />
              <Input name="note" label="Catatan (wajib jika ditolak)" />
              <div className="flex gap-2">
                <button name="decision" value="APPROVE" className="rounded-lg bg-emerald-600 px-3 py-2 text-sm font-medium text-white">Sah, lunas</button>
                <button name="decision" value="REJECT" className="rounded-lg bg-red-600 px-3 py-2 text-sm font-medium text-white">Tolak bukti</button>
              </div>
            </ActionForm>
          </Card>
        )}
        {inv.status === "ISSUED" && (
          <Card title="Dana sudah masuk?">
            <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Gunakan bila perusahaan transfer tanpa mengunggah bukti.</p>
            <ActionForm action={settleInvoiceAction} confirm="Tandai invoice ini lunas?">
              <input type="hidden" name="invoiceId" value={inv.id} />
              <input type="hidden" name="decision" value="MARK_PAID" />
              <Input name="note" label="Referensi mutasi rekening" />
              <SubmitButton>Tandai lunas</SubmitButton>
            </ActionForm>
          </Card>
        )}
        <Card title="Faktur pajak">
          <ActionForm action={setCompanyTaxInvoiceAction}>
            <input type="hidden" name="invoiceId" value={inv.id} />
            <Input name="taxInvoiceNumber" label="Nomor faktur pajak" defaultValue={inv.taxInvoiceNumber ?? ""} />
            <SubmitButton variant="secondary">Simpan</SubmitButton>
          </ActionForm>
        </Card>
        {open && (
          <Card title="Batalkan invoice">
            <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">Sesi di dalamnya kembali ke &quot;belum ditagih&quot; dan bisa diterbitkan ulang.</p>
            <ActionForm action={voidInvoiceAction} confirm="Batalkan invoice ini?">
              <input type="hidden" name="invoiceId" value={inv.id} />
              <Input name="reason" label="Alasan" required />
              <SubmitButton variant="danger">Batalkan invoice</SubmitButton>
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}
