# User/Profile Service (`services/user-service`)

The User/Profile Service owns public user profiles and user-owned account preferences for the Photo
Gallery System. Part 1 implements the service foundation, PostgreSQL schema/migration, JWT-authenticated
profile and preference REST APIs, health/readiness probes, Docker image, and tests. Part 2 adds the
reliable RabbitMQ consumer for verified Auth user events, which maintains the read-only Auth
projection and transactional idempotency ledger.

- **Owns only:** PostgreSQL database `user_db` (role `user_service`). It never reads or writes
  `auth_db` or any other service's database, and no cross-service foreign keys exist.
- **Talks to:** PostgreSQL (`user_db`), Redis (distributed rate-limit counters and readiness), and
  RabbitMQ (`auth.events` consumer; shared local application account temporarily pending D-17).
- **Does not** expose routes through Nginx/API Gateway yet (no gateway route was added).
- **Scope boundary:** no outbox or published `user.*` events, no notification-contact internal
  endpoint, no avatars/media upload, and no account deletion or deactivation endpoint. These are
  documented as deferred below and in the shared contracts.

---

## 1. Architecture

Layered strict-TypeScript (Express 5 + Prisma 6) architecture mirroring the Authentication Service:

```text
services/user-service/
├── prisma/
│   ├── schema.prisma                 # profiles, user_preferences, auth_user_projections, processed_auth_events
│   └── migrations/
│       └── 20261221190000_init/migration.sql
├── scripts/
│   └── setup-test-db.mjs             # idempotent creation of isolated user_db_test (exact-name guarded)
├── src/
│   ├── config/index.ts               # fail-fast zod-validated environment config + DB ownership safety
│   ├── consumers/auth-events.consumer.ts # RabbitMQ lifecycle, topology, retry/DLQ, manual ack, readiness
│   ├── controllers/                  # thin HTTP adapters (profile, preference, health)
│   ├── events/auth-events.ts         # verified Auth event contract types/constants
│   ├── events/auth-events.schema.ts  # runtime Zod envelope/payload validation and event classification
│   ├── lib/                          # logger with redaction, Prisma, Redis, graceful-shutdown coordinator
│   ├── load-env.ts                   # host-side dotenv loading (root .env then service-local .env)
│   ├── middleware/                   # request context, JWT auth, validation, rate limit, errors
│   ├── repositories/                 # profile, preference, Auth projection, ProcessedAuthEvent data access
│   ├── routes/                       # health and /api/v1/users routers
│   ├── services/                     # business logic, Auth event processor, readiness checks
│   ├── types/express.d.ts            # Request augmentations (auth, requestId)
│   ├── utils/                        # JWT verification, UUID, errors, Prisma error scope, retry helpers
│   ├── validators/                   # strict zod body/params schemas
│   ├── app.ts                        # Express app factory (helmet, CORS, 16 KB JSON limit, routes; no startup)
│   └── server.ts                     # dependency/consumer startup + graceful Prisma/Redis/broker shutdown
├── tests/
│   ├── unit/                         # validation, consumer lifecycle, retry, JWT, auth, errors, config
│   ├── integration/                  # HTTP + real PostgreSQL (`user_db_test`) / Redis / isolated RabbitMQ
│   └── helpers/                      # test DB/Redis lifecycle, event builders, fake AMQP helpers
├── Dockerfile                        # multi-stage: base/deps/build/migrator/runtime
├── .dockerignore
├── .env.test.example
├── eslint.config.mjs
├── vitest.config.mts
├── tsconfig.json
└── tsconfig.build.json
```

Controllers translate validated requests into service calls and shape HTTP responses. Business rules
and ownership decisions live in services/repositories. `app.ts` is an Express factory with no worker
startup or broker connections; the consumer is constructed and started only from `server.ts`.

### Database ownership and schema

Owned exclusively by this service in `user_db` (role `user_service`):

| Table / Prisma model | Purpose and key fields |
| --- | --- |
| `profiles` (`Profile`) | `user_id` UUID PK (references Auth user by value, no cross-DB FK), nullable `display_name` max 100, nullable `bio` max 500, `created_at`, `updated_at` |
| `user_preferences` (`UserPreference`) | `user_id` UUID PK and FK to `profiles.user_id` within `user_db` (`ON DELETE CASCADE`), `locale` default `en` max 16, `email_enabled` default `true`, timestamps |
| `auth_user_projections` (`AuthUserProjection`) | Read-only projection for Part 2 Auth event sync: `user_id` UUID PK, `email` max 254, `email_verified` default `false`, nullable `email_verified_at`, nullable `registered_at`, timestamps. Never stores passwords, hashes, refresh/reset/verification tokens, or account-status mutation fields; never updated by public APIs |
| `processed_auth_events` (`ProcessedAuthEvent`) | Part 2 idempotency ledger: `event_id` UUID PK, `event_type` max 128, `event_version` int, nullable `user_id`, `processed_at`; unique `event_id` supports transactional deduplication |

The initial migration is additive (`prisma/migrations/20261221190000_init/migration.sql`). Deploy with
`prisma migrate deploy`; never use `prisma migrate reset` or drop/reset databases. The service config
refuses any `DATABASE_URL` whose database name is not exactly `user_db` (development/production) or
`user_db_test` (`NODE_ENV=test`). Tests and the test setup script refuse any non-`user_db_test`
database and never touch `user_db`, `auth_db`, or `auth_db_test`.

---

## 2. Quick start (Docker Compose)

The shared `docker-compose.yml` currently contains the Part 1 `user-service-migrate` and
`user-service` definitions and has **not** been modified by the Part 2 implementation. Because
`server.ts` now validates `RABBITMQ_URL` and starts the Auth event consumer, the shared Compose file
must be updated in a coordinated change before starting this service through Compose. Required
shared changes are:

- add a healthy `rabbitmq` dependency for `user-service`;
- pass `RABBITMQ_URL=amqp://${RABBITMQ_USER}:${RABBITMQ_PASSWORD}@rabbitmq:5672` (from the shared
  RabbitMQ credentials) and the bounded `CONSUMER_*` variables from the environment;
- update the stale `user-service` Compose comment that says Part 1 has no RabbitMQ consumer.

Once those coordinated shared changes are applied, the migrator runs `prisma migrate deploy`
against `user_db`; the service starts after the migrator completes and PostgreSQL/Redis/RabbitMQ
are healthy. From the repository root, after `.env` has the values from `.env.example` (including
`USER_SERVICE_HOST_PORT=4002`):

```bash
docker compose up -d user-service
docker compose ps
docker compose logs -f user-service
curl -s http://127.0.0.1:4002/health
curl -s http://127.0.0.1:4002/health/ready
```

- Host port is `127.0.0.1:${USER_SERVICE_HOST_PORT}:4002` (localhost-only); container port is fixed
  at `4002`.
- Compose constructs `DATABASE_URL` with the internal hostname `postgres:5432` using
  `USER_DB_USER`, `USER_DB_PASSWORD`, and `USER_DB_NAME`; it injects only `user_db` credentials,
  Redis credentials, and the shared JWT verification settings from `.env`.
- No Nginx route or public gateway exposure was added.
- Do not hardcode or change shared RabbitMQ credentials/permissions in this service; per-service
  credentials and topology provisioning remain unresolved D-17.

---

## 3. Running on the host (development/tests)

Requirements: Node.js >= 20.19 and the local infrastructure stack running
(`docker compose up -d postgres redis rabbitmq`). The root `.env` provides shared local credentials
and a host `RABBITMQ_URL` (`127.0.0.1:5672`), while `DATABASE_URL` in the root `.env` belongs to the
Auth Service. For host development, create a git-ignored `services/user-service/.env` that overrides
`DATABASE_URL` (loaded after the root `.env` by `src/load-env.ts`):

```bash
cd services/user-service
npm ci
npx prisma generate
# services/user-service/.env (git-ignored) must contain the User DB connection:
# DATABASE_URL=postgresql://user_service:<USER_DB_PASSWORD>@127.0.0.1:5436/user_db?schema=public
# RABBITMQ_URL is inherited from the root .env (amqp://<shared-user>:<password>@127.0.0.1:5672);
# override it locally if needed, but never commit credentials.
DATABASE_URL="postgresql://user_service:<USER_DB_PASSWORD>@127.0.0.1:5436/user_db?schema=public" \
  npx prisma migrate deploy
npm run dev
```

Only `prisma migrate deploy` is used for local/database deployment; never `migrate reset`. Local
host Redis is reached at `127.0.0.1:6380` via the root `.env` values (Compose overrides host/port to
`redis:6379` inside containers).

### Running tests

Integration tests use the real local PostgreSQL/Redis/RabbitMQ containers, an isolated `user_db_test`
database, a dedicated Redis key prefix, and randomly suffixed test exchange/queue names
(`test.auth.events.<uuid>` / `q.user-service.auth-events.test.<uuid>`). They clean up only their own
test exchange/queues and never consume the real `auth.events` / `q.user-service.auth-events`
development queues. Never point tests at `user_db`, `auth_db`, or `auth_db_test`.

```bash
cd services/user-service
cp .env.test.example .env.test    # fill in local credentials; DATABASE_URL must end in /user_db_test
npm run db:test:setup             # creates user_db_test only; refuses any other DB name
set -a && . ./.env.test && set +a
npx prisma migrate deploy         # applies the additive migration to user_db_test only
npm run typecheck
npm run lint
npm run test:unit
npm run test:integration
npm test                          # full suite
npm run build
```

`tests/setup.ts` and `src/config/index.ts` both enforce exact `user_db_test` for `NODE_ENV=test` and
require `RABBITMQ_URL` to be present. Consumer unit tests use an in-memory fake confirm channel;
RabbitMQ integration tests connect to the configured broker using an isolated namespace and stop
their consumers/delete only their test topology in `afterEach`. `scripts/setup-test-db.mjs` checks
the exact target name and URL before using PostgreSQL admin credentials and refuses
`user_db`/`auth_db`/`auth_db_test` (covered by an integration test).

---

## 4. Environment variables

Validation happens once at startup (`src/config/index.ts`). Missing/invalid values stop startup with
an error naming the variable/rule but never echoing secret values. `DATABASE_URL` must target the
service-owned database name.

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production`; test requires `user_db_test` |
| `PORT` | `4002` | Container port is fixed to `4002` in Compose |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` (structured JSON logs, redacted) |
| `TRUST_PROXY` | `false` | Set `true` only behind a trusted proxy that sets `X-Forwarded-For` |
| `DATABASE_URL` | — (required) | `postgresql://...` for `user_db` (or exact `user_db_test` in tests) |
| `JWT_SECRET` | — (required) | At least 32 characters; same HS256 secret as Auth (see D-22 limitation) |
| `JWT_ISSUER` | `photo-gallery-auth` | Verified `iss` claim |
| `JWT_AUDIENCE` | `photo-gallery-api` | Verified `aud` claim |
| `REDIS_HOST` | `redis` | `redis` in Compose, `127.0.0.1` on host |
| `REDIS_PORT` | `6379` | `6379` in Compose, `6380` on host |
| `REDIS_PASSWORD` | — (required) | Redis password |
| `USER_SERVICE_REDIS_KEY_PREFIX` | `user-service` | Service-specific namespace for Redis rate-limit keys; tests use `user-service-test` |
| `RATE_LIMIT_ENABLED` | `true` | Disable only in automated tests; readiness checks Redis only when enabled |
| `RATE_LIMIT_WINDOW_MS` | `900000` | Fixed rate-limit window (15 min) |
| `RATE_LIMIT_READ_MAX` | `120` | Per IP per window for profile/preference GETs |
| `RATE_LIMIT_WRITE_MAX` | `30` | Per IP per window for profile/preference PATCHes |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed browser origins (`*` allowed) |
| `RABBITMQ_URL` | — (required) | Must start with `amqp://` or `amqps://`; required because the server always starts the Auth event consumer. Shared local credentials are used temporarily (D-17); never log or commit it |
| `CONSUMER_PREFETCH` | `10` | Bounded manual-ack prefetch; integer `1`–`50` |
| `CONSUMER_MAX_RETRIES` | `5` | Retries after the initial delivery (6 total deliveries); integer `0`–`10` |
| `CONSUMER_RETRY_BASE_MS` | `1000` | Exponential backoff base delay in milliseconds; `100`–`60000` |
| `CONSUMER_RETRY_MAX_MS` | `600000` | Exponential backoff cap in milliseconds (10 minutes); `500`–`3600000` |

Compose maps `USER_SERVICE_REDIS_KEY_PREFIX`, `RATE_LIMIT_ENABLED`, `RATE_LIMIT_WINDOW_MS`,
`RATE_LIMIT_READ_MAX`, and `RATE_LIMIT_WRITE_MAX` from the root environment. The shared Compose file
does not yet pass `RABBITMQ_URL`/`CONSUMER_*` to `user-service`; that coordinated update is listed
in Section 2. `.env.test.example` contains placeholder RabbitMQ/consumer values for local tests.

---

## 5. API reference

Base path: **`/api/v1/users`**. Health endpoints: **`GET /health`**, **`GET /health/ready`**.

All responses are JSON with an `X-Request-Id` header. Success bodies for resources use the `{ data }`
envelope; errors use the standard envelope:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "details": [{ "field": "displayName", "message": "Display name must be at most 100 characters" }],
    "requestId": "9f7f8f0e-0e6a-4a5d-9e7f-13c2a9c0b6a1"
  }
}
```

Stack traces, raw Prisma/SQL errors, secrets, and connection strings are never returned. Request IDs
are freshly generated per request (inbound `X-Request-Id` is not trusted; shared decision D-03
remains unresolved).

| # | Method | URL | Auth | Purpose |
| --- | --- | --- | --- | --- |
| 1 | `GET` | `/api/v1/users/:userId` | Bearer access token | Public profile lookup by UUID (`404` if absent) |
| 2 | `GET` | `/api/v1/users/me` | Bearer access token | Read own profile; lazily creates minimal profile + default preferences |
| 3 | `PATCH` | `/api/v1/users/me` | Bearer access token | Update own public profile fields (`displayName`, `bio`) |
| 4 | `GET` | `/api/v1/users/me/preferences` | Bearer access token | Read own preferences; lazily initializes defaults |
| 5 | `PATCH` | `/api/v1/users/me/preferences` | Bearer access token | Update own `locale` / `notificationPreferences.emailEnabled` |
| — | `GET` | `/health` | None | Liveness probe (no dependency checks) |
| — | `GET` | `/health/ready` | None | Readiness probe (PostgreSQL; Redis when rate limiting enabled; RabbitMQ consumer) |

### 5.1 `GET /api/v1/users/me`

Uses the verified token's `sub` exclusively as the user id. Lazily creates a minimal `Profile`
(`displayName: null`, `bio: null`) and default `UserPreference` (`locale: "en"`,
`emailEnabled: true`) in one transaction if absent. Never creates/updates an Auth projection or
queries `auth_db`.

**Success `200`:**

```json
{
  "data": {
    "userId": "11111111-1111-4111-8111-111111111111",
    "displayName": null,
    "bio": null,
    "createdAt": "2026-12-21T19:00:00.000Z",
    "updatedAt": "2026-12-21T19:00:00.000Z"
  }
}
```

**Errors:** `401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`, `429 RATE_LIMITED`.

### 5.2 `PATCH /api/v1/users/me`

- **Validation:** strict body allowing only optional `displayName` (trimmed string max 100 or `null`)
  and optional `bio` (trimmed string max 500 or `null`). Unknown fields are rejected, including
  `userId`, `email`, `emailVerified`, `emailVerifiedAt`, `accountStatus`, `password`, `passwordHash`,
  `token`, `refreshToken`, `accessToken`, and other Auth-owned fields. An empty object is a harmless
  no-op returning the current profile after ensuring rows exist.
- Updates only the caller's profile (never another user's). Identity comes only from `req.auth.sub`;
  `X-User-Id`, query/body identity fields, and path/body user ids are never trusted.

**Request:**

```http
PATCH /api/v1/users/me
Authorization: Bearer <access token>
Content-Type: application/json

{ "displayName": "Alice", "bio": "Landscape photographer" }
```

**Success `200`:** `{ "data": { userId, displayName, bio, createdAt, updatedAt } }` (public profile
object only). **Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`,
`413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`.

### 5.3 `GET /api/v1/users/:userId`

- Requires authentication (Bearer access token).
- `:userId` must be a valid UUID; invalid values return `400 VALIDATION_ERROR`.
- Returns only the public profile object (`userId`, `displayName`, `bio`, `createdAt`, `updatedAt`).
  It never returns preferences, email, email verification, account status, credentials, or tokens.
- Does not lazily create profiles; an absent profile returns `404 NOT_FOUND`.
- Unlike `/me`, this lookup is not restricted to the caller's own id (it is the public profile
  read contract used by other services/user-context calls), but it still requires authentication.

**Success `200`:** same public profile object as above. **Errors:** `400 VALIDATION_ERROR`,
`401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`, `404 NOT_FOUND`, `429 RATE_LIMITED`.

### 5.4 `GET /api/v1/users/me/preferences`

Returns only User-owned preferences, lazily creating the parent profile and default preference row
transactionally if needed.

**Success `200`:**

```json
{
  "data": {
    "locale": "en",
    "notificationPreferences": { "emailEnabled": true }
  }
}
```

**Errors:** `401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`, `429 RATE_LIMITED`.

### 5.5 `PATCH /api/v1/users/me/preferences`

- **Validation:** strict body allowing partial `locale` (trimmed language tag, 2–16 chars, e.g. `en`,
  `en-US`, `zh-Hant-TW`) and/or `notificationPreferences.emailEnabled` (boolean). Unknown fields and
  Auth-owned fields (`userId`, `email`, `emailVerified`, `accountStatus`, `password`, `token`, etc.)
  are rejected at top level and inside `notificationPreferences`.
- Updates only the caller's preference row and returns the complete updated preference object.
- Never modifies Auth account status, email, or email verification; `auth_user_projections` is not
  written by any public API.

**Request:**

```http
PATCH /api/v1/users/me/preferences
Authorization: Bearer <access token>
Content-Type: application/json

{ "locale": "en-US", "notificationPreferences": { "emailEnabled": false } }
```

**Success `200`:**

```json
{
  "data": {
    "locale": "en-US",
    "notificationPreferences": { "emailEnabled": false }
  }
}
```

**Errors:** `400 VALIDATION_ERROR`, `401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`,
`413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`.

### 5.6 Error codes

| HTTP | Code | When |
| --- | --- | --- |
| `400` | `VALIDATION_ERROR` | Body/params failed Zod validation, malformed JSON |
| `401` | `UNAUTHENTICATED` | Missing/non-Bearer Authorization, malformed/invalid signature, wrong algorithm/issuer/audience/type, missing/invalid claims, non-UUID `sub`/`sid` |
| `401` | `TOKEN_EXPIRED` | Validly signed token whose `exp` has passed |
| `404` | `NOT_FOUND` | Unknown route or absent public profile |
| `413` | `PAYLOAD_TOO_LARGE` | JSON body exceeds 16 KB |
| `429` | `RATE_LIMITED` | Per-IP Redis-backed rate limit exceeded |
| `500` | `INTERNAL_ERROR` | Unexpected failure; internal details only logged safely |
| `503` | `SERVICE_UNAVAILABLE` | Reserved operational failure |

`/health/ready` returns `503` directly with a small dependency status body, not the error envelope.

### 5.7 Health/readiness

- `GET /health` liveness only: `{ status: "ok", service: "user-service", version: "0.1.0",
  uptimeSeconds, timestamp }`. It intentionally performs no database, Redis, or RabbitMQ checks.
- `GET /health/ready`: checks the service's own PostgreSQL with `SELECT 1`, Redis with `PING` when
  `RATE_LIMIT_ENABLED=true`, and the RabbitMQ consumer state. Returns `200 { status: "ready",
  service: "user-service", checks: { database: "up", redis?: "up", rabbitmq: "up" }, timestamp }`
  when ready, or `503` with dependency values `"up"`/`"down"` when not. `rabbitmq` is `"up"` only
  when the consumer has an active confirm channel whose topology declaration and consumer
  registration both completed; it is immediately `"down"` before startup, after channel/connection
  error or close, during reconnect, or if topology declaration/registration fails. Never returns
  URLs, credentials, connection strings, stack traces, or internal diagnostics.

### 5.8 Auth event consumer

The consumer is isolated in `src/consumers/auth-events.consumer.ts` and started only by `server.ts`;
`src/app.ts` has no broker side effects. It consumes verified Auth Service events from durable topic
exchange `auth.events` with binding `auth.user.#` into durable queue
`q.user-service.auth-events`, with durable retry queues `q.user-service.auth-events.retry.1` through
`.retry.5` and durable DLQ `q.user-service.auth-events.dlq` (retry queue count follows
`CONSUMER_MAX_RETRIES`). Consumer options allow isolated exchange/queue names for tests.

**Validation and event handling** (`src/events/auth-events.schema.ts`):

- The common envelope is validated first, independent of whether `eventType` is supported:
  UUID `eventId`, ISO-8601 `occurredAt` with explicit offset, `service: "auth-service"`,
  `version: 1`, optional non-empty `correlationId` (max 128; current Auth omits it), object `data`,
  and non-empty `eventType` (max 128). Additive version-1 envelope/payload fields are allowed.
- Recognized events additionally validate payloads: `auth.user.registered` requires UUID `userId`,
  non-empty `email` (max 254), and `registeredAt` with offset; `auth.user.email_verified` requires
  the same identity/email fields plus `verifiedAt` with offset.
- Malformed JSON is dead-lettered with reason code `INVALID_JSON`. Malformed envelopes, wrong
  `service`, unsupported versions, or malformed recognized events are dead-lettered with reason code
  `INVALID_EVENT`.
- Only well-formed, supported version-1 events with an unsupported Auth event type are acknowledged
  and ignored with structured logging (`eventId`, `eventType`). The reserved
  `auth.user.account_status_changed` and other `auth.user.*` events (for example
  `auth.user.password_reset`) are never applied. Ignored events are not written to the dedup ledger.

**Transactions, idempotency, and ordering** (`src/services/auth-events.service.ts`):

- Each supported event runs in one Prisma transaction: insert into `processed_auth_events` using
  `event_id` as the primary key/dedup key, then apply `auth_user_projections` through its
  transaction-aware repository in the same transaction. A projection failure rolls back the ledger
  row as well, so the broker redelivery can retry safely.
- Only the specific `processed_auth_events.event_id` unique violation (`P2002` scoped to
  `ProcessedAuthEvent`/`event_id`) is treated as a duplicate and acknowledged without side effects.
  Unrelated unique violations or other database errors propagate as processing errors and retry.
- Registration creates/updates only the Auth projection and ledger row; it does **not** create
  `profiles` or `user_preferences` rows (those remain lazy via Part 1 APIs).
- Out-of-order delivery is preserved: registration-before-verification marks the projection
  verified; verification-before-registration creates a shell with `registered_at = null`, and the
  later registration fills `registered_at` without clearing verified state. Duplicate verification
  is idempotent by event ID (and re-applying a separate semantic duplicate keeps the verified
  timestamps/state consistent).

**Ack, retry, and DLQ behavior**:

- Messages are persistent; consume uses manual ack with bounded prefetch. The original message is
  acknowledged only after a successful transaction/ignore decision, or after a confirmed publish to
  a retry queue or the DLQ. A failed/uncommitted database transaction never acknowledges the
  original.
- Transient processing failures retry up to `CONSUMER_MAX_RETRIES` times after the initial attempt
  with exponential backoff base `CONSUMER_RETRY_BASE_MS`, factor `2`, cap `CONSUMER_RETRY_MAX_MS`,
  plus upper-half jitter. Retry attempts carry `x-retry-count` and `x-last-error-code` headers and
  are published to `.retry.<n>` with a per-message `expiration` TTL; the retry queue's dead-letter
  exchange routes expired messages back to the main queue. Exhausted retries and permanent
  validation failures go to the DLQ with `x-dlq-reason-code` and `x-dlq-at` metadata.
- **Unresolved topology decision (D-06):** the current implementation intentionally uses this
  per-message `expiration` + `.retry.<n>` pattern, matching the existing Reporting Service/Image
  Processing Worker convention, as a temporary compatible baseline. Replacing it with fixed
  queue-level TTL tiers (for example 10s/30s/2m/5m/10m) is only a proposal and was not silently
  adopted; that change requires an agreed, safely verified topology/migration plan.
- Publish confirm failure/timeout or channel failure while routing leaves the original
  unacknowledged and invalidates the channel/connection so the broker can redeliver safely; there is
  no tight `nack(requeue=true)` loop. The whole message path is wrapped so processing failures do
  not become unhandled rejections.

**Lifecycle/reconnect:**

- `server.ts` performs bounded startup connection attempts, opens a confirm channel, declares all
  durable topology, registers the consumer, and only then marks readiness true. Connection and
  channel `error`/`close` handlers are attached from creation.
- Any channel/connection error or close immediately clears readiness. Reconnect is single-flight
  with bounded exponential backoff; after reconnecting, topology is re-declared and the consumer is
  re-registered before readiness returns, without retaining stale connection/channel/tag
  references.
- Shutdown stops accepting messages, cancels consumers, waits a bounded time for in-flight
  handlers, closes the channel/connection, then disconnects Prisma and Redis, retaining the
  existing force-exit deadline. Messages left unacknowledged by an interrupted/shutdown consumer
  are redelivered by RabbitMQ.

---

## 6. JWT authentication contract

Access tokens are verified locally; the service never signs tokens and never queries `auth_db`.

- Reads `Authorization: Bearer <token>` only. `X-User-Id` and all body/query/header identity hints
  are ignored as authentication.
- Verifies signature with `JWT_SECRET`, **pinned algorithm `HS256`** (no other algorithm/`none`),
  `iss = JWT_ISSUER` (default `photo-gallery-auth`), `aud = JWT_AUDIENCE` (default
  `photo-gallery-api`), and expiry.
- Requires `sub` (UUID user id), `sid` (UUID session id), non-empty `email`, `typ = "access"`,
  `iss`, `aud`, `iat`, `exp`, and non-empty `jti`. Non-UUID `sub`/`sid` and missing claims are
  rejected with `401 UNAUTHENTICATED`.
- Attaches typed `req.auth = { sub, sid, email, typ: "access" }`; self-profile/preference identity
  and authorization come exclusively from `req.auth.sub`.
- Expired valid tokens return `401 TOKEN_EXPIRED`; all other verification failures return
  `401 UNAUTHENTICATED` without revealing internal verification details.
- **Known current limitation (D-22):** Auth uses HS256 with a shared symmetric `JWT_SECRET`, so any
  service that verifies tokens can also mint them. `JWT_SECRET` is only distributed to verifier
  services through coordinated environment configuration, never to browsers/frontends or logs. The
  asymmetric key/JWKS migration with `kid` rotation is unresolved and not implemented here.
  Access tokens are stateless; logout/revocation/suspension in Auth is not checked against
  `auth_db` and an existing token remains accepted until `exp` (default 15 minutes).

---

## 7. Security and operational behavior

- Helmet security headers; `x-powered-by` disabled; CORS allowlist with `GET`, `PATCH`, `OPTIONS`
  (and `Authorization`/`Content-Type` request headers); JSON body limit 16 KB.
- Strict Zod validation for bodies and route params; unknown/Auth-owned fields rejected; consistent
  standard error envelope and request IDs.
- Centralized error handler maps malformed JSON to `400 VALIDATION_ERROR`, oversized bodies to
  `413 PAYLOAD_TOO_LARGE`, and unknown errors to generic `500 INTERNAL_ERROR` without leaking
  Prisma/SQL/connection details or stack traces.
- Structured JSON logging with nested key redaction and free-text credential scrubbing; request logs
  contain method, path (no query string), status, duration, and request id only — never bodies,
  Authorization headers, JWTs, or secrets.
- Redis-backed fixed-window rate limiting per client IP with service-specific prefix
  (`USER_SERVICE_REDIS_KEY_PREFIX`), standard `RateLimit-*` headers, and fail-closed store behavior.
  Only trust `X-Forwarded-For` when `TRUST_PROXY=true` behind a trusted proxy.
- Startup validates config and connects to PostgreSQL (pings Redis when rate limiting is enabled),
  then starts the Auth event consumer with bounded startup retries. Broker unavailability leaves
  the HTTP server running with `rabbitmq: "down"` readiness while bounded reconnects continue.
  SIGTERM/SIGINT stop the consumer, drain in-flight handlers for a bounded window, close the
  broker channel/connection, close HTTP, disconnect Prisma and quit Redis, with a forced-exit
  fallback.
- The consumer logs structured event-processing/lifecycle context (event IDs/types, reason codes,
  retry counts) and never logs message bodies, emails, credentials, or full broker URLs. DLQ
  messages retain headers/metadata for operations; DLQ monitoring/alerting remains an operational
  decision under D-06.
- No secrets are committed; `.env`/`.env.test` are git-ignored and `.env.test.example` contains only
  placeholders. Docker image runs as non-root `node`, bakes no secrets, and exposes port `4002`.

---

## 8. Deferred and unresolved items

- **Auth event consumer remaining coordination:** Part 2 consumes verified `auth.user.registered` and
  `auth.user.email_verified` only; auth's reserved `auth.user.account_status_changed` is neither
  emitted nor consumed. Unsupported but well-formed Auth events are logged and ignored. The
  retained per-message-expiration retry pattern and the proposed fixed queue-level TTL tiers
  (10s/30s/2m/5m/10m) remain unresolved under D-06; per-service RabbitMQ users/permissions/vhosts
  and versioned topology provisioning remain unresolved D-17. The shared `docker-compose.yml` and
  root `.env.example`/shared contract docs have not been edited by this service branch; they need
  the coordinated Compose/env/queue/topology documentation updates described in Section 2 before
  deployment and before shared status tables are declared current.
- **Notification-contact internal endpoint (`GET /api/v1/users/:userId/notification-contact`):**
  not implemented; requires D-12/D-16 decisions on service-to-service credential/scope, contact-email
  ownership, and internal-only exposure. No Nginx route exists.
- **Avatars/media:** no avatar field/upload/processing contract exists; media remains owned by the
  future Media Service/MinIO. Not implemented here.
- **Profile deletion/deactivation and retention:** no delete/deactivate endpoint or retention job;
  account status is Auth-owned and this service never modifies it. Policy is unresolved D-21.
- **Outgoing `user.profile.updated` / `user.account.updated` events and outbox:** not published
  (no `user.events` exchange/credentials/outbox table); planned for a later events phase with
  transactional outbox/dispatcher under D-11.
- **Gateway/Nginx route:** no public route/proxy added; future gateway routing must preserve auth,
  request-size, and header-stripping rules. Unresolved decisions D-03 (request ID
  propagation/trust), D-16 (service authentication), D-22 (asymmetric JWT), D-12/D-06/D-17/D-21 as
  above apply.
- **Auth account ownership:** service stores no passwords, hashes, refresh/verification tokens, or
  status mutation endpoints; it never accesses `auth_db`.
