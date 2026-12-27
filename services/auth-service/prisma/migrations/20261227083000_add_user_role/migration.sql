-- Add UserRole enum (USER / ADMIN) with safe default USER for all existing accounts.
CREATE TYPE "UserRole" AS ENUM ('USER', 'ADMIN');

ALTER TABLE "users"
  ADD COLUMN "role" "UserRole" NOT NULL DEFAULT 'USER';
