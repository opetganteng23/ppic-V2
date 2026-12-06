import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, StatusBadge } from "@/components/ui";
import { ActionForm, Input, SubmitButton } from "@/components/forms";
import { saveProfileAction } from "../actions";

export const metadata = { title: "Profil" };

export default async function ProfilePage() {
  const me = await requireRole("USER");
  const p = await prisma.profile.findUnique({ where: { userId: me.id } });
  return (
    <>
      <PageHeader title="Profil" actions={p && <StatusBadge status={p.status} label={p.status === "APPROVED" ? "Terverifikasi" : p.status === "REJECTED" ? "Ditolak" : "Menunggu verifikasi"} />} />
      {p?.status === "REJECTED" && p.reviewNote && <p className="mb-4 text-sm text-red-600">Catatan admin: {p.reviewNote}</p>}
      <Card>
        <ActionForm action={saveProfileAction} className="grid gap-4 space-y-0 sm:grid-cols-2 sm:items-end">
          <Input name="fullName" label="Nama lengkap (sesuai lisensi)" defaultValue={p?.fullName} required />
          <Input name="phone" label="No. HP / WhatsApp" defaultValue={p?.phone ?? ""} />
          <Input name="ktpNumber" label="NIK (KTP)" defaultValue={p?.ktpNumber ?? ""} inputMode="numeric" />
          <Input name="licenseNo" label="Nomor lisensi pilot" defaultValue={p?.licenseNo ?? ""} />
          <Input name="flightHours" type="number" min={0} label="Total jam terbang (sebelum di PPI Curug)" defaultValue={p?.flightHours ?? ""} />
          <Input name="typeRating" label="Type rating (opsional, mis. B737, A320)" defaultValue={p?.typeRating ?? ""} />
          <Input name="companyName" label="Perusahaan / maskapai" defaultValue={p?.companyName ?? ""} />
          <Input name="npwp" label="NPWP (untuk faktur pajak)" defaultValue={p?.npwp ?? ""} />
          <div className="sm:col-span-2">
            <SubmitButton>Simpan profil</SubmitButton>
          </div>
        </ActionForm>
      </Card>
    </>
  );
}
