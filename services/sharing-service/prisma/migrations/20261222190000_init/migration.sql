-- CreateEnum
CREATE TYPE "ShareResourceType" AS ENUM ('ALBUM', 'MEDIA');

-- CreateEnum
CREATE TYPE "SharePermission" AS ENUM ('VIEW', 'COMMENT', 'EDIT');

-- CreateEnum
CREATE TYPE "ShareGrantSource" AS ENUM ('USER_SHARE', 'PUBLIC_LINK', 'BOTH');

-- CreateEnum
CREATE TYPE "SharingOutboxEventStatus" AS ENUM ('PENDING', 'PROCESSING', 'PUBLISHED', 'FAILED');

-- CreateTable
CREATE TABLE "shares" (
    "id" UUID NOT NULL,
    "resource_type" "ShareResourceType" NOT NULL,
    "resource_id" UUID NOT NULL,
    "owner_id" UUID NOT NULL,
    "recipient_user_id" UUID,
    "permission" "SharePermission" NOT NULL,
    "is_public" BOOLEAN NOT NULL DEFAULT false,
    "token_hash" VARCHAR(64),
    "expires_at" TIMESTAMPTZ(6),
    "revoked_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "shares_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "share_access_audits" (
    "id" UUID NOT NULL,
    "share_id" UUID,
    "resource_type" "ShareResourceType" NOT NULL,
    "resource_id" UUID NOT NULL,
    "actor_user_id" UUID,
    "granted_by" "ShareGrantSource",
    "allowed" BOOLEAN NOT NULL,
    "permission_granted" "SharePermission",
    "required_permission" "SharePermission" NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "share_access_audits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_target_events" (
    "event_id" UUID NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL,
    "resource_type" "ShareResourceType",
    "resource_id" UUID,
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_target_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateTable
CREATE TABLE "sharing_outbox_events" (
    "event_id" UUID NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "event_type" VARCHAR(128) NOT NULL,
    "event_version" INTEGER NOT NULL DEFAULT 1,
    "correlation_id" VARCHAR(128),
    "occurred_at" TIMESTAMPTZ(6) NOT NULL,
    "payload" JSONB NOT NULL,
    "status" "SharingOutboxEventStatus" NOT NULL DEFAULT 'PENDING',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_by" VARCHAR(128),
    "lock_token" UUID,
    "locked_until" TIMESTAMPTZ(6),
    "last_error" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),

    CONSTRAINT "sharing_outbox_events_pkey" PRIMARY KEY ("event_id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_shares_token_hash" ON "shares"("token_hash");

-- CreateIndex
CREATE INDEX "idx_shares_resource_active" ON "shares"("resource_type", "resource_id", "revoked_at");

-- CreateIndex
CREATE INDEX "idx_shares_owner_created" ON "shares"("owner_id", "revoked_at", "created_at" DESC, "id");

-- CreateIndex
CREATE INDEX "idx_shares_recipient_created" ON "shares"("recipient_user_id", "revoked_at", "created_at" DESC, "id");

-- Enforce at most one active (non-revoked) user grant per (resource_type, resource_id, recipient_user_id)
CREATE UNIQUE INDEX "uq_shares_active_user_grant"
    ON "shares"("resource_type", "resource_id", "recipient_user_id")
    WHERE "is_public" = false AND "revoked_at" IS NULL AND "recipient_user_id" IS NOT NULL;

-- Enforce valid user-grant vs public-link shape at the database boundary
ALTER TABLE "shares" ADD CONSTRAINT "chk_shares_target_shape"
    CHECK (
        ("is_public" = true AND "recipient_user_id" IS NULL AND "token_hash" IS NOT NULL)
        OR
        ("is_public" = false AND "recipient_user_id" IS NOT NULL AND "token_hash" IS NULL)
    );

-- CreateIndex
CREATE INDEX "idx_share_access_audits_resource_created" ON "share_access_audits"("resource_type", "resource_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_share_access_audits_actor_created" ON "share_access_audits"("actor_user_id", "created_at" DESC);

-- CreateIndex
CREATE INDEX "idx_processed_target_events_resource" ON "processed_target_events"("resource_type", "resource_id");

-- CreateIndex
CREATE UNIQUE INDEX "sharing_outbox_events_sequence_key" ON "sharing_outbox_events"("sequence");

-- CreateIndex
CREATE INDEX "idx_sharing_outbox_pending" ON "sharing_outbox_events"("status", "next_attempt_at", "sequence");

-- CreateIndex
CREATE INDEX "idx_sharing_outbox_published_retention" ON "sharing_outbox_events"("status", "published_at", "sequence");

-- AddForeignKey
ALTER TABLE "share_access_audits" ADD CONSTRAINT "share_access_audits_share_id_fkey" FOREIGN KEY ("share_id") REFERENCES "shares"("id") ON DELETE SET NULL ON UPDATE CASCADE;
