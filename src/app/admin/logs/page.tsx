import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/auth";
import { Card, PageHeader, Table, Td } from "@/components/ui";
import { fmtDateTime } from "@/lib/time";

export const metadata = { title: "Audit log" };

export default async function LogsPage({ searchParams }: PageProps<"/admin/logs">) {
  await requireRole("ADMIN");
  const sp = await searchParams;
  const action = typeof sp.action === "string" ? sp.action.trim().toUpperCase() : "";
  const logs = await prisma.auditLog.findMany({ where: action ? { action: { contains: action } } : {}, include: { actor: { include: { profile: true } } }, orderBy: { createdAt: "desc" }, take: 300 });
  return (
    <>
      <PageHeader title="Audit log" actions={<><Link href="/admin/logs/ip" className="text-sm text-brand-700 hover:underline">Log IP</Link><a href="/api/reports/export?type=audit" className="text-sm text-brand-700 hover:underline">Ekspor CSV</a></>} />
      <Card>
        <form className="mb-4 flex gap-2 text-sm">
          <input name="action" defaultValue={action} placeholder="Filter aksi, mis. LOGIN" className="rounded-lg border border-slate-300 px-3 py-1.5 dark:border-slate-700 dark:bg-slate-950" />
          <button className="rounded-lg bg-slate-800 px-3 py-1.5 text-white">Filter</button>
        </form>
        <Table head={["Waktu", "Pelaku", "Aksi", "Target", "IP", "Keterangan"]}>
          {logs.map((l) => (
            <tr key={l.id}>
              <Td className="whitespace-nowrap">{fmtDateTime(l.createdAt)}</Td>
              <Td>{l.actor ? (l.actor.profile?.fullName ?? l.actor.username) : "sistem"}<div className="text-xs text-slate-500">{l.actorRole}</div></Td>
              <Td className="font-mono text-xs">{l.action}</Td>
              <Td className="text-xs">{l.targetType} {l.targetId?.slice(-8)}</Td>
              <Td className="text-xs">{l.ip}</Td>
              <Td className="max-w-md text-xs">
                {l.message}
                {l.metadata ? (
                  <details>
                    <summary className="cursor-pointer text-brand-700">detail</summary>
                    <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap break-all rounded bg-slate-100 p-2 dark:bg-slate-800">{JSON.stringify(l.metadata, null, 2)}</pre>
                  </details>
                ) : null}
              </Td>
            </tr>
          ))}
        </Table>
      </Card>
    </>
  );
}
