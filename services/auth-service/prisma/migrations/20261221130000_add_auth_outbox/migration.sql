-- CreateEnum
CREATE TYPE "OutboxEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED');

-- CreateTable
CREATE TABLE "auth_outbox_events" (
    "event_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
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

    CONSTRAINT "auth_outbox_events_pkey" PRIMARY KEY ("event_id"),
    CONSTRAINT "auth_outbox_events_attempt_count_check" CHECK ("attempt_count" >= 0),
    CONSTRAINT "auth_outbox_events_event_version_check" CHECK ("event_version" > 0)
);

-- CreateIndex
CREATE UNIQUE INDEX "auth_outbox_events_sequence_key" ON "auth_outbox_events"("sequence");

-- Partial indexes for the dispatcher's three hot queries:
-- 1. claim due pending events in sequence order;
-- 2. reclaim processing events whose lease has expired;
-- 3. bounded cleanup of old published events.
CREATE INDEX "auth_outbox_events_pending_claim_idx"
    ON "auth_outbox_events"("next_attempt_at", "sequence")
    WHERE "status" = 'PENDING';

CREATE INDEX "auth_outbox_events_processing_lease_idx"
    ON "auth_outbox_events"("locked_until")
    WHERE "status" = 'PROCESSING';

CREATE INDEX "auth_outbox_events_published_cleanup_idx"
    ON "auth_outbox_events"("published_at")
    WHERE "status" = 'PUBLISHED';
