-- What was "Course" is a course as one source reports it: rename it, keeping every row
ALTER TABLE "Course" RENAME TO "SourceCourse";
ALTER TABLE "SourceCourse" RENAME CONSTRAINT "Course_pkey" TO "SourceCourse_pkey";
ALTER TABLE "SourceCourse" RENAME CONSTRAINT "Course_sourceId_fkey" TO "SourceCourse_sourceId_fkey";
ALTER INDEX "Course_sourceId_identifier_key" RENAME TO "SourceCourse_sourceId_identifier_key";

ALTER TABLE "Task" RENAME COLUMN "courseId" TO "sourceCourseId";
ALTER TABLE "Task" RENAME CONSTRAINT "Task_courseId_fkey" TO "Task_sourceCourseId_fkey";

-- CreateTable
CREATE TABLE "Course" (
    "id" TEXT NOT NULL,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,
    "shortName" TEXT,
    "archived" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "Course_pkey" PRIMARY KEY ("id")
);

-- Every existing course of a source becomes part of a course of the user of its own
ALTER TABLE "SourceCourse" ADD COLUMN "courseId" TEXT;
INSERT INTO "Course" ("id", "updatedAt") SELECT "id", CURRENT_TIMESTAMP FROM "SourceCourse";
UPDATE "SourceCourse" SET "courseId" = "id";
ALTER TABLE "SourceCourse" ALTER COLUMN "courseId" SET NOT NULL;

-- AddForeignKey
ALTER TABLE "SourceCourse" ADD CONSTRAINT "SourceCourse_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "Course"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
