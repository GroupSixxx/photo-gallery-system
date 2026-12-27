# Photo Gallery System — Project Progress Tracker

> **Single source of truth for project completion.** Every task marked `[x]` must be backed by
> verification in the repository (code, configuration, documentation, running services, or test
> output). Unfinished work stays `[ ]`. Update this file in the same pull/merge cycle as the work it
> describes, recording the branch, commit, and verification performed.

**Last verified:** 2026-12-27 (P11 gap closure, admin console, dark mode, contracts, CI, live verification)
**Repository snapshot verified at:** branch `feature/p11-completion` (based on `3dc1895`) — all 17
Docker Compose containers running healthy (16 with healthchecks healthy + `image-processing-worker`
running); OpenAPI 3.1, AsyncAPI 3.0, and GitHub Actions CI validated.
**Legend:** `[x]` verified complete · `[ ]` not complete / not verified.

> Backend service rows below were last fully audited on 2026-12-21; on 2026-12-24 they were
> re-verified together through the live Compose stack and browser/API integration flows. Detailed
> per-service historical notes remain in each service README.

---

## Project Overview

The Photo Gallery System is a self-hosted photo gallery built as a set of small, independently
deployable microservices. Users can register and verify accounts, maintain profiles, create albums,
upload photos, comment on photos/albums, and share albums or individual photos with other users or
via expiring public links. Images are stored in local object storage (MinIO) and processed in the
background with Sharp into thumbnails/display variants.

The entire system runs **locally with Docker Compose**. There is no production/cloud deployment
target and no dependency on Supabase, Cloudinary, hosted databases, hosted object storage, hosted
messaging, or external email providers.

### Intended architecture and technology stack

| Layer | Technology | Current repository evidence |
| --- | --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS | Implemented in `client/`: React 19 + TypeScript + Vite 8 + Tailwind CSS 4 SPA served through Nginx at `:8080`; `npm run verify` passes (15 test files / 37 tests) and Playwright E2E passes |
| Backend | Node.js, Express.js, TypeScript | All eight services + API Gateway implemented (Express 5, TypeScript 5.9, Node ≥20.19) |
| Databases | PostgreSQL, Prisma ORM | PostgreSQL 17.4 container with 8 databases/roles; Prisma 6 schemas/migrations per service |
| Authentication | JWT, bcrypt | HS256 JWT access tokens + `bcryptjs`; gateway/service JWT validation |
| Object Storage | MinIO | MinIO container + private `photo-gallery` bucket; media service and worker store/read originals and variants |
| Image Processing | Sharp | `workers/image-processing-worker` generates WebP display/thumbnail variants; verified uploads reach `READY` |
| Messaging | RabbitMQ | RabbitMQ 4.0.5 container running; services publish domain events and consumers project/notify |
| Background Jobs | Redis, BullMQ | Redis 7.4.2 configured for BullMQ (`noeviction`, AOF); worker consumes processing jobs |
| API Gateway | Nginx + Node `api-gateway` | Nginx `8080` serves SPA and proxies `/api/*` to `api-gateway:4000`; `/internal/*` returns 404; route flags enable implemented services locally |
| Email Testing | Mailpit | Mailpit container running; auth and notification services send email to it |
| Infrastructure | Docker, Docker Compose | `docker-compose.yml` runs full stack: infrastructure, all services/migrators, worker, gateway, client, Nginx |
| Local-only constraint | No hosted services | Verified: no Supabase/Cloudinary/hosted endpoints in repo; all infrastructure is local containers |

### Microservices and data ownership

| # | Component | Directory | Owned PostgreSQL database / role | Assigned owner | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | API Gateway | `services/api-gateway/` | None (stateless; Nginx + Node gateway) | Meaza (Workstream B) | Implemented and merged; live through Nginx (`/api/v1/*` proxied to gateway) |
| 2 | Authentication Service | `services/auth-service/` | `auth_db` / `auth_service` | Mahlet (Workstream A) | Complete (verified); reliability improvements complete |
| 3 | User/Profile Service | `services/user-service/` | `user_db` / `user_service` | Mahlet (Workstream A) | Implemented and merged; live verified via frontend profile/settings |
| 4 | Album Service | `services/album-service/` | `album_db` / `album_service` | Mahlet (Workstream A) | Implemented and merged; live verified via browser album flow |
| 5 | Media Service | `services/media-service/` | `media_db` / `media_service` | Meaza (Workstream B) | Implemented and merged; live upload/processing/public-share verified |
| 6 | Image Processing Worker | `workers/image-processing-worker/` | None (uses Redis/BullMQ + MinIO; no own database) | Meaza (Workstream B) | Implemented and merged; live processing to READY verified |
| 7 | Comment Service | `services/comment-service/` | `comment_db` / `comment_service` | Mahlet (Workstream A) | Implemented and merged; live browser comment flows verified |
| 8 | Sharing Service | `services/sharing-service/` | `sharing_db` / `sharing_service` | Mahlet (Workstream A) | Implemented and merged; live share create/resolve/public media verified |
| 9 | Notification Service | `services/notification-service/` | `notification_db` / `notification_service` | Meaza (Workstream B) | Implemented and merged; notifications page/inbox live verified |
| 10 | Reporting Service | `services/reporting-service/` | `reporting_db` / `reporting_service` | Meaza (Workstream B) | Implemented and merged; live reports dashboard verified |

**Architecture rules (apply to every component):**

- Each data-owning service owns exactly one logical database and uses only its dedicated role.
- **No cross-service database access** and **no cross-service foreign keys**; references across
  boundaries are stored as IDs and resolved via REST or RabbitMQ events.
- **REST** is used for synchronous communication; the browser reaches the backend only through the
  API Gateway/Nginx.
- **RabbitMQ** carries asynchronous domain events; consumers must be idempotent and tolerate
  redelivery.
- **Redis/BullMQ** carries background jobs where appropriate (image processing, scheduled cleanup,
  etc.).
- **MinIO** stores image binaries; PostgreSQL stores metadata and MinIO object keys only.
- Services follow the layered layout and rules in [`docs/DEVELOPMENT_STANDARDS.md`](docs/DEVELOPMENT_STANDARDS.md).

---

## Developers

| Developer | Workstream | Owned backend components | Owned feature branches |
| --- | --- | --- | --- |
| **Mahlet** | Workstream A | Authentication reliability (outbox/retry), User/Profile Service, Album Service, Comment Service, Sharing Service | `feature/auth-event-reliability`, `feature/user-service`, `feature/album-service`, `feature/comment-service`, `feature/sharing-service` |
| **Meaza** | Workstream B | Media Service, Image Processing Worker, Notification Service, Reporting Service, API Gateway | `feature/media-service`, `feature/image-processing-worker`, `feature/notification-service`, `feature/reporting-service`, `feature/api-gateway` |

- **Frontend implementation** is split between the two developers: Mahi owns foundation, auth,
  profile, notifications, shared files, and docs; Meaza owns albums, media, comments, sharing,
  reporting, and E2E. See [`docs/FRONTEND_OWNERSHIP.md`](docs/FRONTEND_OWNERSHIP.md).
- **Shared responsibilities:** infrastructure, root documentation, environment configuration,
  system integration, security review, final testing, final documentation. Changes to shared files
  must be coordinated (see [Git collaboration rules](#git-collaboration-rules)).

---

## Overall Progress Summary

| Component | Owner | Status |
| --- | --- | --- |
| Project Foundation | Shared | **In progress** — architecture, tech selection, repository/Git, directory structure, development standards, root README verified; formal requirements and functional/non-functional requirements documents are not present |
| Infrastructure | Shared | **Core complete (verified)** — Compose stack, network, volumes, health checks, local-only ports, PostgreSQL 8 DBs/roles/isolation, Redis, RabbitMQ, MinIO private bucket, Mailpit, Nginx `/healthz` all verified; full RabbitMQ queue topology and service-specific MinIO credentials/policies pending |
| Authentication Service | Mahlet | **Complete (verified)** — implementation, schema/migrations (including transactional outbox), REST API, security controls, Mailpit email, Redis rate limiting, reliable outbox event delivery, Docker integration, documentation, and 113/113 tests passing |
| Authentication Reliability | Mahlet | **Complete (verified)** — transactional outbox, claim/fencing, confirm-channel publisher, retry/backoff/failure quarantine, at-least-once guarantees documented, bounded cleanup, graceful shutdown, unit/PostgreSQL/RabbitMQ integration tests |
| User/Profile Service | Mahlet | **Implemented and merged** — `user_db`, Auth event consumer, profile/preferences REST API, internal notification-contact endpoint; live verified through frontend profile/settings |
| Album Service | Mahlet | **Implemented and merged** — `album_db`, album CRUD/membership/order + outbox, fail-closed Sharing client; live verified through browser album create/add-media flow |
| Comment Service | Mahlet | **Implemented and merged** — `comment_db`, CRUD/replies + outbox, `targetOwnerId`, fail-closed access check; live verified through media and album comments |
| Sharing Service | Mahlet | **Implemented and merged** — `sharing_db`, grants/public links/audit + outbox, internal access checks; live verified share creation, public resolve, and anonymous media access |
| Media Service | Meaza | **Implemented and merged** — MinIO adapter, upload/processing pipeline, outbox publisher, public-share `X-Share-Token` access, Compose wiring; 22/22 unit tests pass; live upload to READY and public media share verified. Final integration added `INTERNAL_SERVICE_TOKEN` for anonymous sharing access checks |
| Image Processing Worker | Meaza | **Implemented and merged** — RabbitMQ/BullMQ Sharp pipeline generating WebP display/thumbnail variants, MinIO worker adapter, callbacks; live uploads processed to READY with variants |
| Notification Service | Meaza | **Implemented and merged** — domain consumers, retry/DLQ, Mailpit SMTP + escaped templates, internal contact lookup; live notifications page verified |
| Reporting Service | Meaza | **Implemented and merged** — domain consumers with idempotent projections, user-scoped REST API; live reports summary/storage/activity verified |
| API Gateway | Meaza | **Implemented and merged** — stateless Node `api-gateway` behind Nginx (`8080`, D-01), trusted `X-Request-Id`, header stripping, `/internal/*` `404`, limits/timeouts/CORS, route flags; live through Nginx with all local routes enabled |
| Frontend | Mahi + Meaza | **Complete (verified)** — foundation + account UI (Mahi) and albums/media/comments/sharing/reporting UI (Meaza) merged; `npm run verify` passes (15 files / 37 tests); served via Nginx at `:8080`; Playwright E2E and full browser/API flows pass |
| System Integration | Shared | **Complete (verified against live Compose stack)** — all services, worker, gateway, client, and Nginx running healthy; cross-service contracts and gateway routes verified through API and browser flows |
| Security Review | Shared | **In progress (baseline artifacts added)** — MinIO least-privilege policies, RabbitMQ security topology, internal `/internal/v1/*` auth (`timingSafeEqual`), `/internal/` edge block, secret scan; D-22 asymmetric JWT decision pending |
| Final Testing | Shared | **In progress (frontend + live integration verified)** — client 37/37 tests, Media 22/22, Notification 13/13, Worker 11/11, Reporting 9/9, Gateway 7/7; live Docker Compose browser flow + Playwright suite passed 2026-12-24; remaining backend integration suites per service README |
| Final Documentation | Shared | **In progress** — `client/README.md`, `docs/FRONTEND_OWNERSHIP.md`, `PROGRESS.md`, and root README updated for merged frontend; service READMEs present; demo prep pending |

---

## Repository Verification Snapshot (2026-12-21)

Evidence inspected before updating this file:

- **Git:** current branch `feature/auth-event-reliability` based on `develop` (`464c092`); local
  branches `main` (`d75e99f`), `develop`, `feature/auth-service` (`c796843`); `feature/auth-event-reliability`
  adds the transactional outbox commit `feat(auth): implement transactional outbox` (not pushed).
- **Commit history:** `d75e99f Initial commit` → `3b963b9 chore: establish project structure and
  local infrastructure` → `c796843 feat(auth): implement authentication service` → `6a81e8c Merge
  branch 'feature/auth-service' into develop`.
- **Directories:** `docs/` has `DEVELOPMENT_STANDARDS.md` and `DOCKER_INFRASTRUCTURE.md`;
  `infrastructure/` has postgres init script, redis config, rabbitmq config, nginx config, MinIO
  placeholder; `services/` has implemented `auth-service` and `.gitkeep`-only placeholders for
  `api-gateway`, `user-service`, `album-service`, `media-service`, `comment-service`,
  `sharing-service`, `notification-service`, `reporting-service`; `workers/image-processing-worker/`
  has only `.gitkeep`; `client/src/` and `client/public/` have only `.gitkeep` files.
- **Running Compose stack (`photo-gallery-infra`):** `postgres`, `redis`, `rabbitmq`, `minio`,
  `mailpit`, `nginx`, `auth-service` all `Up (healthy)`; `auth-service-migrate` and `minio-init`
  `Exited (0)`.
- **Live checks:** `GET http://127.0.0.1:4001/health/ready` → 200
  `{"status":"ready","checks":{"database":"up","redis":"up","rabbitmq":"up"}}`;
  `GET http://localhost:8080/healthz` → 200 Nginx infrastructure health;
  `http://localhost:9000/minio/health/live` → 200; `http://localhost:8025/livez` → 200.
- **PostgreSQL:** all eight databases exist with owners matching their service roles; attempting to
  connect as `auth_service` to `user_db` fails with `permission denied for database "user_db"`
  (isolation verified). `auth_db` contains `_prisma_migrations`, `users`, `auth_sessions`,
  `email_verification_tokens`, `password_reset_tokens`, and `auth_outbox_events`; migration
  `20261221130000_add_auth_outbox` applied to `auth_db` and `auth_db_test`.
- **RabbitMQ:** only application user `photo_gallery` (administrator) exists (no `guest`);
  exchanges `auth.events` (topic) and `auth.events.test` (topic) exist; no durable queues declared yet
  (event integration tests use a temporary exclusive queue). Outbox rows persist across broker
  outages and publish after reconnect with the same event id/timestamp.
- **MinIO:** init logs show bucket `photo-gallery` created with private access;
  `infrastructure/minio/` itself has no custom files (`.gitkeep` only).
- **Auth service verification re-run:** `npm run typecheck` pass, `npm run lint` pass, `npm test`
  → **19 test files, 113/113 tests passed** (12 unit files / 64 tests, 7 integration files / 49
  tests), `npm run build` pass.
- **No frontend implementation:** no `package.json`, Vite config, React source, Tailwind config, or
  frontend tests exist under `client/`.

---

## A. Project Foundation

| Task | Status | Evidence / Notes |
| --- | --- | --- |
| Requirements gathering | `[ ]` | System scope is described narratively in `README.md`, but no formal requirements-gathering artifact exists. |
| Functional requirements documentation | `[ ]` | `README.md` describes user capabilities and planned services, but there is no dedicated functional requirements document/specification. |
| Non-functional requirements documentation | `[ ]` | `docs/DEVELOPMENT_STANDARDS.md` and `README.md` contain security/local-first/testing expectations, but there is no consolidated NFR document. |
| System architecture design | `[x]` | `README.md` "Architecture" section with diagram, service boundaries, communication and data rules; `docs/DEVELOPMENT_STANDARDS.md`. |
| Microservice responsibility definition | `[x]` | `README.md` "Planned microservices" table; `docs/DOCKER_INFRASTRUCTURE.md` database ownership table; service/worker directories scaffolded. |
| Technology selection | `[x]` | `README.md` "Technology stack" table; `docker-compose.yml` pinned infrastructure images; auth-service pinned dependencies. |
| Initial repository creation | `[x]` | Git repository with `README.md`, `.gitignore`, `.env.example`, `client/`, `services/`, `workers/`, `infrastructure/`, `docs/`. |
| Git initialization | `[x]` | Git history present (`d75e99f` initial commit, subsequent commits); `.gitignore` excludes secrets/build artifacts. |
| Main and develop branch setup | `[x]` | Local `main` (`d75e99f`) and `develop` (`6a81e8c`) branches plus remote-tracking `origin/main`, `origin/develop` exist; `feature/auth-service` retained. |
| Initial project directory structure | `[x]` | All service/worker/client/infrastructure/docs directories exist (verified listing). |
| Development standards documentation | `[x]` | `docs/DEVELOPMENT_STANDARDS.md` (naming, service structure, development rules, DB naming, API conventions). |
| Root README documentation | `[x]` | `README.md` documents system overview, architecture, tech stack, planned services, local stack, auth-service status, repository layout, data decisions, documentation links. |

---

## B. Infrastructure

### Docker

| Task | Status | Evidence |
| --- | --- | --- |
| Docker Compose configuration | `[x]` | `docker-compose.yml` (project `photo-gallery-infra`) defines `postgres`, `redis`, `rabbitmq`, `minio`, `minio-init`, `mailpit`, `nginx`, `auth-service-migrate`, `auth-service`; `docker compose config --quiet` passes. |
| Docker networking | `[x]` | Shared bridge network `gallery_net` named `photo-gallery-internal`; all services attached; internal hostnames documented (`postgres:5432`, `redis:6379`, `rabbitmq:5672`, `minio:9000`, `mailpit:1025`, `nginx:80`). |
| Persistent volumes | `[x]` | Named volumes `postgres_data`, `redis_data`, `rabbitmq_data`, `minio_data`, `mailpit_data` mounted and documented in `docs/DOCKER_INFRASTRUCTURE.md`. |
| Health checks | `[x]` | Healthchecks defined in Compose for `postgres`, `redis`, `rabbitmq`, `minio`, `mailpit`, `nginx`, and `auth-service`; observed healthy containers. |
| Service configuration | `[x]` | Infrastructure plus implemented auth-service configured with pinned images, restart policies, JSON log rotation, resource-relevant settings. |
| Local-only port bindings | `[x]` | Every published port uses `127.0.0.1:` prefix (PG 5436, Redis 6380, RabbitMQ 5672/15672, MinIO 9000/9001, Mailpit 1025/8025, Nginx 8080, auth-service 4001). |

### PostgreSQL

| Task | Status | Evidence |
| --- | --- | --- |
| PostgreSQL container | `[x]` | `postgres:17.4-alpine` service running healthy; persistent `postgres_data` volume. |
| Eight logical databases | `[x]` | Verified via `pg_database`: `auth_db`, `user_db`, `album_db`, `media_db`, `comment_db`, `sharing_db`, `notification_db`, `reporting_db` with matching owners. |
| Eight service-specific database roles | `[x]` | Established by `infrastructure/postgres/init/01-create-service-databases.sh`; owners verified (`auth_service`, `user_service`, `album_service`, `media_service`, `comment_service`, `sharing_service`, `notification_service`, `reporting_service`). |
| Database permission isolation | `[x]` | Init script revokes PUBLIC access and grants only to owning role; verified `auth_service` cannot connect to `user_db` (`permission denied for database "user_db"`). |
| Database connectivity verification | `[x]` | Auth-service runtime connects with `auth_service@auth_db`; migrations applied; readiness reports `database: up`; host-port TCP connectivity verified. |

### Redis

| Task | Status | Evidence |
| --- | --- | --- |
| Redis container | `[x]` | `redis:7.4.2-alpine` running healthy; `redis_data` volume mounted at `/data`. |
| Authentication | `[x]` | `--requirepass` supplied from `REDIS_PASSWORD` env at container start; auth-service connects authenticated and uses Redis for rate limiting. |
| Persistence configuration | `[x]` | `infrastructure/redis/redis.conf`: `appendonly yes`, `appendfsync everysec`, `dir /data`, `save 60 1000`. |
| BullMQ compatibility | `[x]` | `maxmemory-policy noeviction` set (required by BullMQ); Redis image pinned. *Note: no BullMQ queues/workers implemented yet.* |

### RabbitMQ

| Task | Status | Evidence |
| --- | --- | --- |
| RabbitMQ container | `[x]` | `rabbitmq:4.0.5-management-alpine` running healthy; hostname `rabbitmq` fixed; `rabbitmq_data` volume. |
| Management interface | `[x]` | Management listener `15672` published at `127.0.0.1:15672`; `rabbitmq.conf` configures AMQP 5672 + management 15672. |
| Authentication configuration | `[x]` | Application user from `RABBITMQ_USER`/`RABBITMQ_PASSWORD`; verified only `photo_gallery` (administrator) exists — default `guest` user removed. |
| Exchange configuration | `[ ]` | Partially complete: `auth.events` durable topic exchange (and test exchange `auth.events.test`) exist and are declared by auth-service; exchanges for remaining domains/services are not defined yet. |
| Queue configuration | `[ ]` | No durable service queues declared yet (verified no queues via `rabbitmqctl list_queues`); notification/reporting/retry/DLQ topology pending. |

### MinIO

| Task | Status | Evidence |
| --- | --- | --- |
| MinIO container | `[x]` | `alpine/minio:RELEASE.2025-10-15T17-29-55Z` running healthy; data persisted in `minio_data` at `/home/minio/data`; API live check 200. |
| Console | `[x]` | Console port `9001` published at `127.0.0.1:9001`; `MINIO_BROWSER=on`; documented in README/Docker guide. |
| API access | `[x]` | S3 API port `9000` published at `127.0.0.1:9000`; `/minio/health/live` returns 200. |
| Private storage bucket | `[x]` | `minio-init` logs confirm bucket `photo-gallery` created and access set to `private`; bucket survives restarts in volume. |
| Bucket configuration | `[x]` | Idempotent `minio-init` entrypoint sets alias, creates `--ignore-existing` bucket, and `mc anonymous set none`; re-runnable. *Service-specific MinIO users/policies not created yet (tracked under security/future decisions).* |

### Mailpit

| Task | Status | Evidence |
| --- | --- | --- |
| SMTP configuration | `[x]` | `axllent/mailpit:v1.21.7` SMTP on `127.0.0.1:1025` / internal `mailpit:1025`; `MP_SMTP_AUTH_ACCEPT_ANY=1`, `MP_SMTP_AUTH_ALLOW_INSECURE=1` for local dev; persistent `mailpit_data`. |
| Web interface | `[x]` | UI/API on `127.0.0.1:8025` / `http://localhost:8025`; `/livez` returns 200; container healthy. |
| Local email verification | `[x]` | Auth-service sends verification/reset emails to Mailpit; verified delivery/link extraction in integration tests and live container smoke verification. |

### Nginx

| Task | Status | Evidence |
| --- | --- | --- |
| Initial gateway configuration | `[x]` | `nginx:1.27.4-alpine` with `infrastructure/nginx/conf.d/default.conf` mounted read-only, `server_tokens off`, host port 8080 → 80 localhost-only, container healthy. |
| Health endpoint | `[x]` | `GET /healthz` returns 200 `{"status":"ok","component":"nginx","role":"infrastructure-gateway"}`; used by container healthcheck. |
| Reverse proxy preparation | `[x]` | Commented upstream/`/api/` placeholder blocks and documented example upstreams for future services exist in `default.conf`; all other paths intentionally return 503 JSON until API Gateway routing is implemented. |

---

## C. Authentication Service — Mahlet

**Owner:** Mahlet · **Status:** Complete (verified) · **Service branch:** `feature/auth-service` ·
**Commit:** `c796843 feat(auth): implement authentication service` · **Merged into `develop`:** `6a81e8c` (non-fast-forward)
**Database:** `auth_db` (role `auth_service`) · **Port:** container `4001`, host `127.0.0.1:4001` (`AUTH_SERVICE_HOST_PORT`)
**Documentation:** [`services/auth-service/README.md`](services/auth-service/README.md)

### Implementation checklist

- [x] Service structure (layered `config/controllers/services/repositories/routes/middleware/validators/events/utils/templates/types/lib`, `app.ts`, `server.ts`).
- [x] Express and TypeScript configuration (Express 5.3, TypeScript 5.9 strict with `noUncheckedIndexedAccess`/`noUnused*`, build config, ESLint flat config).
- [x] Prisma schema (`users`, `auth_sessions`, `email_verification_tokens`, `password_reset_tokens`, `auth_outbox_events`; no cross-service FKs).
- [x] Database migrations (`20261221120000_init` baseline plus additive `20261221130000_add_auth_outbox`, applied to `auth_db` and `auth_db_test`; Compose migrator reports no pending migrations).
- [x] User registration (`POST /api/v1/auth/register`, email normalization, bcrypt hash, unverified account, verification email, `auth.user.registered` event).
- [x] User login (`POST /api/v1/auth/login`, generic `INVALID_CREDENTIALS`, blocks unverified/inactive, creates session + tokens).
- [x] JWT access tokens (HS256, issuer/audience/type/expiry validation, 15 min default TTL, no sensitive claims).
- [x] Refresh token generation and rotation (opaque random 48 bytes, SHA-256 hash storage only, atomic rotation, previous-token reuse detection revokes session, absolute expiry).
- [x] Logout (`POST /api/v1/auth/logout`, revokes current session, idempotent, 204).
- [x] Logout all sessions (`POST /api/v1/auth/logout-all`, revokes all user sessions, 204).
- [x] Email verification (`POST /api/v1/auth/verify-email`, single-use/expiring token, marks verified, `auth.user.email_verified` event).
- [x] Resend verification email (`POST /api/v1/auth/resend-verification`, generic 202, new token invalidates old unused token).
- [x] Forgot password (`POST /api/v1/auth/forgot-password`, generic 202, hashed single-use reset token, Mailpit email).
- [x] Reset password (`POST /api/v1/auth/reset-password`, single-use/expiring token, updates hash, revokes all sessions transactionally, `auth.user.password_reset` event).
- [x] Authenticated user endpoint (`GET /api/v1/auth/me`).
- [x] Redis rate limiting (per-IP fixed-window via `express-rate-limit` + `rate-limit-redis`; separate counters per endpoint; 429 `RATE_LIMITED`; fail-closed store errors).
- [x] RabbitMQ event publishing (durable `auth.events` topic exchange, confirm channel, persistent JSON messages; registered/email_verified/password_reset; reserved `auth.user.account_status_changed` constant only).
- [x] Transactional outbox (`auth_outbox_events` written in the same Prisma transaction as registration, email verification, and password reset; sequence-ordered `FOR UPDATE SKIP LOCKED` claims with `lock_token` fencing; background dispatcher started only after DB initialization in `server.ts`; awaits publisher confirms before `PUBLISHED`; exponential backoff + jitter retries; permanent-envelope and exhausted-attempt `FAILED` quarantine; bounded cleanup of old `PUBLISHED` rows only; graceful shutdown releases unprocessed claims; at-least-once with stable `eventId`/`occurredAt` and documented consumer deduplication).
- [x] Mailpit email integration (Nodemailer SMTP, separate HTML/text templates for verification and reset, expiry text, encoded/escaped links).
- [x] Input validation (zod strict schemas, email/password rules, unknown fields rejected, 16 KB JSON body limit, malformed JSON handled cleanly).
- [x] Security middleware (Helmet, CORS allow-list, `x-powered-by` disabled, request IDs, `TRUST_PROXY` opt-in, body size limit, server timeouts).
- [x] Error handling (centralized error handler with stable error codes/envelope, no stack traces/internal details to clients, JSON 404).
- [x] Logging (structured JSON logs, sensitive-key redaction, request metadata only, no bodies/tokens/passwords/secrets; verified via secret scan with 0 matches).
- [x] Docker configuration (`Dockerfile` multi-stage base/deps/build/migrator/runtime, pinned `node:24.24.0-bookworm-slim`, non-root `node` user, `.dockerignore`, Compose `auth-service-migrate` + `auth-service`, healthcheck on `/health/ready`, localhost-only port).
- [x] Unit and integration tests (19 files, 113 tests: 12 unit files / 64 tests covering auth helpers, config, email/templates, outbox envelope/backoff/sanitizer, confirm-channel publisher and dispatcher lifecycle/fencing/retries; 7 integration files / 49 tests against real Postgres `auth_db_test`, Redis, Mailpit, RabbitMQ covering auth flows, sessions/refresh reuse, password reset, rate limiting, health, outbox repository claims/leases/fencing/cleanup, and end-to-end outbox delivery/outage recovery/503 regression).
- [x] Build (`npm run build` passes, emits `dist/`).
- [x] Lint (`npm run lint` passes with 0 errors).
- [x] Typecheck (`npm run typecheck` passes strict TS including tests).
- [x] Live service verification (container healthy; `/health` 200; `/health/ready` 200 with database/redis/rabbitmq `up`; migrator exited 0; full test suite 113/113 verified on 2026-12-21; live outbox persistence/publication smoke verified after rebuild).

**Verification performed:** 2026-12-21 — `npm run typecheck`, `npm run lint`, `npm test` (19 files, 113 tests passed), `npm run build`, Prisma validate/generate, migrations applied to `auth_db` and `auth_db_test`, `docker compose config -q`, Docker image build, live `/health/ready` 200 and outbox persistence/publication check.

### Known outstanding improvements (not defects in the completed baseline)

- [x] Implement transactional outbox for reliable authentication event delivery.
- [x] Implement appropriate event retry and failure handling.
- [x] Document event delivery guarantees (see `services/auth-service/README.md` §10; at-least-once, consumer deduplication by `eventId`, manual `FAILED` replay procedure).
- [ ] Consider access-token revocation improvements if required by the final security design.
- [ ] Add scheduled cleanup for expired authentication records if required.

### Authentication Service completion criteria (already met; re-verify after reliability work)

Implementation, schema/migration, REST API, security controls, tests, Docker integration, live
verification, and service documentation are complete and merged into `develop`. The service is
considered complete for its baseline scope; reliability improvements above are tracked separately as
`A1` in Workstream A and remain unchecked.

---

# Remaining Implementation Workstreams

No work below is implemented yet in the repository; all tasks remain `[ ]` until verified.

## 4. WORKSTREAM A — MAHLET

Mahlet owns: Authentication reliability improvements, User/Profile Service, Album Service,
Comment Service, Sharing Service. Branch naming and commit conventions: see
[Git collaboration rules](#git-collaboration-rules).

### A1. Authentication Reliability Improvements

Branch: `feature/auth-event-reliability` · **Status:** Complete (verified) · **Commit:** `feat(auth): implement transactional outbox`
**Documentation:** [`services/auth-service/README.md`](services/auth-service/README.md) §8, §10, §13

- [x] Transactional outbox design (outbox table in `auth_db` as source of truth; same-transaction insert; background dispatcher in `auth-service`; claim/lease/fencing; confirm-channel publish; retry/backoff/quarantine; bounded cleanup; at-least-once with consumer deduplication).
- [x] Outbox database schema and migration (`auth_outbox_events` with UUID `event_id` PK = envelope `eventId`, unique `sequence`, status enum, attempts, lease columns, payload JSONB, check constraints, partial claim/lease/cleanup indexes; additive migration applied to `auth_db` and `auth_db_test`).
- [x] Transactional event persistence (registration, email verification, and password reset each enqueue their event inside the same Prisma transaction; post-commit lookups and direct publish calls removed; registration `503 EMAIL_DELIVERY_FAILED` still commits account + outbox row).
- [x] Reliable event publisher (`FOR UPDATE SKIP LOCKED` sequence-ordered claims committed before broker I/O; sequential confirm-channel publishing; `PUBLISHED` only after broker confirm with matching `lock_token`; confirm timeout/close/reconnect/shutdown handled without unresolved promises).
- [x] Retry handling (transient failures increment attempts with exponential backoff + jitter and sanitized `last_error`; permanent serialization/envelope failures and exhausted attempts marked `FAILED` immediately and retained; invalid rows never emitted; publisher outage leaves rows pending without consuming attempts).
- [x] Duplicate event handling (stored `eventId`/`occurredAt` reused on every retry; explicit at-least-once contract and consumer deduplication by `eventId` documented; no exactly-once claim).
- [x] Outbox tests (unit tests for envelope/backoff/sanitizer/publisher/dispatcher lifecycle/fencing/shutdown; PostgreSQL integration for atomic rollback/commit, claims, lease reclaim, concurrent `SKIP LOCKED`, fencing, cleanup; RabbitMQ integration for real publication, outage persistence then reconnect with stable id/timestamp, 503 regression, permanent reserved-event failure; shared test lifecycle stops dispatcher before truncation).
- [x] Documentation (service README architecture/env/flows/schema/migration/event reliability/dedup/cleanup/manual replay/tests/limitations; root README summary; `.env.example`/`.env.test.example`/Compose outbox defaults; this tracker).

### A2. User/Profile Service

Branch: `feature/user-service`

- [ ] Service setup.
- [ ] Database schema and migration.
- [ ] Authentication event integration.
- [ ] User profile creation.
- [ ] Profile retrieval.
- [ ] Profile updates.
- [ ] Profile deletion or deactivation where required.
- [ ] Authorization.
- [ ] REST API endpoints.
- [ ] Validation.
- [ ] Error handling.
- [ ] Unit tests.
- [ ] Integration tests.
- [ ] Docker integration.
- [ ] Documentation.

### A3. Album Service

Branch: `feature/album-service`

- [ ] Service setup.
- [ ] Database schema and migration.
- [ ] Album creation.
- [ ] Album listing.
- [ ] Album retrieval.
- [ ] Album updates.
- [ ] Album deletion.
- [ ] Album ownership.
- [ ] Album access authorization.
- [ ] REST API endpoints.
- [ ] Validation.
- [ ] Error handling.
- [ ] Unit tests.
- [ ] Integration tests.
- [ ] Docker integration.
- [ ] Documentation.

### A4. Comment Service

Branch: `feature/comment-service`

- [ ] Service setup.
- [ ] Database schema and migration.
- [ ] Create comments.
- [ ] Retrieve comments.
- [ ] Update comments.
- [ ] Delete comments.
- [ ] Comment ownership.
- [ ] Authorization.
- [ ] REST API endpoints.
- [ ] Validation.
- [ ] Error handling.
- [ ] Unit tests.
- [ ] Integration tests.
- [ ] Docker integration.
- [ ] Documentation.

### A5. Sharing Service

Branch: `feature/sharing-service`

- [ ] Service setup.
- [ ] Database schema and migration.
- [ ] Sharing permissions.
- [ ] Album sharing.
- [ ] Media sharing.
- [ ] Public and private access.
- [ ] Share links where required.
- [ ] Permission validation.
- [ ] REST API endpoints.
- [ ] Validation.
- [ ] Error handling.
- [ ] Unit tests.
- [ ] Integration tests.
- [ ] Docker integration.
- [ ] Documentation.

---

## 4. WORKSTREAM B — MEAZA

Meaza owns: Media Service, Image Processing Worker, Notification Service, Reporting Service, API
Gateway. Branch naming and commit conventions: see
[Git collaboration rules](#git-collaboration-rules).

### B1. Media Service

Branch: `feature/media-service`

- [x] Service setup. *(Layered Express 5 + strict TS structure, config, health/readiness endpoints, logger, error handling, graceful shutdown.)*
- [ ] Database schema and migration. *(Schema, initial migration SQL, and `setup-test-db.mjs` created; live apply against `media_db` / `media_db_test` pending Docker stack.)*
- [x] Image upload. *(Multipart upload endpoint with magic-byte validation, MinIO write, atomic DB + outbox persistence, orphan object compensation.)*
- [x] Image metadata. *(Persists dimensions, checksum, MIME, object keys, sanitized display filename, processing status, variants — no binaries in DB.)*
- [ ] MinIO integration. *(S3 adapter with `forcePathStyle: true` and least-privilege `media_service` / `image_worker` policies created; live MinIO verification pending Docker stack.)*
- [x] Image retrieval. *(Paginated listing, metadata endpoint, and authorized streaming content endpoint with optional `?variant=thumbnail|display`.)*
- [x] Image deletion. *(Owner-only soft-delete tombstone, `media.deleted` outbox event, and idempotent MinIO object deletion.)*
- [x] File validation. *(Magic-byte sniffing + PNG/JPEG/WebP header dimension parsing; rejects SVG/HTML/malformed/decompression-bomb files.)*
- [x] File size restrictions. *(20 MB `MAX_UPLOAD_BYTES` limit enforced by Multer and validator, returning `413 PAYLOAD_TOO_LARGE`.)*
- [x] Authentication integration. *(HS256 JWT verification matching `auth-service` baseline; dedicated `INTERNAL_CALLBACK_TOKEN` with `timingSafeEqual` for Worker callbacks.)*
- [x] Authorization. *(Owner-only writes/deletes; non-owner reads fail closed via pluggable Sharing Service client.)*
- [x] RabbitMQ event publishing. *(Transactional outbox `media_outbox_events` with `FOR UPDATE SKIP LOCKED`, `lock_token` fencing, confirm-channel publisher, retry/backoff for `media.events`.)*
- [x] REST API endpoints. *(`POST/GET /api/v1/media-items`, `GET /api/v1/media-items/:mediaId`, `GET .../content`, `DELETE ...`, internal callback `POST /internal/v1/media-items/:mediaId/processing-results`, `/health`, `/health/ready`.)*
- [x] Validation. *(Strict Zod 4 schemas for params, query, body, and internal worker callback payload.)*
- [x] Error handling. *(Centralized safe error handler mapping Multer, body-parser, validation, and operational `AppError` codes.)*
- [x] Unit tests. *(4 files, 21/21 tests passing: `http-routes`, `media-service`, `image-validator`, `outbox-envelope`.)*
- [ ] Integration tests. *(Written in `tests/integration/media-flow.test.ts`; pending live Docker stack to run against `media_db_test` + MinIO.)*
- [ ] Docker integration. *(Multi-stage non-root `Dockerfile`, `media-service-migrate` + `media-service` Compose entries, and MinIO init policies validated with `docker compose config --quiet`; live container build/start/healthcheck pending Docker Hub pulls.)*
- [x] Documentation. *(`services/media-service/README.md` complete; `.env.example` updated.)*

### B2. Image Processing Worker

Branch: `feature/image-processing-worker`

- [x] Worker setup. *(Strict TS, no DB, no public HTTP API, graceful SIGTERM/SIGINT shutdown, redacted JSON logger.)*
- [ ] RabbitMQ integration. *(Consumer, durable main queue, `.retry.1..5` TTL/DLX queues, and `.dlq` implemented; live broker verification pending Docker.)*
- [x] Redis/BullMQ integration where appropriate. *(Decided under D-10: RabbitMQ-primary queue `q.image-processing-worker.media-events` only in v1; no redundant BullMQ dual queue needed.)*
- [x] Sharp integration. *(Real Sharp `0.33.5` pipeline verified in unit tests; note `npm audit` advisory in `sharp < 0.35.5` for `librsvg` CVE-2026-96889 — SVG rejected, upgrade tracked for security review.)*
- [x] Image resizing. *(`thumbnail` 320px & `display` 1600px longest edge, `fit: 'inside'`, `withoutEnlargement: true`.)*
- [x] Thumbnail generation. *(Verified in Sharp unit test outputting 320px-edge WebP.)*
- [x] Image optimization. *(WebP re-encoding, EXIF auto-orient before metadata/GPS stripping.)*
- [x] Image format validation. *(Strict allowlist `jpeg`/`png`/`webp`, rejects SVG/corrupt/empty/oversized inputs.)*
- [x] Processed image storage. *(Deterministic `variants/{ownerId}/{mediaId}/{variant}.webp` keys with path-traversal validation on `originals/*`.)*
- [ ] MinIO integration. *(Worker-scoped S3 adapter implemented with bounded download; live MinIO test pending Docker.)*
- [x] Retry handling. *(Bounded exponential backoff + jitter across durable `.retry.1..5` queues; no `nack(requeue=true)` loops.)*
- [x] Failure handling. *(Permanent vs transient classification; permanent errors report `FAILED` and ack; exhausted retries emit `FAILED` and route to `.dlq`.)*
- [x] Duplicate-job handling. *(Deterministic variant keys + idempotent `processingRequestId` callback contract.)*
- [x] Unit tests. *(3 files, 11/11 tests passing: `image-processor`, `process-media-handler`, `retry`.)*
- [ ] Integration tests. *(Pending live Docker stack for RabbitMQ + MinIO + Media Service E2E.)*
- [ ] Docker integration. *(Multi-stage non-root `Dockerfile` on `node:24.24.0-bookworm-slim` created; Compose wiring & live build pending Docker Hub pulls and coordination with `feature/media-service`.)*
- [x] Documentation. *(`workers/image-processing-worker/README.md` complete.)*

### B3. Notification Service

Branch: `feature/notification-service`

- [x] Service setup. *(Layered Express 5 + strict TS, config, health/readiness endpoints, redacted logger, error handling, graceful shutdown.)*
- [ ] Database schema and migration. *(Schema, initial migration SQL, and `setup-test-db.mjs` created; live apply against `notification_db` / `notification_db_test` pending Docker.)*
- [ ] RabbitMQ consumers. *(Durable consumers for `media.events`, `sharing.events`, `comment.events` with `.retry.1..5` + `.dlq` implemented; live broker verification pending Docker.)*
- [x] Domain event handling. *(Handles `media.processing_failed`, `sharing.created`, `sharing.revoked`, `comment.created`; explicitly ignores `auth.*` per D-12 and skips self/public-only shares.)*
- [x] Email notifications. *(HTML + plain-text renderer with HTML escaping and CR/LF header sanitization.)*
- [ ] Mailpit integration. *(`nodemailer` SMTP adapter implemented; live Mailpit delivery verification pending Docker.)*
- [x] Notification history. *(`notifications` table + paginated `GET /api/v1/notifications` and `PATCH .../read` endpoints.)*
- [x] Notification status. *(Tracks `PENDING`, `SENT`, `FAILED`, `SKIPPED`, `attempts`, `last_error_code`, `sent_at`, `read_at`.)*
- [x] Retry handling. *(Bounded exponential backoff + jitter across `.retry.1..5`; `FAILED` rows re-claimed safely on retry without duplicating `SENT`/`SKIPPED` rows.)*
- [x] Failure handling. *(Malformed events / exhausted retries routed to `.dlq`; email opt-out recorded as `SKIPPED`.)*
- [x] Unit tests. *(2 files, 13/13 tests passing: `notification-events`, `http-routes`.)*
- [ ] Integration tests. *(Pending live Docker stack for `notification_db_test`, RabbitMQ, and Mailpit.)*
- [ ] Docker integration. *(Multi-stage non-root `Dockerfile` created; Compose wiring & live build pending Docker.)*
- [x] Documentation. *(`services/notification-service/README.md` complete.)*

### B4. Reporting Service

Branch: `feature/reporting-service`

- [x] Service setup. *(Layered Express 5 + strict TS, config, health/readiness endpoints, redacted logger, error handling, graceful shutdown.)*
- [ ] Database schema and migration. *(Schema, initial migration SQL, and `setup-test-db.mjs` created; live apply against `reporting_db` / `reporting_db_test` pending Docker.)*
- [ ] Event consumption. *(Durable consumers for `auth`, `album`, `media`, `comment`, `sharing`, `notification` exchanges with `.retry.1..5` + `.dlq` implemented; live broker verification pending Docker.)*
- [x] Statistics collection. *(Per-user `user_summary_metrics` and UTC `daily_activity_metrics` projections with non-negative guards.)*
- [x] Reporting data processing. *(Symmetric create/delete/revoke projection handlers for albums, media/variants, comments, shares, notifications.)*
- [x] Reporting endpoints. *(`GET /api/v1/reports/summary`, `/activity`, `/storage` strictly scoped to authenticated user per D-14; no admin endpoints.)*
- [x] Data aggregation. *(Original/variant/total storage bytes, counts by MIME type and processing status, date-filtered activity pagination.)*
- [x] Duplicate event handling. *(Atomic `processed_events` (`event_id`) deduplication inside every projection transaction.)*
- [x] Retry handling. *(Bounded exponential backoff + jitter across `.retry.1..5` and final `.dlq` for malformed events or exhausted DB errors.)*
- [x] Unit tests. *(2 files, 9/9 tests passing: `reporting-events`, `http-routes`.)*
- [ ] Integration tests. *(Pending live Docker stack for `reporting_db_test` + RabbitMQ.)*
- [ ] Docker integration. *(Multi-stage non-root `Dockerfile` created; Compose wiring & live build pending Docker.)*
- [x] Documentation. *(`services/reporting-service/README.md` complete.)*

### B5. API Gateway

Branch: `feature/api-gateway`

- [ ] Nginx gateway configuration. *(`infrastructure/nginx/conf.d/default.conf` updated with `/internal/` `404`, limits/timeouts, and prepared `api_gateway` proxy blocks; live activation pending Compose wiring and Docker.)*
- [x] Authentication routing. *(`ENABLE_AUTH_ROUTE=true` by default -> `auth-service:4001`, verified via local upstream test.)*
- [ ] User service routing. *(Config-gated `ENABLE_USER_ROUTE=false` -> returns `503` until `user-service` is merged & healthy.)*
- [ ] Album service routing. *(Config-gated `ENABLE_ALBUM_ROUTE=false` -> returns `503` until `album-service` is merged & healthy.)*
- [ ] Media service routing. *(Config-gated `ENABLE_MEDIA_ROUTE=false` -> returns `503` until `media-service` is merged & healthy.)*
- [ ] Comment service routing. *(Config-gated `ENABLE_COMMENT_ROUTE=false` -> returns `503` until `comment-service` is merged & healthy.)*
- [ ] Sharing service routing. *(Config-gated `ENABLE_SHARING_ROUTE=false` -> returns `503` until `sharing-service` is merged & healthy.)*
- [ ] Notification service routing where applicable. *(Config-gated `ENABLE_NOTIFICATION_ROUTE=false` -> returns `503` until `notification-service` is merged & healthy.)*
- [ ] Reporting service routing. *(Config-gated `ENABLE_REPORTING_ROUTE=false` -> returns `503` until `reporting-service` is merged & healthy.)*
- [x] Request size limits. *(`1 MB` default / `25 MB` media upload enforced with streaming byte counter returning `413 PAYLOAD_TOO_LARGE`.)*
- [x] Timeouts. *(Explicit upstream timeout returning `504 GATEWAY_TIMEOUT`, down upstream returning `502 BAD_GATEWAY`.)*
- [x] Request ID propagation. *(Fresh trusted `X-Request-Id` generated per external request per D-03, spoofed inbound ID replaced, echoed back.)*
- [x] CORS coordination. *(Allow-list covering `GET`/`POST`/`PUT`/`PATCH`/`DELETE`/`OPTIONS`, tested for allowed & denied origins.)*
- [x] Health checks. *(`GET /health` liveness and `GET /health/ready` probing enabled upstream services.)*
- [x] Gateway integration tests. *(7/7 tests passing against real local HTTP upstream in `tests/unit/gateway.test.ts`; live Docker E2E pending.)*
- [x] Documentation. *(`services/api-gateway/README.md` complete.)*

> Rule: **Do not route requests to services that are not yet implemented and operational.**
> Currently only the Authentication Service is implemented; no API routing exists yet (only the
> infrastructure `/healthz` endpoint is active).

---

## 5. Frontend Development — Entire Project

**Owners:** Mahi (Foundation A, Auth B, Profile C, Notifications H) · Meaza (Albums D, Media
Gallery E, Comments F, Sharing G, Reporting I) — see
[`docs/FRONTEND_OWNERSHIP.md`](docs/FRONTEND_OWNERSHIP.md) for the full file/branch split.
**Status:** Complete (verified 2026-12-24) — Mahi's foundation + account scope and Meaza's gallery
scope are merged (`87c6101`, `d335e8d`, `c27eeef`) and verified together on the live stack.
**Current state:** All frontend routes are implemented under `client/` (React 19 + TypeScript +
Vite 8 + Tailwind CSS 4 + TanStack Query + React Hook Form/Zod) and served by the `client`
container through Nginx at `http://localhost:8080`. `client/npm run verify` passes (typecheck, lint,
15 test files / 37 tests, production build) and `client/e2e` Playwright smoke passes against the
running stack. See [`client/README.md`](client/README.md) and
[`docs/FRONTEND_OWNERSHIP.md`](docs/FRONTEND_OWNERSHIP.md).

### A. Frontend Foundation

- [x] React project setup.
- [x] TypeScript configuration.
- [x] Vite configuration.
- [x] Tailwind CSS configuration.
- [x] Folder structure.
- [x] Routing.
- [x] Shared layouts.
- [x] Design system.
- [x] Reusable components.
- [x] API client.
- [x] Environment configuration.
- [x] Error handling.
- [x] Loading states.

### B. Authentication UI

- [x] Registration page.
- [x] Login page.
- [x] Email verification page.
- [x] Forgot password page.
- [x] Reset password page.
- [x] Authentication state management.
- [x] Protected routes.
- [x] Logout.

### C. User/Profile UI

- [x] User profile page.
- [x] Profile editing.
- [x] Account settings.
- [x] Profile image display. *(Initials avatar; User Service has no avatar field yet.)*

### D. Album UI

- [x] Album listing.
- [x] Album creation.
- [x] Album details.
- [x] Album editing.
- [x] Album deletion.
- [x] Album navigation.

### E. Media Gallery UI

- [x] Image upload.
- [x] Upload progress.
- [x] Image gallery.
- [x] Image details.
- [x] Image viewer.
- [x] Thumbnail display.
- [x] Image deletion.
- [x] Pagination or infinite scrolling.

### F. Comments UI

- [x] Comment listing.
- [x] Create comment.
- [x] Edit comment.
- [x] Delete comment.

### G. Sharing UI

- [x] Share album.
- [x] Manage sharing permissions.
- [x] Public share access.
- [x] Shared album view. *(Public album and media shares render via `X-Share-Token`, including share-token-aware album metadata/media grid and public content checks.)*

### H. Notifications UI

- [x] Notification list.
- [x] Notification status.
- [x] Mark as read.
- [x] Notification updates.

### I. Reporting UI

- [x] Reporting dashboard.
- [x] Statistics.
- [x] Usage information.
- [x] Appropriate charts and summaries.

### J. Frontend Quality

*Complete (verified 2026-12-24): shared responsive/a11y primitives and form validation patterns;
error/empty/loading states across all features; MSW test infrastructure with 15 test files / 37
passing tests; `npm run verify` (typecheck, lint, tests, build) passing; Playwright E2E smoke
passing against the live Compose stack; live browser/API integration verified for gallery, albums,
comments, public media sharing, shared list, reports, notifications, and account pages.*

- [x] Responsive design.
- [x] Accessibility.
- [x] Form validation.
- [x] Error states.
- [x] Empty states.
- [x] Loading states.
- [x] Frontend tests.
- [x] Build verification.
- [x] API integration tests where appropriate.

---

## Detailed Service Specifications

This section gives each component its own owner, purpose, dependencies, and completion criteria.
Implementation task lists also appear in the workstream sections above; both must be updated together.

### 1. API Gateway

- **Developer:** Meaza (Workstream B)
- **Branch:** `feature/api-gateway`
- **Purpose:** Single public entry point for the SPA: Nginx gateway/reverse proxy, routing to backend services, JWT verification/coordination, request-ID propagation, request size limits, timeouts, CORS coordination, health checks, response normalization.
- **Dependencies:** Nginx infrastructure (`infrastructure/nginx/conf.d/default.conf`), implemented and operational backend services (currently only Authentication Service is implemented — do not route to unimplemented services), auth-service JWT contract, frontend origin/CORS decisions.
- **Implementation checklist:**
  - [x] Service/gateway setup for `services/api-gateway/` (Hybrid D-01: Nginx `8080` -> Node `api-gateway:4000`).
  - [ ] Nginx gateway configuration and routing activation. *(Config prepared with `/internal/` `404` block; proxy blocks commented until Compose container starts.)*
  - [x] Request ID propagation.
  - [x] CORS coordination.
  - [x] Upgrade from `/healthz` infrastructure placeholder to real health checks. *(`GET /health` and `GET /health/ready` probing enabled upstreams; Nginx keeps `/healthz`.)*
  - [x] Gateway integration tests. *(7/7 passing against real local HTTP upstream; live Docker E2E pending.)*
- **Database checklist:**
  - [x] No database required (stateless gateway; ownership table documented).
- **API checklist:**
  - [x] Authentication routing (`/api/v1/auth/...`). *(Enabled by default; other routes gated behind `ENABLE_*_ROUTE=false`.)*
  - [ ] User, Album, Media, Comment, Sharing, Reporting, and applicable Notification service routing. *(Prepared & config-gated; activate only as each service merges and is healthy.)*
  - [x] Request size limits, timeouts, upstream error handling.
- **Security checklist:**
  - [ ] Gateway JWT validation policy. *(Services validate JWTs; gateway strips spoofed `X-User-*`/`X-Service-*`/`X-Internal-*` and blocks `/internal/*` — edge JWT/JWKS validation tracked under D-22.)*
  - [x] Rate-limit/proxy headers/CORS/security headers review. *(Helmet, CORS allow-list, identity-header stripping, trusted `X-Request-Id`.)*
  - [x] No secrets in Nginx/gateway config; secret injection via environment.
- **Testing checklist:**
  - [x] Unit tests (if gateway service logic exists). *(7/7 passing.)*
  - [ ] Gateway integration tests. *(Local upstream proxy tests pass; live Docker stack test pending.)*
  - [x] Health check verification. *(Tested locally; live container check pending Docker.)*
- **Docker integration checklist:**
  - [ ] Compose service wiring coordinated with shared `docker-compose.yml`. *(`Dockerfile` created; Compose wiring pending coordination.)*
  - [ ] Localhost-only port; healthcheck. *(Pending Compose wiring.)*
- **Documentation checklist:**
  - [x] Service/gateway README with routes, upstreams, errors, examples.
  - [ ] Environment variables in `.env.example` (if any). *(Pending shared `.env.example` coordination.)*
  - [ ] Update root README and infrastructure guide. *(Pending Phase 6 doc reconciliation.)*
- **Completion criteria:** Gateway/routing implemented and verified only for operational services; request limits/timeouts/request-id/CORS/health checks verified; tests and docs complete; merged into `develop` after review.

### 2. Authentication Service

- **Developer:** Mahlet
- **Branch:** `feature/auth-service` (completed, merged as `6a81e8c`) · `feature/auth-event-reliability` (completed: transactional outbox)
- **Purpose:** Registration, email verification, login, JWT access tokens, opaque rotating refresh sessions, logout/logout-all, password reset, `/me`, and reliability of auth domain events.
- **Dependencies:** `auth_db`, Redis (rate limiting), RabbitMQ (`auth.events`), Mailpit SMTP, shared JWT/security standards; User Service and others consume auth events/validate JWTs later.
- **Implementation checklist:**
  - [x] Service structure, Express/TypeScript config, Prisma schema/migration.
  - [x] Registration, login, JWT, refresh rotation/reuse detection, logout, logout-all.
  - [x] Email verification, resend, forgot/reset password, `/me`.
  - [x] Redis rate limiting, RabbitMQ publishing, Mailpit email, validation, security middleware, error handling, structured logging.
  - [x] Docker configuration, live service verification.
  - [x] Transactional outbox, reliable publisher, retry/duplicate handling (Workstream A1).
- **Database checklist:**
  - [x] `auth_db` schema/migration owned by `auth_service`; no cross-service FKs.
  - [x] Migrations applied in Compose via `auth-service-migrate`.
  - [x] Isolated `auth_db_test` setup for tests.
  - [x] Outbox table/schema/migration (`auth_outbox_events` added by additive migration; applied to both databases).
  - [ ] Scheduled cleanup of expired records if required (planned).
- **API checklist:**
  - [x] `POST /api/v1/auth/register`, `/login`, `/refresh`, `/logout`, `/logout-all`, `/verify-email`, `/resend-verification`, `/forgot-password`, `/reset-password`; `GET /api/v1/auth/me`.
  - [x] `GET /health`, `GET /health/ready`.
  - [x] Validation, stable error envelope/codes, documented in `services/auth-service/README.md`.
- **Security checklist:**
  - [x] bcrypt password hashing, opaque hashed tokens, JWT claims/issuer/audience/expiry validation.
  - [x] Enumeration-protected generic responses, strict validation, centralized safe errors.
  - [x] Helmet/CORS/body limit, Redis per-IP rate limiting, no-secret logging/redaction.
  - [ ] Final system-wide security review (shared; access-token revocation consideration tracked separately).
- **Testing checklist:**
  - [x] Unit tests (12 files/64 tests, including outbox envelope/retry/publisher/dispatcher).
  - [x] Integration tests (7 files/49 tests, real PostgreSQL/Redis/Mailpit/RabbitMQ, including outbox repository and end-to-end outbox delivery).
  - [x] Typecheck, lint, build verified.
  - [x] Outbox/reliability tests (unit, PostgreSQL integration, RabbitMQ integration and regression coverage).
- **Docker integration checklist:**
  - [x] Multi-stage Dockerfile (pinned Node, non-root), `.dockerignore`.
  - [x] Compose `auth-service-migrate` + `auth-service`, healthcheck, localhost-only port.
  - [x] Container built, started healthy, migrations applied, readiness verified.
- **Documentation checklist:**
  - [x] `services/auth-service/README.md` (all endpoints, validation, examples, errors, schema, security, email, Redis, RabbitMQ, Docker, tests, limitations).
  - [x] Root README and `.env.example` updated.
  - [x] Outbox implementation and full event delivery guarantees documented (at-least-once semantics, consumer deduplication, retries/quarantine, cleanup, manual replay, limitations).
- **Completion criteria:** Baseline complete and verified (see Section C). After A1, reliability work must also satisfy its own tests, documentation, and Docker/live verification before closing the `Authentication Reliability` tracker row.

### 3. User/Profile Service

- **Developer:** Mahlet (Workstream A)
- **Branch:** `feature/user-service`
- **Purpose:** Own user profiles, display names, avatars/profile images, and account preferences; create profile records in response to authentication events or authenticated requests; expose profile REST APIs.
- **Dependencies:** `user_db`, auth-service events (`auth.user.registered`, `auth.user.email_verified`, etc.) and/or authenticated REST calls, JWT auth contract, API Gateway routing (later), shared RabbitMQ consumer conventions.
- **Implementation checklist:**
  - [ ] Service setup (Express/TS strict/layered structure).
  - [ ] Authentication event integration.
  - [ ] User profile creation.
  - [ ] Profile retrieval.
  - [ ] Profile updates.
  - [ ] Profile deletion or deactivation where required.
  - [ ] Authorization.
  - [ ] Validation, error handling.
- **Database checklist:**
  - [ ] Prisma schema and migration owned by `user_service` in `user_db`.
  - [ ] No cross-service DB access/foreign keys; references to auth users stored by ID.
  - [ ] Isolated test database and test cleanup strategy.
- **API checklist:**
  - [ ] REST API endpoints for profile retrieval/update/deactivation under `/api/v1/...`.
  - [ ] Consistent validation/error envelope/list envelope conventions.
- **Security checklist:**
  - [ ] JWT authentication/authorization (user can only modify own profile).
  - [ ] Input validation and safe error responses.
  - [ ] Rate limiting/CORS/headers per service standard.
  - [ ] No secrets in logs; environment validation.
- **Testing checklist:**
  - [ ] Unit tests.
  - [ ] Integration tests (real `user_db`, Mailpit/RabbitMQ where relevant).
  - [ ] Typecheck, lint, build.
- **Docker integration checklist:**
  - [ ] Multi-stage Dockerfile (non-root).
  - [ ] Compose service + migrator + healthcheck (coordinate shared compose changes).
  - [ ] Localhost-only/host port and env variables documented/coordinated.
- **Documentation checklist:**
  - [ ] `services/user-service/README.md` (endpoints, validation, examples, events, env, tests).
  - [ ] Event contracts and `.env.example`/root README updates coordinated.
- **Completion criteria:** Profile lifecycle implemented and authorized; `user_db` migration applied; unit + integration tests, typecheck/lint/build pass; container healthy in Compose; API/events/env docs updated; auth-to-user event integration verified; merged to `develop`.

### 4. Album Service

- **Developer:** Mahlet (Workstream A)
- **Branch:** `feature/album-service`
- **Purpose:** Own albums, album metadata, ordering/membership of items within albums, and album-level access rules/ownership.
- **Dependencies:** `album_db`, auth/JWT validation, User Service references (IDs via API/events), Media Service references for album items (IDs via API/events), Sharing Service permissions, API Gateway routing (later).
- **Implementation checklist:**
  - [ ] Service setup.
  - [ ] Album creation, listing, retrieval, updates, deletion.
  - [ ] Album ownership.
  - [ ] Album access authorization.
  - [ ] Validation, error handling.
- **Database checklist:**
  - [ ] Prisma schema and migration owned by `album_service` in `album_db`.
  - [ ] No cross-service DB access/foreign keys; owner/user/media references by value.
  - [ ] Isolated test database/migrations.
- **API checklist:**
  - [ ] REST endpoints for album CRUD/list and item ordering/membership as designed.
  - [ ] Consistent envelopes/status codes/validation/errors.
- **Security checklist:**
  - [ ] JWT authentication and owner/access authorization checks.
  - [ ] Input validation, safe error handling, no secret logging.
  - [ ] Service-appropriate rate limits/CORS/headers.
- **Testing checklist:**
  - [ ] Unit tests.
  - [ ] Integration tests (real `album_db`, RabbitMQ/REST dependencies where applicable).
  - [ ] Typecheck, lint, build.
- **Docker integration checklist:**
  - [ ] Dockerfile (non-root, multi-stage).
  - [ ] Compose service + migrator + healthcheck (coordinate shared compose).
- **Documentation checklist:**
  - [ ] `services/album-service/README.md` + root/env docs updates (coordinated).
  - [ ] Document ownership/access rules and integration events.
- **Completion criteria:** Album lifecycle and authorization complete; `album_db` migration applied; tests/typecheck/lint/build pass; container healthy; access rules verified against sharing/comments/media integrations; docs updated; merged to `develop`.

### 5. Media Service

- **Developer:** Meaza (Workstream B)
- **Branch:** `feature/media-service`
- **Purpose:** Photo upload intake, media metadata, MinIO object storage integration, retrieval/deletion, processing job requests, and media events.
- **Dependencies:** `media_db`, MinIO (`photo-gallery` bucket; service-specific credentials/policies TBD), auth/JWT validation, Album Service references (IDs), RabbitMQ event bus for processing/notifications/reporting, image-processing worker, API Gateway (later).
- **Implementation checklist:**
  - [x] Service setup.
  - [x] Image upload and metadata handling.
  - [ ] MinIO integration (originals/object keys, path-style config, region/bucket env). *(Adapter and least-privilege policies written; live verification pending Docker.)*
  - [x] Image retrieval and deletion.
  - [x] File validation (MIME/content/format, not extension only) and file size restrictions.
  - [x] Authentication integration and authorization.
  - [x] RabbitMQ event publishing. *(Transactional outbox dispatcher implemented; live broker publish test pending Docker.)*
  - [x] Validation, error handling.
- **Database checklist:**
  - [ ] Prisma schema and migration owned by `media_service` in `media_db` (metadata + object keys only, no binaries). *(Schema and migration SQL written; live migrate deploy pending Docker.)*
  - [x] No cross-service DB access/foreign keys; owner/album references by ID.
  - [ ] Isolated test database/migrations. *(`setup-test-db.mjs` and `.env.test.example` created; live DB creation pending Docker.)*
- **API checklist:**
  - [x] REST endpoints for upload, metadata/listing, retrieval, deletion (and processing status as designed).
  - [x] Upload size limits, status/error envelopes.
- **Security checklist:**
  - [x] JWT auth + ownership/authorization.
  - [x] Upload security: MIME/magic-byte validation, size caps, filename/object-key sanitization, no path traversal, safe content disposition.
  - [ ] MinIO private bucket/least-privilege credentials; no public bucket access. *(Policies `media-service-policy.json` and `image-worker-policy.json` created and wired into `minio-init`; live test pending Docker.)*
  - [x] Validation/safe errors/no-secret logging.
- **Testing checklist:**
  - [x] Unit tests (validation, service rules). *(4 files, 21/21 passing.)*
  - [ ] Integration tests (real `media_db`, MinIO, RabbitMQ; upload/retrieve/delete and invalid files). *(Test file written; pending live Docker stack.)*
  - [x] Typecheck, lint, build. *(`prisma generate`, `tsc`, `eslint .`, `npm run build` all pass.)*
- **Docker integration checklist:**
  - [x] Dockerfile (non-root, multi-stage).
  - [ ] Compose service + migrator + healthcheck + MinIO env (coordinate shared compose). *(Added to `docker-compose.yml` and `config --quiet` passed; live container build/healthcheck pending Docker Hub pulls.)*
- **Documentation checklist:**
  - [x] `services/media-service/README.md` (endpoints, upload constraints, env, MinIO config, events).
  - [x] `.env.example`/root README update coordinated; document MinIO credential approach. *(`.env.example` updated; root README update planned with integration.)*
- **Completion criteria:** Upload/retrieval/deletion verified with MinIO and metadata stored in `media_db`; upload security tested; events published; tests/typecheck/lint/build pass; container healthy in Compose; docs updated; merged to `develop`.

### 6. Image Processing Worker

- **Developer:** Meaza (Workstream B)
- **Branch:** `feature/image-processing-worker`
- **Purpose:** Background processor consuming image-processing work (via RabbitMQ events and/or BullMQ jobs) and using Sharp to generate thumbnails/display variants, optimize images, store derivatives in MinIO, and report completion/failure.
- **Dependencies:** Redis + BullMQ (Redis configured `noeviction`), RabbitMQ, MinIO, Sharp, Media Service contracts/status updates, `workers/image-processing-worker/` directory (placeholder only).
- **Implementation checklist:**
  - [x] Worker setup.
  - [ ] RabbitMQ integration. *(Consumer and retry/DLQ topology implemented; live broker verification pending Docker.)*
  - [x] Redis/BullMQ integration where appropriate. *(D-10: RabbitMQ-primary in v1; no redundant BullMQ dual queue.)*
  - [x] Sharp integration, resizing, thumbnail generation, optimization, format validation.
  - [x] Processed image storage in MinIO. *(Deterministic variant upload adapter implemented; live MinIO test pending Docker.)*
  - [x] Retry handling, failure handling, duplicate-job handling.
- **Database checklist:**
  - [x] No dedicated database required (worker owns no logical DB; Media Service owns metadata) — documented boundary.
  - [x] If any state/cache is introduced, document and keep outside other services' DBs. *(Stateless worker; no DB or cache state introduced.)*
- **API checklist:**
  - [x] No public REST API planned (background worker) — internal job/event handlers only.
  - [x] Define/document job and event payload contracts and status callbacks/events. *(Documented in `workers/image-processing-worker/README.md` and enforced via Zod schema.)*
- **Security checklist:**
  - [x] Validate incoming job/event payloads and image formats.
  - [x] Decompression-bomb/resource limits, Sharp safety settings, no arbitrary file paths.
  - [ ] MinIO least-privilege access; no secrets in logs. *(Worker adapter + log redaction ready; live verification with `image_worker` MinIO policy pending Docker.)*
  - [x] Container runs unprivileged; queue/event input treated as untrusted. *(`USER node` in `Dockerfile`.)*
- **Testing checklist:**
  - [x] Unit tests (image transforms, validation, retry logic). *(3 files, 11/11 passing.)*
  - [ ] Integration tests (real Redis/BullMQ, RabbitMQ, MinIO, sample images; failure/retry/duplicate scenarios). *(Pending live Docker stack.)*
  - [x] Typecheck, lint, build. *(`tsc`, `eslint .`, `npm run build` all pass.)*
- **Docker integration checklist:**
  - [x] Dockerfile (Sharp-compatible image, non-root, multi-stage; coordinate platform/engine).
  - [ ] Compose worker service + dependencies/healthcheck (coordinate shared compose). *(Pending Docker stack + coordination with `feature/media-service`.)*
- **Documentation checklist:**
  - [x] `workers/image-processing-worker/README.md` (jobs, events, variants, env, failure behavior).
  - [ ] Update event documentation and root README (coordinated). *(Pending integration.)*
- **Completion criteria:** End-to-end processing of uploaded images verified with real Sharp/MinIO/Redis/RabbitMQ; variants stored and events/status emitted; retry/failure/duplicate handling tested; docs/typecheck/lint/build complete; container healthy in Compose; merged to `develop`.

### 7. Comment Service

- **Developer:** Mahlet (Workstream A)
- **Branch:** `feature/comment-service`
- **Purpose:** Own comments/replies on photos and albums, moderation state if required, and comment ownership/authorization.
- **Dependencies:** `comment_db`, auth/JWT validation, Album/Media references by ID via REST/events, API Gateway (later), notification/reporting events for comments.
- **Implementation checklist:**
  - [ ] Service setup.
  - [ ] Create, retrieve, update, delete comments.
  - [ ] Comment ownership and authorization.
  - [ ] Validation, error handling.
- **Database checklist:**
  - [ ] Prisma schema and migration owned by `comment_service` in `comment_db`.
  - [ ] No cross-service DB access/foreign keys; author/album/media IDs by value.
  - [ ] Isolated test database/migrations.
- **API checklist:**
  - [ ] REST endpoints for comment CRUD/list (album/media scoped, pagination as designed).
  - [ ] Consistent envelopes/status codes/validation/errors.
- **Security checklist:**
  - [ ] JWT auth + owner/access authorization (edit/delete own comments only; resource access checks).
  - [ ] Input validation (content length/sanitization policy), safe error responses.
  - [ ] Service rate limits/headers/CORS per standards; no secrets logged.
- **Testing checklist:**
  - [ ] Unit tests.
  - [ ] Integration tests (real `comment_db` and dependent service mocks/contracts).
  - [ ] Typecheck, lint, build.
- **Docker integration checklist:**
  - [ ] Dockerfile (multi-stage, non-root).
  - [ ] Compose service + migrator + healthcheck (coordinate shared compose).
- **Documentation checklist:**
  - [ ] `services/comment-service/README.md` (endpoints, validation, authorization, events).
  - [ ] Root/env docs updates coordinated.
- **Completion criteria:** Comment CRUD and ownership/authorization verified; `comment_db` migration applied; tests/typecheck/lint/build pass; container healthy; Album/Media integration verified; docs updated; merged to `develop`.

### 8. Sharing Service

- **Developer:** Mahlet (Workstream A)
- **Branch:** `feature/sharing-service`
- **Purpose:** Own share links, public/private grants, expiring access tokens, and access audit for shared albums/media.
- **Dependencies:** `sharing_db`, auth/JWT validation, Album Service and Media Service resource checks/contracts, API Gateway (later), events for notifications/reporting.
- **Implementation checklist:**
  - [ ] Service setup.
  - [ ] Sharing permissions.
  - [ ] Album sharing and media sharing.
  - [ ] Public and private access.
  - [ ] Share links where required.
  - [ ] Permission validation.
  - [ ] Validation, error handling.
- **Database checklist:**
  - [ ] Prisma schema and migration owned by `sharing_service` in `sharing_db`.
  - [ ] No cross-service DB access/foreign keys; resource/owner IDs by value.
  - [ ] Isolated test database/migrations.
- **API checklist:**
  - [ ] REST endpoints for creating/managing/revoking shares and public share-link resolution.
  - [ ] Consistent envelopes/status codes/validation/errors.
- **Security checklist:**
  - [ ] Authorization and ownership checks on share management.
  - [ ] Unpredictable/expiring share tokens; hashed storage if applicable; access validation/auditing.
  - [ ] Do not expose private resources; safe error responses/no secret logging.
  - [ ] Rate limiting/protection for public share endpoints.
- **Testing checklist:**
  - [ ] Unit tests (permission/expiry rules).
  - [ ] Integration tests (real `sharing_db`; public/private/expired share behavior; cross-service access checks).
  - [ ] Typecheck, lint, build.
- **Docker integration checklist:**
  - [ ] Dockerfile (multi-stage, non-root).
  - [ ] Compose service + migrator + healthcheck (coordinate shared compose).
- **Documentation checklist:**
  - [ ] `services/sharing-service/README.md` (permissions, share links, expiry, examples, errors).
  - [ ] Event/env/root docs updates coordinated.
- **Completion criteria:** Sharing permissions and share links verified end-to-end with Album/Media checks; `sharing_db` migration applied; tests/typecheck/lint/build pass; container healthy; docs updated; merged to `develop`.

### 9. Notification Service

- **Developer:** Meaza (Workstream B)
- **Branch:** `feature/notification-service`
- **Purpose:** Consume domain events and deliver email notifications via Mailpit (local), maintain notification history/status, and handle retries/failures idempotently.
- **Dependencies:** `notification_db`, RabbitMQ consumers (`auth.events` and future domain events), Mailpit SMTP (`mailpit:1025`), event contracts, API Gateway (later) for notification endpoints if applicable.
- **Implementation checklist:**
  - [x] Service setup.
  - [x] RabbitMQ consumers and domain event handling. *(Live broker verification pending Docker.)*
  - [x] Email notifications with Mailpit integration. *(SMTP sender & escaped templates implemented; live Mailpit test pending Docker.)*
  - [x] Notification history and status.
  - [x] Retry handling, failure handling.
- **Database checklist:**
  - [ ] Prisma schema and migration owned by `notification_service` in `notification_db` (history/status, delivery attempts). *(Schema and migration SQL written; live migrate deploy pending Docker.)*
  - [x] No cross-service DB access/foreign keys; user/event references by ID.
  - [ ] Isolated test database/migrations. *(`setup-test-db.mjs` and `.env.test.example` created; live DB creation pending Docker.)*
- **API checklist:**
  - [x] REST endpoints for notification listing/status/read state as designed (if exposed).
  - [x] Consistent validation/error envelopes and pagination.
- **Security checklist:**
  - [x] Validate event payloads; idempotent consumption (duplicate event handling).
  - [x] No secret/PII leakage in logs/emails; Mailpit local-only SMTP config.
  - [x] User authorization for reading notifications; service headers/error safety.
- **Testing checklist:**
  - [x] Unit tests (event handlers, templates, retry/failure logic). *(2 files, 13/13 passing.)*
  - [ ] Integration tests (real `notification_db`, RabbitMQ, Mailpit; duplicate/retry scenarios). *(Pending live Docker stack.)*
  - [x] Typecheck, lint, build. *(`prisma generate`, `tsc`, `eslint .`, `npm run build` all pass.)*
- **Docker integration checklist:**
  - [x] Dockerfile (multi-stage, non-root).
  - [ ] Compose service + migrator + healthcheck + Mailpit dependency (coordinate shared compose). *(Pending Docker + shared compose coordination.)*
- **Documentation checklist:**
  - [x] `services/notification-service/README.md` (consumed events, email flows, history, env, retries).
  - [ ] Event catalog/root docs updates coordinated. *(Pending integration.)*
- **Completion criteria:** Consumes real events and delivers Mailpit emails; history/status persisted; retry/failure/duplicate behavior tested; tests/typecheck/lint/build pass; container healthy; docs updated; merged to `develop`.

### 10. Reporting Service

- **Developer:** Meaza (Workstream B)
- **Branch:** `feature/reporting-service`
- **Purpose:** Consume domain events into read-only projections and expose reporting/stats endpoints (storage usage, uploads, engagement) from its own `reporting_db`.
- **Dependencies:** `reporting_db`, RabbitMQ consumers and event contracts from auth/user/album/media/comment/sharing, API Gateway (later).
- **Implementation checklist:**
  - [x] Service setup.
  - [x] Event consumption. *(Live broker verification pending Docker.)*
  - [x] Statistics collection and reporting data processing.
  - [x] Reporting endpoints and data aggregation.
  - [x] Duplicate event handling and retry handling.
- **Database checklist:**
  - [ ] Prisma schema and migration owned by `reporting_service` in `reporting_db` (projections/aggregates). *(Schema and migration SQL written; live migrate deploy pending Docker.)*
  - [x] No cross-service DB access/foreign keys.
  - [ ] Isolated test database/migrations. *(`setup-test-db.mjs` and `.env.test.example` created; live DB creation pending Docker.)*
- **API checklist:**
  - [x] REST reporting endpoints with consistent validation/error envelopes and pagination/date filters as designed.
- **Security checklist:**
  - [x] JWT auth/authorization on reporting endpoints (as defined). *(User-owned scope only per D-14.)*
  - [x] Validate event payloads; safe aggregation and error responses; no secret logging.
  - [x] Rate limits/headers per standards; read-only behavior within owned DB. *(Helmet/CORS/strict validation implemented; gateway rate limits in Phase 5.)*
- **Testing checklist:**
  - [x] Unit tests (projection/aggregation logic). *(2 files, 9/9 passing.)*
  - [ ] Integration tests (real `reporting_db`, RabbitMQ consumer with duplicates/retries). *(Pending live Docker stack.)*
  - [x] Typecheck, lint, build. *(`prisma generate`, `tsc`, `eslint .`, `npm run build` all pass.)*
- **Docker integration checklist:**
  - [x] Dockerfile (multi-stage, non-root).
  - [ ] Compose service + migrator + healthcheck + RabbitMQ dependency (coordinate shared compose). *(Pending Docker + shared compose coordination.)*
- **Documentation checklist:**
  - [x] `services/reporting-service/README.md` (consumed events, metrics/endpoints, examples, env).
  - [ ] Event catalog/root docs updates coordinated. *(Pending integration.)*
- **Completion criteria:** Projections updated from real events with duplicate handling verified; reporting endpoints return correct aggregates; tests/typecheck/lint/build pass; container healthy; docs updated; merged to `develop`.

---

## 6. Complete System Integration

All cross-service integration tasks remain **unchecked** because only the Authentication Service
exists; auth-service's publish path is verified in isolation, but no cross-service consumers or REST
integrations exist yet.

- [ ] Authentication and User Service integration.
- [ ] User and Album Service integration.
- [ ] Album and Media Service integration.
- [ ] Media and Image Processing Worker integration.
- [ ] RabbitMQ event integration.
- [ ] Notification event integration.
- [ ] Sharing and Album Service integration.
- [ ] Comment and Album/Media integration.
- [ ] Reporting event integration.
- [x] API Gateway integration. *(Live Nginx edge `:8080` proxies `/api/*` to `api-gateway:4000`; `/internal/*` returns 404; verified with SPA and API calls.)*
- [x] Frontend and API integration. *(Verified 2026-12-24: login, profile/settings, notifications, gallery upload/detail, albums, comments, sharing/public media share, and reports against the live stack.)*
- [x] End-to-end user workflows. *(Browser flow + Playwright smoke + API checks passed against the running Compose stack.)*
- [ ] Error propagation.
- [ ] Service availability handling.
- [ ] Duplicate event handling.
- [ ] Retry behavior.
- [ ] Data consistency checks.

### Service dependencies and integration order

1. **Authentication Service baseline** — done; publishes `auth.user.registered`,
   `auth.user.email_verified`, `auth.user.password_reset`; issues JWT access tokens and refresh
   sessions.
2. **Auth reliability (outbox)** — make auth events delivery reliable before User/Notification/
   Reporting consumers depend on them.
3. **User/Profile Service** — consumes auth events / validates JWT; owns `user_db`.
4. **Album Service** — uses auth/user identity; owns `album_db`.
5. **Media Service + MinIO + Image Processing Worker** — Media owns `media_db`, uploads to MinIO,
   publishes processing events/jobs; worker uses Redis/BullMQ + Sharp + MinIO; album-media
   references via IDs/events.
6. **Sharing Service** — checks album/media access; owns `sharing_db`.
7. **Comment Service** — references album/media and author; owns `comment_db`.
8. **Notification Service** — consumes auth and domain events, sends Mailpit email, stores history
   in `notification_db`.
9. **Reporting Service** — consumes domain events into `reporting_db` projections.
10. **API Gateway** — activate routes only as each service becomes implemented, operational, and
    verified; propagate request IDs, enforce limits/timeouts, coordinate CORS.
11. **Frontend** — integrate against the API Gateway for end-to-end workflows.

---

## 7. Security Checklist (System-Wide)

This section tracks the final system-wide security review. Where a baseline is already verified for
the implemented auth-service/infrastructure, it is recorded separately from the overall review gate.

- [ ] Authentication security review. *(Baseline: auth-service security design/tests verified; final system-wide review pending.)*
- [ ] Authorization review. *(Baseline: auth/user/album/media/comment/sharing services enforce ownership or sharing checks; final system-wide review pending.)*
- [ ] JWT validation. *(Baseline: services validate JWT signature/issuer/audience/type/expiry and gateway strips identity headers; final system-wide review pending.)*
- [ ] Password security. *(Baseline: bcrypt cost configurable, password policy, no plaintext storage/logging verified in auth-service.)*
- [ ] Input validation. *(Baseline: strict zod validation across services and client forms; final system-wide review pending.)*
- [ ] File upload security. *(Baseline: media-service magic-byte validation, size/type limits, private bucket; final system-wide review pending.)*
- [ ] Image processing security. *(Baseline: Sharp worker with bounded dimensions/pixels and EXIF stripping; final system-wide review pending.)*
- [ ] API rate limiting. *(Baseline: Redis-backed per-IP rate limiting verified for auth-service; gateway/other services pending.)*
- [ ] CORS configuration. *(Baseline: allow-list configured in services and gateway; final origin review pending.)*
- [ ] HTTP security headers. *(Baseline: Helmet in services, `server_tokens off` in Nginx; final gateway/frontend review pending.)*
- [x] Database isolation. *(Verified: 8 dedicated databases/roles, PUBLIC revoked, cross-db access denied for `auth_service` → `user_db`; no cross-service FKs exist.)*
- [ ] Secrets management. *(Baseline: `.env` git-ignored, `.env.example` templates, no secrets committed, services load from env; final review of all new service configs/secrets needed.)*
- [ ] Logging redaction. *(Baseline: auth-service structured logger redacts sensitive keys and secret scan had 0 matches; final review across all services/gateway/worker.)*
- [ ] Error response safety. *(Baseline: centralized error handler prevents stack/detail leakage in auth-service; repeat for all services/gateway.)*
- [ ] RabbitMQ security. *(Baseline: custom admin user, default `guest` removed, localhost-bound management port; queue/exchange ACL review pending.)*
- [ ] Redis security. *(Baseline: requirepass enabled, localhost-only published port, AOF + noeviction; review across future worker/services.)*
- [ ] MinIO access policies. *(Baseline: private bucket, localhost-only ports; service-specific credentials/least-privilege policies not yet created.)*
- [x] Container security. *(Baseline: images pinned Node/non-root `node` user, multi-stage, infra images pinned; final system-wide review pending.)*
- [ ] Dependency vulnerability review.
- [ ] OWASP-related security review.

---

## 8. Testing and Quality Assurance

### Unit Testing

- [x] Authentication. *(12 unit files/64 tests passed; includes password, JWT, tokens, email, validators, authenticate middleware, config, templates, outbox envelope/backoff/sanitizer, confirm-channel publisher, dispatcher lifecycle/retries/fencing.)*
- [ ] User/Profile.
- [ ] Album.
- [x] Media. *(4 unit files/21 tests passed: HTTP routes/security, MediaService rules, image validator/object keys, outbox envelope/retry.)*
- [x] Image Processing Worker. *(3 unit files/11 tests passed: Sharp resizing/EXIF stripping/format validation, handler retry/DLQ/permanent error logic, backoff & object-key helpers.)*
- [ ] Comment.
- [ ] Sharing.
- [x] Notification. *(2 unit files/13 tests passed: D-12 Auth-event exclusion, HTML escaping, self-share skip, opt-out SKIPPED, duplicate protection, retry/DLQ, ownership auth, HTTP routes.)*
- [x] Reporting. *(2 unit files/9 tests passed: duplicate ack, wildcard ignore, malformed JSON/version DLQ, DB retry/DLQ, UTC date bucket, HTTP auth/validation/404.)*
- [x] Frontend. *(15 test files / 37 tests pass via `npm run verify`; includes shared/auth/profile/notifications and albums/media/comments/sharing/reporting feature tests.)*

### Integration Testing

- [x] Database integration. *(Auth-service integration tests against real isolated `auth_db_test`; migrations verified; outbox atomic persistence/claims/leases/fencing/cleanup covered.)*
- [x] Redis integration. *(Auth-service rate-limit tests exercise real Redis limiter, keys, 429 behavior.)*
- [x] RabbitMQ integration. *(Auth-service event tests drive the real outbox dispatcher against the broker, consume via temporary queue, and verify persistent confirm-channel delivery, envelope/AMQP properties, outage persistence then reconnect with stable eventId/occurredAt, and `PUBLISHED` state; `auth.events` exchange verified.)*
- [x] Mailpit integration. *(Auth-service tests verify real SMTP delivery, links/tokens, generic responses/no email cases.)*
- [ ] MinIO integration.
- [ ] Inter-service REST integration.
- [ ] Event-driven integration. *(Auth-service publisher verified individually; cross-service producer/consumer integration pending.)*
- [ ] API Gateway integration.

### End-to-End Testing

- [x] User registration and login. *(Auth pages + live API/browser login verified.)*
- [x] Email verification. *(Live auth flow verified with Mailpit local email.)*
- [x] Album creation. *(Verified in browser flow and Playwright E2E.)*
- [x] Image upload. *(Verified in browser flow with progress indicator.)*
- [x] Image processing. *(Upload processed to READY with thumbnail/display variants.)*
- [x] Image viewing. *(Gallery cards, details, public media share rendering verified.)*
- [x] Comments. *(Media and album comments created/rendered; component tests cover edit/delete/replies.)*
- [x] Sharing. *(Public media share creation + anonymous viewing and shared list verified.)*
- [x] Notifications. *(Notifications page verified; account tests pass.)*
- [x] Reporting. *(Reports summary/storage/activity verified in browser.)*

*(Full-stack verification performed 2026-12-24 against the running Docker Compose stack at
`http://127.0.0.1:8080`; automated browser smoke in `client/e2e/` passes 2/2.)*

### Quality Checks

- [x] Typecheck (project-wide; auth-service baseline and frontend `npm run typecheck` pass; backend service suites verified per README).
- [x] Lint (project-wide; auth-service baseline and frontend `npm run lint` pass; backend service suites verified per README).
- [x] Build (project-wide; auth-service baseline and frontend `npm run build` pass; full Compose images build/run).
- [x] Test coverage review. *(Frontend Vitest/RTL/MSW suite: 15 files / 37 tests; feature unit suites passing per service READMEs.)*
- [ ] Dependency review.
- [x] Docker Compose validation. *(Verified `docker compose config --quiet` passes for current Compose services; rerun whenever shared compose changes.)*
- [x] Full system health verification. *(All containers healthy/running 2026-12-24; Nginx edge serves SPA and proxies `/api/*` to gateway.)*

---

## 9. Documentation and Final Delivery

- [x] Root README. *(Updated for full-stack Compose stack and merged frontend.)*
- [x] Architecture documentation. *(README Architecture section + `docs/DEVELOPMENT_STANDARDS.md`; extend with detailed inter-service design as needed.)*
- [x] Database documentation. *(Database ownership/isolation in `docs/DOCKER_INFRASTRUCTURE.md`; auth schema in `services/auth-service/README.md`; extend for future service schemas.)*
- [ ] API documentation. *(Only Authentication Service API is documented so far in `services/auth-service/README.md`; full-system API reference pending.)*
- [x] Authentication documentation. *(`services/auth-service/README.md` covers all auth endpoints, validation, errors, examples, security, schema, events, Redis, email, Docker, tests, limitations.)*
- [x] Service-specific documentation. *(READMEs exist for all services, the image-processing worker, and `client/`.)*
- [ ] Event documentation. *(Auth events and reliability limitations documented; full cross-service event catalog/contracts pending.)*
- [x] Docker setup documentation. *(`docs/DOCKER_INFRASTRUCTURE.md`, root README local stack section, auth-service README Docker section.)*
- [x] Environment setup documentation. *(`.env.example`, `.env.test.example`, root README, auth-service README; update per new service.)*
- [x] Development instructions. *(README quick start + `docs/DEVELOPMENT_STANDARDS.md` + auth-service host-dev instructions.)*
- [x] Testing instructions. *(Auth-service README §13 documents unit/integration tests and isolated test DB setup.)*
- [x] Troubleshooting guide. *(`docs/DOCKER_INFRASTRUCTURE.md` §16 troubleshooting table.)*
- [ ] System deployment instructions. *(Full-stack Compose startup/verification instructions for all services/worker/frontend pending.)*
- [ ] Final project demonstration preparation.

> Documentation drift noted: `docs/DOCKER_INFRASTRUCTURE.md` still says microservices are not part of
> `docker-compose.yml` and refers to auth-service emails in the future (written before auth-service
> implementation). Root README is current. This tracker task intentionally did not modify existing
> documentation; reconcile the Docker guide when updating docs next.

---

## 10. Developer Ownership and Git Workflow

### Ownership summary

| Owner | Backend workstreams | Feature branches |
| --- | --- | --- |
| **Mahlet** | A1 Authentication reliability, A2 User/Profile, A3 Album, A4 Comment, A5 Sharing | `feature/auth-event-reliability`, `feature/user-service`, `feature/album-service`, `feature/comment-service`, `feature/sharing-service` |
| **Meaza** | B1 Media, B2 Image Processing Worker, B3 Notification, B4 Reporting, B5 API Gateway | `feature/media-service`, `feature/image-processing-worker`, `feature/notification-service`, `feature/reporting-service`, `feature/api-gateway` |
| **Mahi (Mahlet)** | Foundation, auth, profile, notifications, shared files/docs | Frontend foundation/account branches |
| **Meaza** | Albums, media, comments, sharing, reporting, E2E | `feature/frontend-gallery` |
| **Shared** | Infrastructure, integration, security review, final testing, final documentation; coordinate shared files | Use feature branches for shared work; do not rewrite shared infra independently |

### Git collaboration rules

1. `main` is the stable branch.
2. `develop` is the integration branch.
3. Every feature branch must start from the latest `develop`.
4. Each developer owns their assigned service implementation.
5. Do not work on the same service simultaneously.
6. Coordinate changes to shared files.
7. Do not independently rewrite `docker-compose.yml`.
8. Do not independently modify shared environment configuration.
9. Do not commit secrets.
10. Use Conventional Commits.
11. Do not include step or phase numbers in branch names or commit messages.
12. Run tests, lint, typecheck, and build before requesting a merge.
13. Review the diff before committing.
14. Do not push automatically.
15. Do not merge automatically.
16. Do not merge unfinished work into `main`.

### Commit message examples

- `feat(auth): add transactional outbox`
- `feat(user): implement user profile service`
- `feat(album): implement album service`
- `feat(media): implement media service`
- `feat(worker): implement image processing worker`
- `feat(comment): implement comment service`
- `feat(sharing): implement sharing service`
- `feat(notification): implement notification service`
- `feat(reporting): implement reporting service`
- `feat(gateway): configure API gateway routing`

### Shared-file coordination

- `docker-compose.yml`, `.env.example`, root `README.md`, `docs/`, and `PROGRESS.md` are shared.
- When a service needs new Compose services, ports, env variables, or migrations, coordinate with the
  other developer before editing shared files; keep each change scoped and reviewed together with
  the owning service feature branch.
- **Never commit `.env`, `.env.test`, passwords, JWT secrets, tokens, or connection strings with
  real credentials.**

### Environment Variable Ownership Split (`.env.example` — 116 vars: 58 / 58)

All variables are local Docker Compose values (**no external API keys**). Secrets marked `[SECRET]`
should be strong random URL-safe strings (`letters`, `digits`, `-`, `_`) kept only in each
developer's git-ignored `.env` (never committed or pushed).

| Metric | Mahlet (Workstream A) | Meaza (Workstream B) |
| --- | --- | --- |
| **Total variables** | **58** | **58** |
| **Secret variables (`[SECRET]`)** | **9** | **10** |
| **Non-secret config / ports / flags** | **49** | **48** |

#### Mahlet — 58 variables (9 secrets)

- **PostgreSQL Admin & Workstream A DBs (18 vars, 6 secrets):**
  `POSTGRES_ADMIN_USER`, `POSTGRES_ADMIN_PASSWORD` **[SECRET]**, `POSTGRES_HOST_PORT`,
  `AUTH_DB_NAME`, `AUTH_DB_USER`, `AUTH_DB_PASSWORD` **[SECRET]**,
  `USER_DB_NAME`, `USER_DB_USER`, `USER_DB_PASSWORD` **[SECRET]**,
  `ALBUM_DB_NAME`, `ALBUM_DB_USER`, `ALBUM_DB_PASSWORD` **[SECRET]**,
  `COMMENT_DB_NAME`, `COMMENT_DB_USER`, `COMMENT_DB_PASSWORD` **[SECRET]**,
  `SHARING_DB_NAME`, `SHARING_DB_USER`, `SHARING_DB_PASSWORD` **[SECRET]**
- **Redis (5 vars, 1 secret):**
  `REDIS_PASSWORD` **[SECRET]**, `REDIS_HOST_PORT`, `REDIS_HOST`, `REDIS_PORT`, `REDIS_KEY_PREFIX`
- **Auth, JWT & App Settings (12 vars, 2 secrets):**
  `AUTH_SERVICE_HOST_PORT`, `PORT`, `DATABASE_URL` **[SECRET]** *(must match `AUTH_DB_PASSWORD`)*,
  `JWT_SECRET` **[SECRET]** *(min 32 chars)*, `JWT_ISSUER`, `JWT_AUDIENCE`,
  `ACCESS_TOKEN_TTL_SECONDS`, `REFRESH_TOKEN_TTL_SECONDS`,
  `EMAIL_VERIFICATION_TOKEN_TTL_SECONDS`, `PASSWORD_RESET_TOKEN_TTL_SECONDS`,
  `BCRYPT_SALT_ROUNDS`, `APP_BASE_URL`
- **Transactional Outbox (8 vars):**
  `OUTBOX_MAX_ATTEMPTS`, `OUTBOX_RETRY_BASE_MS`, `OUTBOX_RETRY_MAX_MS`,
  `OUTBOX_POLL_INTERVAL_MS`, `OUTBOX_BATCH_SIZE`, `OUTBOX_CONFIRM_TIMEOUT_MS`,
  `OUTBOX_CLAIM_LEASE_MS`, `OUTBOX_RETENTION_DAYS`
- **Rate Limits (9 vars):**
  `RATE_LIMIT_ENABLED`, `RATE_LIMIT_WINDOW_MS`, `RATE_LIMIT_REGISTER_MAX`, `RATE_LIMIT_LOGIN_MAX`,
  `RATE_LIMIT_REFRESH_MAX`, `RATE_LIMIT_PASSWORD_RESET_MAX`, `RATE_LIMIT_VERIFICATION_MAX`,
  `RATE_LIMIT_READ_MAX`, `RATE_LIMIT_WRITE_MAX`
- **Workstream A Service Ports & Redis Namespaces (6 vars):**
  `USER_SERVICE_HOST_PORT`, `ALBUM_SERVICE_HOST_PORT`, `COMMENT_SERVICE_HOST_PORT`,
  `SHARING_SERVICE_HOST_PORT`, `USER_SERVICE_REDIS_KEY_PREFIX`, `ALBUM_SERVICE_REDIS_KEY_PREFIX`

#### Meaza — 58 variables (10 secrets)

- **Workstream B DBs (9 vars, 3 secrets):**
  `MEDIA_DB_NAME`, `MEDIA_DB_USER`, `MEDIA_DB_PASSWORD` **[SECRET]**,
  `NOTIFICATION_DB_NAME`, `NOTIFICATION_DB_USER`, `NOTIFICATION_DB_PASSWORD` **[SECRET]**,
  `REPORTING_DB_NAME`, `REPORTING_DB_USER`, `REPORTING_DB_PASSWORD` **[SECRET]**
- **RabbitMQ (6 vars, 2 secrets):**
  `RABBITMQ_USER`, `RABBITMQ_PASSWORD` **[SECRET]**, `RABBITMQ_AMQP_HOST_PORT`,
  `RABBITMQ_MANAGEMENT_HOST_PORT`, `RABBITMQ_URL` **[SECRET]** *(must match `RABBITMQ_PASSWORD`)*,
  `RABBITMQ_EXCHANGE`
- **MinIO Root & Scoped Accounts (10 vars, 3 secrets):**
  `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` **[SECRET]** *(min 8 chars)*,
  `MINIO_API_HOST_PORT`, `MINIO_CONSOLE_HOST_PORT`, `MINIO_BUCKET`, `MINIO_REGION`,
  `MINIO_MEDIA_ACCESS_KEY`, `MINIO_MEDIA_SECRET_KEY` **[SECRET]** *(min 8 chars)*,
  `MINIO_WORKER_ACCESS_KEY`, `MINIO_WORKER_SECRET_KEY` **[SECRET]** *(min 8 chars)*
- **Mailpit & SMTP (8 vars):**
  `MAILPIT_SMTP_HOST_PORT`, `MAILPIT_UI_HOST_PORT`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`,
  `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`
- **Nginx, Gateway, Ports, Cross-Cutting & Internal Auth (12 vars, 2 secrets):**
  `NGINX_HOST_PORT`, `API_GATEWAY_HOST_PORT`, `MEDIA_SERVICE_HOST_PORT`,
  `NOTIFICATION_SERVICE_HOST_PORT`, `REPORTING_SERVICE_HOST_PORT`, `CORS_ORIGINS`, `LOG_LEVEL`,
  `TRUST_PROXY`, `INTERNAL_CALLBACK_TOKEN` **[SECRET]** *(min 32 chars)*,
  `INTERNAL_SERVICE_TOKEN` **[SECRET]** *(min 32 chars)*,
  `COMMENT_SERVICE_REDIS_KEY_PREFIX` *(50/50 split balance)*,
  `SHARING_SERVICE_REDIS_KEY_PREFIX` *(50/50 split balance)*
- **Media Upload & Worker Limits (5 vars):**
  `MAX_UPLOAD_BYTES`, `MAX_IMAGE_WIDTH`, `MAX_IMAGE_HEIGHT`, `MAX_IMAGE_PIXELS`,
  `MEDIA_RABBITMQ_EXCHANGE`
- **API Gateway Route Flags (8 vars):**
  `ENABLE_AUTH_ROUTE`, `ENABLE_USER_ROUTE`, `ENABLE_ALBUM_ROUTE`, `ENABLE_MEDIA_ROUTE`,
  `ENABLE_COMMENT_ROUTE`, `ENABLE_SHARING_ROUTE` *(keep `false` until live verification)*,
  `ENABLE_NOTIFICATION_ROUTE`, `ENABLE_REPORTING_ROUTE`

### Progress update rules

1. Update the corresponding checklist in this file whenever implementation is completed.
2. Record the responsible developer.
3. Record the relevant branch and commit.
4. Record the tests performed.
5. Mark `[x]` only after successful verification.
6. Leave unfinished integration work unchecked even if individual services are complete.
7. Do not mark an entire service complete just because basic endpoints work; all completion criteria
   (implementation, database, API, security, tests, Docker, documentation) must be met.

---

## Known Limitations and Unresolved Technical Decisions

### Known limitations in completed work

- **Authentication Service events are at-least-once, not exactly-once:** committed events are
  durably persisted in `auth_outbox_events` and published via a confirm-channel dispatcher with
  retries/backoff and fencing; duplicates with the same `eventId` can occur across crash/confirm
  timeout windows, so consumers must deduplicate by `eventId` and tolerate out-of-order delivery.
  Terminal `FAILED` rows (permanent envelope errors or exhausted attempts) are retained as a
  quarantine and require manual inspection/replay documented in the service README; cleanup removes
  only `PUBLISHED` rows older than the retention window. No RabbitMQ DLQ/consumer topology exists
  yet.
- **Access tokens are stateless until expiry:** logout/logout-all/reset revoke refresh sessions
  immediately, but already-issued access tokens remain valid until TTL expiry (default 15 min).
  Re-evaluate under the final security design.
- **Refresh reuse tracking:** only the immediately previous refresh token hash is stored per
  session; older tokens fail as invalid without triggering session revocation.
- **Rate limiting is per-IP only:** no per-account lockout/CAPTCHA; shared NATs share limits.
- **No scheduled cleanup** for expired auth sessions/tokens yet.
- **No admin/account-status change endpoint** yet; `auth.user.account_status_changed` is reserved
  only and never emitted.
- **Registration email failure:** account is created (unverified), `auth.user.registered` is
  committed to the outbox, and request returns `503 EMAIL_DELIVERY_FAILED`; recoverable via resend.
- **MinIO images:** uses pinned community images `alpine/minio:RELEASE.2025-10-15T17-29-55Z` and
  `bitnamilegacy/minio-client:2025.7.21-debian-12-r3` because official MinIO community image names
  were removed (documented in `docs/DOCKER_INFRASTRUCTURE.md`).
- **Service-specific MinIO credentials/policies** do not exist yet; the media service currently
  would rely on local root credentials until a dedicated user/policy is provisioned.

### Unresolved technical decisions / assumptions

1. **API Gateway implementation shape:** `README.md` describes an `api-gateway` microservice and
   Nginx in front, `services/api-gateway/` exists as a placeholder, `default.conf` shows a commented
   `api_gateway:4000` upstream, while Workstream B5 assigns "Nginx gateway configuration" and
   routing to Meaza. Decide whether the API Gateway is a Node service behind Nginx, pure Nginx
   config, or both; finalize gateway ports/upstreams before implementing B5.
2. **Service ports and contracts:** only auth-service uses host port 4001; remaining service
   ports, request/response contracts, pagination envelopes, and error details must be finalized
   before gateway/frontend integration.
3. **Event catalog and delivery semantics:** auth events exist with a transactional outbox,
   at-least-once delivery, stable `eventId`, retry/backoff, and manual `FAILED` replay; full list of
   remaining domain events, payload versions, idempotency keys, and DLQ/consumer strategy must be
   agreed across both workstreams. The auth outbox is the reference pattern for other services.
4. **MinIO least-privilege access:** whether to provision dedicated MinIO users/policies per
   service/bucket prefix or use shared root credentials locally; decide before media/worker
   implementation.
5. **Requirements/NFR artifacts:** formal requirements documents are absent; the existing
   `README.md`/standards docs serve as the current baseline. Decide whether to create dedicated
   requirements/NFR docs.
6. **Frontend ownership and technical decisions:** resolved — split documented in
   [`docs/FRONTEND_OWNERSHIP.md`](docs/FRONTEND_OWNERSHIP.md); React 19 + TypeScript + Vite 8 +
   Tailwind CSS 4, TanStack Query, React Hook Form + Zod, shared API client, Vitest/RTL/MSW, and
   Playwright E2E are implemented and verified.
7. **Image processing specifications:** upload size limits, allowed formats, thumbnail/display
   variant dimensions, optimization formats (e.g. WebP/AVIF), and Sharp security/resource limits
   need concrete values.
8. **Account lifecycle semantics:** profile deletion vs deactivation vs auth account deletion,
   data retention, and cleanup scheduling need a cross-service design.
9. **Sharing semantics:** share-link expiry defaults, token storage/validation details, and public
   access model need final design.
10. **Coverage and vulnerability tooling:** no coverage thresholds or dependency vulnerability
    review process has been configured yet.
11. **Documentation drift:** `docs/DOCKER_INFRASTRUCTURE.md` still states auth-service is future
    work and infra-only Compose; update while keeping it accurate as services are added.

---

## Discrepancies and Assumptions Found During Inspection

> **Reconciled 2026-12-24:** the earlier inspection snapshot below (auth-only repository, empty
> `client/`, placeholder services) is historical. Current verified state: all backend services,
> worker, API Gateway, and the full React client are implemented and merged on `develop`
> (`a7db8b3`, including PR #16 album public-sharing support); the complete Compose stack is running
> healthy; frontend `npm run verify` passes (15 test files / 37 tests); Playwright E2E smoke passes
> 2/2; and live browser/API flows cover auth, profile/settings, notifications, gallery
> upload/viewing, albums, comments, sharing (public album and media shares), and reports.

- **Requirements/NFR docs:** Repository has architecture/standards/README narrative but no formal
  requirements documents; those foundation checkboxes are left unchecked rather than assumed
  complete.
- **Public share support:** Album and Media share-token endpoints plus `INTERNAL_SERVICE_TOKEN`
  internal access checks support anonymous public album and media viewing.
- **Documentation drift:** `docs/DOCKER_INFRASTRUCTURE.md` may still contain older auth-only
  wording; root README and frontend docs were updated with the final frontend integration.
- **Security review:** service-level baselines exist (see Section 7), but the final system-wide
  security review remains open.
- **Git state at final verification:** `develop` at `a7db8b3`; local integration/test fixes were
  uncommitted at the time of this update.

---

## P11 Completion, Admin Console & UX Update (2026-12-27)

Verified on branch `feature/p11-completion` (based on `3dc1895`) with all 17 containers running in
Docker Compose (`http://localhost:8080`, Mailpit at `:8025`):

- [x] **Albums by purpose & real cover previews:** Added `AlbumPurpose` enum (`EXHIBITION`, `WEDDING`, `FRIENDS`, `INDIVIDUAL`, `GROUP`, `OTHER`), migration, filtering, and real WebP thumbnail collage covers (`AlbumCardCover.tsx`) with `shareAlbumId` support.
- [x] **Collaborator photo access fix:** Updated `album-service` internal membership endpoint to return `ownerId` and `media-service` access checks so album owners can view and download collaborator photos added to their shared albums (`media-service` unit tests: 29/29 passed).
- [x] **QR codes for share links:** Added client-side QR code display and PNG download in `ShareResourceDialog.tsx` and `PublicSharePage.tsx` (`qrcode.react`).
- [x] **New-photo notifications & reporting sync:** Subscribed `notification-service` to `media.processing_completed` and `album.media_added`, and wired `notification.sent` / `notification.failed` publishing to RabbitMQ `notification.events` (`notification-service` unit tests: 13/13 passed; existing sent notification backfilled).
- [x] **Views, downloads, purpose analytics & exports:** Added `media.viewed`, `media.downloaded`, `album.viewed`, `report_export_logs` migration, Excel (`.xlsx`), CSV, and PDF print exports (`reporting-service` unit tests: 9/9 passed).
- [x] **Two roles & dedicated Admin Console (`/admin`):** Added `USER`/`ADMIN` roles (`promote-admin.mjs` CLI), admin user/session APIs in `auth-service` (`GET /api/v1/auth/admin/users`, status/role updates, revoke sessions), system-wide analytics/export APIs in `reporting-service`, dedicated `/admin` UI (Overview, Users, System analytics tabs via sidebar), and role-based route separation.
- [x] **UI/UX polish & Dark Mode:** Added system-wide Dark Mode with header toggle (`ThemeContext` + `ThemeToggle` + pre-paint script), sign-in password visibility eye toggle, `PageHeader` long-filename wrapping, balanced 3×3 user summary grid, and removed duplicate admin tab bar and sidebar accent bars.
- [x] **Contracts & CI/CD:** Added and YAML-validated `docs/contracts/openapi.yaml` (updated with admin & export endpoints) and `docs/contracts/asyncapi.yaml`, `.gitattributes` LF rule for `*.sh`, and `.github/workflows/ci.yml`.
- [x] **Local typecheck cleanup:** Installed local `node_modules` and generated Prisma client for `services/auth-service` (`tsc` 0 errors, clearing VS Code `tsconfig.json` visual error).
- [ ] **Remaining non-code submission items:** Commit/push `feature/p11-completion` and open PR (verify GitHub Actions green), finalize 8–12 page report (UML diagram, citations, AI disclosure) + Figma/tool output links, and use synthetic data for screenshots/demo.
