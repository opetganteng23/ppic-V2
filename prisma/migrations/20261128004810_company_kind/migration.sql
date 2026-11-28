-- CreateEnum
CREATE TYPE "CompanyKind" AS ENUM ('AIRLINE', 'ATO', 'OTHER');

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "kind" "CompanyKind" NOT NULL DEFAULT 'OTHER';
