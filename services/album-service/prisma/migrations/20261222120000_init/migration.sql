-- CreateEnum
CREATE TYPE "AlbumOutboxEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED');

-- CreateTable
CREATE TABLE "albums" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "title" VARCHAR(120) NOT NULL,
    "description" VARCHAR(2000),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "albums_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "album_media" (
    "album_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "added_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "album_media_pkey" PRIMARY KEY ("album_id","media_id")
);

-- CreateTable
CREATE TABLE "processed_media_events" (
    "event_id" UUID NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL,
    "media_id" UUID,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_media_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "album_outbox_events" (
    "event_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "correlation_id" VARCHAR(128),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "AlbumOutboxEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" VARCHAR(128),
    "lock_token" UUID,
    "locked_until" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "album_outbox_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE INDEX "idx_albums_owner_active_created" ON "albums"("owner_id", "deleted_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_albums_deleted_at" ON "albums"("deleted_at");

-- CreateIndex
CREATE UNIQUE INDEX "uq_album_media_album_position" ON "album_media"("album_id", "position");

-- CreateIndex
CREATE INDEX "idx_album_media_media_id" ON "album_media"("media_id");

-- CreateIndex
CREATE INDEX "idx_processed_media_events_media_id" ON "processed_media_events"("media_id");

-- CreateIndex
CREATE UNIQUE INDEX "album_outbox_events_sequence_key" ON "album_outbox_events"("sequence");

-- CreateIndex
CREATE INDEX "idx_album_outbox_pending" ON "album_outbox_events"("status", "next_attempt_at", "sequence");

-- AddForeignKey
ALTER TABLE "album_media" ADD CONSTRAINT "album_media_album_id_fkey" FOREIGN KEY ("album_id") REFERENCES "albums"("id") ON DELETE CASCADE ON UPDATE CASCADE;
