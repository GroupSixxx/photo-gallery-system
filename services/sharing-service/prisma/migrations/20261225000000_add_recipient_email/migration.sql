-- Store the normalized recipient email used to address user-targeted shares.
ALTER TABLE "shares" ADD COLUMN "recipient_email" VARCHAR(254);

-- Keep public links free of recipient addressing fields.
ALTER TABLE "shares" DROP CONSTRAINT "chk_shares_target_shape";
ALTER TABLE "shares" ADD CONSTRAINT "chk_shares_target_shape"
    CHECK (
        ("is_public" = true AND "recipient_user_id" IS NULL AND "recipient_email" IS NULL AND "token_hash" IS NOT NULL)
        OR
        ("is_public" = false AND "recipient_user_id" IS NOT NULL AND "token_hash" IS NULL)
    );
