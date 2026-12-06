# Pembayaran: lapisan provider & konektor Mandiri VA

PPI Curug tidak memakai payment gateway swasta. Sistem sekarang punya lapisan pembayaran
yang providernya bisa diganti lewat konfigurasi, dengan konektor **Bank Mandiri Virtual Account**
(siap diuji sekarang lewat simulator) dan DOKU yang tetap bisa dipilih.

## Ringkasan arsitektur

```
Halaman booking ──► startOnlinePayment() ──► provider aktif (PAYMENT_PROVIDER)
                                              ├─ MANDIRI_VA  → nomor VA (mock / API Mandiri)
                                              └─ DOKU        → URL checkout
Callback bank ──► provider.handleCallback() ─┐
Cek status / job sinkronisasi ───────────────┼─► applyGatewayPayment()  (satu-satunya pintu)
Rekonsiliasi "terapkan pembayaran" ──────────┘     • cek nominal & idempotensi
                                                   • konfirmasi booking / buat tagihan pelunasan DP
                                                   • bayar terlambat → pegang slot lagi atau refund 100%
                                                   • booking batal/ditolak → refund 100%
                                                   • audit log + notifikasi
```

Logika booking, expiry slot, DP/pelunasan, refund, dan audit **tidak tahu** provider mana yang dipakai.
Menambah bank lain = membuat adapter baru di `src/lib/payments/` dan mendaftarkannya di `registry.ts`.

| File | Isi |
|---|---|
| `src/lib/payments/types.ts` | Kontrak `PaymentProvider` (createCharge, checkStatus, fetchStatement, handleCallback) |
| `src/lib/payments/core.ts` | `applyGatewayPayment`, log callback & idempotensi |
| `src/lib/payments/registry.ts` | Pemilihan provider dari env |
| `src/lib/payments/doku.ts` | Adapter DOKU (perilaku lama dipertahankan) |
| `src/lib/payments/mandiri/snap.ts` | Signature, timestamp, nominal, kode respons (**semua asumsi ditandai [A1]–[A6]**) |
| `src/lib/payments/mandiri/client.ts` | HTTP ke API Mandiri asli (`TODO(MANDIRI)`) |
| `src/lib/payments/mandiri/callback.ts` | Verifikasi callback masuk |
| `src/lib/payments/mandiri/mock-bank.ts` | Bank tiruan untuk uji |
| `src/lib/payments/reconcile.ts` | Impor mutasi CSV & pencocokan |
| `src/app/api/payments/mandiri/v1.0/transfer-va/payment/route.ts` | Endpoint callback |
| `/finance/reconciliation`, `/finance/sandbox-bank` | Halaman finance |

## Asumsi (wajib dicocokkan saat dokumen Mandiri keluar)

Spesifikasi API Mandiri **belum ada**. Semua format mengikuti pola umum **SNAP BI** (standar Open API
pembayaran Bank Indonesia yang wajib diikuti bank), bukan dokumen Mandiri:

- **[A1]** Token B2B: `X-SIGNATURE = SHA256withRSA(clientKey|X-TIMESTAMP)` dengan kunci privat kita.
- **[A2]** Request keluar: `HMAC-SHA512(clientSecret, METHOD:PATH:token:sha256hex(body):X-TIMESTAMP)`,
  header `Authorization`, `X-PARTNER-ID`, `X-EXTERNAL-ID`, `CHANNEL-ID`. Path default
  `/v1.0/access-token/b2b`, `/v1.0/transfer-va/create-va`, `/v1.0/transfer-va/status` (bisa ditimpa env).
- **[A3]** Callback masuk ditandatangani `SHA256withRSA(POST:PATH:sha256hex(body):X-TIMESTAMP)` dan
  diverifikasi dengan public key Mandiri. Body pola `transfer-va/payment` (partnerServiceId, customerNo,
  paymentRequestId, paidAmount, trxDateTime). Bila Mandiri memakai pola "token + HMAC" untuk callback,
  lihat TODO di `callback.ts`.
- **[A4]** `responseCode` 7 digit = HTTP + kode layanan (25 payment, 26 status, 27 create VA) + kode kasus.
- **[A5]** Nominal string 2 desimal `{"value":"1500000.00","currency":"IDR"}`.
- **[A6]** Nomor VA = prefix perusahaan (partnerServiceId, 8 karakter) + customerNo (default 8 digit, dari sequence DB).
- VA bersifat **tertutup** (nominal tetap, satu VA per tagihan), berlaku sampai batas bayar booking.
- Format file mutasi untuk rekonsiliasi belum diketahui; importer menerima CSV dengan kolom tanggal,
  nominal, dan no VA (atau VA di keterangan). Alias kolom di `COLUMN_ALIASES`.
- API tarik mutasi otomatis belum ada; rekonsiliasi mode asli memakai unggah file.

## Keamanan callback

1. HTTPS wajib di production (`x-forwarded-proto`), whitelist IP opsional (`MANDIRI_CALLBACK_IP_ALLOWLIST`, mendukung CIDR).
2. `X-TIMESTAMP` maksimal ±300 detik (anti replay).
3. Signature RSA dengan public key bank.
4. Idempotensi per `paymentRequestId`: notifikasi ulang dibalas persis sama, tidak diproses dua kali.
5. VA harus dikenal dan nominal harus sama persis; selain itu ditolak dan finance diberi tahu.
6. Semua callback (termasuk yang ditolak) tercatat di tabel `PaymentCallback` dan tampil di halaman Rekonsiliasi.

Jaring pengaman bila callback hilang: tombol **Cek status pembayaran** di halaman booking, job
`payment-status-sync` (jalan sebelum job pelepasan slot), dan rekonsiliasi harian.

## Menjalankan di PC (sekali)

```bash
npm run db:migrate          # migrasi 20261204090000_payment_providers (hanya menambah, aman)
npx prisma generate
```

Tambahkan ke `.env.local` (dan Environment Variables di Vercel):

```
PAYMENT_PROVIDER=mandiri_va
MANDIRI_MODE=mock
```

Hapus folder `.next` lalu `npm run dev`.

## Cara uji dengan simulator

1. Login sebagai pengguna, buat booking sampai status "Menunggu pembayaran".
2. Di detail booking klik **Tampilkan nomor Virtual Account**.
3. Login sebagai finance/admin, buka **Rekonsiliasi bank → Buka simulator bank**:
   - **Bayar**: notifikasi sukses, booking langsung terkonfirmasi.
   - Isi nominal lain lalu **Bayar**: ditolak "Invalid Amount".
   - **Kirim ulang notifikasi**: dibalas sama, tidak dobel.
   - **Signature salah**: ditolak 401.
   - **Dana masuk tanpa callback**: lalu coba "Cek status pembayaran" di sisi pengguna, atau
     **Jalankan** rekonsiliasi; muncul selisih "Dana masuk, sistem belum lunas" yang bisa diterapkan.
4. Uji endpoint lewat HTTP sungguhan:
   `npx tsx scripts/mandiri-sandbox.ts <nomorVA> <nominal> --url http://localhost:3000`
   (server lokal perlu `MANDIRI_CALLBACK_REQUIRE_HTTPS=false` bila dijalankan dengan `next start`).

## Go-live dengan Mandiri (setelah dokumen & kredensial ada)

1. Buat pasangan kunci RSA: `openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:2048 -out private.pem`
   lalu `openssl pkey -in private.pem -pubout -out public.pem`. Serahkan `public.pem` ke Mandiri.
2. Daftarkan URL callback: `https://<domain>/api/payments/mandiri/v1.0/transfer-va/payment`.
3. Isi env `MANDIRI_*` (lihat `.env.example`), `MANDIRI_MODE=sandbox`.
4. Cocokkan setiap `[A#]` dan `TODO(MANDIRI)` dengan dokumen, jalankan `npm test`, uji di sandbox Mandiri.
5. Minta daftar IP server Mandiri untuk `MANDIRI_CALLBACK_IP_ALLOWLIST`.
6. Ganti `MANDIRI_MODE=production`.

Kembali ke DOKU kapan saja: `PAYMENT_PROVIDER=doku` (+ kredensial DOKU). VA yang sudah terbit tetap
dicek statusnya walau provider aktif diganti.
