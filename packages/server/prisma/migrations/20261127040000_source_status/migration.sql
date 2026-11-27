-- CreateEnum
CREATE TYPE "SourceStatus" AS ENUM ('OK', 'STALE', 'EXPIRED');

-- AlterTable
ALTER TABLE "SourceProviderInstance" ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "lastSuccessAt" TIMESTAMPTZ(3),
ADD COLUMN     "status" "SourceStatus" NOT NULL DEFAULT 'OK';
