# Album Service (`services/album-service`)

The Album Service is the authoritative owner of album metadata, album membership, and media ordering
for the Photo Gallery System. It is a strict-TypeScript microservice (Express 5, Prisma 6, PostgreSQL,
Redis, RabbitMQ) listening on port `4003` by default.

- **Owns only:** PostgreSQL database `album_db` (role `album_service`). It never reads or writes
  `auth_db`, `user_db`, `media_db`, or any other service's database, and it creates no cross-service
  foreign keys. `ownerId` and `mediaId` are stored as UUID values.
- **Talks to:** its own PostgreSQL database, Redis (distributed rate limiting and readiness),
  RabbitMQ (transactional outbox publisher and `media.deleted` consumer), and Media Service
  (`GET /api/v1/media-items/:mediaId`) for membership validation.
- **Uses:** verified Auth Service access tokens (JWT `sub` is the caller identity; `X-User-Id` is
  never trusted).
- **Scope boundary (v1):** owner-only access. Public/shared access, shares, and Sharing Service
  integration are intentionally not implemented. There are no Nginx/gateway routes in this service
  directory, and the shared Compose file, gateway, and other services are untouched.

---

## 1. Architecture

```text
services/album-service/
├── prisma/
│   ├── schema.prisma                        # Album, AlbumMedia, ProcessedMediaEvent, AlbumOutboxEvent
│   ├── migrations/20261222120000_init/      # additive initial schema migration
│   └── migrations/20261222130000_add_outbox_retention_index/ # additive retention index
├── scripts/
│   └── setup-test-db.mjs                    # idempotent creation of isolated album_db_test
├── src/
│   ├── app.ts                               # Express app factory; never starts background workers
│   ├── server.ts                            # startup, consumer/outbox lifecycle, graceful shutdown
│   ├── config/index.ts                      # fail-fast Zod-validated environment config
│   ├── load-env.ts                          # host-side dotenv loading (root .env then local .env)
│   ├── controllers/                         # thin HTTP adapters (album, health)
│   ├── routes/                              # /health and /api/v1/albums routers
│   ├── middleware/                          # request id/context, auth, strict validation, rate limit, errors
│   ├── validators/album.validators.ts       # strict Zod body/params/query schemas
│   ├── services/
│   │   ├── album.service.ts                 # business rules, row locks, transactions, outbox writes
│   │   ├── media.client.ts                  # injectable Media Service HTTP validation client
│   │   ├── media-events.service.ts          # media.deleted cleanup + idempotency ledger
│   │   └── health.service.ts                # liveness/readiness dependency checks
│   ├── repositories/                        # PostgreSQL data access (albums, membership, outbox, ledger)
│   ├── events/
│   │   ├── types.ts                         # exact album event names and payload types
│   │   ├── envelope.ts                      # envelope serialization + payload validation
│   │   ├── media-events.schema.ts           # Media event envelope/schema parser
│   │   ├── outbox-dispatcher.ts             # claim/publish/retry/quarantine loop
│   │   ├── outbox-repository.ts             # FOR UPDATE SKIP LOCKED claim + fenced transitions
│   │   ├── outbox-errors.ts / outbox-retry.ts
│   ├── consumers/media-events.consumer.ts   # RabbitMQ media.deleted consumer + retry/DLQ topology
│   ├── lib/                                 # logger with redaction, Prisma, Redis, RabbitMQ, shutdown
│   ├── types/express.d.ts                   # Request augmentations (auth, requestId)
│   └── utils/                               # JWT, UUID, errors, pagination, Prisma error, retry helpers
├── tests/
│   ├── unit/                                # config, app, auth/JWT, validators, events, consumer, health
│   ├── integration/                         # REST, concurrency, rollback, outbox, media events, health, rate limit
│   └── helpers/                             # isolated DB/Redis lifecycle, signed tokens, Media stub, AMQP helpers
├── Dockerfile                               # multi-stage base/deps/build/migrator/runtime
├── .dockerignore
├── .env.test.example
├── eslint.config.mjs
├── vitest.config.mts
├── tsconfig.json
└── tsconfig.build.json
```

`src/app.ts` exports `createApp()`/`app` and constructs middleware/routes only. It does not connect
the RabbitMQ consumer or start the outbox dispatcher; those are started by `src/server.ts`, which
also installs graceful shutdown handling.

### Database ownership and schema

Owned exclusively by this service in `album_db`:

| Table / Prisma model | Purpose and key fields |
| --- | --- |
| `albums` (`Album`) | UUID `id` (exposed as `albumId`), UUID `owner_id` (by value, no cross-DB FK), `title` max 120, nullable `description` max 2000, timestamps, nullable `deleted_at` for soft delete |
| `album_media` (`AlbumMedia`) | Authoritative membership and ordering. Composite PK `(album_id, media_id)`; internal FK to `albums.id` with `ON DELETE CASCADE`; unique `(album_id, position)`; `media_id` is a value, never a cross-service FK; `position` is contiguous 0-based; `added_at` |
| `processed_media_events` (`ProcessedMediaEvent`) | Idempotency ledger and persistent deletion tombstone ledger for consumed Media events: `event_id` UUID PK, `event_type`, `event_version`, nullable `media_id`, `processed_at`. Rows are not purged, so a recorded `media.deleted` event permanently blocks re-adding that media id. |
| `album_outbox_events` (`AlbumOutboxEvent`) | Transactional outbox: `event_id` UUID PK, monotonic `sequence`, `event_type`, `event_version`, nullable `correlation_id`, `occurred_at`, JSON `payload`, status (`PENDING`/`PROCESSING`/`PUBLISHED`/`FAILED`), attempt/next-attempt fields, lease/lock fields, `last_error`, timestamps. `idx_album_outbox_published_retention` supports retention cleanup. |

Migrations are additive: `prisma/migrations/20261222120000_init/migration.sql` creates the schema and
`prisma/migrations/20261222130000_add_outbox_retention_index/migration.sql` adds the published-row
retention index. Deploy with `npx prisma migrate deploy`; never use `prisma migrate reset` or
drop/reset databases. Config rejects any `DATABASE_URL` whose database name is not exactly `album_db`
(development/production) or `album_db_test` (`NODE_ENV=test`).

---

## 2. REST API

All routes are under `/api/v1/albums` except health probes. Every album route requires a valid
`Authorization: Bearer <access-token>` whose verified `sub` is the caller/owner. Request bodies,
query strings, and params are strictly validated with Zod; unknown fields and server-owned fields
(such as `ownerId`, `position`, timestamps) are rejected with `400 VALIDATION_ERROR`. Errors use the
standard envelope `{ "error": { "code", "message", "details", "requestId" } }`. Success bodies use
`{ "data": ... }` or `{ "data": [...], "meta": PaginationMeta }`.

Pagination: `page` defaults to `1`, `pageSize` defaults to `20` and is capped at `100`. Album lists
support `sortBy=createdAt|updatedAt|title` (default `createdAt`) and `sortOrder=asc|desc` (default
`desc`) with a deterministic `id` tiebreaker. Album media lists are ordered by `position`.

| Method | Path | Description / success response |
| --- | --- | --- |
| `POST` | `/api/v1/albums` | Create album. Body: `{ title, description? }` (`strict`). `201 { data: Album }` |
| `GET` | `/api/v1/albums` | List caller-owned active albums with pagination/sorting. `200 { data: Album[], meta }` |
| `GET` | `/api/v1/albums/:albumId` | Get one active owned album. `200 { data: Album }` |
| `PATCH` | `/api/v1/albums/:albumId` | Update `title` and/or `description` (at least one). `200 { data: Album }` |
| `DELETE` | `/api/v1/albums/:albumId` | Soft delete, remove membership, emit `album.deleted`. `204` |
| `GET` | `/api/v1/albums/:albumId/media` | List membership ordered by `position`. `200 { data: AlbumMedia[], meta }` |
| `POST` | `/api/v1/albums/:albumId/media` | Validate media with Media Service, append at next position. Body: `{ mediaId }`. `201 { data: { albumId, mediaId, position, addedAt } }` |
| `DELETE` | `/api/v1/albums/:albumId/media/:mediaId` | Remove membership and compact positions without emitting a reorder event. `204` |
| `PUT` | `/api/v1/albums/:albumId/media/order` | Authoritatively reorder complete membership. Body: `{ orderedMediaIds }`. Emits `album.media_reordered` on every successful call. `200 { data: { albumId, orderedMediaIds, reorderedAt } }` |
| `GET` | `/health` | Liveness; does not touch dependencies. `200` safe status fields |
| `GET` | `/health/ready` | Readiness; `200` when ready, `503` otherwise, with only `up`/`down` flags |

`Album` shape: `{ albumId, ownerId, title, description, createdAt, updatedAt }`.

### Ownership and error behavior

- Missing/invalid/expired tokens return `401` (`UNAUTHENTICATED` or `TOKEN_EXPIRED`).
- Accessing or mutating another user's album returns `403 FORBIDDEN` (existence is not disclosed
  beyond that check for an active album; missing/soft-deleted albums return `404 NOT_FOUND`).
- Adding media already in the album returns `409 CONFLICT`.
- Adding media whose `media.deleted` tombstone has been recorded returns `409 CONFLICT`; deletion
  tombstones are retained in `processed_media_events`.
- Reorder with duplicate media IDs returns `400 VALIDATION_ERROR`; a valid set that does not exactly
  match current membership returns `409 CONFLICT`.
- Body larger than 16 KB returns `413 PAYLOAD_TOO_LARGE`; malformed JSON returns `400`.
- Rate limiting uses Redis with fail-closed behavior and returns `429 RATE_LIMITED` (or `500` safe
  envelope if the Redis store fails).
- Service-specific documented error code: `MEDIA_NOT_FOUND` (`404`).

### Media Service validation mapping

Before adding membership, Album Service calls `GET {MEDIA_SERVICE_URL}/api/v1/media-items/:mediaId`,
forwarding the caller's verified `Authorization` header and the fresh request id generated by Album
Service for the current request (also returned as `x-request-id`). A caller-supplied `X-Request-Id` is
not trusted or forwarded; trusted gateway propagation remains unresolved decision D-03. The timeout
covers response headers, body consumption, JSON parsing and validation. The client is injectable for
tests. Mapping:

| Media Service outcome | Album API result |
| --- | --- |
| `200` with matching `mediaId`, matching `ownerId`, status `PENDING`/`PROCESSING`/`READY` | allowed |
| `200` with status `FAILED` | `409 CONFLICT` |
| `200` with mismatched `ownerId` | `403 FORBIDDEN` |
| `401` / `403` from Media | `403 FORBIDDEN` |
| `404` from Media | `404 MEDIA_NOT_FOUND` |
| Timeout, network error, `5xx`, malformed response, unexpected status | `503 SERVICE_UNAVAILABLE` |

Media Service itself is never a readiness dependency; Album remains able to serve owner APIs while
Media is unavailable.

---

## 3. Events

### Published album events (transactional outbox)

All album mutations write their outbox row in the same PostgreSQL transaction as the state change.
Every event uses the shared envelope:

```json
{
  "eventId": "<uuid>",
  "eventType": "<event-type>",
  "occurredAt": "<ISO-8601-UTC>",
  "service": "album-service",
  "version": 1,
  "correlationId": "<optional request id>",
  "data": { }
}
```

Routing key equals `eventType`; exchange is `RABBITMQ_EXCHANGE` (default `album.events`, durable
topic). Messages are persistent JSON with broker properties `messageId = eventId`, `type = eventType`,
`appId = album-service`, `timestamp`, and optional `correlationId`.

| Event | Trigger | `data` fields |
| --- | --- | --- |
| `album.created` | Album created | `albumId`, `ownerId`, `title`, `createdAt` |
| `album.updated` | Real metadata change | `albumId`, `ownerId`, `changedFields`, `updatedAt` |
| `album.deleted` | Album soft-deleted (membership removed) | `albumId`, `ownerId`, `deletedAt` |
| `album.media_added` | Media attached | `albumId`, `mediaId`, `ownerId`, `position`, `addedAt` |
| `album.media_removed` | Media detached via Album API | `albumId`, `mediaId`, `ownerId`, `removedAt` |
| `album.media_reordered` | Successful reorder call | `albumId`, `ownerId`, `orderedMediaIds`, `reorderedAt` |

`album.updated` is emitted only when at least one supplied field actually changes. Album deletion
emits only `album.deleted` (no per-media removal events). Removing media via Album API compacts
positions without emitting `album.media_reordered`. Reorder always emits `album.media_reordered` on
success, even if the order is unchanged.

Outbox dispatch uses confirm-channel publishing, `FOR UPDATE SKIP LOCKED` claim batches, lock-token
fencing, exponential backoff with jitter for transient failures, and quarantine to `FAILED` after
`OUTBOX_MAX_ATTEMPTS` or permanent serialization/validation failures. Errors are sanitized/redacted
before persistence and logging. Published rows are retained for `OUTBOX_RETENTION_DAYS` and cleaned
by a bounded catch-up loop at most once per hour per dispatcher instance: each cycle drains up to 50
`OUTBOX_BATCH_SIZE`-sized deletion transactions, stopping early when a batch removes fewer than
`OUTBOX_BATCH_SIZE` rows. Each short deletion transaction uses `FOR UPDATE SKIP LOCKED`, so concurrent
dispatcher instances clean safely; cleanup errors are logged and leave the cadence timer unchanged so
the next poll retries.

### Consumed Media events (`media.deleted`)

- Exchange: `media.events` (durable topic); queue: `q.album-service.media-events`; binding key
  `media.deleted`.
- Manual acknowledgements with bounded prefetch; durable assisted retry queues `.retry.<n>` with TTL
  and dead-letter routing, plus a `.dlq` queue. Retry metadata travels in persistent message headers.
  Retry/DLQ publications await confirms before acknowledging the source message. These are temporary
  existing conventions and do not resolve open decisions D-06/D-17.
- Malformed JSON (`INVALID_JSON`), malformed envelopes or unsupported versions (`INVALID_EVENT`) go to
  the DLQ. Other well-formed Media events are acknowledged and ignored without side effects.
- `media.deleted` cleanup acquires a transaction-scoped advisory lock keyed by `mediaId`, records the
  `eventId` and media tombstone in `processed_media_events`, locks affected parent albums in ascending
  id order, deletes matching memberships with `DELETE ... RETURNING album_id`, compacts every
  returned album's positions, and commits atomically. Cleanup never emits `album.media_removed` or
  `album.media_reordered`.
- The persisted tombstone prevents a concurrent or later `addAlbumMedia` from recreating membership
  after deletion; such an add returns `409 CONFLICT`. Redelivery of the same `eventId` is acknowledged
  idempotently with no side effects.
- Transient database failures retry up to `CONSUMER_MAX_RETRIES` and then dead-letter with reason
  `MEMBERSHIP_CLEANUP_DB_ERROR`.

---

## 4. Concurrency and consistency

- Every membership/ordering/deletion/media-cleanup mutation locks the parent album row
  (`SELECT ... FOR UPDATE`) before reading or changing membership, serializing concurrent mutations
  per album so positions stay unique and contiguous and outbox events match committed state.
- Media membership insertion and `media.deleted` cleanup coordinate through the same
  transaction-scoped per-media advisory lock (derived deterministically from the media UUID). Lock
  order is always per-media advisory lock first, then parent album row locks in ascending id order;
  `addAlbumMedia` does not open its transaction until after Media Service validation, so no database
  transaction is held across the HTTP call. After acquiring the media lock, add checks
  `processed_media_events` for an existing `media.deleted` tombstone and rejects with `409 CONFLICT`
  if cleanup committed first. Cleanup deletes and returns authoritative album ids while holding the
  media lock, so every affected album is compacted.
- Only specifically identified PostgreSQL unique violations are translated: the
  `processed_media_events.event_id` duplicate (idempotent duplicate) and the
  `album_media` composite primary-key duplicate (duplicate media add). Position uniqueness conflicts
  are never masked as duplicate media.
- Business mutations and their outbox rows commit atomically; integration rollback tests force outbox
  failures and verify no partial state remains.
- Album deletion is a soft delete (`deleted_at`); membership rows are removed and only
  `album.deleted` is emitted.
- `media.deleted` cleanup and the idempotency/tombstone ledger row commit atomically; duplicates are
  detected with `INSERT ... ON CONFLICT DO NOTHING` semantics.

---

## 5. Configuration

Validation happens once at startup (`src/config/index.ts`); errors name the variable/rule but never
echo secret values. Tests run with `NODE_ENV=test` and enforce `album_db_test`, a Redis prefix
containing `test`, and a RabbitMQ exchange containing `test` (`tests/setup.ts`).

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production`; test requires `album_db_test` |
| `PORT` | `4003` | HTTP port |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error`; structured JSON logs with secret/URL/JWT redaction |
| `TRUST_PROXY` | `false` | Enable only behind a trusted proxy setting `X-Forwarded-For` |
| `DATABASE_URL` | — (required) | PostgreSQL URL for `album_db` (or exact `album_db_test` in tests) |
| `JWT_SECRET` | — (required) | At least 32 chars; shared Auth HS256 secret for now (D-22 unchanged) |
| `JWT_ISSUER` | `photo-gallery-auth` | Verified `iss` claim |
| `JWT_AUDIENCE` | `photo-gallery-api` | Verified `aud` claim |
| `REDIS_HOST` / `REDIS_PORT` | `redis` / `6379` | Host local development uses `127.0.0.1:6380` |
| `REDIS_PASSWORD` | — (required) | Redis password |
| `ALBUM_SERVICE_REDIS_KEY_PREFIX` | `album-service` | Namespace for rate-limit keys; tests use `album-service-test` |
| `RATE_LIMIT_ENABLED` | `true` | Disable only in automated tests; readiness checks Redis only when enabled |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Fixed window (15 min) |
| `RATE_LIMIT_READ_MAX` | `120` | Per client IP per window for reads |
| `RATE_LIMIT_WRITE_MAX` | `30` | Per client IP per window for writes |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed origins (`*` allowed) |
| `RABBITMQ_URL` | — (required) | AMQP URL; one shared application account temporarily (D-17) |
| `RABBITMQ_EXCHANGE` | `album.events` | Durable topic exchange for published Album events |
| `CONSUMER_PREFETCH` | `10` | Consumer prefetch (1–50) |
| `CONSUMER_MAX_RETRIES` | `5` | Retry attempts before DLQ (0–10) |
| `CONSUMER_RETRY_BASE_MS` / `CONSUMER_RETRY_MAX_MS` | `1000` / `600000` | Retry backoff bounds |
| `OUTBOX_MAX_ATTEMPTS` | `6` | Attempts before quarantining as `FAILED` (1–20) |
| `OUTBOX_RETRY_BASE_MS` / `OUTBOX_RETRY_MAX_MS` | `1000` / `600000` | Outbox retry backoff bounds |
| `OUTBOX_POLL_INTERVAL_MS` | `1000` | Poll interval (100–60000) |
| `OUTBOX_BATCH_SIZE` | `10` | Claimed rows per cycle (1–100) |
| `OUTBOX_CONFIRM_TIMEOUT_MS` | `10000` | Publish confirm timeout |
| `OUTBOX_CLAIM_LEASE_MS` | `30000` | Processing lease duration |
| `OUTBOX_RETENTION_DAYS` | `7` | Published-row retention before cleanup |
| `MEDIA_SERVICE_URL` | `http://media-service:4004` | Internal Media Service base URL |
| `MEDIA_SERVICE_TIMEOUT_MS` | `5000` | Media lookup timeout (100–30000) |

---

## 6. Running locally and in Docker

Requirements: Node.js >= 20.19, local PostgreSQL/Redis/RabbitMQ containers running
(`docker compose up -d postgres redis rabbitmq`). The root `.env` holds shared local credentials;
for host development create a git-ignored `services/album-service/.env` overriding `DATABASE_URL` for
`album_db` (see `load-env.ts`; the root `.env` is loaded first and the service-local `.env` overrides).

```bash
cd services/album-service
npm ci
npx prisma generate
npx prisma migrate deploy
npm run dev
curl -s http://127.0.0.1:4003/health
curl -s http://127.0.0.1:4003/health/ready
```

The service also uses the root `.env` values for Redis/RabbitMQ/JWT, while `DATABASE_URL` must target
`album_db` with the `album_service` role. Compose service definitions for Album are not modified in
this service directory task; the included `Dockerfile` builds a multi-stage image with separate
`migrator` (`npx prisma migrate deploy`) and `runtime` (`node dist/server.js`) targets running as the
unprivileged `node` user. No secrets are baked into the image.

---

## 7. Testing

Integration tests require real local PostgreSQL, Redis, and RabbitMQ, using **only** `album_db_test`,
a dedicated Redis prefix (`album-service-test`), and uniquely named RabbitMQ test exchanges, queues,
retry queues, and DLQs per test run/suite. Media HTTP calls use a local stub configured through
`config.MEDIA_SERVICE_URL`. Vitest runs test files serially (`fileParallelism: false`) because they
share the test database and Redis namespace. Do not run two integration test processes concurrently.

```bash
cd services/album-service
cp .env.test.example .env.test       # fill in local values; DATABASE_URL must end in /album_db_test
npm run db:test:setup                # creates album_db_test only (exact name enforced)
set -a && . ./.env.test && set +a
npx prisma migrate deploy
npm run prisma:validate
npm run prisma:generate
npm run typecheck
npm run lint
npm run test:unit
npm run test:integration
npm test
npm run build
```

Coverage highlights:

- **Unit (14 files, 60 tests):** config safety, app middleware/CORS/body limits/no background start,
  JWT verification, validators, Media client mapping, Media event schema/consumer topology/retry,
  outbox envelope/retry, Prisma error allowlist, shutdown coordination, logger redaction, health
  readiness probing.
- **Integration (7 files, 34 tests):** REST contract (auth, validation, CRUD, media validation/forwarding,
  membership/ordering/removal/soft delete, pagination/events), real PostgreSQL row-lock concurrency,
  transactional rollback with fault-injected outbox failures, real RabbitMQ outbox publish/confirm/
  retry/quarantine plus Reporting schema compatibility for `album.created`/`album.deleted`,
  `media.deleted` cleanup/idempotency and real RabbitMQ retry/DLQ flows, health/readiness with real
  dependencies, and real Redis rate limiting including fail-closed behavior.

`tests/setup.ts` refuses to run if the test database name is not exactly `album_db_test`, the Redis
prefix does not contain `test`, or the RabbitMQ exchange does not contain `test`.

### Known limitations / out of scope

- Media Service is not yet merged into `develop`; live Album↔Media HTTP integration is represented by
  the injectable client and local HTTP stub tests as approved.
- Sharing/public visibility and permission checks are intentionally not implemented in v1
  (owner-only). D-06/D-17 retry/DLQ and RabbitMQ account conventions remain temporary, and D-22
  shared-secret HS256 verification is unchanged.
- No gateway/Nginx routes or shared Compose changes are part of this service directory.
