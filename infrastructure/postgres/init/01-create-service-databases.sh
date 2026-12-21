#!/bin/sh
# Photo Gallery System — PostgreSQL bootstrap
#
# Runs exactly once, when the postgres_data volume is first initialized.
# Creates one logical database and one dedicated login role per microservice,
# grants each role privileges only on its own database, and locks the default
# databases down so service roles cannot connect to them.
#
# All names and passwords come from environment variables provided by
# docker-compose.yml (sourced from the git-ignored root .env).
#
# This script is idempotent: it can be re-run manually against an existing
# server without dropping data. See docs/DOCKER_INFRASTRUCTURE.md.

set -eu

psql_admin() {
  psql \
    --username "$POSTGRES_USER" \
    --dbname "$POSTGRES_DB" \
    --no-psqlrc \
    --set=ON_ERROR_STOP=1 \
    "$@"
}

init_service_database() {
  db_name="$1"
  db_user="$2"
  db_password="$3"

  if [ -z "$db_name" ] || [ -z "$db_user" ] || [ -z "$db_password" ]; then
    echo "ERROR: missing database name, user, or password for '$db_name'." >&2
    echo "       Check the *_DB_NAME, *_DB_USER and *_DB_PASSWORD entries in .env." >&2
    exit 1
  fi

  psql_admin \
    --set=db_name="$db_name" \
    --set=db_user="$db_user" \
    --set=db_password="$db_password" <<'SQL'
-- Create the login role if it does not exist.
SELECT format('CREATE ROLE %I LOGIN PASSWORD %L', :'db_user', :'db_password')
WHERE NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = :'db_user') \gexec

-- Keep the password in sync with .env on re-runs.
SELECT format('ALTER ROLE %I WITH LOGIN PASSWORD %L', :'db_user', :'db_password')
\gexec

-- Create the database owned by that role if it does not exist.
SELECT format('CREATE DATABASE %I OWNER %I', :'db_name', :'db_user')
WHERE NOT EXISTS (SELECT 1 FROM pg_database WHERE datname = :'db_name') \gexec

-- Make sure ownership is correct even if the database pre-existed.
SELECT format('ALTER DATABASE %I OWNER TO %I', :'db_name', :'db_user')
\gexec

-- Isolation: remove default PUBLIC access and grant access only to the owner role.
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC', :'db_name')
\gexec

SELECT format('GRANT ALL PRIVILEGES ON DATABASE %I TO %I', :'db_name', :'db_user')
\gexec
SQL

  echo "  - database '$db_name' owned by role '$db_user'"
}

echo "Photo Gallery System: initializing service databases..."

init_service_database "${AUTH_DB_NAME:-auth_db}" "${AUTH_DB_USER:-auth_service}" "${AUTH_DB_PASSWORD:-}"
init_service_database "${USER_DB_NAME:-user_db}" "${USER_DB_USER:-user_service}" "${USER_DB_PASSWORD:-}"
init_service_database "${ALBUM_DB_NAME:-album_db}" "${ALBUM_DB_USER:-album_service}" "${ALBUM_DB_PASSWORD:-}"
init_service_database "${MEDIA_DB_NAME:-media_db}" "${MEDIA_DB_USER:-media_service}" "${MEDIA_DB_PASSWORD:-}"
init_service_database "${COMMENT_DB_NAME:-comment_db}" "${COMMENT_DB_USER:-comment_service}" "${COMMENT_DB_PASSWORD:-}"
init_service_database "${SHARING_DB_NAME:-sharing_db}" "${SHARING_DB_USER:-sharing_service}" "${SHARING_DB_PASSWORD:-}"
init_service_database "${NOTIFICATION_DB_NAME:-notification_db}" "${NOTIFICATION_DB_USER:-notification_service}" "${NOTIFICATION_DB_PASSWORD:-}"
init_service_database "${REPORTING_DB_NAME:-reporting_db}" "${REPORTING_DB_USER:-reporting_service}" "${REPORTING_DB_PASSWORD:-}"

# Lock down the maintenance database: only the admin role may connect to it.
# Service roles were never granted access to it because PUBLIC access is revoked.
psql_admin <<'SQL'
REVOKE ALL ON DATABASE postgres FROM PUBLIC;
SQL

echo "Photo Gallery System: database initialization complete."
