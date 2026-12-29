CREATE TABLE IF NOT EXISTS "report_export_logs" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "scope" VARCHAR(16) NOT NULL DEFAULT 'USER',
    "format" VARCHAR(16) NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "report_export_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_report_export_logs_user_created" ON "report_export_logs"("user_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_report_export_logs_created" ON "report_export_logs"("created_at" DESC);
