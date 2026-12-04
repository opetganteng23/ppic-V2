import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Card, PageHeader, StatusBadge, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { dateRange, dayKey, FilterBar, oneOf, pageParams, Pager, ScrollTable } from "@/components/filters";
import { fmtDateTime } from "@/lib/time";
import type { Prisma, Role } from "@/generated/prisma/client";
import { createUserAction } from "../actions";

export const metadata = { title: "Pengguna" };
const ROLES: Role[] = ["USER", "ADMIN", "FINANCE", "INSTRUCTOR", "REPORT", "OPS142"];

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  await requireRole("ADMIN");
  const sp = await searchParams;
  const { str, size, page } = pageParams(sp);
  const q = str("q");
  const role = oneOf(str("role"), ROLES);
  const active = oneOf(str("active"), ["ya", "tidak"] as const);
  const verified = oneOf(str("verified"), ["ya", "tidak"] as const);
  const profile = oneOf(str("profile"), ["PENDING", "APPROVED", "REJECTED"] as const);
  const type = oneOf(str("type"), ["PERSONAL", "COMPANY"] as const);
  const company = str("company");
  const from = dayKey(str("from"));
  const to = dayKey(str("to"));
  const created = dateRange(from, to);
  const where: Prisma.UserWhereInput = {
    ...(role ? { role } : {}),
    ...(active ? { isActive: active === "ya" } : {}),
    ...(verified ? { emailVerifiedAt: verified === "ya" ? { not: null } : null } : {}),
    ...(profile || type ? { profile: { ...(profile ? { status: profile } : {}), ...(type ? { registrationType: type } : {}) } } : {}),
    ...(company ? { companyId: company } : {}),
    ...(created ? { createdAt: created } : {}),
    ...(q ? { OR: [{ username: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }, { profile: { fullName: { contains: q, mode: "insensitive" } } }, { profile: { phone: { contains: q } } }] } : {}),
  };
  const [total, users, companies] = await Promise.all([
    prisma.user.count({ where }),
    prisma.user.findMany({ where, include: { profile: true, company: true }, orderBy: { createdAt: "desc" }, skip: (page - 1) * size, take: size }),
    prisma.company.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
  ]);
  return (
    <>
      <PageHeader title="Pengguna" />
      <div className="space-y-4">
        <details className="group">
          <summary className="inline-flex cursor-pointer list-none rounded-xl bg-brand-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-800">+ Buat akun</summary>
          <div className="mt-3 max-w-2xl">
            <Card title="Buat akun (staf / pengguna)">
          <ActionForm action={createUserAction} resetOnSuccess>
            <Input name="fullName" label="Nama lengkap" required />
            <Input name="username" label="Username" required />
            <Input name="email" type="email" label="Email" required />
            <Select name="role" label="Peran" options={ROLES.map((r) => ({ value: r, label: r }))} defaultValue="INSTRUCTOR" />
            <Input name="password" type="password" label="Password awal" required hint="Min 10 karakter, huruf & angka" />
            <SubmitButton>Buat akun</SubmitButton>
          </ActionForm>
        
            </Card>
          </div>
        </details>
        <Card>
          <FilterBar
            base="/admin/users"
            size={size}
            fields={[
              { type: "search", name: "q", label: "Cari nama / email / HP", value: q },
              { type: "select", name: "role", label: "Peran", value: role ?? "", all: "Semua peran", options: ROLES.map((r) => [r, r]) },
              { type: "select", name: "active", label: "Akun", value: active ?? "", all: "Semua", options: [["ya", "Aktif"], ["tidak", "Nonaktif"]] },
              { type: "select", name: "verified", label: "Email", value: verified ?? "", all: "Semua", options: [["ya", "Terverifikasi"], ["tidak", "Belum verifikasi"]] },
              { type: "select", name: "profile", label: "Status profil", value: profile ?? "", all: "Semua", options: [["PENDING", "Menunggu"], ["APPROVED", "Disetujui"], ["REJECTED", "Ditolak"]] },
              { type: "select", name: "type", label: "Jenis daftar", value: type ?? "", all: "Semua", options: [["PERSONAL", "Perorangan"], ["COMPANY", "Perusahaan"]] },
              { type: "select", name: "company", label: "Perusahaan", value: company, all: "Semua", options: companies.map((c) => [c.id, c.name]) },
              { type: "date", name: "from", label: "Daftar dari", value: from },
              { type: "date", name: "to", label: "sampai", value: to },
            ]}
          />
          {sp.deleted === "1" && <div className="mb-4"><Alert tone="green">Akun berhasil dihapus.</Alert></div>}
          <ScrollTable head={["Nama", "Email", "Peran", "Profil", "Login terakhir", "Aksi"]} empty={users.length === 0}>
            {users.map((u) => (
              <tr key={u.id} className={u.isActive ? "" : "opacity-50"}>
                <Td><Link href={`/admin/users/${u.id}`} className="font-medium text-brand-700 hover:underline">{u.profile?.fullName ?? u.username}</Link><div className="text-xs text-slate-500">@{u.username}{u.company ? ` · ${u.company.name}` : ""}</div></Td>
                <Td>{u.email}{!u.emailVerifiedAt && <div className="text-xs text-amber-600">belum verifikasi</div>}</Td>
                <Td>{u.role}</Td>
                <Td>{u.profile && <StatusBadge status={u.profile.status} />}</Td>
                <Td>{fmtDateTime(u.lastLoginAt)}</Td>
                <Td><Link href={`/admin/users/${u.id}`} className="whitespace-nowrap rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-semibold hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">Kelola</Link></Td>
              </tr>
            ))}
          </ScrollTable>
          <Pager base="/admin/users" params={{ q, role: role ?? "", active: active ?? "", verified: verified ?? "", profile: profile ?? "", type: type ?? "", company, from, to }} page={page} size={size} total={total} />
        </Card>

      </div>
    </>
  );
}
