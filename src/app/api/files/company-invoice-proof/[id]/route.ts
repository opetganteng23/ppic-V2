import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getObject } from "@/lib/storage";
import { sniff } from "@/lib/upload";
import { canSeeCompany } from "@/lib/company-access";

/** Bukti bayar invoice perusahaan: manajer perusahaan, FINANCE, ADMIN. */
export async function GET(_: Request, ctx: RouteContext<"/api/files/company-invoice-proof/[id]">) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await ctx.params;
  const inv = await prisma.companyInvoice.findUnique({ where: { id }, select: { companyId: true, proofKey: true } });
  if (!inv?.proofKey) return NextResponse.json({ ok: false }, { status: 404 });
  if (!(await canSeeCompany(me, inv.companyId, ["ADMIN", "FINANCE"]))) return NextResponse.json({ ok: false }, { status: 403 });
  const body = await getObject(inv.proofKey);
  return new NextResponse(new Uint8Array(body), {
    headers: { "Content-Type": sniff(body)?.mime ?? "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff", "Content-Security-Policy": "default-src 'none'; img-src 'self'; sandbox" },
  });
}
