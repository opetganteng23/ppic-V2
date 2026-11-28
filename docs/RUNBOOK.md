# PPIC v2 — Runbook Operasional

Panduan menangani deploy dan masalah harian di production. Spesifikasi teknis lengkap ada di [MASTER_TECHNICAL_SPECIFICATION.md](MASTER_TECHNICAL_SPECIFICATION.md).

| Komponen | Tempat |
|---|---|
| Aplikasi | Vercel (Next.js 16) |
| Database | Neon PostgreSQL (`DATABASE_URL` pooled, `DATABASE_URL_UNPOOLED` direct) |
| File (dokumen, bukti bayar, logo) | Cloudflare R2 / AWS S3 (`S3_*`) |
| Email | SMTP (`SMTP_*`) |
| Pembayaran online | DOKU Checkout (`DOKU_*`), webhook `/api/payments/doku/notify` |
| Cron | Vercel Cron → `GET /api/cron/all` setiap hari 23:00 UTC (06:00 WIB) |

---

## 1. Deploy

### 1.1 Deploy pertama
1. Buat project di Vercel dari repo GitHub `ppic-V2`, branch `main`.
2. Isi **Settings → Environment Variables** (Production), lihat `.env.example`:
   - Wajib: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`, `APP_URL` (domain production, tanpa `/` di akhir), `SESSION_SECRET` (≥ 32 karakter acak), `CRON_SECRET`, `SMTP_*`, `S3_*`.
   - Opsional: `OTP_SECRET`, `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY`, `DOKU_ENV=production`, `BANK_TRANSFER_INFO`, `ANTHROPIC_API_KEY`.
   - Buat secret dengan: `openssl rand -base64 48`.
3. Pasang migrasi ke database production dari komputer lokal (pakai `DATABASE_URL_UNPOOLED` production):
   ```bash
   npm run db:migrate
   npm run db:check      # semua baris harus "OK"
   npm run db:seed       # sekali saja: simulator, tarif default, admin pertama (SEED_ADMIN_*)
   ```
4. Deploy (push ke `main`, atau **Redeploy** di Vercel).
5. Di DOKU Back Office, set **Notification URL** ke `https://<domain>/api/payments/doku/notify`.
6. Cek pasca-deploy (bagian 1.3).

### 1.2 Deploy rutin
1. Pastikan lokal lolos: `npm run lint`, `npm run typecheck`, `npm test` (database test terpisah).
2. **Bila ada migrasi baru** (`prisma/migrations/*` berubah): jalankan `npm run db:migrate` ke production **sebelum** push. Migrasi harus kompatibel dengan kode lama (tambah kolom/tabel dulu, hapus belakangan).
3. Push ke `main` → Vercel build & deploy otomatis.
4. Cek pasca-deploy.

> Jangan pernah menghapus constraint/trigger manual di `prisma/migrations/*_init/migration.sql` (`Reservation_no_overlap`, `InstructorBlock_no_overlap`, `reservation_check_seat`). Setelah membuat migrasi baru, periksa SQL-nya tidak men-`DROP` constraint tersebut. `npm run db:check` memastikan keduanya masih ada.

### 1.3 Cek pasca-deploy (5 menit)
- [ ] Beranda, `/jadwal`, `/login` terbuka tanpa error; Console browser tidak menampilkan error CSP.
- [ ] Login admin berhasil; dashboard admin menampilkan **cron terakhir** (setelah cron pertama berjalan).
- [ ] Upload dokumen percobaan berhasil (S3 tersambung).
- [ ] Email OTP diterima (SMTP tersambung).
- [ ] `https://<domain>/robots.txt` dan `/sitemap.xml` memakai domain production, bukan `localhost`.

### 1.4 Rollback
1. Vercel → **Deployments** → pilih deployment terakhir yang sehat → **Promote to Production** (instan).
2. Migrasi database **tidak** ikut mundur. Bila deploy baru memasang migrasi, pastikan kode lama masih cocok (lihat aturan kompatibilitas di 1.2). Bila tidak cocok, pulihkan database dari point-in-time restore Neon (bagian 5).

---

## 2. Cron & job terjadwal

Vercel memanggil `/api/cron/all` sekali sehari dengan header `Authorization: Bearer <CRON_SECRET>`. Setiap job tahan diulang: pengingat dideduplikasi lewat tabel `JobRun`, jadi menjalankan ulang tidak mengirim notifikasi ganda.

| Job | Fungsi |
|---|---|
| `expire-holds` | Lepas kursi booking yang lewat batas bayar/verifikasi, tawarkan ke waitlist |
| `booking-reminders` | Pengingat jadwal H-3 s.d. H-0 |
| `document-expiry` | Peringatan dokumen peserta akan/sudah kedaluwarsa |
| `balance-reminders` | Pengingat pelunasan DP |
| `company-invoices` | Terbitkan invoice bulanan perusahaan |
| `invoice-reminders` | Pengingat jatuh tempo invoice H-7, H-1, overdue |

### 2.1 Cek apakah cron jalan
- Dashboard admin menampilkan waktu & hasil cron terakhir (disimpan di `AppSetting` key `cron:lastRun`).
- Audit log: aksi `CRON_RUN` berisi hasil tiap job; job gagal tercatat sebagai `{ error: ... }`.
- Vercel → project → **Cron Jobs** → riwayat eksekusi.

### 2.2 Menjalankan cron manual
```bash
# semua job
curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/all
# satu job saja
curl -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/expire-holds
```
Respons `401` = `CRON_SECRET` salah/tidak diset. `404` = nama job salah.

### 2.3 Cron tidak jalan
1. Pastikan `CRON_SECRET` diset di Vercel (Production) dan `vercel.json` masih berisi entri `crons`.
2. Cek log fungsi `/api/cron/all` di Vercel → **Logs**.
3. Jalankan manual (2.2) untuk mengejar ketertinggalan.

---

## 3. Pembayaran

### 3.1 Alur singkat
- **DOKU**: user membayar → DOKU memanggil webhook → status `Payment` jadi `PAID` → booking `CONFIRMED`. Webhook idempotent: notifikasi ganda dibalas `already-paid`.
- **Transfer/QRIS**: user unggah bukti → finance memvalidasi di `/finance/payments`.

### 3.2 User sudah bayar via DOKU tapi booking belum terkonfirmasi
1. Cari booking di `/admin/bookings`, catat **nomor invoice** pembayarannya.
2. Cek di DOKU Back Office: transaksi dengan nomor invoice itu berstatus **SUCCESS**?
   - **Tidak sukses** → user belum benar-benar membayar; minta bayar ulang.
   - **Sukses** → lanjut.
3. Cek riwayat notifikasi di DOKU Back Office (HTTP status yang diterima webhook):
   - `401` → signature tidak valid: `DOKU_CLIENT_ID`/`DOKU_SECRET_KEY` di Vercel tidak cocok dengan akun DOKU, atau `DOKU_ENV` salah (sandbox vs production). Perbaiki env, redeploy, lalu **kirim ulang notifikasi** dari DOKU Back Office.
   - `5xx` / timeout → cek Vercel Logs untuk `/api/payments/doku/notify`, perbaiki penyebabnya, lalu kirim ulang notifikasi.
   - Tidak ada notifikasi → Notification URL di DOKU salah; perbaiki (bagian 1.1 langkah 5) lalu kirim ulang.
4. Bila notifikasi tidak bisa dikirim ulang: finance memvalidasi pembayaran secara manual di `/finance/payments` dengan catatan referensi transaksi DOKU.

### 3.3 Hasil webhook khusus (lihat Audit log)
| Hasil | Arti | Tindakan |
|---|---|---|
| `amount-mismatch` (audit `PAYMENT_AMOUNT_MISMATCH`) | Nominal dari DOKU beda dengan tagihan | Status tidak diubah. Cocokkan di DOKU; validasi manual bila benar, atau proses selisihnya |
| `late-refund` | Dibayar setelah slot kedaluwarsa dan kursinya sudah diambil orang lain | Refund penuh otomatis dibuat; finance memproses di `/finance/refunds` |
| `unknown-invoice` | Nomor invoice tidak dikenal | Biasanya transaksi sandbox/uji atau dari sistem lain; abaikan setelah dicek |

### 3.4 Bukti transfer menumpuk
Finance memvalidasi di `/finance/payments`. Selama menunggu validasi, slot **tidak** kedaluwarsa, jadi tidak ada risiko kursi hilang.

---

## 4. Masalah umum

| Gejala | Kemungkinan penyebab | Tindakan |
|---|---|---|
| Semua user tiba-tiba ter-logout | `SESSION_SECRET` berubah | Normal setelah rotasi secret; user cukup login ulang |
| Satu user perlu dipaksa keluar dari semua perangkat | Akun dicurigai bocor | Nonaktifkan user atau minta ia memakai "Keluar dari semua perangkat" di halaman Akun (menaikkan `sessionVersion`) |
| OTP/email tidak sampai | Kredensial SMTP salah, kuota habis, atau masuk spam | Cek Vercel Logs (error mailer), uji kredensial SMTP, minta user cek folder spam |
| "Terlalu banyak percobaan" saat login/OTP | Rate limit (mis. 8 login gagal / 15 menit per akun) | Tunggu 15 menit; bila perlu hapus baris terkait di tabel `RateLimit` |
| Upload dokumen gagal | `S3_*` salah atau bucket tidak ada | Cek env & izin bucket; uji upload lagi |
| Chatbot tidak muncul | `ANTHROPIC_API_KEY` kosong | Disengaja bila tanpa key; isi key lalu redeploy |
| Booking gagal "slot sudah terisi" padahal kalender kosong | Ada `Reservation` aktif yang overlap (termasuk maintenance) | Cek jadwal admin; maintenance yang sudah selesai diakhiri lewat menu Simulator |
| Halaman error dengan "Kode: …" | Error server | Cari kode (digest) itu di Vercel Logs untuk melihat stack trace |
| Script diblokir / halaman kosong setelah menambah layanan pihak ketiga | CSP | Tambahkan domainnya di `buildCsp()` pada `src/proxy.ts` |

---

## 5. Database

- **Cek kesehatan**: `npm run db:check` (koneksi, `btree_gist`, migrasi, constraint anti-bentrok).
- **Backup**: Neon menyimpan riwayat untuk point-in-time restore. Pastikan periode retensi di plan Neon sesuai kebutuhan (disarankan ≥ 7 hari).
- **Restore**: Neon Console → project → **Restore** / buat branch dari titik waktu sebelum insiden → verifikasi data di branch itu → arahkan `DATABASE_URL*` ke branch hasil restore (atau restore ke branch utama) → redeploy.
- **Test**: `npm test` mengosongkan tabel. Hanya arahkan `TEST_DATABASE_URL` ke branch Neon kosong khusus test, **jangan** ke production.
- **GUI**: `npm run db:studio` (hati-hati: perubahan langsung ke database yang ditunjuk `.env.local`).

---

## 6. Keamanan & rotasi secret

| Secret | Cara rotasi | Dampak |
|---|---|---|
| `SESSION_SECRET` | Ganti di Vercel → redeploy | Semua user ter-logout |
| `OTP_SECRET` | Ganti di Vercel → redeploy | Kode OTP yang sedang berjalan tidak berlaku |
| `CRON_SECRET` | Ganti di Vercel → redeploy | Tidak ada (Vercel memakai nilai baru otomatis) |
| `SMTP_PASS` | Buat app password baru di penyedia email → ganti di Vercel → redeploy | Email terhenti sampai env diperbarui |
| `DOKU_SECRET_KEY` | Generate di DOKU Back Office → ganti di Vercel → redeploy | Webhook gagal (401) di sela pergantian; kirim ulang notifikasi bila ada |
| `ANTHROPIC_API_KEY` | Buat key baru di Anthropic Console → ganti → redeploy | Chatbot mati sementara |
| `S3_*` | Buat access key baru di R2/S3 → ganti → redeploy → hapus key lama | Upload/unduh gagal di sela pergantian |

- Semua aksi penting (persetujuan, perubahan harga/pengaturan, override instruktur, unduhan laporan, cron) tercatat di **Audit log** (`/admin/logs`), bisa diekspor CSV.
- Jangan pernah meng-commit `.env.local` atau file berisi secret; `.gitignore` sudah mengabaikan `.env*` (kecuali `.env.example`).

---

## 7. Kontak & eskalasi

| Peran | Nama | Kontak |
|---|---|---|
| Pemilik aplikasi | _isi_ | _isi_ |
| Developer on-call | _isi_ | _isi_ |
| Finance (validasi & refund) | _isi_ | _isi_ |
| Akun DOKU | _isi_ | _isi_ |
| Akun Vercel / Neon / R2 | _isi_ | _isi_ |
