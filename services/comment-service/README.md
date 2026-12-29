# Comment Service (`services/comment-service`)

The Comment Service owns comments and nested replies on albums and media items for the Photo
Gallery System. It is a strict-TypeScript microservice (Express 5, Prisma 6, PostgreSQL, Redis,
RabbitMQ) listening on port `4005` by default.

- **Owns only:** PostgreSQL database `comment_db` (role `comment_service`). It never reads or writes
  `auth_db`, `user_db`, `album_db`, `media_db`, or any other service's database, and creates no
  cross-service foreign keys. `authorId` and `targetId` are stored as UUID values.
- **Talks to:** its own PostgreSQL database, Redis (distributed rate limiting and readiness),
  RabbitMQ (transactional outbox publisher and `album.deleted` / `media.deleted` consumers), Album
  Service (`GET /api/v1/albums/:albumId`), and Media Service (`GET /api/v1/media-items/:mediaId`).
- **Uses:** verified Auth Service access tokens (JWT `sub` is the caller/author identity;
  client-supplied `authorId` or `X-User-Id` headers are never trusted).
- **Integration boundary (v1):** target access is validated by forwarding the caller's verified
  Bearer JWT to Album Service / Media Service. Sharing Service permission checks (`VIEW` / `COMMENT`
  / `EDIT` under D-07) and API Gateway activation (`ENABLE_COMMENT_ROUTE=true`) remain deferred until
  those services are operational and coordinated in shared Compose/Nginx files.

---

## 1. Architecture

```text
services/comment-service/
├── prisma/
│   ├── schema.prisma                        # Comment, ProcessedTargetEvent, CommentOutboxEvent
│   └── migrations/20261222180000_init/      # additive initial schema migration
├── scripts/
│   └── setup-test-db.mjs                    # idempotent creation of isolated comment_db_test
├── src/
│   ├── app.ts                               # Express app factory; never starts background workers
│   ├── server.ts                            # startup, consumer/outbox lifecycle, graceful shutdown
│   ├── config/index.ts                      # fail-fast Zod-validated environment config
│   ├── load-env.ts                          # host-side dotenv loading (root .env then local .env)
│   ├── controllers/                         # thin HTTP adapters (comment, health)
│   ├── routes/                              # /health and /api/v1/comments routers
│   ├── middleware/                          # request context, JWT auth, strict validation, rate limit, errors
│   ├── validators/comment.validators.ts     # strict Zod body/params/query schemas
│   ├── services/
│   │   ├── comment.service.ts               # business rules, target locks, transactions, outbox writes
│   │   ├── target.client.ts                 # injectable Album/Media HTTP validation client
│   │   ├── target-events.service.ts         # album.deleted & media.deleted cleanup + idempotency ledger
│   │   └── health.service.ts                # liveness/readiness dependency checks
│   ├── repositories/                        # PostgreSQL data access (comments, outbox, tombstone ledger)
│   ├── events/
│   │   ├── types.ts                         # exact comment event names and payload types
│   │   ├── envelope.ts                      # envelope serialization + payload validation
│   │   ├── target-events.schema.ts          # Album/Media deletion event parser
│   │   ├── outbox-dispatcher.ts             # claim/publish/retry/quarantine/bounded retention loop
│   │   ├── outbox-repository.ts             # FOR UPDATE SKIP LOCKED claim + fenced transitions
│   │   └── outbox-errors.ts / outbox-retry.ts
│   ├── consumers/target-events.consumer.ts  # RabbitMQ consumers + retry/DLQ topology
│   ├── lib/                                 # logger with redaction, Prisma, Redis, RabbitMQ, shutdown
│   ├── types/express.d.ts                   # Request augmentations (auth, requestId, validatedQuery)
│   └── utils/                               # JWT, UUID, errors, pagination, Prisma error, retry helpers
├── tests/
│   ├── unit/                                # config, app, auth/JWT, validators, clients, events, consumer, health
│   ├── integration/                         # REST, concurrency, rollback, outbox, target events, health, rate limit
│   └── helpers/                             # isolated DB/Redis lifecycle, signed tokens, target HTTP stub, AMQP helpers
├── Dockerfile                               # multi-stage base/deps/build/migrator/runtime (non-root)
├── .dockerignore
├── .env.test.example
├── eslint.config.mjs
├── vitest.config.mts
├── tsconfig.json
└── tsconfig.build.json
```

`src/app.ts` exports `createApp()`/`app` and wires HTTP middleware and routes only. Background
consumers and the outbox dispatcher start exclusively in `src/server.ts`.

### Database ownership and schema

Owned exclusively by this service in `comment_db`:

| Table / Prisma model | Purpose and key fields |
| --- | --- |
| `comments` (`Comment`) | UUID `id` (`commentId`), UUID `author_id` (by value), `target_type` (`ALBUM` \| `MEDIA`), UUID `target_id` (by value), nullable self-FK `parent_id` (`ON DELETE RESTRICT ON UPDATE CASCADE`), `content` (`1..2000` chars), timestamps, nullable `deleted_at` for soft delete |
| `processed_target_events` (`ProcessedTargetEvent`) | Idempotency ledger and persistent target-deletion tombstone ledger for consumed `album.deleted` and `media.deleted` events: `event_id` UUID PK, `event_type`, `event_version`, `target_type`, `target_id`, `processed_at` |
| `comment_outbox_events` (`CommentOutboxEvent`) | Transactional outbox: `event_id` UUID PK, monotonic `sequence`, `event_type`, `event_version`, nullable `correlation_id`, `occurred_at`, JSON `payload`, status (`PENDING`/`PROCESSING`/`PUBLISHED`/`FAILED`), attempt/next-attempt fields, lease/lock fields, `last_error`, timestamps |

Migrations are additive (`prisma/migrations/20261222180000_init/migration.sql`). Deploy with
`npx prisma migrate deploy`; never use `prisma migrate reset`. Config rejects any `DATABASE_URL`
whose database name is not exactly `comment_db` (development/production) or `comment_db_test`
(`NODE_ENV=test`).

---

## 2. REST API

All routes under `/api/v1/comments` require `Authorization: Bearer <access-token>` whose verified
`sub` is the caller ID. Bodies, path parameters, and query strings are validated strictly with Zod.
Responses use `{ "data": ... }` for single resources, `{ "data": [...], "meta": PaginationMeta }`
for paginated lists, `{ "error": { "code", "message", "details?", "requestId" } }` for errors, and
`204` empty body for deletion.

Pagination: `page` defaults to `1`, `pageSize` defaults to `20` (max `100`). Sorting supports
`sortBy=createdAt|updatedAt` (default `createdAt`) and `sortOrder=asc|desc` (default `desc`) with an
`id` tiebreaker.

| Method | Path | Description / success response |
| --- | --- | --- |
| `POST` | `/api/v1/comments` | Create comment or reply. Body: `{ targetType, targetId, content, parentId? }`. `201 { data: Comment }` |
| `GET` | `/api/v1/comments` | List active comments on a target. Query: `targetType`, `targetId`, optional `parentId` or `topLevelOnly`, `page`, `pageSize`, `sortBy`, `sortOrder`. `200 { data: Comment[], meta }` |
| `GET` | `/api/v1/comments/:commentId` | Get one active comment after verifying target access. `200 { data: Comment }` |
| `PATCH` | `/api/v1/comments/:commentId` | Update own comment content (`comment.updated` emitted on real change). Body: `{ content }`. `200 { data: Comment }` |
| `DELETE` | `/api/v1/comments/:commentId` | Soft-delete own comment and active nested replies (`comment.deleted` emitted per deleted row). `204` |
| `GET` | `/health` | Liveness probe (does not check dependencies). `200` |
| `GET` | `/health/ready` | Readiness probe (`database`, `redis` if enabled, `rabbitmqAlbumConsumer`, `rabbitmqMediaConsumer`, `rabbitmqPublisher`). `200` / `503` |

`Comment` shape: `{ commentId, targetType, targetId, authorId, parentId, content, createdAt, updatedAt }`.

### Ownership and target validation rules

- Missing/invalid/expired tokens return `401` (`UNAUTHENTICATED` or `TOKEN_EXPIRED`).
- Editing or deleting another user's comment returns `403 FORBIDDEN` (target access is checked
  first so non-members cannot probe private resources).
- Replies (`parentId`) must reference an active comment on the exact same `(targetType, targetId)`;
  otherwise `404 NOT_FOUND` is returned.
- Target validation forwards the caller's Bearer JWT and generated `X-Request-Id` to
  `GET {ALBUM_SERVICE_URL}/api/v1/albums/:albumId` (`ALBUM`) or
  `GET {MEDIA_SERVICE_URL}/api/v1/media-items/:mediaId` (`MEDIA`):
  - Upstream `404` -> `404 ALBUM_NOT_FOUND` or `404 MEDIA_NOT_FOUND`
  - Upstream `401`/`403` -> `403 FORBIDDEN`
  - Upstream `MEDIA` status `FAILED` on create/update -> `409 CONFLICT`
  - Timeout, network error, `5xx`, `429`, or malformed payload -> `503 SERVICE_UNAVAILABLE`
- Target deletion tombstones (`album.deleted` / `media.deleted`) block subsequent `createComment`
  attempts with `409 CONFLICT`.
- Body larger than 16 KB returns `413 PAYLOAD_TOO_LARGE`.

---

## 3. Events

### Published comment events (transactional outbox)

Exchange: `RABBITMQ_EXCHANGE` (default `comment.events`, durable topic). Outbox rows commit in the
same PostgreSQL transaction as the comment mutation and are dispatched with publisher confirms,
bounded retries, quarantine (`FAILED`), and bounded retention cleanup. Comment text (`content`) is
intentionally omitted from event payloads.

| Event | Trigger | `data` fields |
| --- | --- | --- |
| `comment.created` | Comment or reply created | `commentId`, `authorId`, `targetType`, `targetId`, `createdAt` |
| `comment.updated` | Comment content changed | `commentId`, `authorId`, `targetType`, `targetId`, `updatedAt` |
| `comment.deleted` | Comment (and active replies) soft-deleted | `commentId`, `authorId`, `targetType`, `targetId`, `deletedAt` |

### Consumed target-deletion events

- `album.events` (`ALBUM_EVENTS_EXCHANGE`, binding `album.deleted`) -> queue `q.comment-service.album-events`
- `media.events` (`MEDIA_EVENTS_EXCHANGE`, binding `media.deleted`) -> queue `q.comment-service.media-events`

Both consumers use manual acknowledgements, bounded prefetch, durable `.retry.1..5` backoff queues,
and `.dlq` queues. Handling acquires a canonical per-target advisory lock (`hashtextextended(targetType || ':' || (targetId::uuid)::text, 0)`), records `eventId` and target tombstone in
`processed_target_events`, and soft-deletes all active comments on that target under `READ COMMITTED`
without emitting cascade `comment.deleted` events.

---

## 4. Configuration

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production`; test requires `comment_db_test` |
| `PORT` | `4005` | HTTP port |
| `LOG_LEVEL` | `info` | Structured JSON logs with credential/JWT/URL redaction |
| `TRUST_PROXY` | `false` | Enable only behind a trusted proxy |
| `DATABASE_URL` | — (required) | PostgreSQL URL for `comment_db` (`comment_db_test` in tests) |
| `JWT_SECRET` | — (required) | At least 32 chars; HS256 shared secret (D-22 unchanged) |
| `JWT_ISSUER` / `JWT_AUDIENCE` | `photo-gallery-auth` / `photo-gallery-api` | Verified token claims |
| `REDIS_HOST` / `REDIS_PORT` / `REDIS_PASSWORD` | `redis` / `6379` / required | Rate limiting & readiness |
| `COMMENT_SERVICE_REDIS_KEY_PREFIX` | `comment-service` | Must contain `test` in test mode |
| `RATE_LIMIT_ENABLED` / `RATE_LIMIT_WINDOW_MS` | `true` / `900000` | Fixed-window rate limiter config |
| `RATE_LIMIT_READ_MAX` / `RATE_LIMIT_WRITE_MAX` | `120` / `30` | Per-IP read and write limits |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated origins (`*` allowed) |
| `RABBITMQ_URL` | — (required) | AMQP URL |
| `RABBITMQ_EXCHANGE` | `comment.events` | Published exchange |
| `ALBUM_EVENTS_EXCHANGE` / `MEDIA_EVENTS_EXCHANGE` | `album.events` / `media.events` | Consumed exchanges |
| `CONSUMER_PREFETCH` / `CONSUMER_MAX_RETRIES` | `10` / `5` | Consumer prefetch and DLQ retry cap |
| `CONSUMER_RETRY_BASE_MS` / `CONSUMER_RETRY_MAX_MS` | `1000` / `600000` | Consumer retry backoff bounds |
| `OUTBOX_*` | `6`, `1000`, `600000`, `1000`, `10`, `10000`, `30000`, `7` | Dispatcher retry/batch/lease/retention |
| `ALBUM_SERVICE_URL` / `ALBUM_SERVICE_TIMEOUT_MS` | `http://album-service:4003` / `5000` | Internal Album lookup |
| `MEDIA_SERVICE_URL` / `MEDIA_SERVICE_TIMEOUT_MS` | `http://media-service:4004` / `5000` | Internal Media lookup |

---

## 5. Verification and deferred integration

```bash
cd services/comment-service
cp .env.test.example .env.test       # populate local test credentials
npm run db:test:setup                # creates isolated comment_db_test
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

**Deferred integration steps (not activated in this service commit):**
- Shared `docker-compose.yml` and `.env.example` service wiring (`comment-service-migrate`,
  `comment-service`, `COMMENT_SERVICE_HOST_PORT=4005`) await coordinated activation once `album-service`
  and `media-service` are wired in Compose.
- API Gateway `ENABLE_COMMENT_ROUTE` remains `false` by default until `comment-service` runs in Compose.
- Sharing Service access checks (`VIEW`/`COMMENT`/`EDIT`) await Sharing Service & D-07 resolution.
