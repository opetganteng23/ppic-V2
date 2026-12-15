# Temuan QC (commit b4899da)

## BUG-01 (SEC-01), Minor
- Langkah: login sebagai ADMIN, buka /instructor/availability.
- Diharapkan (matriks akses): ADMIN boleh membuka area /instructor.
- Aktual: dialihkan ke /admin. Halaman itu dikunci khusus INSTRUCTOR (pola kerja milik sendiri).
- Bukti: evidence/SEC-01/SEC-01.png
- Catatan: kemungkinan disengaja; perlu keputusan (ubah matriks atau ubah kode). Belum diubah.

## BUG-02 (terkait BKG-20), usulan Mayor
Status: dari pembacaan kode, belum direproduksi.
- Wet lease: saat sesi penuh, asisten jadwal langsung memindahkan pilihan ke sesi kosong lain, sehingga tombol "Masuk waitlist sesi ini" hilang. Tombol hanya bertahan bila tidak ada sesi kosong lain dalam 3 minggu.
- Lokasi: src/app/user/booking/new/booking-form.tsx (efek asisten jadwal dan tombol waitlist).

## BUG-03, Minor
Status: dilaporkan QA dengan screenshot production (dry lease 13 Des, 08:00-12:00).
- Pesan "Slot ini sudah penuh. Pilih jadwal lain atau masuk waitlist." muncul pada dry lease, padahal waitlist hanya untuk wet lease dan tombolnya tidak ada.
- Lokasi: src/app/user/actions.ts (pesan SlotConflictError).

## Perbaikan 5 Des 2026 (BUG-02, BUG-03)
Diperbaiki di lokal, belum di-commit/push. Diuji di salinan lokal: wet penuh -> tombol waitlist tampil dan antrean tercatat; bukti evidence/BUG-02/.
