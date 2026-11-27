-- AlterTable
ALTER TABLE "Course" ADD COLUMN     "term" TEXT;

-- Keep what was known about the term of a Course, as text, e.g. "2026 FALL 1"
UPDATE "Course" SET "term" = "Term"."year" || ' ' || "Term"."season" || ' ' || "Term"."term"
FROM "Term" WHERE "Term"."id" = "Course"."termId";

-- DropForeignKey
ALTER TABLE "Course" DROP CONSTRAINT "Course_termId_fkey";

-- AlterTable
ALTER TABLE "Course" DROP COLUMN "termId";

-- DropTable
DROP TABLE "Term";

-- DropEnum
DROP TYPE "Season";
