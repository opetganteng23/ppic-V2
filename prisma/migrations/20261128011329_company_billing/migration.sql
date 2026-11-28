-- CreateEnum
CREATE TYPE "CompanyStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BillingMode" AS ENUM ('PREPAID', 'INVOICE');

-- CreateEnum
CREATE TYPE "BillingCycle" AS ENUM ('MONTHLY', 'PER_BOOKING');

-- CreateEnum
CREATE TYPE "CompanyInvoiceStatus" AS ENUM ('ISSUED', 'PENDING_VALIDATION', 'PAID', 'VOID');

-- AlterTable
ALTER TABLE "Booking" ADD COLUMN     "billedToCompany" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "companyInvoiceId" TEXT;

-- AlterTable
ALTER TABLE "Company" ADD COLUMN     "billingCycle" "BillingCycle" NOT NULL DEFAULT 'MONTHLY',
ADD COLUMN     "billingMode" "BillingMode" NOT NULL DEFAULT 'PREPAID',
ADD COLUMN     "creditLimit" INTEGER,
ADD COLUMN     "paymentTermDays" INTEGER NOT NULL DEFAULT 30,
ADD COLUMN     "picName" TEXT,
ADD COLUMN     "picPhone" TEXT,
ADD COLUMN     "picTitle" TEXT,
ADD COLUMN     "reviewNote" TEXT,
ADD COLUMN     "reviewedAt" TIMESTAMP(3),
ADD COLUMN     "reviewedById" TEXT,
ADD COLUMN     "status" "CompanyStatus" NOT NULL DEFAULT 'DRAFT',
ADD COLUMN     "submittedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "CompanyDocument" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "documentNumber" TEXT,
    "expiresAt" DATE,
    "storageKey" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "mimeType" TEXT NOT NULL,
    "sizeBytes" INTEGER NOT NULL,
    "sha256" TEXT NOT NULL,
    "status" "VerificationStatus" NOT NULL DEFAULT 'PENDING',
    "reviewNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "supersededAt" TIMESTAMP(3),
    "uploadedById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CompanyDocument_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CompanyInvoice" (
    "id" TEXT NOT NULL,
    "number" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "periodStart" DATE,
    "periodEnd" DATE,
    "issuedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "dpp" INTEGER NOT NULL,
    "taxAmount" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "status" "CompanyInvoiceStatus" NOT NULL DEFAULT 'ISSUED',
    "method" "PaymentMethod",
    "proofKey" TEXT,
    "paidAt" TIMESTAMP(3),
    "validatedById" TEXT,
    "validatedAt" TIMESTAMP(3),
    "rejectNote" TEXT,
    "taxInvoiceNumber" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "CompanyInvoice_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "CompanyDocument_companyId_type_idx" ON "CompanyDocument"("companyId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "CompanyInvoice_number_key" ON "CompanyInvoice"("number");

-- CreateIndex
CREATE INDEX "CompanyInvoice_companyId_status_idx" ON "CompanyInvoice"("companyId", "status");

-- CreateIndex
CREATE INDEX "CompanyInvoice_status_dueAt_idx" ON "CompanyInvoice"("status", "dueAt");

-- AddForeignKey
ALTER TABLE "Booking" ADD CONSTRAINT "Booking_companyInvoiceId_fkey" FOREIGN KEY ("companyInvoiceId") REFERENCES "CompanyInvoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyDocument" ADD CONSTRAINT "CompanyDocument_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CompanyInvoice" ADD CONSTRAINT "CompanyInvoice_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Perusahaan yang sudah ada dibuat langsung oleh admin: anggap sudah terverifikasi (tetap bayar di depan).
UPDATE "Company" SET "status" = 'APPROVED', "reviewedAt" = NOW();

-- Jenis dokumen peserta tambahan (jalur perusahaan & WNA).
ALTER TYPE "DocumentType" ADD VALUE 'PASSPORT';
ALTER TYPE "DocumentType" ADD VALUE 'EMPLOYEE_ID';
ALTER TYPE "DocumentType" ADD VALUE 'NOMINATION_LETTER';
ALTER TYPE "DocumentType" ADD VALUE 'TYPE_RATING';
ALTER TYPE "DocumentType" ADD VALUE 'ELP';
ALTER TYPE "DocumentType" ADD VALUE 'VISA';
ALTER TYPE "DocumentType" ADD VALUE 'NPWP';
