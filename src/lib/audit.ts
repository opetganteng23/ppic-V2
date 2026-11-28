import "server-only";
import type { Prisma, Role } from "@/generated/prisma/client";
import { prisma } from "./prisma";
import { clientInfo } from "./request";

export async function audit(entry: {
  actor?: { id: string; role: Role } | null;
  action: string;
  targetType?: string;
  targetId?: string;
  message?: string;
  metadata?: Prisma.InputJsonValue;
}) {
  let ip: string | null = null;
  let userAgent: string | null = null;
  try {
    ({ ip, userAgent } = await clientInfo());
  } catch {
    // dipanggil di luar request (cron/script)
  }
  await prisma.auditLog.create({
    data: {
      actorId: entry.actor?.id,
      actorRole: entry.actor?.role,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      message: entry.message,
      metadata: entry.metadata,
      ip,
      userAgent,
    },
  });
}

/** Ringkas perubahan field untuk audit log: { field: { dari, ke } } (hanya yang berubah). */
export function changes(before: Record<string, unknown> | null | undefined, after: Record<string, unknown>) {
  const norm = (v: unknown) => (v instanceof Date ? v.toISOString() : v ?? null);
  const out: Record<string, { dari: unknown; ke: unknown }> = {};
  for (const k of Object.keys(after)) {
    const a = norm(before?.[k]);
    const b = norm(after[k]);
    if (JSON.stringify(a) !== JSON.stringify(b)) out[k] = { dari: a, ke: b };
  }
  return JSON.parse(JSON.stringify(out));
}
