-- CreateEnum
CREATE TYPE "MediaStatus" AS ENUM ('PENDING', 'PROCESSING', 'READY', 'FAILED');

-- CreateEnum
CREATE TYPE "ProcessingOutcome" AS ENUM ('COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "OutboxEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED');

-- CreateTable
CREATE TABLE "media_items" (
    "id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "origin_album_id" UUID,
    "original_filename" VARCHAR(255) NOT NULL,
    "mime_type" VARCHAR(64) NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "checksum_sha256" CHAR(64) NOT NULL,
    "original_object_key" VARCHAR(512) NOT NULL,
    "status" "MediaStatus" NOT NULL DEFAULT 'PENDING',
    "processing_request_id" UUID,
    "error_code" VARCHAR(64),
    "processed_at" TIMESTAMPTZ(6),
    "deleted_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "media_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_variants" (
    "id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "variant" VARCHAR(32) NOT NULL,
    "object_key" VARCHAR(512) NOT NULL,
    "mime_type" VARCHAR(64) NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_variants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "media_processing_callbacks" (
    "processing_request_id" UUID NOT NULL,
    "media_id" UUID NOT NULL,
    "outcome" "ProcessingOutcome" NOT NULL,
    "received_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "media_processing_callbacks_pkey" PRIMARY KEY ("processing_request_id")
);

-- CreateTable
CREATE TABLE "media_outbox_events" (
    "event_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "correlation_id" VARCHAR(128),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "OutboxEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" VARCHAR(128),
    "lock_token" UUID,
    "locked_until" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "media_outbox_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "media_items_original_object_key_key" ON "media_items"("original_object_key");

-- CreateIndex
CREATE UNIQUE INDEX "media_items_processing_request_id_key" ON "media_items"("processing_request_id");

-- CreateIndex
CREATE INDEX "idx_media_items_owner_active_created" ON "media_items"("owner_id", "deleted_at", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_media_items_status" ON "media_items"("status");

-- CreateIndex
CREATE UNIQUE INDEX "media_variants_object_key_key" ON "media_variants"("object_key");

-- CreateIndex
CREATE UNIQUE INDEX "uq_media_variants_media_variant" ON "media_variants"("media_id", "variant");

-- CreateIndex
CREATE INDEX "idx_media_processing_callbacks_media_id" ON "media_processing_callbacks"("media_id");

-- CreateIndex
CREATE UNIQUE INDEX "media_outbox_events_sequence_key" ON "media_outbox_events"("sequence");

-- Outbox partial claim, lease recovery, and cleanup indexes (not expressible in Prisma DSL).
CREATE INDEX "idx_media_outbox_pending_due"
  ON "media_outbox_events"("next_attempt_at", "sequence")
  WHERE "status" = 'PENDING';

CREATE INDEX "idx_media_outbox_processing_lease"
  ON "media_outbox_events"("locked_until", "sequence")
  WHERE "status" = 'PROCESSING';

CREATE INDEX "idx_media_outbox_published_at"
  ON "media_outbox_events"("published_at", "sequence")
  WHERE "status" = 'PUBLISHED';

-- Integrity checks
ALTER TABLE "media_items"
  ADD CONSTRAINT "chk_media_items_positive_dims" CHECK ("width" > 0 AND "height" > 0 AND "size_bytes" > 0);

ALTER TABLE "media_variants"
  ADD CONSTRAINT "chk_media_variants_positive_dims" CHECK ("width" > 0 AND "height" > 0 AND "size_bytes" > 0);

ALTER TABLE "media_outbox_events"
  ADD CONSTRAINT "chk_media_outbox_attempt_count" CHECK ("attempt_count" >= 0),
  ADD CONSTRAINT "chk_media_outbox_event_version" CHECK ("event_version" >= 1);

-- AddForeignKey
ALTER TABLE "media_variants" ADD CONSTRAINT "media_variants_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "media_processing_callbacks" ADD CONSTRAINT "media_processing_callbacks_media_id_fkey" FOREIGN KEY ("media_id") REFERENCES "media_items"("id") ON DELETE CASCADE ON UPDATE CASCADE;
