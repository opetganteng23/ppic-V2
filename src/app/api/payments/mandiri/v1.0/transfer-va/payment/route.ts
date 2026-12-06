import { NextResponse } from "next/server";
import { mandiriProvider } from "@/lib/payments/mandiri/provider";
import { CALLBACK_PATH } from "@/lib/payments/mandiri/config";
import { requestIp } from "@/lib/payments/ip";

/**
 * Callback notifikasi pembayaran VA Bank Mandiri. URL lengkap yang didaftarkan ke Mandiri:
 *   https://<domain>/api/payments/mandiri/v1.0/transfer-va/payment
 * Verifikasi (HTTPS, IP, timestamp, signature, idempotensi, nominal) ada di
 * src/lib/payments/mandiri/callback.ts.
 */
export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  const raw = await req.text();
  const res = await mandiriProvider.handleCallback({
    headers: req.headers,
    rawBody: raw,
    path: CALLBACK_PATH,
    method: "POST",
    ip: requestIp(req.headers),
    proto: req.headers.get("x-forwarded-proto") ?? new URL(req.url).protocol.replace(":", ""),
  });
  return NextResponse.json(res.body, { status: res.status });
}
