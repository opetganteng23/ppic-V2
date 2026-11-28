-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "taxIncluded" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "taxPercent" INTEGER NOT NULL DEFAULT 0;
