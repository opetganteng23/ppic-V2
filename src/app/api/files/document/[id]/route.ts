import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { getCurrentUser } from "@/lib/auth";
import { getObject } from "@/lib/storage";

/** Unduh dokumen: hanya pemilik atau ADMIN. */
export async function GET(_: Request, ctx: RouteContext<"/api/files/document/[id]">) {
  const me = await getCurrentUser();
  if (!me) return NextResponse.json({ ok: false }, { status: 401 });
  const { id } = await ctx.params;
  const doc = await prisma.document.findUnique({ where: { id }, include: { profile: true } });
  if (!doc) return NextResponse.json({ ok: false }, { status: 404 });
  if (doc.profile.userId !== me.id && me.role !== "ADMIN") return NextResponse.json({ ok: false }, { status: 403 });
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
