/**
 * Kirim notifikasi pembayaran VA tiruan (bertanda tangan kunci simulator) ke endpoint
 * callback lewat HTTP sungguhan — untuk menguji route, header, dan verifikasi dari luar.
 * Hanya berguna bila server berjalan dengan MANDIRI_MODE=mock.
 *
 *   npx tsx scripts/mandiri-sandbox.ts <nomorVA> <nominal> [--url http://localhost:3000] [--ref REQ123] [--bad-signature]
 */
import { randomInt } from "node:crypto";
import { MOCK_BANK_PRIVATE_KEY } from "../src/lib/payments/mandiri/mock-keys";
import { padPartnerServiceId, signNotification, snapAmount, snapTimestamp } from "../src/lib/payments/mandiri/snap";

const PATH = "/api/payments/mandiri/v1.0/transfer-va/payment";
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const [va, amountRaw] = args.filter((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
if (!va || !amountRaw) {
  console.error("Pakai: npx tsx scripts/mandiri-sandbox.ts <nomorVA> <nominal> [--url URL] [--ref REF] [--bad-signature]");
  process.exit(1);
}
const prefix = process.env.MANDIRI_PARTNER_SERVICE_ID ?? "88908";
const url = (flag("--url") ?? "http://localhost:3000").replace(/\/$/, "");
const ref = flag("--ref") ?? `CLI${Date.now()}${randomInt(1000, 9999)}`;
const psid = padPartnerServiceId(prefix);
const customerNo = va.slice(prefix.length);
const body = JSON.stringify({
  partnerServiceId: psid,
  customerNo,
  virtualAccountNo: psid + customerNo,
  virtualAccountName: "SANDBOX CLI",
  paymentRequestId: ref,
  paidAmount: snapAmount(Number(amountRaw)),
  trxDateTime: snapTimestamp(),
  referenceNo: ref,
  flagAdvise: "N",
});
const timestamp = snapTimestamp();
let signature = signNotification({ method: "POST", path: PATH, body, timestamp, privateKeyPem: MOCK_BANK_PRIVATE_KEY });
if (args.includes("--bad-signature")) signature = "AAAA" + signature.slice(4);

async function main() {
  const res = await fetch(url + PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-TIMESTAMP": timestamp, "X-SIGNATURE": signature, "X-PARTNER-ID": "SANDBOX", "X-EXTERNAL-ID": `${Date.now()}`, "CHANNEL-ID": "95221" },
    body,
  });
  console.log(`HTTP ${res.status}`);
  console.log(JSON.stringify(await res.json().catch(() => null), null, 2));
  console.log(`paymentRequestId: ${ref} (pakai --ref ${ref} untuk menguji kirim ulang)`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
