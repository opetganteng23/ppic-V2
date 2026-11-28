import { Input, Select } from "@/components/forms";

type T = { billingMode: string; billingCycle: string; paymentTermDays: number; creditLimit: number | null; depositPercent: number | null };

/** Field syarat pembayaran perusahaan (dipakai form setujui & form ubah termin). */
export function TermsFields({ c }: { c: T }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <Select name="billingMode" label="Cara bayar" defaultValue={c.billingMode} options={[{ value: "INVOICE", label: "Ditagih belakangan (invoice)" }, { value: "PREPAID", label: "Bayar di depan per booking" }]} />
      <Select name="billingCycle" label="Siklus invoice" defaultValue={c.billingCycle} options={[{ value: "MONTHLY", label: "Bulanan (gabungan)" }, { value: "PER_BOOKING", label: "Per booking" }]} />
      <Input name="paymentTermDays" type="number" min={0} max={120} label="Termin (hari)" defaultValue={c.paymentTermDays} />
      <Input name="creditLimit" type="number" min={0} step={100000} label="Batas kredit (IDR)" defaultValue={c.creditLimit ?? ""} hint="Kosong = tanpa batas" />
      <Input name="depositPercent" type="number" min={1} max={100} label="DP bila bayar di depan (%)" defaultValue={c.depositPercent ?? ""} hint="Kosong = bayar penuh" />
    </div>
  );
}
