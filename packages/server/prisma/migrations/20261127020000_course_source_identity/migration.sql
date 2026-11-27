-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "identifier" TEXT,
ADD COLUMN     "sourceId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Course_sourceId_identifier_key" ON "Course"("sourceId", "identifier");

-- AddForeignKey
ALTER TABLE "Course" ADD CONSTRAINT "Course_sourceId_fkey" FOREIGN KEY ("sourceId") REFERENCES "SourceProviderInstance"("id") ON DELETE SET NULL ON UPDATE CASCADE;
