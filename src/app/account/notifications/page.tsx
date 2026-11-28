import Link from "next/link";
import { prisma } from "@/lib/prisma";
import { requireUser } from "@/lib/auth";
import { Card, PageHeader } from "@/components/ui";
import { fmtDateTime } from "@/lib/time";
import { markAllReadAction } from "../actions";

export const metadata = { title: "Notifikasi" };

export default async function NotificationsPage() {
  const me = await requireUser();
  const items = await prisma.notification.findMany({ where: { userId: me.id }, orderBy: { createdAt: "desc" }, take: 100 });
  return (
    <>
      <PageHeader
        title="Notifikasi"
        actions={
          <form action={markAllReadAction}>
            <button className="text-sm text-blue-700 hover:underline">Tandai semua sudah dibaca</button>
          </form>
        }
      />
      <Card>
        {items.length === 0 && <p className="text-sm text-zinc-500">Belum ada notifikasi.</p>}
        <ul className="divide-y divide-zinc-100 dark:divide-zinc-800">
          {items.map((n) => (
            <li key={n.id} className={n.readAt ? "py-3 opacity-70" : "py-3"}>
              <div className="flex justify-between gap-3">
                <span className="font-medium">{n.link ? <Link href={n.link} className="hover:underline">{n.title}</Link> : n.title}</span>
                <span className="shrink-0 text-xs text-zinc-500">{fmtDateTime(n.createdAt)}</span>
              </div>
              <p className="whitespace-pre-line text-sm text-zinc-600 dark:text-zinc-400">{n.body}</p>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
