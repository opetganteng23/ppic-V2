import Link from "next/link";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { isSuperAdmin } from "@/lib/log-gate";
import { Card, PageHeader } from "@/components/ui";
import { addDaysKey, fmtDateTime, wibToDate } from "@/lib/time";
import { oneOf } from "@/components/filters";
import { AutoSubmit } from "@/components/auto-submit";
import { pageParams, Pager, ScrollTable } from "@/components/log-gate/table";

const ROLES = ["USER", "ADMIN", "FINANCE", "INSTRUCTOR", "REPORT", "OPS142", "SISTEM"] as const;

export const metadata = { title: "Audit log" };

const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "");

export default async function LogsPage({ searchParams }: PageProps<"/admin/logs">) {
  const me = await requireRole("ADMIN");
  const superAdmin = isSuperAdmin(me);
  const { str, size, page } = pageParams(await searchParams);
  const action = str("action").toUpperCase();
  const role = oneOf(str("role"), ROLES);
  const actor = str("actor");
  const from = day(str("from"));
  const to = day(str("to"));
  const where: Prisma.AuditLogWhereInput = {
    ...(action ? { action: { contains: action } } : {}),
    ...(role ? { actorRole: role === "SISTEM" ? null : role } : {}),
    ...(actor ? { actor: { OR: [{ username: { contains: actor, mode: "insensitive" } }, { profile: { fullName: { contains: actor, mode: "insensitive" } } }] } } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: wibToDate(from, "00:00") } : {}), ...(to ? { lt: wibToDate(addDaysKey(to, 1), "00:00") } : {}) } } : {}),
  };
  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, select: { id: true, createdAt: true, action: true, actorRole: true, actor: { select: { username: true, profile: { select: { fullName: true } } } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * size, take: size }),
  ]);
  const hidden = <span className="select-none text-slate-400" title="Terkunci">••••••</span>;
  const input = "rounded-lg border border-slate-300 bg-white px-3 py-1.5";

  return (
    <>
      <PageHeader
        title="Audit log"
        actions={
          <a href={`/api/reports/export?type=audit-basic${from ? `&from=${from}` : ""}${to ? `&to=${to}` : ""}`} className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
            Export CSV
          </a>
        }
      />
      <Card>
        <p className="mb-3 rounded-lg bg-slate-50 px-3 py-2 text-xs text-slate-600">
          Kolom Target, IP, dan Keterangan (nilai sebelum/sesudah) sengaja dikunci karena berisi data sensitif; Export CSV di halaman ini juga tanpa kolom tersebut.{" "}
          {superAdmin ? <Link href="/admin/hihu" className="font-semibold text-brand-700 hover:underline">Buka log lengkap & ekspor detail</Link> : "Detail lengkap hanya bisa dibuka super admin."}
        </p>
        <form key={`${role}|${action}|${actor}|${from}|${to}`} className="mb-4 flex flex-wrap items-end gap-3 text-sm">
          <AutoSubmit />
          <input type="hidden" name="size" value={size} />
          <label className="grid gap-1 text-xs text-slate-500">Peran pelaku
            <select name="role" defaultValue={role ?? ""} className={input}>
              <option value="">Semua peran</option>
              {ROLES.map((r) => <option key={r}>{r}</option>)}
            </select>
          </label>
          <label className="grid gap-1 text-xs text-slate-500">Jenis aksi<input name="action" defaultValue={action} placeholder="mis. LOGIN" className={input} /></label>
          <label className="grid gap-1 text-xs text-slate-500">Nama pelaku<input name="actor" defaultValue={actor} placeholder="nama / username" className={input} /></label>
          <label className="grid gap-1 text-xs text-slate-500">Dari<input type="date" name="from" defaultValue={from} className={input} /></label>
          <label className="grid gap-1 text-xs text-slate-500">Sampai<input type="date" name="to" defaultValue={to} className={input} /></label>
          <button className="rounded-lg bg-slate-800 px-4 py-1.5 font-semibold text-white">Filter</button>
          <Link href="/admin/logs" className="py-1.5 text-brand-700 hover:underline">Reset</Link>
        </form>
        <ScrollTable head={["Waktu", "Pelaku", "Aksi", "Target", "IP", "Keterangan"]} empty={logs.length === 0}>
          {logs.map((l) => (
            <tr key={l.id}>
              <td className="whitespace-nowrap">{fmtDateTime(l.createdAt)}</td>
              <td>{l.actor ? (l.actor.profile?.fullName ?? l.actor.username) : "sistem"}<div className="text-xs text-slate-500">{l.actorRole}</div></td>
              <td className="font-mono text-xs">{l.action}</td>
              <td className="text-xs">{hidden}</td>
              <td className="text-xs">{hidden}</td>
              <td className="text-xs">{hidden}</td>
            </tr>
          ))}
        </ScrollTable>
        <Pager base="/admin/logs" params={{ role: role ?? "", action, actor, from, to }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
