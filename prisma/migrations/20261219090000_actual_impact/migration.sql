-- Dampak jam aktual 142 ke sesi lain (OPET 2026-12-19): geser/potong/lembur, buka sisa dry.
-- Hanya menambah enum, tabel, dan satu kolom nullable. Tagihan tidak diubah.
-- CreateEnum
CREATE TYPE "ActualImpactAction" AS ENUM ('SHIFT_NEXT', 'TRIM_NEXT', 'OVERTIME', 'RELEASE_REMAINDER');

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "remainderReleasedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "ActualImpact" (
    "id" TEXT NOT NULL,
    "action" "ActualImpactAction" NOT NULL,
    "sourceBookingId" TEXT,
    "sourceGuestUseId" TEXT,
    "affectedBookingId" TEXT,
    "affectedGuestUseId" TEXT,
    "affectedKey" TEXT,
    "minutes" INTEGER NOT NULL,
    "fromStartAt" TIMESTAMP(3),
    "fromEndAt" TIMESTAMP(3),
    "toStartAt" TIMESTAMP(3),
    "toEndAt" TIMESTAMP(3),
    "openingId" TEXT,
    "note" TEXT,
    "actorId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ActualImpact_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ActualImpact_sourceBookingId_idx" ON "ActualImpact"("sourceBookingId");

-- CreateIndex
CREATE INDEX "ActualImpact_sourceGuestUseId_idx" ON "ActualImpact"("sourceGuestUseId");

-- CreateIndex
CREATE INDEX "ActualImpact_affectedBookingId_idx" ON "ActualImpact"("affectedBookingId");

