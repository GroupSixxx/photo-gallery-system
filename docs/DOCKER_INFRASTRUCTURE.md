# Docker Infrastructure — Photo Gallery System

This document describes the local Docker infrastructure created in **Phase 4, Step 2**. It covers
PostgreSQL, Redis, RabbitMQ, MinIO, Mailpit, and Nginx. The infrastructure runs entirely on the
developer machine with Docker Compose; nothing depends on hosted services, Supabase, Cloudinary, or
any external platform.

> [!NOTE]
> **Updated for Phase 6D–6H:** `docker-compose.yml` now defines the core infrastructure **plus** all
> nine application microservices (`api-gateway`, `auth-service`, `user-service`, `album-service`,
> `media-service`, `comment-service`, `sharing-service`, `notification-service`,
> `reporting-service`), their one-shot Prisma migrators, `image-processing-worker`, and least-privilege
> MinIO policies (`infrastructure/minio/`). See [`infrastructure/rabbitmq/SECURITY_TOPOLOGY.md`](../infrastructure/rabbitmq/SECURITY_TOPOLOGY.md)
> for the planned per-service RabbitMQ ACL matrix (D-17) and `scripts/e2e-smoke.mjs` for E2E checks.

---

## 1. Compose project overview

- **Compose file:** `docker-compose.yml` (repository root)
- **Compose project name:** `photo-gallery-infra` (set via top-level `name:`). This is deliberate:
  it keeps networks, volumes, and containers isolated from other Compose projects on the same
  machine (including an older `photo-gallery-system` project that may still exist).
- **Environment file:** `.env` (git-ignored), created from `.env.example`.
- **Network:** `photo-gallery-internal` (bridge), shared by every container in this stack.
- **Host exposure:** every published port binds to `127.0.0.1` only. Nothing is reachable from
  other machines on the network.

## 2. Services

| Service | Image (pinned) | Role | Restart policy |
| --- | --- | --- | --- |
| `postgres` | `postgres:17.4-alpine` | Single PostgreSQL server hosting eight logical service databases | `unless-stopped` |
| `redis` | `redis:7.4.2-alpine` | Password-protected Redis with AOF persistence; BullMQ backend; `noeviction` policy | `unless-stopped` |
| `rabbitmq` | `rabbitmq:4.0.5-management-alpine` | AMQP event bus + management UI; persistent node data | `unless-stopped` |
| `minio` | `alpine/minio:RELEASE.2025-10-15T17-29-55Z` | Local S3-compatible object storage (replaces Cloudinary) | `unless-stopped` |
| `minio-init` | `bitnamilegacy/minio-client:2025.7.21-debian-12-r3` | One-shot job: creates and secures the `photo-gallery` bucket, then exits | `"no"` |
| `mailpit` | `axllent/mailpit:v1.21.7` | Local SMTP sink + web UI for captured email (replaces external email providers) | `unless-stopped` |
| `nginx` | `nginx:1.27.4-alpine` | Local infrastructure gateway / future API Gateway reverse proxy | `unless-stopped` |

Every long-running service has a container healthcheck. `minio-init` is a short-lived job that
exits with status 0 once the bucket exists; `docker compose ps` shows it as `Exited (0)`.

### Why MinIO uses pinned community images

MinIO discontinued its community distribution and removed the official `minio/minio` and `minio/mc`
repositories from Docker Hub (and anonymous pulls from `quay.io/minio`) in 2026, so those image
names can no longer be pulled. This project still uses **MinIO** as required, pinned to the last
community release source:

- `alpine/minio:RELEASE.2025-10-15T17-29-55Z` — community build of MinIO server from the
  official MinIO source at the final `RELEASE.2025-10-15T17-29-55Z` tag. It runs as the non-root
  `minio` user; so the persistent volume is mounted at `/home/minio` and MinIO serves data from
  `/home/minio/data` (its image's declared `/data` directory is root-owned).
- `bitnamilegacy/minio-client:2025.7.21-debian-12-r3` — pinned `mc` client used only by the
  one-shot `minio-init` job to create the bucket, then exit.

Both images are pinned to exact tags (no `latest`) and are S3-compatible MinIO tooling. If the
official images become pullable again in your environment, they can be swapped in
`docker-compose.yml` with an equally pinned `RELEASE.*` tag; the environment variables, ports,
bucket-init commands, and behaviour remain the same (adjust the data path only if the replacement
image writes to a different directory).

## 3. Ports and host access

All ports bind to `127.0.0.1`. Defaults avoid commonly occupied host ports (5432, 6379, 80); change
any of them in `.env` if needed.

| Component | Protocol / purpose | Host URL or address | Container port | Env variable |
| --- | --- | --- | --- | --- |
| PostgreSQL | SQL (admin + service roles) | `127.0.0.1:5436` | `5432` | `POSTGRES_HOST_PORT` |
| Redis | Redis protocol (authenticated) | `127.0.0.1:6380` | `6379` | `REDIS_HOST_PORT` |
| RabbitMQ | AMQP (services) | `127.0.0.1:5672` | `5672` | `RABBITMQ_AMQP_HOST_PORT` |
| RabbitMQ | Management UI + HTTP API | <http://localhost:15672> | `15672` | `RABBITMQ_MANAGEMENT_HOST_PORT` |
| MinIO | S3-compatible API | `http://localhost:9000` | `9000` | `MINIO_API_HOST_PORT` |
| MinIO | Web console | <http://localhost:9001> | `9001` | `MINIO_CONSOLE_HOST_PORT` |
| Mailpit | SMTP | `127.0.0.1:1025` | `1025` | `MAILPIT_SMTP_HOST_PORT` |
| Mailpit | Web UI | <http://localhost:8025> | `8025` | `MAILPIT_UI_HOST_PORT` |
| Nginx | HTTP gateway + `/healthz` | <http://localhost:8080/healthz> | `80` | `NGINX_HOST_PORT` |

Inside the Docker network, containers address each other by Compose service name on the internal
ports: `postgres:5432`, `redis:6379`, `rabbitmq:5672`, `minio:9000`, `mailpit:1025`, `nginx:80`.

## 4. Volumes

| Named volume | Container | Mount path | Contents |
| --- | --- | --- | --- |
| `photo-gallery-infra_postgres_data` | `postgres` | `/var/lib/postgresql/data` | All eight databases, roles, and schema data |
| `photo-gallery-infra_redis_data` | `redis` | `/data` | AOF/RDB persistence files |
| `photo-gallery-infra_rabbitmq_data` | `rabbitmq` | `/var/lib/rabbitmq` | Queues, exchanges, users, vhosts |
| `photo-gallery-infra_minio_data` | `minio` | `/home/minio` (MinIO stores objects in `/home/minio/data`) | The `photo-gallery` bucket and all objects |
| `photo-gallery-infra_mailpit_data` | `mailpit` | `/data` | Captured local messages (`mailpit.db`) |

Volumes survive `docker compose down`, `docker compose restart`, and container recreation. Only
`docker compose down -v` (or `docker volume rm`) deletes them — **that is destructive** and should
only be used when you intentionally want to wipe local data.

## 5. Network architecture

```text
                         Host machine (127.0.0.1 only)
 ┌────────────────────────────────────────────────────────────────────────┐
 │                                                                        │
 │  localhost:8080   localhost:9000/9001   localhost:5436   localhost:6380│
 │  localhost:5672/15672   localhost:1025/8025                            │
 │        │               │                      │              │         │
 └────────┼───────────────┼──────────────────────┼──────────────┼─────────┘
          ▼               ▼                      ▼              ▼
 ┌──────────────── Docker network: photo-gallery-internal ─────────────────┐
 │                                                                         │
 │   nginx:80        minio:9000        postgres:5432        redis:6379     │
 │   (gateway)       (storage)         (8 databases)        (BullMQ)       │
 │                      ▲                                                    │
 │                      │ one-shot                                          │
 │                 minio-init (creates bucket photo-gallery)                │
 │                                                                         │
 │   rabbitmq:5672 (AMQP) + 15672 (management)                             │
 │   mailpit:1025 (SMTP) + 8025 (UI)                                        │
 │                                                                         │
 │   [Future containers: api-gateway, auth-service, ..., image worker]      │
 └─────────────────────────────────────────────────────────────────────────┘
```

- All infrastructure services attach to `photo-gallery-internal`.
- Only the host-mapped ports listed above are exposed, and only on `127.0.0.1`.
- No service uses `privileged`, host networking, or the Docker socket.
- Application services will later join this same network in `docker-compose.yml` (or companion
  compose files) and reach infrastructure by service name.

## 6. Environment variables

Create your local environment file from the template and replace every placeholder with strong,
unique values:

```bash
cp .env.example .env
```

`.env` is listed in `.gitignore`; `.env.example` is tracked. Never commit `.env`.

| Group | Variables |
| --- | --- |
| PostgreSQL admin | `POSTGRES_ADMIN_USER`, `POSTGRES_ADMIN_PASSWORD`, `POSTGRES_HOST_PORT` |
| Auth DB | `AUTH_DB_NAME`, `AUTH_DB_USER`, `AUTH_DB_PASSWORD` |
| User DB | `USER_DB_NAME`, `USER_DB_USER`, `USER_DB_PASSWORD` |
| Album DB | `ALBUM_DB_NAME`, `ALBUM_DB_USER`, `ALBUM_DB_PASSWORD` |
| Media DB | `MEDIA_DB_NAME`, `MEDIA_DB_USER`, `MEDIA_DB_PASSWORD` |
| Comment DB | `COMMENT_DB_NAME`, `COMMENT_DB_USER`, `COMMENT_DB_PASSWORD` |
| Sharing DB | `SHARING_DB_NAME`, `SHARING_DB_USER`, `SHARING_DB_PASSWORD` |
| Notification DB | `NOTIFICATION_DB_NAME`, `NOTIFICATION_DB_USER`, `NOTIFICATION_DB_PASSWORD` |
| Reporting DB | `REPORTING_DB_NAME`, `REPORTING_DB_USER`, `REPORTING_DB_PASSWORD` |
| Redis | `REDIS_PASSWORD`, `REDIS_HOST_PORT` |
| RabbitMQ | `RABBITMQ_USER`, `RABBITMQ_PASSWORD`, `RABBITMQ_AMQP_HOST_PORT`, `RABBITMQ_MANAGEMENT_HOST_PORT` |
| MinIO | `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD`, `MINIO_API_HOST_PORT`, `MINIO_CONSOLE_HOST_PORT`, `MINIO_BUCKET` |
| Mailpit | `MAILPIT_SMTP_HOST_PORT`, `MAILPIT_UI_HOST_PORT` |
| Nginx | `NGINX_HOST_PORT` |

Notes:

- Every variable referenced in `docker-compose.yml` is required and uses `${VAR:?...}`. If one is
  missing, Compose stops immediately with a message naming the variable. `MINIO_BUCKET` defaults
  to `photo-gallery` if omitted.
- `POSTGRES_ADMIN_USER`, `POSTGRES_ADMIN_PASSWORD`, `POSTGRES_HOST_PORT` are used only by the
  PostgreSQL container; the admin superuser is for initialization and maintenance, **not** for
  application services.
- `MINIO_ROOT_PASSWORD` must be at least 8 characters (MinIO requirement).
- Use URL-safe passwords (letters, digits, `-`, `_`) so future connection strings need no
  percent-encoding.
- Only the variables a container needs are passed to it: PostgreSQL receives its admin and
  database-provisioning variables, Redis receives `REDIS_PASSWORD`, RabbitMQ receives its user and
  password, MinIO/minio-init receive the MinIO credentials, and so on. Mailpit and Nginx receive no
  credentials.

## 7. Database ownership strategy

One PostgreSQL server container hosts eight **logical databases**, one per data-owning service.
Each database has a dedicated login role that owns it and has privileges only on that database.

| Owning service | Database | Role | Env password variable |
| --- | --- | --- | --- |
| `auth-service` | `auth_db` | `auth_service` | `AUTH_DB_PASSWORD` |
| `user-service` | `user_db` | `user_service` | `USER_DB_PASSWORD` |
| `album-service` | `album_db` | `album_service` | `ALBUM_DB_PASSWORD` |
| `media-service` | `media_db` | `media_service` | `MEDIA_DB_PASSWORD` |
| `comment-service` | `comment_db` | `comment_service` | `COMMENT_DB_PASSWORD` |
| `sharing-service` | `sharing_db` | `sharing_service` | `SHARING_DB_PASSWORD` |
| `notification-service` | `notification_db` | `notification_service` | `NOTIFICATION_DB_PASSWORD` |
| `reporting-service` | `reporting_db` | `reporting_service` | `REPORTING_DB_PASSWORD` |

Rules enforced/expected:

- Each service uses **only** its own database credentials. Credentials are never shared between
  services, and application services must never use the `postgres` admin role.
- The initialization script creates each role with `LOGIN`, creates its database with
  `OWNER <role>`, revokes all default (`PUBLIC`) privileges on that database, and grants
  `ALL PRIVILEGES` on it to the owner only.
- The `postgres` maintenance database is also revoked from `PUBLIC`; service roles cannot connect
  to it.
- Because `PUBLIC` has no `CONNECT` privilege on other services' databases, a role such as
  `auth_service` is denied when it tries to connect to `user_db` (verified during Step 2).
- **No cross-database foreign keys.** References across service boundaries are stored by value and
  resolved via REST APIs or RabbitMQ events. Prisma schemas will live only inside each owning
  service's `prisma/` directory.
- Future service connection strings use the in-network hostname, e.g.
  `postgresql://auth_service:<AUTH_DB_PASSWORD>@postgres:5432/auth_db?schema=public`.

## 8. Database initialization process

The directory `infrastructure/postgres/init/` is mounted read-only at
`/docker-entrypoint-initdb.d` inside the `postgres` container. The official PostgreSQL image runs
everything there **exactly once**, when `/var/lib/postgresql/data` is empty (a brand-new
`photo-gallery-infra_postgres_data` volume).

The script `01-create-service-databases.sh`:

1. Reads `*_DB_NAME`, `*_DB_USER`, and `*_DB_PASSWORD` from the container environment (passed by
   Compose from `.env`).
2. For each of the eight services, creates the login role if missing, keeps its password in sync
   with `.env`, creates the database owned by that role if missing, ensures ownership, revokes
   `PUBLIC` access, and grants all database privileges to the role.
3. Revokes `PUBLIC` access on the `postgres` maintenance database.

The script is idempotent, so running it again on an initialized server is safe (it does not drop
anything).

### Applying initialization changes to an existing volume

PostgreSQL entrypoint scripts **do not re-run** once data exists. If you edit the script or `.env`
database credentials after the volume has been initialized:

```bash
# Re-apply roles/databases/grants using the currently running container's environment:
docker compose exec -T postgres sh /docker-entrypoint-initdb.d/01-create-service-databases.sh
```

If you add a new `*_DB_*` variable group to `.env`, also add it to the `postgres` service
environment in `docker-compose.yml`, then recreate the container
(`docker compose up -d --force-recreate postgres`) and run the script as above. The script updates
existing role passwords, creates missing databases/roles, and fixes ownership — without deleting
existing data.

Only if you truly want a clean database from scratch (all local data lost) would you remove the
volume, e.g. `docker compose down -v`. **Avoid this unless you intend to destroy local data.**

Schema migrations for individual services are **not** part of this infrastructure step; they will
be added inside each service's `prisma/` directory later.

## 9. MinIO bucket initialization

- `minio` runs MinIO server as its non-root `minio` user, with the S3 API on `9000` and the
  console on `9001`. Because that image's declared `/data` directory is root-owned, the persistent
  volume is mounted at `/home/minio` (writable by the user) and MinIO is started with
  `server /home/minio/data --console-address :9001`.
- Credentials come from `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD` in `.env`.
- `minio-init` (the pinned `mc` client image) waits for `minio` to become healthy, then runs:

  ```sh
  mc alias set local http://minio:9000 "$MINIO_ROOT_USER" "$MINIO_ROOT_PASSWORD"
  mc mb --ignore-existing "local/$MINIO_BUCKET"
  mc anonymous set none "local/$MINIO_BUCKET"
  ```

  This is idempotent and creates the private `photo-gallery` bucket (override with
  `MINIO_BUCKET`). Re-running `docker compose run --rm minio-init` re-applies it safely.
- Data is stored in the `photo-gallery-infra_minio_data` volume (mounted at `/home/minio`), so
  objects and the bucket survive restarts.
- No Cloudinary or external object storage is used anywhere.

### How the Media Service will connect later

When `media-service` (and the image-processing worker) is implemented, it will connect from inside
the Docker network:

- **Endpoint:** `http://minio:9000` (from the host: `http://localhost:9000`)
- **Region:** `us-east-1` (MinIO default)
- **Bucket:** `photo-gallery`
- **Addressing style:** path-style (`forcePathStyle: true` for `@aws-sdk/client-s3`)
- **Credentials:** local MinIO access key/secret from environment variables (do not hardcode).
  Initially the local MinIO root credentials from `.env` can be used; a dedicated MinIO user/
  access key for the media service can be provisioned in a later step when that service is built.
- Object keys, not binary blobs, are stored in `media_db`; originals and Sharp-generated variants
  live in MinIO.
- The bucket is private (`mc anonymous set none`); public access will only ever be granted through
  `sharing-service` logic, never by making the whole bucket public.

## 10. Redis

- Password authentication is required (`REDIS_PASSWORD`), passed to `redis-server` via
  `--requirepass` at container start; it is not stored in `redis.conf`.
- `infrastructure/redis/redis.conf` sets `appendonly yes` (AOF persistence in the
  `photo-gallery-infra_redis_data` volume), `dir /data`, and `maxmemory-policy noeviction`, which
  BullMQ requires so queued jobs are never evicted.
- Bound to `127.0.0.1:6380` on the host only; inside the network use `redis:6379`.
- The image-processing worker will later use BullMQ against this Redis instance.

## 11. RabbitMQ

- Image: `rabbitmq:4.0.5-management-alpine` (official management image).
- **AMQP port:** `5672` (host `127.0.0.1:5672`, internal `rabbitmq:5672`).
- **Management UI/API port:** `15672` (host <http://localhost:15672>).
- Credentials: `RABBITMQ_USER` / `RABBITMQ_PASSWORD` (separate from PostgreSQL and all other
  credentials). The official entrypoint creates this user with administrator tags on vhost `/`
  and deletes the default `guest` user, so the application never runs with default credentials.
- Persistent storage in `photo-gallery-infra_rabbitmq_data`. The container hostname is fixed to
  `rabbitmq` so the RabbitMQ node name stays stable across restarts/volume reuse.
- `infrastructure/rabbitmq/rabbitmq.conf` configures the AMQP and management listeners.
- Future asynchronous domain events (notifications, reporting, image-processing triggers) will be
  published/consumed over this broker.

## 12. Mailpit

- Local SMTP server on `1025` and web UI on <http://localhost:8025>.
- Inside the Docker network: SMTP `mailpit:1025`.
- `MP_SMTP_AUTH_ACCEPT_ANY=1` and `MP_SMTP_AUTH_ALLOW_INSECURE=1` are set for frictionless local
  development: services can send plain SMTP to `mailpit:1025` with or without a username/password.
  This is local-only and not intended for any non-local environment.
- Messages persist in `photo-gallery-infra_mailpit_data` (`MP_DATABASE=/data/mailpit.db`).
- `auth-service` (verification/reset emails in later steps) and `notification-service` will send
  mail here; no external email provider is required.

## 13. Nginx

- Config: `infrastructure/nginx/conf.d/default.conf`, mounted read-only into the container.
- Host port `${NGINX_HOST_PORT}` (default `8080`) → container port `80`, bound to `127.0.0.1`.
- **Working now:** `GET /healthz` returns `200` with
  `{"status":"ok","component":"nginx","role":"infrastructure-gateway"}`. The container healthcheck
  polls this endpoint.
- **Not active yet:** no API routes, authentication, or upstreams are configured. Commented
  placeholder upstream blocks exist in `default.conf` for the future API Gateway and services.
  Other paths return `503` with a JSON error explaining that application services are not
  configured yet. Nginx starts successfully without any application service running.
- Later steps will add the real API Gateway upstream and route `/api/v1/...` through it.

## 14. Operating the infrastructure

All commands are run from the repository root.

### Create `.env`

```bash
cp .env.example .env
# edit .env and replace every replace_with_* placeholder with unique strong passwords
```

### Start

```bash
docker compose up -d
```

This pulls (if needed) and starts `postgres`, `redis`, `rabbitmq`, `minio`, `mailpit`, and `nginx`,
and runs `minio-init` to create the bucket. Nothing else is started in this step.

### Check status and health

```bash
docker compose ps
```

Long-running containers should show `(healthy)`. `minio-init` should show `Exited (0)`.

### View logs

```bash
docker compose logs -f            # all services
docker compose logs -f postgres   # a single service
```

### Stop without deleting data

```bash
docker compose stop               # stop containers; keep containers, network, volumes
# or
docker compose down               # remove containers + network; named volumes are preserved
```

Named volumes are **not** deleted by `down` or `stop`, so databases, Redis data, RabbitMQ state,
MinIO objects, and captured mail survive. Do not add `-v` unless you intend to erase all local data.

### Restart

```bash
docker compose start              # after `stop`
# or
docker compose restart            # restart running containers
# or after `down`:
docker compose up -d
```

### Validate configuration before starting

```bash
docker compose config --quiet     # exit 0 = valid, resolves .env variables
```

## 15. Verification commands (host)

```bash
# Nginx health endpoint
curl -fsS http://localhost:8080/healthz

# PostgreSQL: list the eight logical databases
docker compose exec -T postgres psql -U "$POSTGRES_ADMIN_USER" -d postgres \
  -c "SELECT datname, pg_get_userbyid(datdba) AS owner FROM pg_database WHERE datname LIKE '%_db' ORDER BY datname;"

# RabbitMQ users (guest should not be listed)
docker compose exec -T rabbitmq rabbitmqctl list_users

# RabbitMQ management API (creds from .env)
curl -fsS -u "$RABBITMQ_USER:$RABBITMQ_PASSWORD" http://localhost:15672/api/overview

# MinIO live endpoint
curl -fsS -o /dev/null -w '%{http_code}\n' http://localhost:9000/minio/health/live

# Mailpit UI health
curl -fsS -o /dev/null -w '%{http_code}\n' http://localhost:8025/livez
```

(The shell above assumes `.env` has been exported into the current shell, e.g.
`set -a && . ./.env && set +a`.)

## 16. Troubleshooting

| Symptom | Likely cause | Resolution |
| --- | --- | --- |
| `variable is not set in .env` / compose exits immediately | `.env` missing or a variable was removed | `cp .env.example .env` and fill every value; run `docker compose config --quiet` to check |
| `Bind for 127.0.0.1:XXXX failed: port is already allocated` | Another local service/container uses the host port | Change the matching `*_HOST_PORT` in `.env` (e.g. `POSTGRES_HOST_PORT`, `REDIS_HOST_PORT`, `NGINX_HOST_PORT`) and re-run `docker compose up -d` |
| `postgres` restarts with `password authentication failed` after changing `.env` | The volume already exists with the old password; env changes do not alter existing roles automatically | Update the role password manually (e.g. via the init script re-run or `ALTER ROLE`), or wipe the volume if losing local data is acceptable |
| New/edited database not present after editing init script | Init scripts only run on first initialization of an empty data directory | Run `docker compose exec -T postgres sh /docker-entrypoint-initdb.d/01-create-service-databases.sh`, then verify with `\l`; see §8 |
| Service role gets `permission denied for database` | Expected when accessing another service's DB (isolation), or grant issue for its own DB | Confirm the role matches the DB in §7; re-run the init script to re-apply grants; never share credentials |
| `FATAL: no pg_hba.conf entry` or refused connection from host | Using wrong host port or trying container hostname from host | From host use `127.0.0.1:5436` (or your `POSTGRES_HOST_PORT`); from another container use `postgres:5432` |
| Redis `NOAUTH` / `WRONGPASS` | Missing or wrong `REDIS_PASSWORD` | Use the password from `.env`; inside the network connect to `redis:6379`; verify with `docker compose exec redis redis-cli --no-auth-warning -a "$REDIS_PASSWORD" ping` |
| BullMQ warns about `maxmemory-policy` | Redis config not applied | Ensure `infrastructure/redis/redis.conf` is mounted and `maxmemory-policy noeviction` is present; restart Redis |
| RabbitMQ management UI returns 401 | Wrong credentials or `guest` user expected | Use `RABBITMQ_USER` / `RABBITMQ_PASSWORD`; `guest` is intentionally removed |
| RabbitMQ health stays `starting` | Broker startup takes up to ~30–60s | Wait for `start_period`/retries; check `docker compose logs rabbitmq` |
| RabbitMQ loses users/queues after recreation | `hostname` changed, altering the node name | Keep `hostname: rabbitmq` fixed (already set) |
| MinIO container exits immediately | `MINIO_ROOT_PASSWORD` shorter than 8 chars or missing secret | Set a password of at least 8 characters in `.env`; check `docker compose logs minio` |
| `photo-gallery` bucket missing | `minio-init` not run or failed | Check `docker compose logs minio-init`; re-run `docker compose run --rm minio-init` |
| MinIO console/API not reachable from host | Wrong host port or still starting | Use `http://localhost:9000` (API) and `http://localhost:9001` (console); check `docker compose ps` |
| Cannot log in to MinIO console | Wrong credentials | Use `MINIO_ROOT_USER` and `MINIO_ROOT_PASSWORD` from `.env` |
| Mailpit UI empty / mail not received | Sending to external SMTP instead of Mailpit | Point services at host `mailpit`, port `1025` (plain SMTP, no TLS required) |
| Nginx `503` on `/` or other paths | Expected: application routes are not implemented yet | Only `/healthz` is functional in Step 2; this is not an error |
| Nginx config error | Invalid edit to `default.conf` | Test with `docker compose exec nginx nginx -t`, then `docker compose restart nginx` |
| Old unrelated containers/volumes named `photo-gallery-system_*` appear in `docker ps -a` | A pre-existing Compose project from earlier work on this machine | This stack is named `photo-gallery-infra` so it does not touch them. Do not remove unrelated containers/volumes unless they are yours |
| Stale config after editing `docker-compose.yml` | Running containers keep old config | `docker compose up -d` recreates changed services |
| Compose uses the wrong environment file | An unexpected `.env` in the directory | Run from the repository root; optionally pass `--env-file .env` explicitly |

For destructive experiments, never delete volumes just to make a check pass; investigate the cause
first.
