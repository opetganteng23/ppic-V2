import { NextResponse } from "next/server";
import { dokuProvider } from "@/lib/payments/doku";
import { requestIp } from "@/lib/payments/ip";

/** Webhook DOKU. Signature wajib valid; event selain sukses dibalas 200 (idempotent). */
export async function POST(req: Request) {
  const raw = await req.text();
  const res = await dokuProvider.handleCallback({ headers: req.headers, rawBody: raw, path: "/api/payments/doku/notify", method: "POST", ip: requestIp(req.headers), proto: req.headers.get("x-forwarded-proto") });
  return NextResponse.json(res.body, { status: res.status });
}
