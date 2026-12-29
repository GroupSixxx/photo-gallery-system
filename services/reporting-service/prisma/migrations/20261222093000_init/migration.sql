-- CreateTable
CREATE TABLE "processed_events" (
    "event_id" UUID NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "user_summary_metrics" (
    "user_id" UUID NOT NULL,
    "album_count" INTEGER NOT NULL DEFAULT 0,
    "media_count" INTEGER NOT NULL DEFAULT 0,
    "original_storage_bytes" BIGINT NOT NULL DEFAULT 0,
    "variant_storage_bytes" BIGINT NOT NULL DEFAULT 0,
    "failed_processing_count" INTEGER NOT NULL DEFAULT 0,
    "comment_count" INTEGER NOT NULL DEFAULT 0,
    "active_share_count" INTEGER NOT NULL DEFAULT 0,
    "notification_sent_count" INTEGER NOT NULL DEFAULT 0,
    "notification_fail_count" INTEGER NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "user_summary_metrics_pkey" PRIMARY KEY ("user_id")
);

-- CreateTable
CREATE TABLE "daily_activity_metrics" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "date_bucket" CHAR(10) NOT NULL,
    "category" VARCHAR(64) NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "daily_activity_metrics_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "album_projections" (
    "album_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "album_projections_pkey" PRIMARY KEY ("album_id")
);

-- CreateTable
CREATE TABLE "media_projections" (
    "media_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "mime_type" VARCHAR(64) NOT NULL,
    "size_bytes" BIGINT NOT NULL DEFAULT 0,
    "variant_size_bytes" BIGINT NOT NULL DEFAULT 0,
    "status" VARCHAR(32) NOT NULL DEFAULT 'PENDING',
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "media_projections_pkey" PRIMARY KEY ("media_id")
);

-- CreateTable
CREATE TABLE "share_projections" (
    "share_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "share_projections_pkey" PRIMARY KEY ("share_id")
);

-- CreateTable
CREATE TABLE "comment_projections" (
    "comment_id" UUID NOT NULL,
    "author_id" UUID NOT NULL,
    "deleted_at" TIMESTAMPTZ(6),

    CONSTRAINT "comment_projections_pkey" PRIMARY KEY ("comment_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_daily_activity_user_date_category" ON "daily_activity_metrics"("user_id", "date_bucket", "category");
CREATE INDEX "idx_daily_activity_user_date" ON "daily_activity_metrics"("user_id", "date_bucket" DESC);
CREATE INDEX "idx_album_projections_owner" ON "album_projections"("owner_id");
CREATE INDEX "idx_media_projections_owner_active" ON "media_projections"("owner_id", "deleted_at");
CREATE INDEX "idx_share_projections_owner_active" ON "share_projections"("owner_id", "active");
CREATE INDEX "idx_comment_projections_author" ON "comment_projections"("author_id");

-- Non-negative guards
ALTER TABLE "user_summary_metrics"
  ADD CONSTRAINT "chk_user_summary_non_negative" CHECK (
    "album_count" >= 0
    AND "media_count" >= 0
    AND "original_storage_bytes" >= 0
    AND "variant_storage_bytes" >= 0
    AND "failed_processing_count" >= 0
    AND "comment_count" >= 0
    AND "active_share_count" >= 0
  );
