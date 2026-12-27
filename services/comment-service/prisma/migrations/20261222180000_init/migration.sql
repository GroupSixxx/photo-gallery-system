-- CreateEnum
CREATE TYPE "CommentTargetType" AS ENUM ('ALBUM', 'MEDIA');

-- CreateEnum
CREATE TYPE "CommentOutboxEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED');

-- CreateTable
CREATE TABLE "comments" (
    "id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "target_type" "CommentTargetType" NOT NULL,
    "target_id" UUID NOT NULL,
    "parent_id" UUID,
    "content" VARCHAR(2000) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_target_events" (
    "event_id" UUID NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL,
    "target_type" "CommentTargetType",
    "target_id" UUID,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_target_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "comment_outbox_events" (
    "event_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "correlation_id" VARCHAR(128),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "CommentOutboxEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" VARCHAR(128),
    "lock_token" UUID,
    "locked_until" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "comment_outbox_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE INDEX "idx_comments_target_active_created" ON "comments"("target_type", "target_id", "deleted_at", "created_at" DESC, "id");

-- CreateIndex
CREATE INDEX "idx_comments_parent_active_created" ON "comments"("parent_id", "deleted_at", "created_at" ASC, "id");

-- CreateIndex
CREATE INDEX "idx_comments_author_active_created" ON "comments"("author_id", "deleted_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_comments_deleted_at" ON "comments"("deleted_at");

-- CreateIndex
CREATE INDEX "idx_processed_target_events_target" ON "processed_target_events"("target_type", "target_id");

-- CreateIndex
CREATE UNIQUE INDEX "comment_outbox_events_sequence_key" ON "comment_outbox_events"("sequence");

-- CreateIndex
CREATE INDEX "idx_comment_outbox_pending" ON "comment_outbox_events"("status", "next_attempt_at", "sequence");

-- CreateIndex
CREATE INDEX "idx_comment_outbox_published_retention" ON "comment_outbox_events"("status", "published_at", "sequence");

-- AddForeignKey
ALTER TABLE "comments" ADD CONSTRAINT "comments_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "comments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
