import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { canSeeCompany } from "@/lib/company-access";
import { renderCompanyInvoicePdf } from "@/lib/company-invoices";

/** PDF invoice/kuitansi perusahaan: manajer perusahaan, ADMIN, FINANCE, REPORT. */
export async function GET(_: Request, ctx: RouteContext<"/api/company-invoices/[id]">) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await ctx.params;
  const inv = await prisma.companyInvoice.findUnique({ where: { id }, select: { companyId: true } });
  if (!inv) return NextResponse.json({ ok: false }, { status: 404 });
  if (!(await canSeeCompany(me, inv.companyId, ["ADMIN", "FINANCE", "REPORT"]))) return NextResponse.json({ ok: false }, { status: 403 });
  const pdf = await renderCompanyInvoicePdf(id);
  return new NextResponse(Buffer.from(pdf.bytes), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `inline; filename="${pdf.fileName}"`, "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
  });
}
