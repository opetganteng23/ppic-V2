-- Lapisan pembayaran multi-provider (DOKU / Mandiri VA), log callback, sandbox bank, rekonsiliasi.
-- Aman dijalankan pada data yang ada: hanya menambah enum, kolom nullable, dan tabel baru.
-- CreateEnum
CREATE TYPE "ReconStatus" AS ENUM ('MATCHED', 'AMOUNT_MISMATCH', 'MISSED_CALLBACK', 'BANK_ONLY', 'SYSTEM_ONLY', 'DUPLICATE');

-- AlterEnum
ALTER TYPE "PaymentMethod" ADD VALUE 'MANDIRI_VA';

-- AlterTable
ALTER TABLE "Payment" ADD COLUMN     "lastStatusCheckAt" TIMESTAMP(3),
ADD COLUMN     "vaNumber" TEXT;

-- CreateTable
CREATE TABLE "PaymentCallback" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "eventKey" TEXT NOT NULL,
    "paymentId" TEXT,
    "invoiceNumber" TEXT,
    "vaNumber" TEXT,
    "amount" INTEGER,
    "signatureValid" BOOLEAN NOT NULL,
    "result" TEXT NOT NULL,
    "httpStatus" INTEGER NOT NULL,
    "responseBody" JSONB,
    "requestBody" JSONB,
    "ip" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PaymentCallback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SandboxBankTxn" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'MANDIRI_VA',
    "vaNumber" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reference" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SandboxBankTxn_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationRun" (
    "id" TEXT NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'MANDIRI_VA',
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "fileName" TEXT,
    "fileSha256" TEXT,
    "lineCount" INTEGER NOT NULL DEFAULT 0,
    "matchedCount" INTEGER NOT NULL DEFAULT 0,
    "issueCount" INTEGER NOT NULL DEFAULT 0,
    "bankTotal" INTEGER NOT NULL DEFAULT 0,
    "systemTotal" INTEGER NOT NULL DEFAULT 0,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ReconciliationRun_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ReconciliationItem" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "status" "ReconStatus" NOT NULL,
    "paymentId" TEXT,
    "vaNumber" TEXT,
    "bankAmount" INTEGER,
    "systemAmount" INTEGER,
    "bankRef" TEXT,
    "bankTxnAt" TIMESTAMP(3),
    "description" TEXT,
    "raw" JSONB,
    "resolvedAt" TIMESTAMP(3),
    "resolvedById" TEXT,
    "resolveNote" TEXT,

    CONSTRAINT "ReconciliationItem_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "PaymentCallback_createdAt_idx" ON "PaymentCallback"("createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "PaymentCallback_provider_eventKey_key" ON "PaymentCallback"("provider", "eventKey");

-- CreateIndex
CREATE UNIQUE INDEX "SandboxBankTxn_reference_key" ON "SandboxBankTxn"("reference");

-- CreateIndex
CREATE INDEX "SandboxBankTxn_paidAt_idx" ON "SandboxBankTxn"("paidAt");

-- CreateIndex
CREATE INDEX "SandboxBankTxn_vaNumber_idx" ON "SandboxBankTxn"("vaNumber");

-- CreateIndex
CREATE INDEX "ReconciliationRun_createdAt_idx" ON "ReconciliationRun"("createdAt");

-- CreateIndex
CREATE INDEX "ReconciliationItem_runId_status_idx" ON "ReconciliationItem"("runId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_vaNumber_key" ON "Payment"("vaNumber");

-- CreateIndex
CREATE INDEX "Payment_method_status_idx" ON "Payment"("method", "status");

-- AddForeignKey
ALTER TABLE "PaymentCallback" ADD CONSTRAINT "PaymentCallback_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationItem" ADD CONSTRAINT "ReconciliationItem_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ReconciliationRun"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ReconciliationItem" ADD CONSTRAINT "ReconciliationItem_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "Payment"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Nomor pelanggan VA (customerNo) diambil berurutan dari sequence ini agar tidak pernah dobel.
CREATE SEQUENCE IF NOT EXISTS "MandiriVaCustomerNo_seq" START WITH 1 INCREMENT BY 1;
