import "server-only";
import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { env } from "../env";

/** DOKU Checkout v1 — signature HMAC-SHA256 sesuai dokumentasi DOKU. */
const CHECKOUT_PATH = "/checkout/v1/payment";
export const NOTIFY_PATH = "/api/payments/doku/notify";

const digest = (body: string) => createHash("sha256").update(body, "utf8").digest("base64");

export function dokuSignature(p: { clientId: string; requestId: string; timestamp: string; target: string; body: string; secretKey: string }) {
  const component = [
    `Client-Id:${p.clientId}`,
    `Request-Id:${p.requestId}`,
    `Request-Timestamp:${p.timestamp}`,
    `Request-Target:${p.target}`,
    `Digest:${digest(p.body)}`,
  ].join("\n");
  return "HMACSHA256=" + createHmac("sha256", p.secretKey).update(component).digest("base64");
}

export async function createCheckout(p: { invoiceNumber: string; amount: number; dueMinutes: number; customer: { name: string; email: string }; callbackUrl: string }) {
  const cfg = env.doku();
  const body = JSON.stringify({
    order: { amount: p.amount, invoice_number: p.invoiceNumber, currency: "IDR", callback_url: p.callbackUrl },
    payment: { payment_due_date: Math.max(1, Math.floor(p.dueMinutes)) },
    customer: { name: p.customer.name.slice(0, 50), email: p.customer.email },
  });
  const requestId = randomUUID();
  const timestamp = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
  const res = await fetch(cfg.baseUrl + CHECKOUT_PATH, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Client-Id": cfg.clientId,
      "Request-Id": requestId,
      "Request-Timestamp": timestamp,
      Signature: dokuSignature({ clientId: cfg.clientId, requestId, timestamp, target: CHECKOUT_PATH, body, secretKey: cfg.secretKey }),
    },
    body,
  });
  const json = (await res.json().catch(() => ({}))) as { response?: { payment?: { url?: string; token_id?: string } } };
  const url = json.response?.payment?.url;
  if (!res.ok || !url) throw new Error(`DOKU checkout gagal (HTTP ${res.status})`);
  return { url, requestId };
}

/** Verifikasi signature notifikasi webhook DOKU. */
export function verifyNotification(headers: Headers, rawBody: string): boolean {
  if (!env.dokuEnabled) return false;
  const cfg = env.doku();
  const sig = headers.get("signature");
  const requestId = headers.get("request-id");
  const timestamp = headers.get("request-timestamp");
  if (!sig || !requestId || !timestamp || headers.get("client-id") !== cfg.clientId) return false;
  const expected = dokuSignature({ clientId: cfg.clientId, requestId, timestamp, target: NOTIFY_PATH, body: rawBody, secretKey: cfg.secretKey });
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}
