-- CreateEnum
CREATE TYPE "TaskTargetState" AS ENUM ('SYNCED', 'FAILED', 'REMOVED_IN_TARGET');

-- CreateEnum
CREATE TYPE "TargetStatus" AS ENUM ('OK', 'ERROR', 'SIGN_IN_REQUIRED');

-- AlterTable
ALTER TABLE "SourceProviderInstance" ADD COLUMN     "lastSuccessStartedAt" TIMESTAMPTZ(3),
ADD COLUMN     "lastWindowFrom" TIMESTAMPTZ(3),
ADD COLUMN     "lastWindowTo" TIMESTAMPTZ(3);

-- AlterTable
ALTER TABLE "TargetProviderInstance" ADD COLUMN     "lastError" TEXT,
ADD COLUMN     "status" "TargetStatus" NOT NULL DEFAULT 'OK';

-- AlterTable
ALTER TABLE "Task" DROP COLUMN "managed",
ADD COLUMN     "sourceType" TEXT;

-- CreateTable
CREATE TABLE "TaskTarget" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "taskId" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "remoteId" TEXT,
    "version" TEXT,
    "state" "TaskTargetState" NOT NULL,
    "contentHash" TEXT,
    "lastError" TEXT,
    "lastPushedAt" TIMESTAMPTZ(3),

    CONSTRAINT "TaskTarget_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "TaskTarget_taskId_targetId_key" ON "TaskTarget"("taskId", "targetId");

-- AddForeignKey
ALTER TABLE "TaskTarget" ADD CONSTRAINT "TaskTarget_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskTarget" ADD CONSTRAINT "TaskTarget_targetId_fkey" FOREIGN KEY ("targetId") REFERENCES "TargetProviderInstance"("id") ON DELETE CASCADE ON UPDATE CASCADE;
