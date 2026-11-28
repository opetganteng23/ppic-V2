import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { renderInvoicePdf } from "@/lib/invoice";

export async function GET(_: Request, ctx: RouteContext<"/api/invoices/[id]">) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await ctx.params;
  const p = await prisma.payment.findUnique({ where: { id }, include: { booking: true } });
  if (!p) return NextResponse.json({ ok: false }, { status: 404 });
  const allowed = p.booking.userId === me.id || p.booking.createdById === me.id || ["ADMIN", "FINANCE", "REPORT"].includes(me.role);
  if (!allowed) return NextResponse.json({ ok: false }, { status: 403 });
  const pdf = await renderInvoicePdf(id);
  return new NextResponse(Buffer.from(pdf.bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${pdf.fileName}"`, "Cache-Control": "private, no-store" },
  });
}
