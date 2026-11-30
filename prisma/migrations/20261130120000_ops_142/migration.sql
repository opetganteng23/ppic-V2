-- Role 142 (penjadwalan & operasional), pembukaan slot, blok tamu, dan jam aktual.
-- Aman dijalankan pada database yang sudah berisi data: hanya menambah enum, kolom, dan tabel baru.
-- Catatan: jadwal kosong secara default. Setelah migrasi ini, pengguna hanya bisa booking pada slot
-- yang sudah DIBUKA petugas 142/admin (tabel ScheduleOpening). Booking lama tetap berlaku.

-- AlterEnum
ALTER TYPE "ReleaseReason" ADD VALUE 'GUEST_CANCELLED';

-- AlterEnum
ALTER TYPE "ReservationKind" ADD VALUE 'GUEST_USE';

-- AlterEnum
ALTER TYPE "Role" ADD VALUE 'OPS142';

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "actualEndAt" TIMESTAMP(3),
ADD COLUMN     "actualStartAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "Reservation" ADD COLUMN     "guestUseId" TEXT;

-- CreateTable
CREATE TABLE "ScheduleOpening" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "leaseType" "LeaseType" NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),
    "closedById" TEXT,

    CONSTRAINT "ScheduleOpening_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuestUse" (
    "id" TEXT NOT NULL,
    "unitId" TEXT NOT NULL,
    "simulatorId" TEXT NOT NULL,
    "guestName" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "note" TEXT,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "actualStartAt" TIMESTAMP(3),
    "actualEndAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "cancelledAt" TIMESTAMP(3),
    "cancelReason" TEXT,

    CONSTRAINT "GuestUse_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ScheduleOpening_unitId_startAt_endAt_idx" ON "ScheduleOpening"("unitId", "startAt", "endAt");

-- CreateIndex
CREATE INDEX "GuestUse_unitId_startAt_idx" ON "GuestUse"("unitId", "startAt");

-- CreateIndex
CREATE INDEX "Reservation_guestUseId_idx" ON "Reservation"("guestUseId");

-- AddForeignKey
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_guestUseId_fkey" FOREIGN KEY ("guestUseId") REFERENCES "GuestUse"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleOpening" ADD CONSTRAINT "ScheduleOpening_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "SimulatorUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ScheduleOpening" ADD CONSTRAINT "ScheduleOpening_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestUse" ADD CONSTRAINT "GuestUse_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "SimulatorUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestUse" ADD CONSTRAINT "GuestUse_simulatorId_fkey" FOREIGN KEY ("simulatorId") REFERENCES "Simulator"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "GuestUse" ADD CONSTRAINT "GuestUse_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- ─────────────── Aturan tambahan yang dijaga database (ditulis manual) ───────────────

-- Rentang waktu harus valid.
ALTER TABLE "ScheduleOpening" ADD CONSTRAINT "ScheduleOpening_range_check" CHECK ("endAt" > "startAt");
ALTER TABLE "GuestUse" ADD CONSTRAINT "GuestUse_range_check" CHECK ("endAt" > "startAt");
ALTER TABLE "GuestUse" ADD CONSTRAINT "GuestUse_actual_check" CHECK ("actualStartAt" IS NULL OR "actualEndAt" IS NULL OR "actualEndAt" > "actualStartAt");
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_actual_check" CHECK ("actualStartAt" IS NULL OR "actualEndAt" IS NULL OR "actualEndAt" > "actualStartAt");

-- Satu rentang waktu di satu unit hanya bisa dibuka sekali (wet ATAU dry, tidak tumpang tindih).
ALTER TABLE "ScheduleOpening" ADD CONSTRAINT "ScheduleOpening_no_overlap"
  EXCLUDE USING gist (
    "unitId" WITH =,
    tsrange("startAt", "endAt", '[)') WITH &&
  ) WHERE ("closedAt" IS NULL);

-- Reservasi tamu wajib menunjuk GuestUse, dan sebaliknya (perbandingan lewat text supaya
-- tidak memakai nilai enum baru di transaksi yang sama dengan ADD VALUE).
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_guest_link_check"
  CHECK (("guestUseId" IS NOT NULL) = ("kind"::text = 'GUEST_USE'));

-- Pemakaian tamu (seperti maintenance) mengunci seluruh unit apa pun modenya: mode = NULL.
CREATE OR REPLACE FUNCTION reservation_sync_unit() RETURNS trigger AS $$
DECLARE u text; m "DeviceType"; cap integer;
BEGIN
  SELECT s."unitId", s."deviceType", su."seatCount" INTO u, m, cap
  FROM "Simulator" s JOIN "SimulatorUnit" su ON su.id = s."unitId" WHERE s.id = NEW."simulatorId";
  NEW."unitId" := u;
  NEW."mode" := CASE WHEN NEW.kind::text IN ('MAINTENANCE', 'GUEST_USE') THEN NULL ELSE m END;
  IF NEW."seat" < 1 OR NEW."seat" > cap THEN
    RAISE EXCEPTION 'seat % exceeds seatCount % for unit %', NEW."seat", cap, u USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;
