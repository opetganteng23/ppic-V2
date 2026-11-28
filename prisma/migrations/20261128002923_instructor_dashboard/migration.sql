-- AlterTable
ALTER TABLE "InstructorBlock" ADD COLUMN     "acceptedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "InstructorSetting" (
    "userId" TEXT NOT NULL,
    "workDays" INTEGER[] DEFAULT ARRAY[1, 2, 3, 4, 5]::INTEGER[],
    "sessions" TEXT[] DEFAULT ARRAY['MORNING', 'AFTERNOON']::TEXT[],
    "categories" "SimulatorCategory"[] DEFAULT ARRAY[]::"SimulatorCategory"[],
    "maxSessionsPerWeek" INTEGER,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "InstructorSetting_pkey" PRIMARY KEY ("userId")
);

-- AddForeignKey
ALTER TABLE "InstructorSetting" ADD CONSTRAINT "InstructorSetting_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
