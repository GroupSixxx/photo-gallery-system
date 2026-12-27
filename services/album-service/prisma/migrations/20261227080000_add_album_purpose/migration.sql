-- Add AlbumPurpose enum and purpose column (backward-compatible default OTHER).
CREATE TYPE "AlbumPurpose" AS ENUM (
  'EXHIBITION',
  'WEDDING',
  'FRIENDS',
  'INDIVIDUAL',
  'GROUP',
  'OTHER'
);

ALTER TABLE "albums"
  ADD COLUMN "purpose" "AlbumPurpose" NOT NULL DEFAULT 'OTHER';

CREATE INDEX "idx_albums_owner_active_purpose"
  ON "albums" ("owner_id", "deleted_at", "purpose");
