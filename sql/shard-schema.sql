-- The table that lives in every shard: the activity feed.
-- Same columns as ActivityEvent in the main database.
CREATE TABLE "ActivityEvent" (
  "id" TEXT NOT NULL,
  "teamId" TEXT NOT NULL,
  "actorId" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "summary" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ActivityEvent_pkey" PRIMARY KEY ("id")
);

-- The same index as the main database: team first, then newest first.
CREATE INDEX "ActivityEvent_teamId_createdAt_id_idx"
  ON "ActivityEvent" ("teamId", "createdAt" DESC, "id" DESC);