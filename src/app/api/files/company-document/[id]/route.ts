import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getObject } from "@/lib/storage";
import { canSeeCompany } from "@/lib/company-access";

/** Dokumen legal perusahaan: manajer perusahaan atau ADMIN. */
export async function GET(_: Request, ctx: RouteContext<"/api/files/company-document/[id]">) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await ctx.params;
  const doc = await prisma.companyDocument.findUnique({ where: { id } });
  if (!doc) return NextResponse.json({ ok: false }, { status: 404 });
  if (!(await canSeeCompany(me, doc.companyId, ["ADMIN"]))) return NextResponse.json({ ok: false }, { status: 403 });
  const body = await getObject(doc.storageKey);
  return new NextResponse(new Uint8Array(body), {
    headers: {
      "Content-Type": doc.mimeType,
      "Content-Disposition": `inline; filename="${doc.fileName.replace(/"/g, "")}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox",
    },
  });
}
