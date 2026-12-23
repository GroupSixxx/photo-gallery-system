# Photo Gallery System

A self-hosted photo gallery built as a set of small, independently deployable microservices. Users
can register, create albums, upload photos, comment on them, and share albums or individual photos
with other users or via expiring public links. Images are stored in local object storage and
processed in the background into thumbnails and display variants.

The system is designed to run **entirely on a local machine with Docker Compose**. There is no
production deployment target and no dependency on hosted databases or backend platforms.

---

## Architecture

The application follows a microservices architecture:

- Each service has one clearly defined responsibility and its own codebase directory.
- Each service owns its own **logical PostgreSQL database**. A service never reads or writes
  another service's database.
- There are **no cross-service database foreign keys**; references between services are stored as
  IDs and resolved through APIs or events.
- Synchronous communication happens over **REST**; asynchronous side effects travel as events over
  **RabbitMQ**.
- The React frontend talks only to the **API Gateway**, never directly to an individual service.
- Background work (image processing, notifications, cleanup) runs in **BullMQ** workers backed by
  **Redis**.

```text
Browser (React SPA)
        │  HTTPS/JSON
        ▼
   API Gateway ── REST ──► auth / user / album / media / comment / sharing services
        │                                   │
        │                                   ├── each service ──► its own PostgreSQL database
        │                                   └── events ──────► RabbitMQ ──► notification, reporting
        ▼
   MinIO (object storage)  ◄── image-processing-worker (BullMQ + Redis + Sharp)
```

## Technology stack

| Layer | Technologies |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS |
| Backend | Node.js, Express.js, TypeScript, Prisma ORM |
| Data | PostgreSQL (one logical database per service), Redis |
| Messaging | RabbitMQ (asynchronous domain events) |
| Object storage | MinIO (S3-compatible, local) |
| Background jobs | BullMQ with Redis, Sharp for image processing |
| Email (local) | Mailpit (SMTP capture) |
| Edge / routing | Nginx, API Gateway |
| Auth | JWT, bcrypt |
| Runtime | Docker, Docker Compose |

## Planned microservices

| Service | Responsibility | Data ownership |
| --- | --- | --- |
| `api-gateway` | Single public entry point for the SPA: request routing, JWT verification, rate limiting, request-ID propagation, response normalization. | None (stateless) |
| `auth-service` | Registration, login, password hashing, JWT issuance and refresh, session/credential lifecycle. | Credentials, sessions, refresh tokens |
| `user-service` | User profiles, display names, avatars, account preferences. | Profiles and user settings |
| `album-service` | Albums, album metadata, ordering of items within an album, album-level access rules. | Albums and album membership |
| `media-service` | Photo upload intake, media metadata, object keys in MinIO, variant records, processing job requests. | Media items and processing status |
| `comment-service` | Comments and replies on photos and albums, moderation state. | Comments |
| `sharing-service` | Share links, public/private grants, expiring access tokens, access audit for shared content. | Share links and grants |
| `notification-service` | Consumes events and delivers email (via Mailpit locally) and in-app notifications. | Notifications and delivery state |
| `reporting-service` | Read-only aggregates and activity reports built from events (storage usage, uploads, engagement). | Reporting projections |

### Planned workers

| Worker | Responsibility |
| --- | --- |
| `image-processing-worker` | BullMQ consumer that generates thumbnails and display variants with Sharp, stores derivatives in MinIO, updates media state through the owning service, and emits completion events. |

## Planned infrastructure components

| Component | Purpose |
| --- | --- |
| PostgreSQL | One logical database per data-owning service, running in local containers. |
| Redis | BullMQ queues, job state, and short-lived caching. |
| RabbitMQ | Event bus for asynchronous communication between services. |
| MinIO | Local S3-compatible object storage for original images and generated variants. |
| Mailpit | Local SMTP sink and web UI for inspecting outgoing email. |
| Nginx | Reverse proxy in front of the frontend and API Gateway, serving the SPA and API on one origin. |
| Docker Compose | Orchestrates every service, database, and dependency on the developer machine. |

## Local stack (Docker Compose)

The stack is defined in `docker-compose.yml` (Compose project `photo-gallery-infra`) and runs
entirely on the local machine. It contains the supporting infrastructure plus the implemented
**Authentication Service** (`services/auth-service`). No other application microservice, worker,
frontend, or Nginx API routing is implemented yet. See
[`docs/DOCKER_INFRASTRUCTURE.md`](docs/DOCKER_INFRASTRUCTURE.md) for the infrastructure reference,
initialization details, and troubleshooting, and
[`services/auth-service/README.md`](services/auth-service/README.md) for the authentication API.

### Quick start

```bash
cp .env.example .env          # then replace every placeholder (including JWT_SECRET) with local values
docker compose up -d          # start infra + auth-service-migrate (exits after migrations) + auth-service
docker compose ps             # check health (long-running services should be "healthy")
docker compose logs -f        # follow logs; or: docker compose logs -f auth-service
```

No real `.env` is stored in Git: `.env` is ignored and `.env.example` is the shared template kept
in the repository. `docker compose` reads `.env` from the repository root automatically.

### Local endpoints (defaults)

Every host port binds to `127.0.0.1` only. Defaults avoid host ports that are commonly already in
use (5432, 6379, 80); change any `*_HOST_PORT` in `.env` if needed.

| Component | Host access (127.0.0.1) | Credentials from `.env` |
| --- | --- | --- |
| Nginx gateway health | <http://localhost:8080/healthz> | none |
| PostgreSQL | `127.0.0.1:5436` | `POSTGRES_ADMIN_USER` / `POSTGRES_ADMIN_PASSWORD` (admin); per-service `*_DB_USER` / `*_DB_PASSWORD` |
| Redis | `127.0.0.1:6380` | `REDIS_PASSWORD` |
| RabbitMQ AMQP | `127.0.0.1:5672` | `RABBITMQ_USER` / `RABBITMQ_PASSWORD` |
| RabbitMQ management UI | <http://localhost:15672> | `RABBITMQ_USER` / `RABBITMQ_PASSWORD` |
| MinIO S3 API | `http://localhost:9000` | `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` |
| MinIO console | <http://localhost:9001> | `MINIO_ROOT_USER` / `MINIO_ROOT_PASSWORD` |
| Mailpit SMTP | `127.0.0.1:1025` | none (plain SMTP; accepts any auth) |
| Mailpit web UI | <http://localhost:8025> | none |
| Auth Service API | <http://127.0.0.1:4001> (`AUTH_SERVICE_HOST_PORT`) | none for `/health` and public auth endpoints; Bearer JWT for protected endpoints |

Inside the Docker network `photo-gallery-internal`, containers reach each other by service name on
the internal ports: `postgres:5432`, `redis:6379`, `rabbitmq:5672`, `minio:9000`,
`mailpit:1025`, `nginx:80`.

### What is running

- **PostgreSQL 17** — one server with eight logical databases (`auth_db`, `user_db`, `album_db`,
  `media_db`, `comment_db`, `sharing_db`, `notification_db`, `reporting_db`), each owned by its own
  role (`auth_service`, `user_service`, ...). Roles cannot connect to other services' databases and
  no cross-database foreign keys exist. Data is persisted in a named volume.
- **Redis 7** — password-protected, AOF persistence, `maxmemory-policy noeviction` for BullMQ.
- **RabbitMQ 4 (with management UI)** — application user from `.env`; the default `guest` user is
  removed. Persistent queue/user data.
- **MinIO** — S3-compatible object storage (replaces Cloudinary), with a one-shot `minio-init`
  container that creates the private `photo-gallery` bucket.
- **Mailpit** — local SMTP capture + web UI for auth/notification emails.
- **Nginx** — infrastructure gateway with only a `GET /healthz` endpoint. Application routes and
  upstreams are documented placeholders and are not active yet; other paths return a `503` JSON
  explaining that services are not configured.
- **Authentication Service** — Express 5 + strict TypeScript + Prisma 6 service owning only
  `auth_db`. Provides registration, email verification, login, JWT access tokens, rotating opaque
  refresh tokens with reuse detection, logout / logout-all, forgot/reset password, `/me`, and
  liveness/readiness health checks. Uses Redis for per-IP rate limiting, Mailpit for verification
  and reset emails, and a transactional outbox (`auth_outbox_events`) with a background
  confirm-channel dispatcher for reliable at-least-once RabbitMQ delivery of domain events
  (`auth.user.registered`, `auth.user.email_verified`, `auth.user.password_reset`), including
  retries, failure quarantine, and bounded cleanup of old published rows. A one-shot
  `auth-service-migrate` container applies Prisma migrations before the service starts. See
  [`services/auth-service/README.md`](services/auth-service/README.md).

### Database initialization behavior

- Scripts in `infrastructure/postgres/init/` run **once**, only when the empty
  `photo-gallery-infra_postgres_data` volume is first initialized.
- `01-create-service-databases.sh` creates the eight databases and roles from the `*_DB_*`
  variables in `.env`, assigns ownership, revokes `PUBLIC` access, and locks down the `postgres`
  maintenance database.
- Changing the script or `.env` later does **not** automatically re-run it. Re-apply safely
  without deleting data using:

  ```bash
  docker compose exec -T postgres sh /docker-entrypoint-initdb.d/01-create-service-databases.sh
  ```

- Use the admin role only for initialization/maintenance. Each application service must connect
  with its own role and database only.

### MinIO bucket initialization

- `minio-init` waits for MinIO to be healthy, then creates the `photo-gallery` bucket
  (`--ignore-existing`) and sets its anonymous policy to `none` (private). Re-running
  `docker compose run --rm minio-init` is safe.
- Later, the Media Service will connect over the internal network to `http://minio:9000` using
  the MinIO credentials from environment variables, bucket `photo-gallery`, region `us-east-1`,
  and path-style addressing. Originals and Sharp-generated variants live in MinIO; only object
  keys and metadata live in `media_db`.

### Stop, start, restart, and data persistence

```bash
docker compose stop           # stop containers; keeps containers, network, volumes
docker compose down           # remove containers + network; named volumes are PRESERVED
docker compose start          # start stopped containers again
docker compose restart        # restart running containers
docker compose up -d          # recreate/start after `down` or config changes
```

Named volumes (`postgres_data`, `redis_data`, `rabbitmq_data`, `minio_data`, `mailpit_data`)
survive restarts and `docker compose down`. Do **not** use `docker compose down -v` unless you
intentionally want to erase all local data.

### Troubleshooting essentials

- **Missing variable:** Compose stops and names the variable — create/fix `.env` from
  `.env.example` and check with `docker compose config --quiet`.
- **Port already allocated:** change the matching `*_HOST_PORT` in `.env`.
- **Init changes not applied:** init scripts only run on a fresh volume — re-run the init script
  manually as shown above.
- **Unhealthy container:** inspect with `docker compose ps` and `docker compose logs <service>`.
- **Nginx reports 503:** check `docker compose ps nginx client api-gateway`; `/` is served by the
  `client` SPA container and `/api/*` by `api-gateway`. A 503 means one of those upstreams is
  unhealthy.

### Frontend (React SPA)

The frontend lives in `client/` and is served through the same Nginx edge at
`http://localhost:8080` (`NGINX_HOST_PORT`). It only calls the API Gateway under `/api/v1/*`;
`/internal/*` remains blocked at the edge.

```bash
# Local frontend development (Vite dev server on http://localhost:5173, /api proxied to Nginx)
cd client
npm install
npm run dev

# Verification gates
npm run typecheck
npm run lint
npm test
npm run build

# Full-stack with Docker (builds the SPA into the internal `client` container)
docker compose build client
docker compose up -d client nginx
```

Enable the API Gateway route flags in your local `.env` (`ENABLE_USER_ROUTE`,
`ENABLE_ALBUM_ROUTE`, `ENABLE_MEDIA_ROUTE`, `ENABLE_COMMENT_ROUTE`, `ENABLE_SHARING_ROUTE`,
`ENABLE_NOTIFICATION_ROUTE`, `ENABLE_REPORTING_ROUTE`) and recreate `api-gateway` to exercise
the matching features. Frontend ownership and branch rules are in
[`docs/FRONTEND_OWNERSHIP.md`](docs/FRONTEND_OWNERSHIP.md).

Full troubleshooting table: [`docs/DOCKER_INFRASTRUCTURE.md`](docs/DOCKER_INFRASTRUCTURE.md#16-troubleshooting).

## Repository layout

```text
photo-gallery-system/
├── client/                       # React + TypeScript + Vite + Tailwind single-page app
├── services/                     # One directory per backend microservice
│   ├── api-gateway/
│   ├── auth-service/
│   ├── user-service/
│   ├── album-service/
│   ├── media-service/
│   ├── comment-service/
│   ├── sharing-service/
│   ├── notification-service/
│   └── reporting-service/
├── workers/
│   └── image-processing-worker/  # BullMQ + Sharp background processor
├── infrastructure/               # Local configuration for supporting components
│   ├── postgres/                 # init/01-create-service-databases.sh (databases + roles)
│   ├── redis/                    # redis.conf (AOF, noeviction for BullMQ)
│   ├── nginx/                    # conf.d/default.conf (infrastructure health only)
│   ├── rabbitmq/                 # rabbitmq.conf
│   └── minio/                    # Reserved for MinIO-specific config if needed
├── docs/                         # Architecture and engineering documentation
│   ├── DEVELOPMENT_STANDARDS.md
│   ├── DOCKER_INFRASTRUCTURE.md
│   └── FRONTEND_OWNERSHIP.md
├── docker-compose.yml            # Local infrastructure stack (project: photo-gallery-infra)
├── .env.example                  # Environment template; copy to .env (ignored)
├── .gitignore
└── README.md
```

| Directory | Purpose |
| --- | --- |
| `client/` | The React single-page application. It only calls the API Gateway. |
| `services/` | Backend microservices. Each owns its code, Prisma schema, Dockerfile, and database. |
| `workers/` | Long-running background processors that are not request-driven. |
| `infrastructure/` | Initialization scripts and configuration mounted into local containers (database bootstrap, Nginx config, RabbitMQ definitions, MinIO setup). |
| `docs/` | Development standards and design documentation. |

`services/auth-service/` is implemented (see its [README](services/auth-service/README.md)); the
other service directories, workers, and `client/` remain placeholders at this stage and will be
scaffolded in later steps following
[`docs/DEVELOPMENT_STANDARDS.md`](docs/DEVELOPMENT_STANDARDS.md).

## Data and storage decisions

- **PostgreSQL replaces Supabase.** The original design assumed Supabase for the database and
  authentication. The system now uses local PostgreSQL containers, one logical database per
  service, with Prisma as the only access layer. No Supabase dependency, SDK, or hosted instance
  is used.
- **MinIO replaces Cloudinary.** Image upload, storage, and delivery use a local S3-compatible
  MinIO instance instead of Cloudinary. Sharp generates derivatives; MinIO stores originals and
  variants.
- **Local-only by design.** PostgreSQL, Redis, RabbitMQ, MinIO, and Mailpit all run as containers
  on the developer machine. There is no hosted database, no third-party backend platform, and no
  production deployment planned.

## Current status

**Phase 4, Step 1 — project structure and development environment setup.** Complete.

**Phase 4, Step 2 — local Docker infrastructure setup.** Complete:

- `docker-compose.yml` for PostgreSQL, Redis, RabbitMQ, MinIO (+ bucket init), Mailpit, and Nginx
  on the dedicated `photo-gallery-internal` network with named persistent volumes and health
  checks.
- `.env.example` with all infrastructure credentials and host ports as configurable values.
- Database bootstrap script creating eight isolated service databases/roles.
- Nginx infrastructure health endpoint (`GET /healthz`).
- Documentation in `README.md` and `docs/DOCKER_INFRASTRUCTURE.md`.

**Authentication Service — Complete:**

- `services/auth-service/` implements the full authentication lifecycle with strict TypeScript,
  layered architecture (routes → middleware → controllers → services → repositories), Prisma schema
  + migrations for `auth_db` (baseline tables plus the `auth_outbox_events` transactional outbox),
  Redis rate limiting, Mailpit email templates, and reliable RabbitMQ domain-event delivery via a
  background outbox dispatcher (confirm channel, retries with backoff, permanent-failure quarantine,
  bounded retention cleanup, graceful shutdown).
- Dockerfile (multi-stage, pinned Node 24.24.0, unprivileged runtime) integrated into
  `docker-compose.yml` as `auth-service-migrate` and `auth-service`, published on
  `127.0.0.1:4001` only; no Nginx routing yet.
- Unit and integration tests against isolated `auth_db_test` and real local PostgreSQL, Redis,
  Mailpit, and RabbitMQ.
- Full API reference, security design, schema, and known limitations in
  [`services/auth-service/README.md`](services/auth-service/README.md).

Not yet implemented:

- Other microservices (`api-gateway`, `user-service`, `album-service`, `media-service`,
  `comment-service`, `sharing-service`, `notification-service`, `reporting-service`), workers, and
  the React frontend are still placeholders and are not part of `docker-compose.yml`.
- Nginx has **no** API routes, authentication, or upstream services configured yet — only the
  infrastructure health endpoint works; the auth service is reachable directly on localhost.
- RabbitMQ consumers/queues for auth events and MinIO service-specific credentials/policies beyond
  the private `photo-gallery` bucket are not configured yet.
- Authentication Service limitations (documented in its README): event delivery is at-least-once,
  not exactly-once (retries reuse the same `eventId`, so consumers must deduplicate by `eventId`);
  terminal `FAILED` outbox rows require manual inspection/replay; stateless access tokens remain
  valid until TTL expiry after logout; only the immediately previous refresh token is tracked for
  reuse detection; rate limiting is per-IP only.

## Documentation

- [`client/README.md`](client/README.md) — frontend structure, scripts, shared API/auth/UI
  contracts, forms/loading/error patterns, testing, and environment variables.
- [`services/auth-service/README.md`](services/auth-service/README.md) — Authentication Service
  endpoints, examples, validation, security, schema/migrations, email, Redis, RabbitMQ events,
  Docker, tests, and limitations.
- [`docs/DEVELOPMENT_STANDARDS.md`](docs/DEVELOPMENT_STANDARDS.md) — naming conventions, service
  structure, and development rules.
- [`docs/DOCKER_INFRASTRUCTURE.md`](docs/DOCKER_INFRASTRUCTURE.md) — infrastructure services,
  ports, volumes, network, database/MinIO initialization, operations, and troubleshooting.

## Scope and non-goals

- Runs locally via Docker Compose; no cloud deployment pipeline is in scope.
- No Supabase, no Cloudinary, and no hosted database or backend platform dependencies.
- No business logic, API surface, or schema is committed before the step that implements it.
