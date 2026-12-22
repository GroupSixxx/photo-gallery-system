-- Support bounded retention cleanup of published outbox rows ordered by
-- published_at and sequence. Additive migration: keeps the initial migration
-- untouched for databases where it has already been applied.
CREATE INDEX "idx_album_outbox_published_retention"
ON "album_outbox_events"("status", "published_at", "sequence");
