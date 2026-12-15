-- Log aktual penggunaan alat (OPET 2026-12-15): selisih menit jadwal vs aktual, alasan, pencatat.
-- Tagihan tidak diubah; kolom selisih disiapkan untuk dampak biaya nanti.
-- CreateEnum
CREATE TYPE "UsageReason" AS ENUM ('TECHNICAL', 'LATE_TRAINEE', 'EXTENDED', 'FINISHED_EARLY', 'OTHER');

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "actualDurationDiffMin" INTEGER,
ADD COLUMN     "actualEndDiffMin" INTEGER,
ADD COLUMN     "actualNote" TEXT,
ADD COLUMN     "actualReason" "UsageReason",
ADD COLUMN     "actualRecordedAt" TIMESTAMP(3),
ADD COLUMN     "actualRecordedById" TEXT,
ADD COLUMN     "actualStartDiffMin" INTEGER;

-- AlterTable
ALTER TABLE "GuestUse" ADD COLUMN     "actualDurationDiffMin" INTEGER,
ADD COLUMN     "actualEndDiffMin" INTEGER,
ADD COLUMN     "actualNote" TEXT,
ADD COLUMN     "actualReason" "UsageReason",
ADD COLUMN     "actualRecordedAt" TIMESTAMP(3),
ADD COLUMN     "actualRecordedById" TEXT,
ADD COLUMN     "actualStartDiffMin" INTEGER;

-- AddForeignKey
ALTER TABLE "GuestUse" ADD CONSTRAINT "GuestUse_actualRecordedById_fkey" FOREIGN KEY ("actualRecordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_actualRecordedById_fkey" FOREIGN KEY ("actualRecordedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Backfill: jam aktual yang sudah diisi sebelum fitur ini → hitung selisihnya (alasan/pencatat tetap kosong;
-- riwayat lengkapnya ada di AuditLog ACTUAL_HOURS_UPDATED).
UPDATE "Booking" SET
  "actualStartDiffMin" = ROUND(EXTRACT(EPOCH FROM (COALESCE("actualStartAt", "startAt") - "startAt")) / 60)::int,
  "actualEndDiffMin" = ROUND(EXTRACT(EPOCH FROM (COALESCE("actualEndAt", "endAt") - "endAt")) / 60)::int,
  "actualDurationDiffMin" = ROUND(EXTRACT(EPOCH FROM ((COALESCE("actualEndAt", "endAt") - COALESCE("actualStartAt", "startAt")) - ("endAt" - "startAt"))) / 60)::int
WHERE "actualStartAt" IS NOT NULL OR "actualEndAt" IS NOT NULL;

UPDATE "GuestUse" SET
  "actualStartDiffMin" = ROUND(EXTRACT(EPOCH FROM (COALESCE("actualStartAt", "startAt") - "startAt")) / 60)::int,
  "actualEndDiffMin" = ROUND(EXTRACT(EPOCH FROM (COALESCE("actualEndAt", "endAt") - "endAt")) / 60)::int,
  "actualDurationDiffMin" = ROUND(EXTRACT(EPOCH FROM ((COALESCE("actualEndAt", "endAt") - COALESCE("actualStartAt", "startAt")) - ("endAt" - "startAt"))) / 60)::int
WHERE "actualStartAt" IS NOT NULL OR "actualEndAt" IS NOT NULL;
