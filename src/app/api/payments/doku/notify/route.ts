import { NextResponse } from "next/server";
import { verifyNotification } from "@/lib/payments/doku";
import { handleGatewaySuccess } from "@/lib/payments";

/** Webhook DOKU. Signature wajib valid; event selain sukses dibalas 200 (idempotent). */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifyNotification(req.headers, raw)) return NextResponse.json({ ok: false }, { status: 401 });
  let body: { order?: { invoice_number?: string; amount?: number }; transaction?: { status?: string; original_request_id?: string } };
  try {
    body = JSON.parse(raw);
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const status = body.transaction?.status?.toUpperCase();
  const invoice = body.order?.invoice_number;
  if (invoice && status === "SUCCESS") {
    const r = await handleGatewaySuccess(invoice, body.transaction?.original_request_id ?? null, body.order?.amount != null ? Number(body.order.amount) : null);
    return NextResponse.json({ ok: true, result: r });
  }
  return NextResponse.json({ ok: true, ignored: true });
}
