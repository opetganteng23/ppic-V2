import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getObject } from "@/lib/storage";

export async function GET(_: Request, ctx: RouteContext<"/api/files/legal/[id]">) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await ctx.params;
  const d = await prisma.legalDocument.findUnique({ where: { id }, include: { booking: true } });
  if (!d?.storageKey) return NextResponse.json({ ok: false }, { status: 404 });
  if (d.booking.userId !== me.id && !["FINANCE", "ADMIN"].includes(me.role)) return NextResponse.json({ ok: false }, { status: 403 });
  const body = await getObject(d.storageKey);
  return new NextResponse(new Uint8Array(body), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${(d.fileName ?? "dokumen.pdf").replace(/"/g, "")}"`, "Cache-Control": "private, no-store" } });
}
