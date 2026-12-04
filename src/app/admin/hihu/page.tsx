import Link from "next/link";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/prisma";
import type { Prisma } from "@/generated/prisma/client";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { addDaysKey, fmtDateTime, wibToDate } from "@/lib/time";
import { LogGatePanel } from "@/components/log-gate/panel";
import { oneOf } from "@/components/filters";
import { AutoSubmit } from "@/components/auto-submit";
import { pageParams, Pager, ScrollTable } from "@/components/log-gate/table";
import { isSuperAdmin, isUnlocked } from "@/lib/log-gate";

const ROLES = ["USER", "ADMIN", "FINANCE", "INSTRUCTOR", "REPORT", "OPS142", "SISTEM"] as const;

export const metadata = { title: "Log lengkap", robots: { index: false } };

const day = (s: string) => (/^\d{4}-\d{2}-\d{2}$/.test(s) ? s : "");

export default async function FullLogsPage({ searchParams }: PageProps<"/admin/hihu">) {
  const me = await requireRole("ADMIN");
  if (!isSuperAdmin(me)) notFound();
  const open = await isUnlocked(me.id);
  if (!open)
    return (
      <>
        <PageHeader title="Verifikasi berlapis" />
        <LogGatePanel userId={me.id} email={me.email} />
      </>
    );
  const { str, size, page } = pageParams(await searchParams);
  const action = str("action").toUpperCase();
  const role = oneOf(str("role"), ROLES);
  const actor = str("actor");
  const from = day(str("from"));
  const to = day(str("to"));
  const ip = open ? str("ip") : ""; // saat terkunci, filter IP diabaikan agar tidak bisa dipakai menebak

  const where: Prisma.AuditLogWhereInput = {
    ...(action ? { action: { contains: action } } : {}),
    ...(role ? { actorRole: role === "SISTEM" ? null : role } : {}),
    ...(ip ? { ip: { contains: ip } } : {}),
    ...(actor ? { actor: { OR: [{ username: { contains: actor, mode: "insensitive" } }, { profile: { fullName: { contains: actor, mode: "insensitive" } } }] } } : {}),
    ...(from || to ? { createdAt: { ...(from ? { gte: wibToDate(from, "00:00") } : {}), ...(to ? { lt: wibToDate(addDaysKey(to, 1), "00:00") } : {}) } } : {}),
  };
  const [total, logs] = await Promise.all([
    prisma.auditLog.count({ where }),
    prisma.auditLog.findMany({ where, include: { actor: { include: { profile: true } } }, orderBy: { createdAt: "desc" }, skip: (page - 1) * size, take: size }),
  ]);
  const hidden = <span className="select-none text-slate-400" title="Terkunci">••••••</span>;
  const input = "rounded-lg border border-slate-300 bg-white px-3 py-1.5";

  return (
    <>
      <PageHeader
        title="Log lengkap"
        actions={
          <>
            <Link href="/admin/hihu/ip" className="text-sm text-brand-700 hover:underline">Log IP & blokir</Link>
            {open && <a href={`/api/reports/export?type=audit${from ? `&from=${from}` : ""}${to ? `&to=${to}` : ""}`} className="text-sm text-brand-700 hover:underline">Ekspor CSV</a>}
          </>
        }
      />
      <LogGatePanel userId={me.id} email={me.email} />
      <Card>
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
          {open && <label className="grid gap-1 text-xs text-slate-500">IP<input name="ip" defaultValue={ip} className={input} /></label>}
          <button className="rounded-lg bg-slate-800 px-4 py-1.5 font-semibold text-white">Filter</button>
          <Link href="/admin/hihu" className="py-1.5 text-brand-700 hover:underline">Reset</Link>
        </form>
        <ScrollTable head={["Waktu", "Pelaku", "Aksi", "Target", "IP", "Keterangan"]} empty={logs.length === 0}>
          {logs.map((l) => (
            <tr key={l.id}>
              <td className="whitespace-nowrap">{fmtDateTime(l.createdAt)}</td>
              <td>{l.actor ? (l.actor.profile?.fullName ?? l.actor.username) : "sistem"}<div className="text-xs text-slate-500">{l.actorRole}</div></td>
              <td className="font-mono text-xs">{l.action}</td>
              <td className="whitespace-nowrap text-xs">{open ? <>{l.targetType} {l.targetId?.slice(-8)}</> : hidden}</td>
              <td className="whitespace-nowrap text-xs">{open ? l.ip : hidden}</td>
              <td className="max-w-sm text-xs">
                {open ? l.message : hidden}
                {open && l.metadata ? (
                  <details>
                    <summary className="cursor-pointer text-brand-700">detail</summary>
                    <pre className="mt-1 max-h-48 max-w-sm overflow-auto whitespace-pre-wrap break-all rounded bg-slate-100 p-2">{JSON.stringify(l.metadata, null, 2)}</pre>
                  </details>
                ) : null}
              </td>
            </tr>
          ))}
        </ScrollTable>
        <Pager base="/admin/hihu" params={{ role: role ?? "", action, actor, from, to, ip }} page={page} size={size} total={total} />
      </Card>
    </>
  );
}
