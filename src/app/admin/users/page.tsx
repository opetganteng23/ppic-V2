import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Alert, Card, PageHeader, StatusBadge, Table, Td } from "@/components/ui";
import { ActionForm, Input, Select, SubmitButton } from "@/components/forms";
import { fmtDateTime } from "@/lib/time";
import type { Prisma, Role } from "@/generated/prisma/client";
import { createUserAction } from "../actions";

export const metadata = { title: "Pengguna" };
const ROLES: Role[] = ["USER", "ADMIN", "FINANCE", "INSTRUCTOR", "REPORT", "OPS142"];

export default async function UsersPage({ searchParams }: PageProps<"/admin/users">) {
  await requireRole("ADMIN");
  const sp = await searchParams;
  const q = typeof sp.q === "string" ? sp.q.trim() : "";
  const role = typeof sp.role === "string" && ROLES.includes(sp.role as Role) ? (sp.role as Role) : undefined;
  const where: Prisma.UserWhereInput = {
    ...(role ? { role } : {}),
    ...(q ? { OR: [{ username: { contains: q, mode: "insensitive" } }, { email: { contains: q, mode: "insensitive" } }, { profile: { fullName: { contains: q, mode: "insensitive" } } }] } : {}),
  };
  const users = await prisma.user.findMany({ where, include: { profile: true, company: true }, orderBy: { createdAt: "desc" }, take: 300 });
  return (
    <>
      <PageHeader title="Pengguna" />
      <div className="grid gap-6 lg:grid-cols-[1fr_320px]">
        <Card>
          <form className="mb-4 flex flex-wrap gap-2 text-sm">
            <input name="q" defaultValue={q} placeholder="Cari nama/username/email" className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950" />
            <select name="role" defaultValue={role ?? ""} className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950">
              <option value="">Semua peran</option>
              {ROLES.map((r) => <option key={r}>{r}</option>)}
            </select>
            <button className="rounded-lg bg-slate-800 px-3 py-1.5 text-white">Filter</button>
          </form>
          {sp.deleted === "1" && <div className="mb-4"><Alert tone="green">Akun berhasil dihapus.</Alert></div>}
          <Table head={["Nama", "Email", "Peran", "Profil", "Login terakhir", "Aksi"]}>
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
          </Table>
        </Card>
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
    </>
  );
}
