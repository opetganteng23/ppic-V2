import { NextResponse } from "next/server";
import { getCurrentUser } from "@/lib/auth";
import { mandiriConfig } from "@/lib/payments/mandiri/config";
import { mockStatementCsv } from "@/lib/payments/mandiri/mock-bank";

/** CSV mutasi bank tiruan (MANDIRI_MODE=mock) untuk menguji impor rekonsiliasi. */
export async function GET(req: Request) {
  const me = await getCurrentUser();
  if (!me || (me.role !== "FINANCE" && me.role !== "ADMIN")) return NextResponse.json({ ok: false }, { status: 403 });
  if (mandiriConfig().mode !== "mock") return NextResponse.json({ ok: false, error: "Hanya mode mock" }, { status: 404 });
  const date = new URL(req.url).searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ ok: false }, { status: 400 });
  return new NextResponse(await mockStatementCsv(date), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="mutasi-sandbox-${date}.csv"` },
  });
}
