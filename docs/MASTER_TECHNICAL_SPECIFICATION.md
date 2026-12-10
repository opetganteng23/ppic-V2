# SAFE AI Flight Training & Assessment System — Master Technical Specification

> Nama resmi sistem: SAFE AI Flight Training & Assessment System (SAFE = Secure, Accountable, Fair, Explainable). Nama kode internal repo tetap `ppic-V2`.

Versi dokumen: 2026-11-28 · Sumber: kode di repo `ppic-V2` (branch `main`)

---

## 1. Overview

SAFE AI (kode internal PPIC v2) adalah sistem pemesanan simulator penerbangan PPI Curug, dibangun ulang dari nol. Sistem menangani booking simulator (Boeing/Airbus, FFS/FTD), verifikasi peserta dan perusahaan, pembayaran, penugasan instruktur, invoice perusahaan, laporan, serta chat bantuan berbasis AI.

**Prinsip inti penjadwalan:** tidak ada "status slot" yang disimpan. Kursi simulator dianggap terisi hanya bila ada `Reservation` aktif (`releasedAt IS NULL`) yang overlap. Database menolak bentrok lewat exclusion constraint `btree_gist`. Pindah jadwal/batal = set `releasedAt` di reservasi lama + buat yang baru dalam satu transaksi, sehingga slot lama langsung tersedia lagi.

### Peran & area

| Peran | Area | Fungsi utama |
|---|---|---|
| Publik / tamu | `/`, `/jadwal`, `/certificates/[qr]` | Katalog, kalender ketersediaan, verifikasi sertifikat, chat bantuan |
| `USER` (perorangan / PIC perusahaan) | `/user` | Booking, dokumen, progres, waitlist, perusahaan & invoice, chat operator |
| `INSTRUCTOR` | `/instructor` | Pola kerja, terima/tolak penugasan, sesi & penilaian, peserta, rekap jam |
| `ADMIN` | `/admin` (+ semua area staf) | Verifikasi, jadwal, booking, simulator, harga & diskon, perusahaan, FAQ, pengaturan, audit log |
| `FINANCE` | `/finance` | Pembayaran, refund, invoice perusahaan, dokumen legal, chat |
| `REPORT` | `/report` | Laporan finance & operasional, export Excel/PPT |

Akses area (`src/lib/session.ts`): `/user` → USER · `/admin` → ADMIN · `/finance` → FINANCE, ADMIN · `/instructor` → INSTRUCTOR, ADMIN · `/report` → REPORT, FINANCE, ADMIN.

### Fase fitur

| Fase | Cakupan |
|---|---|
| Phase 1 — MVP | Registrasi + OTP email, profil & dokumen (dengan kedaluwarsa), katalog data-driven, booking dengan penahanan slot, verifikasi admin, pembayaran, penugasan instruktur |
| Phase 2 — Operasional | Jadwal mingguan, pindah/batal jadwal, waitlist, maintenance simulator, ketersediaan instruktur, logbook + kompetensi, sertifikat ber-QR, chat operator |
| Phase 3 — Bisnis | DOKU Checkout + webhook, transfer manual, refund, perusahaan (DP, harga kontrak, kuota, booking atas nama karyawan), diskon, invoice/kuitansi PDF, faktur pajak, PKS/Berita Acara, laporan + export |
| Phase 4 — AI | Chatbot FAQ (Claude API) + asisten jadwal (relokasi otomatis ke sesi kosong terdekat) |

---

## 2. Tech stack & arsitektur

Monolit Next.js di Vercel: halaman Server Component + Server Actions untuk mutasi, Route Handlers untuk API/file/cron, PostgreSQL Neon via Prisma sebagai satu-satunya sumber data.

| Lapisan | Teknologi | Catatan |
|---|---|---|
| Framework | Next.js 16.4.6 (App Router), React 19.3, TypeScript 5 | `src/proxy.ts` sebagai gerbang request (pengganti middleware) |
| Styling | Tailwind CSS 4.3 | `@tailwindcss/turbopack` |
| Database | PostgreSQL (Neon) + Prisma 7.10 | `@prisma/adapter-pg`; client di `src/generated/prisma` |
| Validasi | Zod 4 | helper di `src/lib/form.ts` |
| Auth | `jose` (JWT HS256), `bcryptjs` | cookie httpOnly `ppic_session`, TTL 8 jam |
| Storage file | PostgreSQL (tabel `StoredFile`, kolom `bytea`) | maks. 5 MB per file; file dev lama di `.storage/` tetap terbaca |
| Email | Nodemailer (SMTP) | OTP, notifikasi, pengingat |
| Pembayaran | DOKU Checkout, transfer manual, QRIS | webhook `/api/payments/doku/notify` |
| AI | `@anthropic-ai/sdk` | chatbot disembunyikan bila `ANTHROPIC_API_KEY` kosong |
| Dokumen | `pdf-lib`, `exceljs`, `pptxgenjs`, `qrcode` | invoice/kuitansi PDF, laporan Excel/PPT, sertifikat QR |
| Waktu | `date-fns` 4 + `@date-fns/tz` | disimpan UTC, ditampilkan WIB (Asia/Jakarta) |
| Test | Vitest 5 | integrasi ke database test terpisah |

### Struktur direktori

```
prisma/              schema.prisma, migrations/, seed.ts
scripts/db-check.ts  cek koneksi, btree_gist, migrasi, constraint
src/proxy.ts         gerbang auth/role tanpa DB
src/app/
  (auth)/            login, register, verify-email, forgot/reset-password
  account/           akun & notifikasi
  user/ admin/ finance/ instructor/ report/   area per peran (page + actions.ts)
  jadwal/ certificates/[qr]/                  halaman publik
  api/               route handlers (lihat §5)
src/lib/             logika domain (reservations, bookings, pricing, company-invoices, reports, ...)
src/components/      UI bersama (shell, forms, charts, chat widget, support inbox)
tests/               test integrasi Vitest
```

### Modul domain utama (`src/lib`)

| Modul | Tanggung jawab |
|---|---|
| `reservations.ts` | Pegang/lepas kursi simulator, relokasi atomik |
| `bookings.ts` | Siklus hidup booking & transisi status |
| `availability.ts`, `instructor-availability.ts`, `instructors.ts` | Ketersediaan slot, pola kerja & penugasan otomatis instruktur |
| `scheduling-assistant.ts` | Cari sesi kosong terdekat di jenis simulator yang sama |
| `pricing.ts`, `discounts.ts` | Harga (dry per jam, wet per orang per sesi, harga kontrak), PPN, diskon |
| `payments/doku.ts`, `payments/index.ts` | Integrasi DOKU & pembayaran manual |
| `refunds.ts` | Kebijakan & proses refund |
| `company.ts`, `company-access.ts`, `company-invoices.ts` | Perusahaan, hak akses PIC, invoice perusahaan |
| `invoice.ts` | PDF invoice/kuitansi |
| `documents.ts`, `doc-settings.ts`, `upload.ts`, `storage.ts` | Dokumen peserta/perusahaan, aturan wajib, upload & penyimpanan privat |
| `reports.ts`, `report-xlsx.ts`, `report-pptx.ts`, `reports-shared.ts` | Satu sumber angka laporan + export |
| `chatbot.ts`, `faq.ts`, `support.ts` | Chatbot AI & chat operator |
| `jobs.ts` | Job terjadwal (cron) |
| `auth.ts`, `session.ts`, `password.ts`, `otp.ts`, `rate-limit.ts`, `audit.ts` | Keamanan & audit |
| `notify.ts`, `mailer.ts` | Notifikasi in-app + email |
| `settings.ts`, `config.ts`, `env.ts`, `time.ts` | Pengaturan aplikasi, env, utilitas waktu |

---

## 3. Data model

Skema: `prisma/schema.prisma` (±840 baris, 30 model, 26 enum).

### Model

| Kelompok | Model |
|---|---|
| Akun | `User`, `Profile`, `Document`, `OtpCode`, `Notification`, `RateLimit` |
| Katalog | `Simulator`, `TrainingProgram`, `AppSetting` |
| Penjadwalan | `Reservation`, `InstructorBlock`, `InstructorSetting`, `WaitlistEntry` |
| Booking & bayar | `Booking`, `Payment`, `Refund`, `DiscountCode`, `LegalDocument` |
| Pelatihan | `LogbookEntry`, `CompetencyGrade`, `Certificate` |
| Perusahaan | `Company`, `CompanyDocument`, `CompanyInvoice`, `ContractPrice`, `CompanyQuota` |
| Komunikasi | `ChatMessage`, `SupportThread`, `SupportMessage` |
| Sistem | `AuditLog`, `JobRun` |

### Entitas kunci

- **Booking** — `code`, `userId`, `createdById` (atas nama karyawan), `simulatorId`, `leaseType`, `programId`, `personCount`, `startAt/endAt`, `status`, `priceAmount`, `discountCode/discountAmount`, `taxPercent/taxIncluded`, `companyId`, `billedToCompany`, `companyInvoiceId`, `holdExpiresAt`.
- **Reservation** — `simulatorId`, `seat`, `startAt/endAt`, `kind` (BOOKING/MAINTENANCE), `bookingId`, `releasedAt`, `releaseReason`.
- **InstructorBlock** — `instructorId`, `kind` (ASSIGNMENT/UNAVAILABLE), `startAt/endAt`, `bookingId`, `acceptedAt`, `releasedAt`.
- **Payment** — `amount`, `method`, `kind` (FULL/DEPOSIT/BALANCE), `status`, `expiresAt`, `invoiceNumber`, `externalRef`, `paymentUrl`, `proofKey`, `taxInvoiceNumber`, validator.
- **Company** — `kind`, `npwp`, `status`, `billingMode`, `billingCycle`, `paymentTermDays`, `creditLimit`, `depositPercent`, data PIC, reviewer.
- **CompanyInvoice** — `number`, periode, `issuedAt/dueAt`, `dpp`, `taxAmount`, `total`, `status`, bukti bayar, `taxInvoiceNumber`.

### Enum penting

| Enum | Nilai |
|---|---|
| `Role` | USER, ADMIN, FINANCE, INSTRUCTOR, REPORT |
| `BookingStatus` | DRAFT → PENDING_REVIEW → WAIT_PAYMENT → PAYMENT_VALIDATION → CONFIRMED → COMPLETED; atau CANCELLED, REJECTED, EXPIRED |
| `SimulatorCategory` / `DeviceType` / `LeaseType` | AIRBUS, BOEING / FFS, FTD / WET, DRY |
| `ReleaseReason` | CANCELLED, RESCHEDULED, EXPIRED, REJECTED, MAINTENANCE_ENDED |
| `PaymentMethod` / `PaymentStatus` | DOKU, TRANSFER, QRIS / UNPAID, PENDING_VALIDATION, PAID, REJECTED, EXPIRED, REFUNDED |
| `CompanyKind` / `CompanyStatus` | AIRLINE, ATO, OTHER / DRAFT, PENDING, APPROVED, REJECTED |
| `BillingMode` / `CompanyInvoiceStatus` | PREPAID, INVOICE / ISSUED, PENDING_VALIDATION, PAID, VOID |
| `RefundStatus` | REQUESTED, APPROVED, PAID, REJECTED |
| `DocumentType` | LICENSE, MEDICAL, ID, LOGBOOK, PHOTO, CV, PASSPORT, EMPLOYEE_ID, NOMINATION_LETTER, TYPE_RATING, ELP, VISA, NPWP |
| `WaitlistStatus` | WAITING, OFFERED, BOOKED, CANCELLED, EXPIRED |
| `LegalDocType` | PKS, BERITA_ACARA |

### Constraint database (ditulis manual di `prisma/migrations/*_init/migration.sql`)

| Constraint | Aturan |
|---|---|
| `Reservation_no_overlap` | `EXCLUDE USING gist (simulatorId =, seat =, tsrange(startAt,endAt,'[)') &&) WHERE releasedAt IS NULL` |
| `InstructorBlock_no_overlap` | `EXCLUDE USING gist (instructorId =, tsrange &&) WHERE releasedAt IS NULL` |
| `reservation_check_seat()` trigger | Nomor kursi ≤ `Simulator.seatCount` |
| `Booking_person_count`, `Simulator_seat_count` | CHECK ≥ 1 |

> Constraint & trigger ini tidak dikelola Prisma. Jangan dihapus saat membuat migrasi baru.

### Riwayat migrasi

| Migrasi | Isi |
|---|---|
| `20261127140333_init` | Skema awal + constraint/trigger |
| `20261127142431_phase1_4_catalog_features` | Fitur katalog fase 1–4 |
| `20261127144453_support_chat` | Chat operator |
| `20261128002611_business_settings_tax` | Pengaturan bisnis & PPN |
| `20261128002923_instructor_dashboard` | Dashboard instruktur |
| `20261128004810_company_kind` | Jenis perusahaan |
| `20261128011329_company_billing` | Invoice & billing perusahaan |

---

## 4. Modul & alur bisnis

### 4.1 Registrasi & akun
- Registrasi perorangan atau "Perusahaan / maskapai" (akun PIC menjadi `MANAGER` perusahaan, status `DRAFT`).
- Verifikasi email via OTP; reset password via OTP email.
- Profil + dokumen dengan tanggal kedaluwarsa; aturan dokumen wajib dibedakan perorangan vs peserta perusahaan (diatur admin). KTP dan paspor saling menggantikan.

### 4.2 Katalog & harga
- Data-driven: `Simulator` (kategori, FFS/FTD, jumlah kursi, tarif dry per jam) dan `TrainingProgram` (wet, harga per orang per sesi).
- Harga kontrak per perusahaan, kuota jam, kode diskon, PPN (persen + termasuk/tidak) diatur admin.

### 4.3 Booking
1. User memilih simulator/program & sesi → booking `DRAFT`.
2. Submit → kursi ditahan (`Reservation`), status `PENDING_REVIEW` (verifikasi dokumen oleh admin).
3. Disetujui → `WAIT_PAYMENT` dengan batas `holdExpiresAt`/`Payment.expiresAt`; tidak dibayar → `EXPIRED`, kursi dilepas.
4. Bayar via DOKU (otomatis lewat webhook) atau transfer (`PAYMENT_VALIDATION` → divalidasi finance).
5. `CONFIRMED` → sesi berjalan → `COMPLETED` (logbook, penilaian kompetensi, sertifikat QR).
- Pindah jadwal/batal: reservasi lama `releasedAt` + reservasi baru dalam satu transaksi.
- Perusahaan terverifikasi mode `INVOICE` → booking langsung `CONFIRMED`; bila ada invoice lewat jatuh tempo atau batas kredit terlampaui, kembali ke bayar di depan.

### 4.4 Asisten jadwal
Bila sesi penuh/maintenance, sistem menawarkan sesi kosong terdekat di jenis simulator yang sama (tidak pernah FFS↔FTD) beserta instruktur yang bebas: di form booking, di detail booking admin ("Pindahkan ke sini"), dan saat admin mengunci maintenance.

### 4.5 Maintenance & waitlist
- Maintenance = `Reservation` kind `MAINTENANCE` yang mengunci semua kursi.
- Waitlist: WAITING → OFFERED → BOOKED/EXPIRED saat slot terbuka.

### 4.6 Instruktur
- Pola kerja: hari & sesi, kualifikasi Boeing/Airbus, batas sesi per minggu, cuti. Tanpa pola = siap di semua sesi.
- Penugasan otomatis saat booking WET disetujui: berkualifikasi, dalam jam kerja, tidak cuti/bentrok, beban mingguan paling ringan. Tidak ada kandidat → admin dinotifikasi.
- Instruktur menerima/menolak (wajib alasan); penolakan memicu pencarian pengganti.
- Admin bisa override di luar pola kerja (tercatat di audit log); cuti/bentrok tetap ditolak database.

### 4.7 Perusahaan & invoice
- PIC melengkapi data + dokumen wajib (surat keterangan, NIB, NPWP, akta + SK Kemenkumham, surat penunjukan PIC, KTP PIC, AOC untuk maskapai, sertifikat ATO untuk sekolah) → ajukan verifikasi.
- Admin memeriksa per dokumen, menyetujui perusahaan, dan menetapkan syarat bayar: mode (PREPAID/INVOICE), siklus (bulanan/per booking), termin (default 30 hari), batas kredit, DP.
- Invoice bulanan terbit otomatis (cron `company-invoices`), siklus per booking terbit saat konfirmasi. Finance: terbit lebih awal, validasi/tolak bukti, tandai lunas, isi faktur pajak, VOID (sesi kembali belum ditagih).
- Pengingat H-7, H-1, dan overdue via cron `invoice-reminders`.

### 4.8 Refund & dokumen legal
- Refund mengikuti kebijakan yang diatur admin; pembatalan booking perusahaan menagihkan biaya batal.
- PKS & Berita Acara dikelola finance.

### 4.9 Chat & AI
- Popup "Bantuan": tab chatbot (Claude, berbasis FAQ admin + katalog & harga live, bisa cek jadwal) dan chat operator (tamu cukup nama+email).
- Dashboard chat admin/finance: kartu per orang dengan badge belum dibaca. Polling ringan, tanpa websocket.

### 4.10 Laporan (`/report`)
- Filter: periode, jenis pelanggan, pesawat, perusahaan.
- Tab: Ringkasan, Pendapatan (DPP & PPN), Pelanggan, Piutang & pembayaran, Refund & pembatalan, Simulator (utilisasi, downtime), Instruktur.
- Export Excel (10 sheet) & Executive summary PPT (12 slide, chart native). Semua angka dari `src/lib/reports.ts`; setiap unduhan tercatat di audit log.
- Definisi: nilai layanan = harga sesi CONFIRMED/COMPLETED yang jadwalnya di periode · kas masuk = pembayaran lunas di periode · piutang = tagihan aktif + bukti transfer menunggu validasi · utilisasi = jam terpakai ÷ (hari × 8 jam × unit).

### 4.11 Audit
Semua perubahan harga, pengaturan, persetujuan, override, dan unduhan laporan tercatat di `AuditLog` beserta nilai sebelum/sesudah.

---

## 5. API routes

| Route | Fungsi |
|---|---|
| `GET /api/availability` | Ketersediaan slot (publik, rate limit 120/menit per IP) |
| `POST /api/chat` | Chatbot AI (rate limit 30/jam per IP, 40/hari per sesi) |
| `/api/support`, `/api/support/threads/[id]` | Chat operator |
| `/api/schedule-assistant` | Saran sesi pengganti |
| `POST /api/payments/doku/notify` | Webhook DOKU |
| `GET /api/invoices/[id]` | PDF invoice/kuitansi booking |
| `GET /api/company-invoices/[id]` | PDF invoice perusahaan |
| `GET /api/files/{document,company-document,payment,company-invoice-proof,legal}/[id]` | Unduh file privat dengan cek otorisasi |
| `GET /api/reports/export` | Export CSV |
| `GET /api/reports/xlsx` | Laporan Excel |
| `GET /api/reports/pptx` | Executive summary PPT |
| `GET /api/cron/[job]` | Job terjadwal (`all` atau nama job) |

Mutasi dari UI memakai Server Actions (`actions.ts` di tiap area), bukan REST.

---

## 6. Keamanan, auth & job

### Autentikasi & otorisasi
- Session JWT HS256 di cookie httpOnly `ppic_session`, TTL 8 jam. Payload: `uid`, `role`, `ver` (`User.sessionVersion`, untuk invalidasi sesi), `ev` (email terverifikasi).
- `SESSION_SECRET` minimal 32 karakter, wajib di production.
- `src/proxy.ts` (tanpa DB): wajib login untuk area privat, wajib email terverifikasi, role sesuai area. Pengecekan otoritatif (user aktif, `sessionVersion`) di server lewat `src/lib/auth.ts`.
- Password di-hash dengan bcrypt.

### Rate limiting (tabel `RateLimit`, fixed window)

| Aksi | Batas |
|---|---|
| Register | 5/jam per IP |
| Login | 20/15 menit per IP, 8/15 menit per identifier |
| Kirim / verifikasi OTP | 3 / 10 per 15 menit per user |
| Reset password | 5/15 menit per IP, 3/15 menit per email, 10 verifikasi/15 menit |
| Ganti password | 5/15 menit per user |

### File
File tidak pernah disajikan langsung; selalu lewat `/api/files/*` yang memeriksa otorisasi. Key lokal divalidasi terhadap path traversal.

### Cron
Vercel Cron memanggil `/api/cron/all` setiap hari pukul 23:00 UTC (06:00 WIB) dengan header `Authorization: Bearer <CRON_SECRET>` (dibandingkan timing-safe). Hasil tercatat di `JobRun`.

| Job | Fungsi |
|---|---|
| `expire-holds` | Lepas kursi booking yang tidak dibayar sampai batas waktu |
| `booking-reminders` | Pengingat sesi mendatang |
| `document-expiry` | Peringatan dokumen akan/sudah kedaluwarsa |
| `balance-reminders` | Pengingat pelunasan sisa DP |
| `company-invoices` | Terbitkan invoice bulanan perusahaan |
| `invoice-reminders` | Pengingat jatuh tempo H-7, H-1, overdue |

---

## 7. Environment, deployment & testing

### Environment variables (lihat `.env.example`)

| Variabel | Wajib prod | Fungsi |
|---|---|---|
| `DATABASE_URL` | Ya | Koneksi Neon (pooled) |
| `DATABASE_URL_UNPOOLED` | Ya | Migrasi (direct) |
| `SESSION_SECRET` | Ya | Kunci JWT (≥32 karakter) |
| `APP_URL` | Ya | URL publik aplikasi |
| `CRON_SECRET` | Ya | Auth endpoint cron |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | Ya | Email |
| `DOKU_CLIENT_ID`, `DOKU_SECRET_KEY`, `DOKU_ENV` | Opsional | Tanpa ini hanya transfer manual |
| `BANK_TRANSFER_INFO` | Opsional | Info rekening transfer |
| `ANTHROPIC_API_KEY` | Opsional | Tanpa ini chatbot disembunyikan |
| `SEED_ADMIN_EMAIL`, `SEED_ADMIN_PASSWORD` | Seed | Admin awal |
| `TEST_DATABASE_URL` | Test | Database test terpisah |

### Setup lokal (Node.js 22+)

```bash
npm install          # juga menjalankan prisma generate
npm run db:migrate   # prisma migrate deploy
npm run db:check     # cek koneksi, btree_gist, migrasi, constraint
npm run db:seed      # simulator + tarif default (+ admin)
npm run dev          # http://localhost:3000
```

### Script

| Script | Fungsi |
|---|---|
| `dev`, `build`, `start`, `lint` | Siklus standar Next.js |
| `typecheck` | `next typegen && tsc --noEmit` |
| `test` | Vitest (butuh `TEST_DATABASE_URL`) |
| `db:migrate` / `db:migrate:dev` | Deploy migrasi / buat migrasi baru |
| `db:seed`, `db:check`, `db:studio` | Seed, cek kesehatan DB, GUI |

### Deployment
- Vercel (env diisi di Settings → Environment Variables), database Neon (termasuk file unggahan).
- Jalankan `npm run db:migrate` terhadap `DATABASE_URL_UNPOOLED` sebelum/saat rilis yang mengubah skema.

### Testing

| File | Cakupan |
|---|---|
| `tests/reservations.test.ts` | Constraint overlap, pegang/lepas/relokasi kursi |
| `tests/instructors.test.ts` | Pola kerja & penugasan otomatis instruktur |
| `tests/scheduling-assistant.test.ts` | Pencarian sesi pengganti |
| `tests/company-billing.test.ts` | Billing & invoice perusahaan |
| `tests/reports.test.ts` | Angka laporan |

> `npm test` mengosongkan tabel di database test. Jangan arahkan ke database utama; pakai branch Neon terpisah.

### Konvensi
- Kolom waktu disimpan UTC; tampilan & aturan sesi memakai WIB.
- Next.js 16 punya breaking changes: baca `node_modules/next/dist/docs/` sebelum menulis kode (lihat `AGENTS.md`).
