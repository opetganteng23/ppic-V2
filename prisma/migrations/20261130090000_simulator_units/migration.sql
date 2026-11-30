-- Simulator fisik PPI Curug hanya 2 unit (1 Boeing, 1 Airbus). FFS dan FTD adalah MODE
-- booking pada unit yang sama, jadi kursi & jadwal kini milik unit (SimulatorUnit).
-- Aturan yang dijaga database (aman dari race condition):
--   1. Reservation_no_overlap : satu kursi unit tidak bisa dipakai dua booking sekaligus.
--   2. Reservation_one_mode   : satu unit hanya satu mode (FFS/FTD) pada rentang waktu yang sama.
--   Dry lease & maintenance memegang semua kursi, jadi otomatis tidak bisa campur dengan wet.

-- 0. Pemeriksaan awal (sebelum ada perubahan apa pun): data lama yang FFS dan FTD-nya
--    bertabrakan pada pesawat yang sama tidak bisa digabung otomatis.
DO $$
DECLARE dup text; clash text;
BEGIN
  SELECT string_agg(category::text || ' ' || "deviceType"::text, ', ') INTO dup
  FROM (SELECT category, "deviceType" FROM "Simulator" GROUP BY 1, 2 HAVING count(*) > 1) d;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION 'Ada lebih dari satu simulator dengan pesawat+mode yang sama (%). Gabungkan/nonaktifkan dulu sebelum migrasi unit.', dup;
  END IF;

  SELECT string_agg(DISTINCT coalesce(ba.code, 'maintenance') || ' x ' || coalesce(bb.code, 'maintenance'), ', ') INTO clash
  FROM "Reservation" a
  JOIN "Simulator" sa ON sa.id = a."simulatorId"
  JOIN "Reservation" b ON b.id > a.id AND b."releasedAt" IS NULL
  JOIN "Simulator" sb ON sb.id = b."simulatorId" AND sb.category = sa.category AND sb.id <> sa.id
  LEFT JOIN "Booking" ba ON ba.id = a."bookingId"
  LEFT JOIN "Booking" bb ON bb.id = b."bookingId"
  WHERE a."releasedAt" IS NULL AND a."startAt" < b."endAt" AND a."endAt" > b."startAt";
  IF clash IS NOT NULL THEN
    RAISE EXCEPTION 'Ada booking FFS dan FTD yang bertabrakan di unit yang sama: %. Jika ini data dummy, jalankan "npx tsx scripts/dummy-data.ts --clean" lalu ulangi migrasi.', left(clash, 1500);
  END IF;
END $$;

-- 1. Unit fisik
CREATE TABLE "SimulatorUnit" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" "SimulatorCategory" NOT NULL,
    "seatCount" INTEGER NOT NULL DEFAULT 2,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "SimulatorUnit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SimulatorUnit_code_key" ON "SimulatorUnit"("code");

-- Satu unit per pesawat dari simulator yang sudah ada.
INSERT INTO "SimulatorUnit" ("id", "code", "name", "category", "seatCount", "isActive", "updatedAt")
SELECT 'unit-' || lower(category::text),
       CASE category WHEN 'BOEING' THEN 'B737-1' ELSE 'A320-1' END,
       CASE category WHEN 'BOEING' THEN 'Simulator Boeing 737' ELSE 'Simulator Airbus A320' END,
       category, max("seatCount"), bool_or("isActive"), CURRENT_TIMESTAMP
FROM "Simulator" GROUP BY category;

-- 2. Simulator = mode (FFS/FTD) pada unit
ALTER TABLE "Simulator" ADD COLUMN "unitId" TEXT;
UPDATE "Simulator" SET "unitId" = 'unit-' || lower(category::text);
ALTER TABLE "Simulator" ALTER COLUMN "unitId" SET NOT NULL;
CREATE UNIQUE INDEX "Simulator_unitId_deviceType_key" ON "Simulator"("unitId", "deviceType");
ALTER TABLE "Simulator" ADD CONSTRAINT "Simulator_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "SimulatorUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- 3. Reservasi pindah ke tingkat unit
DROP TRIGGER IF EXISTS "Reservation_seat_within_capacity" ON "Reservation";
DROP FUNCTION IF EXISTS reservation_check_seat();
ALTER TABLE "Reservation" DROP CONSTRAINT IF EXISTS "Reservation_no_overlap";

ALTER TABLE "Reservation" ADD COLUMN "unitId" TEXT, ADD COLUMN "mode" "DeviceType";
UPDATE "Reservation" r SET "unitId" = s."unitId",
       "mode" = CASE WHEN r.kind = 'MAINTENANCE' THEN NULL ELSE s."deviceType" END
FROM "Simulator" s WHERE s.id = r."simulatorId";
ALTER TABLE "Reservation" ALTER COLUMN "unitId" SET NOT NULL;
ALTER TABLE "Simulator" DROP COLUMN "seatCount";

CREATE INDEX "Reservation_unitId_startAt_endAt_idx" ON "Reservation"("unitId", "startAt", "endAt");
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_unitId_fkey" FOREIGN KEY ("unitId") REFERENCES "SimulatorUnit"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- unitId & mode selalu diturunkan dari Simulator (tidak bisa diisi salah oleh aplikasi),
-- dan nomor kursi tidak boleh melebihi kapasitas unit.
CREATE FUNCTION reservation_sync_unit() RETURNS trigger AS $$
DECLARE u text; m "DeviceType"; cap integer;
BEGIN
  SELECT s."unitId", s."deviceType", su."seatCount" INTO u, m, cap
  FROM "Simulator" s JOIN "SimulatorUnit" su ON su.id = s."unitId" WHERE s.id = NEW."simulatorId";
  NEW."unitId" := u;
  NEW."mode" := CASE WHEN NEW.kind = 'MAINTENANCE' THEN NULL ELSE m END;
  IF NEW."seat" < 1 OR NEW."seat" > cap THEN
    RAISE EXCEPTION 'seat % exceeds seatCount % for unit %', NEW."seat", cap, u USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Reservation_sync_unit"
  BEFORE INSERT OR UPDATE OF "seat", "simulatorId", "kind", "unitId", "mode" ON "Reservation"
  FOR EACH ROW EXECUTE FUNCTION reservation_sync_unit();

-- Kursi unit tidak boleh dikurangi di bawah kursi yang sedang dipakai.
CREATE FUNCTION unit_check_seat_count() RETURNS trigger AS $$
DECLARE used integer;
BEGIN
  SELECT max(seat) INTO used FROM "Reservation" WHERE "unitId" = NEW.id AND "releasedAt" IS NULL AND "endAt" > now();
  IF used IS NOT NULL AND NEW."seatCount" < used THEN
    RAISE EXCEPTION 'seat % exceeds seatCount % for unit %', used, NEW."seatCount", NEW.id USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "SimulatorUnit_seat_count"
  BEFORE UPDATE OF "seatCount" ON "SimulatorUnit"
  FOR EACH ROW EXECUTE FUNCTION unit_check_seat_count();

-- Mode simulator harus satu pesawat dengan unitnya.
CREATE FUNCTION simulator_check_unit() RETURNS trigger AS $$
DECLARE c "SimulatorCategory";
BEGIN
  SELECT category INTO c FROM "SimulatorUnit" WHERE id = NEW."unitId";
  IF c IS DISTINCT FROM NEW.category THEN
    RAISE EXCEPTION 'simulator category % does not match unit category %', NEW.category, c USING ERRCODE = 'check_violation';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "Simulator_unit_category"
  BEFORE INSERT OR UPDATE OF "unitId", "category" ON "Simulator"
  FOR EACH ROW EXECUTE FUNCTION simulator_check_unit();

-- Satu kursi unit hanya satu reservasi aktif pada satu waktu (FFS & FTD berbagi kursi yang sama).
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_no_overlap"
  EXCLUDE USING gist (
    "unitId" WITH =,
    "seat" WITH =,
    tsrange("startAt", "endAt", '[)') WITH &&
  ) WHERE ("releasedAt" IS NULL);

-- Satu unit hanya satu mode pada satu waktu: slot yang terisi FFS otomatis penuh untuk FTD, dan sebaliknya.
ALTER TABLE "Reservation" ADD CONSTRAINT "Reservation_one_mode"
  EXCLUDE USING gist (
    "unitId" WITH =,
    "mode" WITH <>,
    tsrange("startAt", "endAt", '[)') WITH &&
  ) WHERE ("releasedAt" IS NULL AND "mode" IS NOT NULL);
