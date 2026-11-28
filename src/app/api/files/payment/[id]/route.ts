import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getObject } from "@/lib/storage";
import { sniff } from "@/lib/upload";

/** Bukti pembayaran: pemilik booking, FINANCE, atau ADMIN. */
export async function GET(_: Request, ctx: RouteContext<"/api/files/payment/[id]">) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await ctx.params;
  const p = await prisma.payment.findUnique({ where: { id }, include: { booking: true } });
  if (!p?.proofKey) return NextResponse.json({ ok: false }, { status: 404 });
  if (p.booking.userId !== me.id && !["FINANCE", "ADMIN"].includes(me.role)) return NextResponse.json({ ok: false }, { status: 403 });
  const body = await getObject(p.proofKey);
  return new NextResponse(new Uint8Array(body), {
    headers: { "Content-Type": sniff(body)?.mime ?? "application/octet-stream", "Cache-Control": "private, no-store", "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox" },
  });
}
