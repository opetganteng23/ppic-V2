# SAFE AI Flight Training & Assessment System

**SAFE AI** (Secure, Accountable, Fair, Explainable) adalah sistem booking dan pengelolaan simulator penerbangan PPI Curug, dibangun ulang dari nol.
Nama kode internal (folder `ppic-V2`, package `ppic-v2`, cookie `ppic_*`, database) sengaja tetap.
Stack: Next.js 16 (App Router) · TypeScript · Tailwind 4 · Prisma 7 · PostgreSQL (Neon) · Vercel.

## Prinsip penjadwalan

PPI Curug punya 2 unit simulator fisik (`SimulatorUnit`: 1 Boeing, 1 Airbus). FFS dan FTD
adalah **mode** booking (`Simulator`) pada unit yang sama, dengan tarif dry lease & program sendiri,
tetapi kursi dan jadwalnya milik unit.

Tidak ada "status slot" yang disimpan. Kursi unit dianggap terisi hanya bila ada
baris `Reservation` aktif (`releasedAt IS NULL`) yang overlap. Database menolak
bentrok lewat exclusion constraint (`btree_gist`):

- `Reservation_no_overlap` — satu kursi unit tidak bisa dipegang dua reservasi aktif yang overlap (FFS & FTD berbagi kursi).
- `Reservation_one_mode` — satu unit hanya satu mode pada waktu yang sama: sesi yang terisi FFS otomatis penuh untuk FTD, dan sebaliknya.
  `unitId` & `mode` di `Reservation` diisi trigger dari `Simulator`, jadi tidak bisa tidak konsisten.
- Wet maksimal 2 orang per sesi 4 jam; dry lease (per jam) dan maintenance memegang semua kursi unit,
  jadi wet dan dry tidak pernah campur di slot yang sama.
- `InstructorBlock_no_overlap` — instruktur tidak bisa punya dua jadwal aktif yang overlap.

Pindah jadwal / batal = set `releasedAt` pada reservasi lama dan buat yang baru dalam
satu transaksi, jadi slot lama langsung tersedia lagi (perbaikan bug slot abu-abu di sistem lama).
Logikanya ada di `src/lib/reservations.ts`, dibuktikan oleh `tests/reservations.test.ts`.

## Petugas 142 (`/ops`, peran OPS142, admin sebagai cadangan)

Peran penjadwalan & operasional. **Tanpa akses keuangan** (tidak ada harga, pembayaran, invoice).

- **Jadwal kosong secara default.** Slot baru muncul di kalender publik setelah dibuka
  (`ScheduleOpening`): wet per sesi (pagi/siang), dry per jam (kelipatan 30 menit).
  Bukaan tidak boleh overlap per unit (`ScheduleOpening_no_overlap`). User hanya bisa booking /
  pindah jadwal ke slot yang sudah dibuka; staf boleh melewatinya.
- **Kalender interaktif per unit** (mingguan/harian): klik/seret area kosong untuk
  "Buka ketersediaan" atau "Catat tamu"; klik booking untuk detail, tugaskan instruktur (cek
  ketersediaan), edit jam aktual; seret booking untuk menggeser (unit & mode sama). Slot lama
  langsung tersedia, user hanya diberi notifikasi, semua tercatat di audit log.
- **Jam aktual** (`actualStartAt/actualEndAt` di Booking & GuestUse): bisa diubah kapan saja oleh
  instruktur sesi, 142, admin; riwayat di audit log (`ACTUAL_HOURS_UPDATED`). Laporan jam simulator
  & flight hours memakai jam aktual (fallback ke jadwal bila kosong).
- **Pemakaian tamu** (`GuestUse` + reservasi `GUEST_USE` yang memegang seluruh unit): alasan wajib,
  rentang waktu bebas, hanya bila unit kosong (bentrok ditolak dan ditampilkan, tidak menimpa).
  Publik melihatnya netral sebagai "Terpakai"; di laporan masuk kategori "Tamu".
- Halaman: `/ops` (kalender), `/ops/instructors` (ketersediaan instruktur), `/ops/guests`,
  `/ops/report` (+ export Excel `/api/ops/report/xlsx` & PPT `/api/ops/report/pptx`, tanpa data keuangan).
- Tes: `tests/ops-142.test.ts`.

## Setup lokal (Windows / macOS / Linux)

Butuh Node.js 22+.

```bash
npm install            # sekaligus menjalankan prisma generate
# .env.local: isi DATABASE_URL & DATABASE_URL_UNPOOLED (lihat .env.example)
npm run db:migrate     # pasang migrasi ke Neon
npm run db:check       # cek koneksi, btree_gist, migrasi, constraint
npm run db:seed        # simulator + tarif default (+ admin bila SEED_ADMIN_* diisi)
npm run dev            # http://localhost:3000
```

## Script

| Script | Fungsi |
|---|---|
| `dev`, `build`, `start`, `lint` | Siklus standar Next.js |
| `typecheck` | Generate route types + `tsc --noEmit` |
| `test` | Test integrasi (butuh `TEST_DATABASE_URL` ke database kosong terpisah) |
| `db:migrate` | `prisma migrate deploy` (pakai `DATABASE_URL_UNPOOLED`) |
| `db:migrate:dev` | Buat migrasi baru saat skema berubah |
| `db:seed` | Data awal |
| `db:check` | Cek kesehatan database |
| `db:studio` | GUI database |

## Catatan

- Kolom waktu disimpan UTC; tampilan & aturan sesi memakai WIB (Asia/Jakarta).
- Constraint & trigger di `prisma/migrations/*_init/migration.sql` ditulis manual dan tidak
  dikelola Prisma. Jangan hapus saat membuat migrasi baru.
- `npm test` mengosongkan tabel di database test. Jangan arahkan ke database utama;
  buat branch Neon terpisah untuk test.

## Fitur per fase

- **Phase 1 (MVP):** registrasi + OTP email, profil & dokumen (dengan tanggal kedaluwarsa),
  katalog data-driven (Boeing/Airbus, Dry Leased FFS/FTD per jam, Wet Leased program per orang
  per sesi), booking dengan penahanan slot otomatis, verifikasi admin, pembayaran, penugasan instruktur.
- **Phase 2 (operasional):** jadwal mingguan admin, pindah/batal jadwal (slot lama langsung kosong),
  waitlist, maintenance simulator, ketersediaan instruktur, logbook + penilaian kompetensi, sertifikat ber-QR.
- **Phase 3 (bisnis):** DOKU Checkout + webhook, transfer manual, refund sesuai kebijakan, perusahaan
  (DP, harga kontrak, kuota jam, booking atas nama karyawan), kode diskon, invoice/kuitansi PDF,
  faktur pajak, PKS/Berita Acara, laporan + export CSV.
- **Chat operator (Phase 2):** popup "Bantuan" di website (tab chatbot & chat operator; tamu cukup isi nama+email),
  menu *Chat operator* untuk user, dashboard chat admin/finance berupa kartu per orang (nama, email, perusahaan,
  type rating, jam terbang) dengan badge belum dibaca. Polling ringan, tanpa websocket.
- **Phase 4 (AI):** chatbot FAQ (Claude API) berbasis FAQ yang diatur admin + katalog & harga live, bisa cek jadwal.
  Asisten jadwal: bila sesi penuh/dipakai mode lain/maintenance, jadwal otomatis dipindah ke sesi kosong terdekat di
  unit & mode yang sama (tidak pernah ganti FFS↔FTD, tidak pindah unit) beserta instruktur yang bebas: di form booking user,
  di detail booking admin (tombol "Pindahkan ke sini"), dan saat admin mengunci maintenance.
- **Publik:** beranda katalog, `/jadwal` (kalender ketersediaan per unit, 0/2 · 1/2 · 2/2), `/certificates/<kode>` (verifikasi sertifikat).

## Layanan eksternal (isi di Vercel → Settings → Environment Variables)

Lihat `.env.example`. Minimal untuk production: `DATABASE_URL`, `DATABASE_URL_UNPOOLED`,
`SESSION_SECRET`, `APP_URL`, `CRON_SECRET`, SMTP. File unggahan disimpan di database (tabel `StoredFile`). DOKU dan `ANTHROPIC_API_KEY` opsional
(tanpa DOKU hanya transfer manual; tanpa API key chatbot disembunyikan).

## Pengaturan oleh admin

Harga simulator/program, harga kontrak, diskon, kebijakan refund, dan PPN (persen + termasuk/tidak)
diatur admin lewat aplikasi (menu Simulator, Harga & diskon, Perusahaan, Pengaturan). Semua perubahan
dan persetujuan tercatat di Audit log beserta nilai sebelum/sesudah.

## Dashboard instruktur

- **Pola kerja** (`/instructor/availability`): hari & sesi kerja, kualifikasi pesawat (Boeing/Airbus), batas sesi per minggu, plus cuti. Admin bisa mengubahnya di halaman pengguna. Instruktur tanpa pola kerja dianggap siap di semua hari/sesi.
- **Penugasan otomatis**: saat booking WET disetujui (atau langsung siap bayar), sistem memilih instruktur yang berkualifikasi, sedang di jam kerjanya, tidak cuti/bentrok, dan bebannya minggu itu paling ringan. Bila jadwal booking dipindah dan instruktur lama tidak tersedia di jam baru, sistem mencari pengganti. Tidak ada yang cocok → admin diberi notifikasi.
- **Terima / tolak**: instruktur mengonfirmasi tiap penugasan di Beranda. Menolak wajib beri alasan; admin diberi tahu dan sistem otomatis mencari pengganti.
- Admin tetap bisa menugaskan manual, termasuk di luar pola kerja (tercatat di log sebagai override). Cuti dan bentrok jadwal tetap ditolak database.
- Halaman lain: Kalender mingguan, Peserta saya (dokumen & masa berlaku, riwayat, nilai), Rekap jam per bulan, Chat admin.

## Jalur perusahaan & invoice perusahaan

- **Daftar**: pilih "Perusahaan / maskapai" saat registrasi. Akun PIC menjadi manajer perusahaan (status *Belum diajukan*).
- **Dokumen perusahaan** (`/user/company`): PIC melengkapi NPWP, alamat, data PIC, lalu mengunggah dokumen wajib dan klik *Ajukan verifikasi*. Daftar dokumen (surat keterangan, NIB, NPWP, akta + SK Kemenkumham, surat penunjukan PIC, KTP PIC, AOC untuk maskapai, sertifikat ATO untuk sekolah, opsional FSTD user approval & kontrak) diatur admin di Pengaturan.
- **Verifikasi admin** (`/admin/companies/[id]`): periksa tiap dokumen (setujui/tolak dengan alasan), lalu setujui perusahaan sekaligus menetapkan syarat bayar: *ditagih belakangan (invoice)* atau *bayar di depan*, siklus bulanan/per booking, termin (default 30 hari), batas kredit, DP. Pengecualian dokumen wajib harus beralasan dan tercatat di log.
- **Booking**: perusahaan terverifikasi mode invoice → booking langsung CONFIRMED tanpa bayar di depan. Bila ada invoice lewat jatuh tempo atau batas kredit terlampaui, booking otomatis kembali ke bayar di depan (alasannya ditampilkan). Pembatalan booking perusahaan menagihkan biaya batal sesuai kebijakan refund.
- **Dokumen peserta**: aturan wajib per jenis dokumen dibedakan untuk perorangan vs peserta lewat perusahaan (surat penugasan, ID karyawan, logbook, ELP, dll), diatur di Pengaturan. KTP dan paspor saling menggantikan.
- **Invoice** (`/finance/invoices`): invoice bulanan terbit otomatis (cron harian `company-invoices`, sesi bulan sebelumnya); siklus per booking terbit saat booking terkonfirmasi. Finance bisa menerbitkan lebih awal, memvalidasi/menolak bukti bayar, menandai lunas, mengisi nomor faktur pajak, atau membatalkan invoice (sesi kembali ke belum ditagih). Pengingat jatuh tempo H-7, H-1, dan lewat jatuh tempo dikirim oleh cron `invoice-reminders`.
- **Laporan**: kas masuk termasuk invoice lunas; piutang termasuk invoice terbuka dengan umur dihitung dari jatuh tempo; ada angka sesi perusahaan yang belum diinvoice.

## Laporan finance & operasional (`/report`, peran ADMIN / FINANCE / REPORT)

- Filter: periode, jenis pelanggan (Maskapai, Sekolah penerbangan/ATO, Perusahaan lain, Perorangan), pesawat, perusahaan. Jenis pelanggan diatur admin di menu Perusahaan.
- Tab: Ringkasan (KPI + perbandingan periode lalu + catatan otomatis), Pendapatan (per bulan/program/pesawat/perangkat/jenis pelanggan, DPP & PPN), Pelanggan (teratas, baru vs repeat, kuota), Piutang & pembayaran (umur piutang, metode), Refund & pembatalan, Simulator (utilisasi, downtime, pola sesi/hari), Instruktur.
- Unduh **Excel** (`/api/reports/xlsx`, 10 sheet berformat + data mentah) dan **Executive summary PPT** (`/api/reports/pptx`, 12 slide dengan chart native yang bisa diedit). Angka ketiganya dari satu sumber (`src/lib/reports.ts`). Setiap unduhan tercatat di audit log.
- Definisi: nilai layanan = harga sesi terkonfirmasi/selesai yang jadwalnya di periode; kas masuk = pembayaran lunas di periode; piutang = tagihan aktif + bukti transfer menunggu validasi; utilisasi = jam terpakai ÷ (hari × 8 jam × unit).
