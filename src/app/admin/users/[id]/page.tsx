import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, DL, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { DOC_LABEL } from "@/lib/documents";
import { STATUS_LABEL } from "@/lib/bookings";
import { fmtDateTime, fmtRange, fmtShortDate } from "@/lib/time";
import { adminResetPasswordAction, deleteUserAction, updateUserAction, updateUserIdentityAction } from "../../actions";
import { userHistory } from "@/lib/user-history";
import { isShielded, SHIELDED_MESSAGE } from "@/lib/super-admin";
import { isSuperAdmin } from "@/lib/log-gate";
import { WorkPatternForm } from "@/components/instructor/work-pattern-form";

export const metadata = { title: "Detail pengguna" };

export default async function UserDetail({ params }: PageProps<"/admin/users/[id]">) {
  const me = await requireRole("ADMIN");
  const { id } = await params;
  const u = await prisma.user.findUnique({ where: { id }, include: { profile: { include: { documents: { orderBy: { createdAt: "desc" } } } }, company: true, bookings: { include: { simulator: true, program: true }, orderBy: { startAt: "desc" }, take: 50 } } });
  if (!u) notFound();
  const [companies, pattern] = await Promise.all([
    prisma.company.findMany({ where: { isActive: true }, orderBy: { name: "asc" } }),
    u.role === "INSTRUCTOR" ? prisma.instructorSetting.findUnique({ where: { userId: u.id } }) : null,
  ]);
  const p = u.profile;
  const isSelf = u.id === me.id;
  const shielded = await isShielded(me, u.id);
  const history = isSelf || shielded ? [] : await userHistory(u.id);
  return (
    <>
      <PageHeader title={p?.fullName ?? u.username} subtitle={`${u.email} · @${u.username}${isSuperAdmin(u) ? " · Super admin" : ""}`} actions={p && <StatusBadge status={p.status} />} />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <div className="space-y-6">
          <Card title="Profil">
            <DL items={[["Jenis", p?.registrationType], ["Perusahaan (isian)", p?.companyName], ["NIK", p?.ktpNumber], ["No. lisensi", p?.licenseNo], ["Jam terbang", p?.flightHours], ["NPWP", p?.npwp], ["HP", p?.phone], ["Email terverifikasi", fmtDateTime(u.emailVerifiedAt)], ["Login terakhir", `${fmtDateTime(u.lastLoginAt)} ${u.lastLoginIp ?? ""}`], ["Catatan verifikasi", p?.reviewNote]]} />
          </Card>
          <Card title="Dokumen">
            <Table head={["Jenis", "Nomor", "Berlaku s/d", "Status", ""]}>
              {(p?.documents ?? []).map((d) => (
                <tr key={d.id} className={d.supersededAt ? "opacity-50" : ""}>
                  <Td>{DOC_LABEL[d.type]}{d.supersededAt && <div className="text-xs">(versi lama)</div>}</Td>
                  <Td>{d.documentNumber ?? "-"}</Td>
                  <Td>{fmtShortDate(d.expiresAt)}</Td>
                  <Td><StatusBadge status={d.status} /></Td>
                  <Td><a href={`/api/files/document/${d.id}`} target="_blank" className="text-brand-700 hover:underline">Buka</a></Td>
                </tr>
              ))}
            </Table>
          </Card>
          <Card title="Booking">
            <Table head={["Kode", "Layanan", "Jadwal", "Status"]}>
              {u.bookings.map((b) => (
                <tr key={b.id}>
                  <Td><Link href={`/admin/bookings/${b.id}`} className="text-brand-700 hover:underline">{b.code}</Link></Td>
                  <Td>{b.leaseType === "WET" ? b.program?.name : "Dry"} · {b.simulator.code}</Td>
                  <Td>{fmtRange(b.startAt, b.endAt)}</Td>
                  <Td><StatusBadge status={b.status} label={STATUS_LABEL[b.status]} /></Td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
        <div className="space-y-6">
        {shielded ? (
          <Card title="Akun terlindungi">
            <p className="text-sm text-slate-600 dark:text-slate-300">{SHIELDED_MESSAGE}</p>
          </Card>
        ) : (
          <>
        <Card title="Edit data">
          <ActionForm action={updateUserIdentityAction}>
            <input type="hidden" name="userId" value={u.id} />
            <Input name="fullName" label="Nama lengkap" defaultValue={p?.fullName ?? ""} required />
            <Input name="username" label="Username" defaultValue={u.username} required />
            <Input name="email" type="email" label="Email" defaultValue={u.email} required />
            <Input name="phone" label="HP" defaultValue={p?.phone ?? ""} />
            <SubmitButton>Simpan data</SubmitButton>
          </ActionForm>
        </Card>
        <Card title="Peran dan status">
          <ActionForm action={updateUserAction}>
            <input type="hidden" name="userId" value={u.id} />
            <Select name="role" label="Peran" defaultValue={u.role} options={["USER", "ADMIN", "FINANCE", "INSTRUCTOR", "REPORT", "OPS142"].map((r) => ({ value: r, label: r === "OPS142" ? "OPS142 (petugas 142: penjadwalan)" : r }))} />
            <Select name="isActive" label="Status" defaultValue={u.isActive ? "1" : "0"} options={[{ value: "1", label: "Aktif" }, { value: "0", label: "Nonaktif (tidak bisa login)" }]} />
            <Select name="companyId" label="Perusahaan" defaultValue={u.companyId ?? ""} options={[{ value: "", label: "— tidak terhubung —" }, ...companies.map((c) => ({ value: c.id, label: c.name }))]} />
            <Select name="companyRole" label="Peran di perusahaan" defaultValue={u.companyRole ?? "MEMBER"} options={[{ value: "MEMBER", label: "Anggota" }, { value: "MANAGER", label: "Manajer (boleh booking untuk anggota)" }]} />
            <SubmitButton>Simpan</SubmitButton>
            <p className="text-xs text-slate-500">Mengubah peran/status langsung mengeluarkan sesi pengguna ini.</p>
          </ActionForm>
          {u.company && <p className="mt-3 text-sm"><Link href={`/admin/companies/${u.company.id}`} className="text-brand-700 hover:underline">Buka {u.company.name}</Link></p>}
        </Card>
        {!isSelf && (
          <>
            <Card title="Reset password">
              <ActionForm action={adminResetPasswordAction} resetOnSuccess>
                <input type="hidden" name="userId" value={u.id} />
                <Input name="password" type="password" label="Password baru" autoComplete="new-password" required hint="Min 10 karakter, huruf & angka" />
                <SubmitButton variant="secondary">Ganti password</SubmitButton>
              </ActionForm>
            </Card>
            <Card title="Hapus akun">
              {history.length ? (
                <p className="text-sm text-slate-600 dark:text-slate-300">Tidak bisa dihapus permanen karena punya riwayat: {history.join(", ")}. Gunakan status <b>Nonaktif</b> agar data historis tetap utuh.</p>
              ) : (
                <ActionForm action={deleteUserAction} confirm={`Hapus permanen akun ${u.username}? Profil dan dokumennya ikut terhapus dan tidak bisa dikembalikan.`}>
                  <input type="hidden" name="userId" value={u.id} />
                  <Input name="confirmUsername" label={`Ketik "${u.username}" untuk konfirmasi`} autoComplete="off" required />
                  <SubmitButton variant="danger">Hapus akun</SubmitButton>
                </ActionForm>
              )}
            </Card>
          </>
        )}
          </>
        )}
        {u.role === "INSTRUCTOR" && (
          <Card title="Pola kerja instruktur">
            <WorkPatternForm value={pattern} instructorId={u.id} />
          </Card>
        )}
        </div>
      </div>
    </>
  );
}
