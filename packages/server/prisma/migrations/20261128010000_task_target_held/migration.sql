-- A task the user deleted in a target is now created again; the state that kept it away
-- becomes the one for a copy the user marked as not to be updated
ALTER TYPE "TaskTargetState" RENAME VALUE 'REMOVED_IN_TARGET' TO 'HELD';

-- Nothing was held before: these were deleted in the target, and come back once their Task changes
UPDATE "TaskTarget" SET "state" = 'SYNCED' WHERE "state" = 'HELD';
