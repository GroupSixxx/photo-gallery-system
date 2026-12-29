-- Add views, downloads, and album purpose projections (backward-compatible defaults).
ALTER TABLE "user_summary_metrics"
  ADD COLUMN "media_view_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "media_download_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "album_view_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "album_projections"
  ADD COLUMN "purpose" VARCHAR(32) NOT NULL DEFAULT 'OTHER',
  ADD COLUMN "view_count" INTEGER NOT NULL DEFAULT 0;

ALTER TABLE "media_projections"
  ADD COLUMN "view_count" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "download_count" INTEGER NOT NULL DEFAULT 0;
