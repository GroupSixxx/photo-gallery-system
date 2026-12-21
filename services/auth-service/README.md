# Authentication Service (`services/auth-service`)

The Authentication Service owns account registration, credential verification, JWT access-token
issuance, opaque refresh-token session management, email verification, and password reset for the
Photo Gallery System.

- **Owns only:** PostgreSQL database `auth_db` (role `auth_service`). It never reads or writes any
  other service's database, and no cross-service foreign keys exist.
- **Talks to:** PostgreSQL (`auth_db`), Redis (distributed rate-limit counters), RabbitMQ
  (transactional outbox dispatcher with confirm-channel publishing), and Mailpit (local SMTP
  email). It has no RabbitMQ consumers and no BullMQ jobs.
- **Does not** expose public routes through Nginx or the API Gateway yet; the gateway and other
  microservices are not implemented in this step.

---

## 1. Architecture

Layered strict-TypeScript (Express 5 + Prisma 6) architecture:

```text
services/auth-service/
├── prisma/
│   ├── schema.prisma                 # users, sessions, verification/reset tokens, auth_outbox_events
│   └── migrations/
│       ├── 20261221120000_init/migration.sql
│       └── 20261221130000_add_auth_outbox/migration.sql
├── scripts/
│   └── setup-test-db.mjs             # idempotent creation of isolated auth_db_test
├── src/
│   ├── config/index.ts               # fail-fast zod-validated environment config
│   ├── controllers/                  # thin HTTP adapters (auth, health)
│   ├── events/                       # event types, envelope serialization, transactional outbox repository + dispatcher
│   ├── lib/                          # logger, Prisma, Redis, RabbitMQ confirm-channel client
│   ├── load-env.ts                   # host-side dotenv loading
│   ├── middleware/                   # request context, auth, validation, rate limit, errors
│   ├── repositories/                 # data access (users, sessions, tokens)
│   ├── routes/                       # Express routers
│   ├── services/                     # business logic (auth, email, health)
│   ├── templates/emails.ts           # HTML/text email templates (separate from business logic)
│   ├── types/express.d.ts            # Request augmentations (auth, requestId)
│   ├── utils/                        # bcrypt, JWT, opaque tokens, errors, normalization
│   ├── validators/                   # zod request-body schemas
│   ├── app.ts                        # Express app factory (helmet, CORS, JSON limit, routes)
│   └── server.ts                     # startup checks + graceful shutdown
├── tests/
│   ├── unit/                         # pure unit tests
│   ├── integration/                  # HTTP + real Postgres/Redis/Mailpit/RabbitMQ tests
│   └── helpers/                      # Mailpit, lifecycle, auth helpers
├── Dockerfile                        # multi-stage: base/deps/build/migrator/runtime
├── .dockerignore
├── .env.test.example
├── eslint.config.mjs
├── vitest.config.mts
├── tsconfig.json
└── tsconfig.build.json
```

Controllers translate validated requests into service calls and shape HTTP responses. All business
rules and security decisions live in `src/services/auth.service.ts`.

---

## 2. Quick start (Docker Compose)

From the repository root, after `.env` has been created from `.env.example`:

```bash
docker compose up -d auth-service
docker compose ps
docker compose logs -f auth-service
```

Compose starts:

1. `auth-service-migrate` — one-shot `prisma migrate deploy` against `auth_db` (exits 0 on success).
2. `auth-service` — starts only after the migrator completes and PostgreSQL, Redis, RabbitMQ, and
   Mailpit are healthy.

The service listens at `http://127.0.0.1:4001` (host port configurable via `AUTH_SERVICE_HOST_PORT`,
bound to `127.0.0.1` only). Container-internal dependencies use Compose service hostnames
(`postgres:5432`, `redis:6379`, `rabbitmq:5672`, `mailpit:1025`).

## 3. Running on the host (development/tests)

Requirements: Node.js ≥ 20.19, with the infrastructure stack running
(`docker compose up -d postgres redis rabbitmq mailpit`).

```bash
cd services/auth-service
npm ci
npx prisma generate
# Loads ../../.env automatically via src/load-env.ts
npx prisma migrate deploy     # reads DATABASE_URL from root .env (host port 127.0.0.1:5436)
npm run dev
```

The root `.env` contains host-side values (`REDIS_HOST=127.0.0.1`, `REDIS_PORT=6380`,
`SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `DATABASE_URL=...@127.0.0.1:5436/auth_db`,
`RABBITMQ_URL=...@127.0.0.1:5672`). Docker Compose overrides these with container-internal hostnames
and constructs `DATABASE_URL`/`RABBITMQ_URL` from component credentials, so only the required
credentials are injected into the container.

---

## 4. Environment variables

Validation happens once at startup (`src/config/index.ts`); missing or invalid values stop the
process immediately with an error that names the offending variable and rule but never echoes the
value.

| Variable | Default | Notes |
| --- | --- | --- |
| `NODE_ENV` | `development` | `development`, `test`, or `production` |
| `PORT` | `4001` | Container port is fixed to `4001` in Compose |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` |
| `TRUST_PROXY` | `false` | Set `true` only behind a trusted proxy (safe rate-limit client IPs) |
| `DATABASE_URL` | — (required) | `postgresql://...` for `auth_db` (or `auth_db_test` in tests) |
| `JWT_SECRET` | — (required) | At least 32 characters (HS256) |
| `JWT_ISSUER` | `photo-gallery-auth` | `iss` claim, verified on every access token |
| `JWT_AUDIENCE` | `photo-gallery-api` | `aud` claim, verified on every access token |
| `ACCESS_TOKEN_TTL_SECONDS` | `900` (15 min) | Access token lifetime |
| `REFRESH_TOKEN_TTL_SECONDS` | `2592000` (30 days) | Absolute session lifetime (not extended by rotation) |
| `BCRYPT_SALT_ROUNDS` | `12` | Range 4–15; tests use a lower value for speed |
| `EMAIL_VERIFICATION_TOKEN_TTL_SECONDS` | `86400` (24 h) | Single-use verification token lifetime |
| `PASSWORD_RESET_TOKEN_TTL_SECONDS` | `3600` (1 h) | Single-use reset token lifetime |
| `SMTP_HOST` | — (required) | `mailpit` in Compose, `127.0.0.1` on host |
| `SMTP_PORT` | `1025` | Mailpit SMTP port |
| `SMTP_SECURE` | `false` | Implicit TLS toggle |
| `SMTP_USER` / `SMTP_PASSWORD` | unset | Optional SMTP auth |
| `EMAIL_FROM` | — (required) | e.g. `"Photo Gallery <no-reply@photo-gallery.local>"` |
| `APP_BASE_URL` | — (required) | Base URL used in email links |
| `REDIS_HOST` | `redis` | `redis` in Compose, `127.0.0.1` on host |
| `REDIS_PORT` | `6379` | `6379` in Compose, `6380` on host |
| `REDIS_PASSWORD` | — (required) | Redis password |
| `REDIS_KEY_PREFIX` | `auth-service` | Namespaces rate-limit keys; tests use `auth-service-test` |
| `RABBITMQ_URL` | — (required) | `amqp://...` connection string |
| `RABBITMQ_EXCHANGE` | `auth.events` | Durable topic exchange name |
| `OUTBOX_MAX_ATTEMPTS` | `6` | Total publish attempts before a transient failure marks the row `FAILED` |
| `OUTBOX_RETRY_BASE_MS` | `1000` | Exponential backoff base delay (ms) |
| `OUTBOX_RETRY_MAX_MS` | `600000` | Exponential backoff cap (ms); must be ≥ base |
| `OUTBOX_POLL_INTERVAL_MS` | `1000` | Idle poll interval for the dispatcher loop |
| `OUTBOX_BATCH_SIZE` | `10` | Max rows claimed per cycle and max cleanup rows per batch |
| `OUTBOX_CONFIRM_TIMEOUT_MS` | `10000` | Max wait for RabbitMQ publisher confirm |
| `OUTBOX_CLAIM_LEASE_MS` | `30000` | Processing lease duration; must be > confirm timeout |
| `OUTBOX_RETENTION_DAYS` | `7` | Retain `PUBLISHED` rows this many days before bounded cleanup |
| `RATE_LIMIT_ENABLED` | `true` | Disable only in automated tests |
| `RATE_LIMIT_WINDOW_MS` | `900000` (15 min) | Fixed rate-limit window |
| `RATE_LIMIT_REGISTER_MAX` | `5` | Per IP per window |
| `RATE_LIMIT_LOGIN_MAX` | `10` | Per IP per window |
| `RATE_LIMIT_REFRESH_MAX` | `30` | Per IP per window |
| `RATE_LIMIT_PASSWORD_RESET_MAX` | `5` | Per IP per window (shared setting for forgot + reset endpoints, separate counters) |
| `RATE_LIMIT_VERIFICATION_MAX` | `10` | Per IP per window (shared setting for verify + resend endpoints, separate counters) |
| `CORS_ORIGINS` | `http://localhost:3000` | Comma-separated allowed browser origins (`*` allowed) |

---

## 5. Base URL and endpoint summary

Base path for authentication endpoints: **`/api/v1/auth`**
Health endpoints: **`/health`**, **`/health/ready`**

All requests and responses are JSON. All responses include an `X-Request-Id` header; the same id is
returned in error responses as `error.requestId`.

| # | Method | URL | Auth | Purpose |
| --- | --- | --- | --- | --- |
| 1 | `POST` | `/api/v1/auth/register` | None | Create an unverified account and email a verification link |
| 2 | `POST` | `/api/v1/auth/login` | None | Authenticate and issue access + refresh tokens |
| 3 | `POST` | `/api/v1/auth/refresh` | None (refresh token in body) | Rotate refresh token and issue new tokens |
| 4 | `POST` | `/api/v1/auth/logout` | Bearer access token | Revoke the current session |
| 5 | `POST` | `/api/v1/auth/logout-all` | Bearer access token | Revoke every session of the user |
| 6 | `POST` | `/api/v1/auth/verify-email` | None (token in body) | Consume a single-use email verification token |
| 7 | `POST` | `/api/v1/auth/resend-verification` | None | Send a new verification email (generic response) |
| 8 | `POST` | `/api/v1/auth/forgot-password` | None | Send a password reset email (generic response) |
| 9 | `POST` | `/api/v1/auth/reset-password` | None (token in body) | Consume reset token, change password, revoke sessions |
| 10 | `GET` | `/api/v1/auth/me` | Bearer access token | Return basic account/auth info for the caller |
| — | `GET` | `/health` | None | Liveness probe |
| — | `GET` | `/health/ready` | None | Readiness probe (PostgreSQL, Redis, RabbitMQ) |

### Common user object

```json
{
  "id": "0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b",
  "email": "alice@example.com",
  "emailVerified": true,
  "emailVerifiedAt": "2026-12-21T12:00:00.000Z",
  "accountStatus": "ACTIVE",
  "createdAt": "2026-12-21T11:59:00.000Z"
}
```

`accountStatus` is one of `ACTIVE`, `SUSPENDED`, `DISABLED`. `passwordHash` is never returned.

### Common token response fields (login, refresh)

```json
{
  "accessToken": "<signed JWT>",
  "refreshToken": "<opaque random token>",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "accessTokenExpiresAt": "2026-12-21T12:15:00.000Z",
  "refreshTokenExpiresAt": "2027-01-20T12:00:00.000Z"
}
```

Access tokens are signed JWTs (HS256) with claims `sub` (user id), `sid` (session id), `email`,
`typ: "access"`, plus `iss`, `aud`, `iat`, `exp`. Refresh tokens are 48-byte random URL-safe opaque
strings (not JWTs), returned to the client only once; the database stores only their SHA-256 hash.

### Common error envelope

Every error (including validation, 404, rate-limit, and 500s) uses:

```json
{
  "error": {
    "code": "INVALID_CREDENTIALS",
    "message": "Invalid email or password.",
    "requestId": "9f7f8f0e-0e6a-4a5d-9e7f-13c2a9c0b6a1"
  }
}
```

Validation errors additionally include `"details": [{ "field": "email", "message": "..." }]`.
Stack traces and internal/database errors are never sent to clients.

### Error codes

| HTTP | Code | When |
| --- | --- | --- |
| 400 | `VALIDATION_ERROR` | Body failed schema validation, malformed JSON, or oversized body |
| 400 | `INVALID_TOKEN` | Verification/reset token is unknown or superseded |
| 400 | `TOKEN_EXPIRED` | Verification/reset token has expired (or access token expired → 401) |
| 401 | `INVALID_CREDENTIALS` | Unknown email or wrong password (identical response for both) |
| 401 | `UNAUTHENTICATED` | Missing/invalid Authorization header or access token |
| 401 | `TOKEN_EXPIRED` | Access token expired |
| 401 | `INVALID_REFRESH_TOKEN` | Refresh token unknown, expired, rotated further back, or revoked |
| 401 | `REFRESH_TOKEN_REUSE` | Already-rotated refresh token replayed; session revoked |
| 403 | `EMAIL_NOT_VERIFIED` | Login or refresh while email is unverified |
| 403 | `ACCOUNT_NOT_ACTIVE` | Login or refresh while account is `SUSPENDED` or `DISABLED` |
| 404 | `NOT_FOUND` | Unknown route |
| 409 | `EMAIL_ALREADY_REGISTERED` | Registration for an existing address (case-insensitive) |
| 409 | `TOKEN_ALREADY_USED` | Verification/reset token already consumed |
| 429 | `RATE_LIMITED` | Per-IP rate limit exceeded (also sends `RateLimit-*` headers) |
| 500 | `INTERNAL_ERROR` | Unexpected error (details logged internally only) |
| 503 | `EMAIL_DELIVERY_FAILED` | Account created but verification email could not be sent |
| 503 | `SERVICE_UNAVAILABLE` | Reserved/operational failure |
| — | `/health/ready` → 503 | Body reports which dependency is `down` |

---

## 6. Endpoint reference

### 6.1 `POST /api/v1/auth/register`

Creates an unverified account with an inactive email state, stores the bcrypt password hash and a
hashed single-use verification token, emails the verification link through Mailpit, and publishes
`auth.user.registered`.

- **Auth:** none
- **Rate limit:** `RATE_LIMIT_REGISTER_MAX` (default 5 / 15 min / IP)
- **Validation:**
  - `email`: required string, trimmed, max 254, valid email; normalized to lowercase for storage
  - `password`: required string, 8–72 characters, at least one ASCII letter and one digit
  - Unknown fields are rejected
- **Request:**

```http
POST /api/v1/auth/register
Content-Type: application/json

{ "email": "Alice@Example.com", "password": "CorrectHorse1" }
```

- **Success `201`:**

```json
{
  "message": "Registration successful. Check your email to verify your account.",
  "user": {
    "id": "…",
    "email": "alice@example.com",
    "emailVerified": false,
    "emailVerifiedAt": null,
    "accountStatus": "ACTIVE",
    "createdAt": "2026-12-21T11:59:00.000Z"
  }
}
```

- **Errors:** `400 VALIDATION_ERROR`, `409 EMAIL_ALREADY_REGISTERED`, `429 RATE_LIMITED`,
  `503 EMAIL_DELIVERY_FAILED` (the account still exists unverified; retry with
  `POST /resend-verification`; `auth.user.registered` is still published).
- **Email:** subject “Verify your Photo Gallery email”; link
  `${APP_BASE_URL}/verify-email?token=<opaque token>`; expires after
  `EMAIL_VERIFICATION_TOKEN_TTL_SECONDS`.
- **Events:** `auth.user.registered` (inserted into `auth_outbox_events` in the same transaction as the user and verification token; published asynchronously by the outbox dispatcher). The row is committed even when the email later fails with `503`.

### 6.2 `POST /api/v1/auth/login`

Authenticates a verified, active account and opens a new session (row in `auth_sessions` storing
only the refresh token hash, expiry, user agent, IP).

- **Auth:** none
- **Rate limit:** `RATE_LIMIT_LOGIN_MAX` (default 10 / 15 min / IP)
- **Validation:** `email` (normalized email), `password` (non-empty, max 72); strict
- **Request:**

```http
POST /api/v1/auth/login
Content-Type: application/json

{ "email": "alice@example.com", "password": "CorrectHorse1" }
```

- **Success `200`:** common token fields + `user` (see §5).
- **Errors:** `400 VALIDATION_ERROR`, `401 INVALID_CREDENTIALS`, `403 EMAIL_NOT_VERIFIED`,
  `403 ACCOUNT_NOT_ACTIVE`, `429 RATE_LIMITED`.
- **Enumeration protection:** unknown email and wrong password return the same status, code, and
  message; a dummy bcrypt verification is performed for unknown emails to reduce timing differences.
- **Events:** none.

### 6.3 `POST /api/v1/auth/refresh`

Rotates the refresh token atomically and returns a fresh access token and refresh token. The
previous token hash is recorded on the session for reuse detection. Session expiry is absolute and is
not extended by rotation.

- **Auth:** none (the opaque refresh token is the credential)
- **Rate limit:** `RATE_LIMIT_REFRESH_MAX` (default 30 / 15 min / IP)
- **Validation:** `refreshToken` string, length 20–1024; strict
- **Request:**

```http
POST /api/v1/auth/refresh
Content-Type: application/json

{ "refreshToken": "<current refresh token>" }
```

- **Success `200`:** common token fields (no `user`).
- **Errors:** `400 VALIDATION_ERROR`, `401 INVALID_REFRESH_TOKEN`,
  `401 REFRESH_TOKEN_REUSE` (also revokes the session), `403 EMAIL_NOT_VERIFIED`,
  `403 ACCOUNT_NOT_ACTIVE` (both revoke the session), `429 RATE_LIMITED`.
- **Reuse detection:** presenting the immediately previous (already-rotated) token revokes the whole
  session and returns `401 REFRESH_TOKEN_REUSE`. The rotated token then also fails with
  `INVALID_REFRESH_TOKEN`. Tokens older than the immediately previous one fail as
  `INVALID_REFRESH_TOKEN` (only one previous hash is tracked).
- **Events:** none.

### 6.4 `POST /api/v1/auth/logout`

Revokes the caller's current session (identified by the access token's `sid` claim). Idempotent.

- **Auth:** `Authorization: Bearer <access token>`
- **Body:** none
- **Success `204`:** empty body.
- **Errors:** `401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`.
- **Events:** none.

### 6.5 `POST /api/v1/auth/logout-all`

Revokes every session belonging to the authenticated user.

- **Auth:** `Authorization: Bearer <access token>`
- **Body:** none
- **Success `204`:** empty body.
- **Errors:** `401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`.
- **Events:** none.

### 6.6 `POST /api/v1/auth/verify-email`

Consumes a single-use verification token, marks the account verified (`emailVerified = true`,
`emailVerifiedAt = now`), and publishes `auth.user.email_verified`.

- **Auth:** none (token from the email link)
- **Rate limit:** `RATE_LIMIT_VERIFICATION_MAX` (default 10 / 15 min / IP)
- **Validation:** `token` string, length 20–1024; strict
- **Request:**

```http
POST /api/v1/auth/verify-email
Content-Type: application/json

{ "token": "<token from the verification email>" }
```

- **Success `200`:** `{ "message": "Email verified successfully." }`
- **Errors:** `400 VALIDATION_ERROR`, `400 INVALID_TOKEN`, `400 TOKEN_EXPIRED`,
  `409 TOKEN_ALREADY_USED`, `429 RATE_LIMITED`.
- **Events:** `auth.user.email_verified` (inserted into the outbox in the same transaction as token consumption and user verification; published asynchronously).

### 6.7 `POST /api/v1/auth/resend-verification`

Issues a new verification token/email for an existing **unverified active** account; previously
unused verification tokens are invalidated. Always returns the same generic `202` response for any
valid email so accounts cannot be enumerated.

- **Auth:** none
- **Rate limit:** `RATE_LIMIT_VERIFICATION_MAX` (separate counter from `verify-email`)
- **Validation:** `email`; strict
- **Request:** `{ "email": "alice@example.com" }`
- **Success `202`:**

```json
{
  "message": "If an unverified account exists for this email, a new verification email has been sent."
}
```

- **Errors:** `400 VALIDATION_ERROR`, `429 RATE_LIMITED`. SMTP failures are logged internally and do
  not change the response.
- **Events:** none.

### 6.8 `POST /api/v1/auth/forgot-password`

Creates a single-use password-reset token (only its hash is stored), invalidates earlier reset
tokens, and emails the reset link for any existing active account. Always returns the same generic
`202` response.

- **Auth:** none
- **Rate limit:** `RATE_LIMIT_PASSWORD_RESET_MAX` (default 5 / 15 min / IP)
- **Validation:** `email`; strict
- **Request:** `{ "email": "alice@example.com" }`
- **Success `202`:**

```json
{ "message": "If an account exists for this email, a password reset email has been sent." }
```

- **Errors:** `400 VALIDATION_ERROR`, `429 RATE_LIMITED`. SMTP failures are logged internally and do
  not change the response.
- **Email:** subject “Reset your Photo Gallery password”; link
  `${APP_BASE_URL}/reset-password?token=<opaque token>`; expires after
  `PASSWORD_RESET_TOKEN_TTL_SECONDS`.
- **Events:** none (the event is published only after a successful reset).

### 6.9 `POST /api/v1/auth/reset-password`

Consumes a single-use reset token, replaces the bcrypt password hash, marks remaining reset tokens
for the user consumed, and revokes **all** active sessions in one database transaction. Publishes
`auth.user.password_reset`.

- **Auth:** none (token from the email link)
- **Rate limit:** `RATE_LIMIT_PASSWORD_RESET_MAX` (separate counter from `forgot-password`)
- **Validation:** `token` string (20–1024); `newPassword` same password policy as registration; strict
- **Request:**

```http
POST /api/v1/auth/reset-password
Content-Type: application/json

{ "token": "<token from the reset email>", "newPassword": "BrandNewPassword2" }
```

- **Success `200`:** `{ "message": "Password has been reset. Please sign in again." }`
- **Errors:** `400 VALIDATION_ERROR`, `400 INVALID_TOKEN`, `400 TOKEN_EXPIRED`,
  `409 TOKEN_ALREADY_USED`, `429 RATE_LIMITED`.
- **Events:** `auth.user.password_reset` (inserted into the outbox in the same transaction as token consumption, password update and session revocation; published asynchronously).

### 6.10 `GET /api/v1/auth/me`

Returns basic authentication information for the user identified by a valid access token. Access
tokens are verified statelessly (signature, issuer, audience, expiry, claim type) and are not looked
up against sessions.

- **Auth:** `Authorization: Bearer <access token>`
- **Success `200`:** `{ "user": { …common user object… } }`
- **Errors:** `401 UNAUTHENTICATED`, `401 TOKEN_EXPIRED`.
- **Events:** none.

### 6.11 Health endpoints

#### `GET /health` — liveness

Returns `200` if the process can serve HTTP. Does not touch dependencies, so a transient database
outage does not cause an orchestrator restart loop.

```json
{
  "status": "ok",
  "service": "auth-service",
  "version": "0.1.0",
  "uptimeSeconds": 42,
  "timestamp": "2026-12-21T12:00:00.000Z"
}
```

#### `GET /health/ready` — readiness

Checks PostgreSQL (`SELECT 1`), Redis (`PING`), and the RabbitMQ publisher channel. Returns `200`
with `status: "ready"` only when all three are up; otherwise `503`:

```json
{
  "status": "ready",
  "service": "auth-service",
  "checks": { "database": "up", "redis": "up", "rabbitmq": "up" },
  "timestamp": "2026-12-21T12:00:00.000Z"
}
```

No connection strings, passwords, or error internals are included in health responses.

---

## 7. Security design

- **Password hashing:** `bcryptjs` (pure-JS bcrypt implementation) with configurable cost
  (`BCRYPT_SALT_ROUNDS`, default 12, test value 4). Passwords are never logged or returned; max length
  72 matches bcrypt's input truncation limit.
- **Password policy:** 8–72 characters, at least one ASCII letter and one digit. Enforced on
  registration and reset. Login accepts any non-empty ≤72-char input so legacy/odd passwords still
  verify without leaking policy details.
- **JWT access tokens:** HS256, issuer and audience verified, `typ: "access"` required, 15-minute
  default TTL, no sensitive claims. Algorithm is pinned during verification to prevent algorithm
  confusion.
- **Opaque refresh/verification/reset tokens:** generated with `crypto.randomBytes` (URL-safe),
  stored only as SHA-256 hashes, looked up by deterministic hash; single-use verification/reset
  tokens; refresh tokens rotated on every use with reuse detection.
- **Session checks:** refresh re-checks email verification and account status and revokes the
  session if either fails. Password reset revokes all sessions in the same transaction. Logout is
  idempotent for the current session.
- **Enumeration protection:** identical `401 INVALID_CREDENTIALS` for unknown email and wrong
  password (plus dummy bcrypt), generic `202` responses for `forgot-password` and
  `resend-verification`, and duplicate-registration response reveals only that the address is taken
  (registration requires a response that lets the user proceed).
- **Validation:** zod strict object schemas reject unknown fields; body size is capped at 16 KB;
  malformed JSON returns a clean `400 VALIDATION_ERROR`; header-derived fields are truncated to
  column limits before storage.
- **Centralized errors:** all errors flow through `middleware/error-handler.ts`; unexpected errors
  are logged with stack internally and returned as generic `500 INTERNAL_ERROR`.
- **Rate limiting:** per-IP fixed-window counters in Redis via `express-rate-limit` +
  `rate-limit-redis`; separate namespaces per endpoint; `passOnStoreError: false` (fail closed if
  Redis is unavailable); `standardHeaders: true`; `TRUST_PROXY` disabled by default so clients
  cannot spoof `X-Forwarded-For`.
- **HTTP hardening:** `helmet()` security headers, CORS allow-list (`CORS_ORIGINS`, credentials
  disabled), `x-powered-by` disabled, request/header timeouts on the HTTP server.
- **Logging:** JSON structured logs with sensitive key redaction; requests are logged with
  method/path/status/duration/requestId only — never headers, bodies, passwords, tokens, or secrets.
  Request bodies are not logged at any level.
- **Startup validation:** fail-fast zod environment validation; PostgreSQL and Redis must be
  reachable before the server listens. RabbitMQ connection is attempted with retry and reported by
  readiness; the outbox dispatcher starts only after DB initialization and keeps retrying RabbitMQ
  while pending events remain durable in PostgreSQL (see §10).
- **Email templates:** separate module (`src/templates/emails.ts`); HTML-escapes dynamic values and
  URL-encodes tokens in links.

---

## 8. Database schema and migrations

Prisma schema: `prisma/schema.prisma` (PostgreSQL). All tables live in `auth_db`, owned by
`auth_service`.

| Table | Purpose | Key columns / constraints |
| --- | --- | --- |
| `users` | Credentials + account state | `id` UUID PK, `email` VARCHAR(254) UNIQUE (stored lowercase), `password_hash` bcrypt, `email_verified` bool, `email_verified_at`, `account_status` enum (`ACTIVE`/`SUSPENDED`/`DISABLED`), timestamps |
| `auth_sessions` | Refresh-token sessions | `id` UUID PK, `user_id` FK → `users(id)` ON DELETE CASCADE, `refresh_token_hash` CHAR(64) UNIQUE, `previous_token_hash` CHAR(64) UNIQUE NULL, `expires_at`, `revoked_at`, `last_used_at`, `user_agent` (512), `ip_address` (64), indexes on user/expiry |
| `email_verification_tokens` | Single-use email verification | `id` UUID PK, `user_id` FK cascade, `token_hash` CHAR(64) UNIQUE, `expires_at`, `used_at`, index on `(user_id, used_at)` |
| `password_reset_tokens` | Single-use password reset | `id` UUID PK, `user_id` FK cascade, `token_hash` CHAR(64) UNIQUE, `expires_at`, `used_at`, index on `(user_id, used_at)` |
| `auth_outbox_events` | Transactional outbox for auth domain events | `event_id` UUID PK (= envelope `eventId` = AMQP `messageId`), `sequence` BIGSERIAL UNIQUE, `event_type` VARCHAR(128), `event_version` INT default 1, `occurred_at` TIMESTAMPTZ, `payload` JSONB, `status` enum (`PENDING`/`PROCESSING`/`PUBLISHED`/`FAILED`), `attempt_count`, `next_attempt_at`, `locked_by`, `lock_token` UUID, `locked_until`, `last_error`, `created_at`, `published_at`; checks on `attempt_count`/`event_version`; partial indexes for pending claim, processing lease expiry and published cleanup |

No cross-service foreign keys exist. `auth_outbox_events` has no FK to `users`; its payload
contains identifiers by value and terminal `FAILED` rows are retained for operator review/replay.

### Migration workflow

- Initial migration SQL: `prisma/migrations/20261221120000_init/migration.sql` (baseline tables).
- Outbox migration SQL: `prisma/migrations/20261221130000_add_auth_outbox/migration.sql`
  (additive: outbox enum/table/constraints/partial indexes; existing tables untouched).
- Applied with `npx prisma migrate deploy` (runs in the `auth-service-migrate` Compose service and is
  applied to `auth_db` and, for tests, `auth_db_test`). `prisma migrate dev` is intentionally not
  required because the `auth_service` role has no `CREATEDB` privilege for a shadow database.
- To change the schema in future, update `schema.prisma`, add a new migration directory, and deploy
  with the migrator.

### Test database

Integration tests must use an **isolated** `auth_db_test` database, never `auth_db`. The test setup
explicitly refuses to run unless `DATABASE_URL` contains `auth_db_test`. Create it idempotently with:

```bash
cd services/auth-service
cp .env.test.example .env.test      # fill in local credentials; .env.test is git-ignored
npm run db:test:setup               # uses admin creds from ../../.env to create auth_db_test owned by auth_service
set -a; . .env.test; set +a; npx prisma migrate deploy
```

---

## 9. Email (Mailpit)

- Delivery uses Nodemailer over plain SMTP to the local Mailpit container (`mailpit:1025` in Compose,
  `127.0.0.1:1025` on the host). Mailpit captures messages and exposes them at
  <http://localhost:8025>; no real email leaves the machine.
- Templates live in `src/templates/emails.ts` and produce both plain-text and HTML bodies:
  - **Verification:** subject “Verify your Photo Gallery email”; CTA link
    `${APP_BASE_URL}/verify-email?token=…`; expiry text derived from
    `EMAIL_VERIFICATION_TOKEN_TTL_SECONDS` (e.g. “24 hours”, or exact seconds for non-hour values).
  - **Password reset:** subject “Reset your Photo Gallery password”; CTA link
    `${APP_BASE_URL}/reset-password?token=…`; expiry text from
    `PASSWORD_RESET_TOKEN_TTL_SECONDS` (e.g. “1 hour”).
- No token or email content is logged. Registration treats delivery failure as
  `503 EMAIL_DELIVERY_FAILED` (account remains, recoverable via resend); resend/forgot failures are
  logged internally while still returning the generic `202`.

---

## 10. RabbitMQ domain events and transactional outbox

### Delivery architecture

- **Transactional outbox:** `auth.user.registered`, `auth.user.email_verified` and
  `auth.user.password_reset` rows are inserted into `auth_outbox_events` inside the **same
  PostgreSQL transaction** as the business mutation. `eventId` (UUID PK) and `occurredAt` are
  generated once inside that transaction and all payload timestamps (`registeredAt`/`verifiedAt`/
  `resetAt`) are stored as ISO strings in JSONB. A business rollback also rolls back its outbox row;
  a committed mutation always has its event row even if RabbitMQ or the process is unavailable.
- **Dispatcher lifecycle:** the background dispatcher is started only from `src/server.ts` after
  PostgreSQL initialization (never from the Express app factory). It runs one non-overlapping poll
  loop. On startup or reconnect failure the service still starts; `GET /health/ready` reports
  RabbitMQ down while rows remain durable in PostgreSQL.
- **Claiming:** each cycle claims at most `OUTBOX_BATCH_SIZE` due `PENDING` rows or expired
  `PROCESSING` leases in `sequence` order using parameterized SQL with
  `FOR UPDATE SKIP LOCKED` inside a short transaction. The claim is committed before any broker
  I/O and sets `PROCESSING`, `locked_by`, a fresh per-row `lock_token` UUID, and
  `locked_until = now + OUTBOX_CLAIM_LEASE_MS`. Multiple service instances can poll safely, and
  stale workers are fenced out by `lock_token` on every subsequent update.
- **Publishing:** the dispatcher serializes each row into the existing envelope and publishes
  sequentially on a durable topic exchange confirm channel (`RABBITMQ_EXCHANGE`, default
  `auth.events`) with `persistent: true`, `contentType: application/json`,
  `contentEncoding: utf-8`, `messageId = eventId`, `timestamp`, `type = eventType`, `appId =
  auth-service`, and routing key = `eventType`. It awaits the publisher confirm (bounded by
  `OUTBOX_CONFIRM_TIMEOUT_MS`) and marks the row `PUBLISHED` with `published_at` only after the
  confirm, using the same `lock_token`.
- **Failure handling:** connection errors, broker nacks, close and confirm timeout are transient:
  the row returns to `PENDING` with `attempt_count + 1`, sanitized `last_error`, and
  `next_attempt_at = now + exponential backoff with jitter` (base `OUTBOX_RETRY_BASE_MS`, cap
  `OUTBOX_RETRY_MAX_MS`). After `OUTBOX_MAX_ATTEMPTS` total attempts the row is marked `FAILED`.
  Serialization/envelope validation errors (invalid UUID/type/version/payload, including the
  reserved `auth.user.account_status_changed`) mark the row `FAILED` immediately on the first
  attempt. Invalid rows are never retried forever and `FAILED` rows are retained as a quarantine.
- **Cleanup:** each non-stopping cycle deletes a bounded batch of at most `OUTBOX_BATCH_SIZE`
  `PUBLISHED` rows whose `published_at` is older than `OUTBOX_RETENTION_DAYS` (default 7).
  `PENDING`, `PROCESSING` and `FAILED` rows are never cleaned automatically.
- **Shutdown:** a shutdown signal stops claiming, wakes the poll loop, lets the in-flight publish
  finish within the confirm timeout, releases unprocessed claimed rows back to `PENDING`, then
  closes RabbitMQ, Redis and PostgreSQL. Any row whose lease expires because of a crash is
  reclaimed after `locked_until`; no event is lost.
- **At-least-once, never exactly-once:** retries reuse the stored `event_id` and `occurred_at`.
  If the process crashes after the broker confirms but before `PUBLISHED` is committed, or a
  confirm times out after the broker accepted the message, the event is published again with the
  **same `eventId`**. Consumers must be idempotent and deduplicate by `eventId` in their own
  database (or by an explicit natural key) and tolerate out-of-order events; reconcile via REST
  where needed. Ordering is best-effort from sequence order in a single dispatcher instance, not
  a global delivery-order guarantee.
- **Manual replay of `FAILED` rows:** operator procedure — inspect the row (`last_error`,
  `event_type`, `payload`), fix the underlying problem (for example a malformed deploy), then
  requeue it explicitly with the same `event_id`/`occurred_at`, e.g.:
  `UPDATE auth_outbox_events SET status = 'PENDING', attempt_count = 0, next_attempt_at = now(), locked_by = NULL, lock_token = NULL, locked_until = NULL, last_error = NULL WHERE event_id = '<uuid>';`
  The dispatcher will publish it on the next cycle; consumers may see the same `eventId` and must
  deduplicate. Replay is intentionally manual and its operational SLA remains an open item.

The event catalog is unchanged:

| Event | Trigger | Data fields |
| --- | --- | --- |
| `auth.user.registered` | Successful registration (even if verification email delivery then fails; account exists) | `userId`, `email`, `registeredAt` |
| `auth.user.email_verified` | Successful `verify-email` | `userId`, `email`, `verifiedAt` |
| `auth.user.password_reset` | Successful `reset-password` | `userId`, `email`, `resetAt` |
| `auth.user.account_status_changed` | Reserved for a future account-management flow; **never emitted** (a stored row with this type is marked `FAILED` permanently) | — |

Envelope:

```json
{
  "eventId": "f1d2…",
  "eventType": "auth.user.registered",
  "occurredAt": "2026-12-21T12:00:00.000Z",
  "service": "auth-service",
  "version": 1,
  "data": { "userId": "…", "email": "alice@example.com", "registeredAt": "2026-12-21T12:00:00.000Z" }
}
```

Payloads never include passwords, password hashes, tokens, or token hashes. This service only
**publishes** events; it has no RabbitMQ consumers. Optional `correlationId` remains unresolved
under shared decision D-05 and is not added by this outbox implementation.

---

## 11. Redis usage

Redis is used **only** for distributed rate limiting (no BullMQ jobs, no caching, no session
storage — sessions live in PostgreSQL).

- Keys: `<REDIS_KEY_PREFIX>:rl:<limiter-name>:<client-ip>`.
- Limiter names: `register`, `login`, `refresh`, `forgot-password`, `reset-password`,
  `verify-email`, `resend-verification`.
- Fixed window (`RATE_LIMIT_WINDOW_MS`, default 15 min), per client IP. Default limits:
  register 5, login 10, refresh 30, forgot-password 5, reset-password 5, verify-email 10,
  resend-verification 10 (override with `RATE_LIMIT_*_MAX`).
- Exceeded requests return `429 RATE_LIMITED` in the common error envelope with standard
  `RateLimit-*` headers. `passOnStoreError: false` makes limiters fail closed if Redis is
  unavailable.
- IP-based limiting only; there is no per-account lockout yet (see §14).

---

## 12. Docker

`services/auth-service/Dockerfile` is a multi-stage build based on pinned
`node:24.24.0-bookworm-slim` (matching Prisma's Debian/OpenSSL engine target):

- `base` — Node 24.24.0, installs `openssl`/`ca-certificates`, network retry settings.
- `deps` — `npm ci` from the lockfile.
- `build` — copies `src`/`prisma`, runs `prisma generate` + `tsc`, prunes dev dependencies.
- `migrator` — contains Prisma CLI + schema/migrations; runs `npx prisma migrate deploy` as the
  unprivileged `node` user; used by Compose service `auth-service-migrate`.
- `runtime` — production image with only `node_modules`, `dist`, `prisma`, `package.json`; runs as
  unprivileged `node` (UID 1000); exposes 4001; `CMD ["node", "dist/server.js"]`.

Compose integration (repository-root `docker-compose.yml`, project `photo-gallery-infra`):

- `auth-service-migrate` depends on `postgres` healthy; exits 0 after applying migrations.
- `auth-service` depends on the migrator completing successfully plus healthy `postgres`, `redis`,
  `rabbitmq`, and `mailpit`; publishes `127.0.0.1:${AUTH_SERVICE_HOST_PORT}:4001` (default `4001`);
  healthcheck polls `GET /health/ready` inside the container.
- No secrets are baked into images; `.dockerignore` excludes `.env*` and test artifacts.
- Nginx routing is intentionally not configured yet; the gateway/service routing comes in a later
  step.

---

## 13. Testing

The suite uses Vitest with real local infrastructure (PostgreSQL via `auth_db_test`, Redis with
prefix `auth-service-test`, Mailpit SMTP/API, RabbitMQ exchange `auth.events.test`). Test files run
sequentially because they share the test database and Redis namespace.

```bash
cd services/auth-service
npm run typecheck
npm run lint
npm run test:unit
npm run test:integration
npm test                 # all 19 files / 113 tests
```

What is covered:

- **Unit (`tests/unit/`):** bcrypt hashing/verification/dummy hash; JWT signing/verification
  (tamper, wrong secret, wrong issuer/audience, expiry, wrong type, malformed); opaque token
  generation/hash/constant-time compare/expiry; email normalization; zod validators (valid/invalid,
  strict fields, password policy, token lengths); `authenticate` middleware; fail-fast config
  validation (defaults, coercion, missing/short/invalid values without echoing secrets); email
  template content and HTML/URL escaping; outbox envelope serialization/stability/reserved event
  rejection; exponential backoff/jitter, error sanitization and truncation; confirm-channel
  connection/reconnect/confirm-timeout/shutdown behavior; dispatcher lifecycle, sequential
  confirms, retry/exhaustion/permanent failures, fencing, publisher outage, cleanup and bounded
  shutdown with attempt-preserving release.
- **Integration (`tests/integration/`):**
  - `outbox-repository.test.ts`: real PostgreSQL transactional rollback/commit, sequence-ordered
    claim of due pending rows and expired leases, `FOR UPDATE SKIP LOCKED` concurrent claims,
    `lock_token` fencing, retry/release/fail transitions, retained `FAILED` rows and bounded
    cleanup of only old `PUBLISHED` rows.
  - `auth.test.ts`: registration (normalization, hashing, hashed token storage, Mailpit delivery
    and link, duplicates, validation, malformed JSON, response secrecy), login (blocks unverified,
    generic unknown/wrong-password error, suspended/disabled, token issuance + hashed refresh
    storage), verification (single-use, expired, unknown, resend invalidates old token, generic
    resend for unknown), `/me` (valid/missing/invalid/expired), logout (revokes session/idempotent,
    requires auth), logout-all (revokes all sessions).
  - `session.test.ts`: refresh rotation + new access token works, reuse detection revokes session
    and rotated token fails, unknown/malformed/expired refresh tokens, suspended account revokes
    session and rejects refresh, unverified email rejects refresh, stateless access token behavior.
  - `password-reset.test.ts`: forgot-password hashed token + Mailpit email, generic response and no
    email for unknown, reset changes password + revokes sessions + old password fails, consumed
    token reuse, expired token keeps old password, unknown token/weak password, new request
    invalidates earlier reset token.
  - `rate-limit.test.ts`: real Redis limiter allows up to max then `429 RATE_LIMITED` with headers,
    independent counters per limiter name, disabled bypass.
  - `health.test.ts`: liveness, readiness 200 with all dependencies, readiness 503 when RabbitMQ
    publisher is closed and recovery, JSON 404 without stack traces, no config leakage.
  - `events.test.ts`: real database + RabbitMQ broker + temporary consumer queue verifies
    `auth.user.registered`, `auth.user.email_verified`, `auth.user.password_reset` envelopes,
    routing keys, confirm-channel AMQP properties (`messageId`, `type`, `appId`, persistent),
    `PUBLISHED` outbox state, no password/token/hash fields, pending persistence while RabbitMQ is
    unavailable then publication with the same `eventId`/`occurredAt` after reconnect, `503
    EMAIL_DELIVERY_FAILED` still committing account + event, and permanent `FAILED` handling of a
    reserved/invalid stored event row.

Integration test helpers truncate `auth_outbox_events` with the other tables and stop any active
test dispatcher before cleanup; importing `app` never starts the background dispatcher.

Unit tests do not require infrastructure; integration tests require the local Compose stack and
`auth_db_test` (see §8). Tests never touch `auth_db`.

---

## 14. Known limitations and future considerations

- **At-least-once delivery, not exactly-once:** the transactional outbox prevents losing committed
  events, but duplicates with the same `eventId` can occur on crash/confirm-timeout windows and
  ordering across events is best-effort; consumers must deduplicate by `eventId` (see §10).
- **`FAILED` outbox rows require manual replay/quarantine handling** and have no automatic expiry;
  retention/cleanup only removes old `PUBLISHED` rows. Cleanup of expired auth tokens/sessions is
  still not part of this service.
- **Optional `correlationId`** is not emitted; the shared decision D-05 remains unresolved.
- **Access tokens are stateless** until expiry: logout/logout-all/password-reset revoke refresh
  sessions immediately, but an already-issued access token remains valid for its short TTL (default
  15 minutes). The API Gateway or individual services may add deny-list/JTI checks later if needed.
- **Reuse detection tracks only the immediately previous refresh token** per session
  (`previous_token_hash`). A token older than one rotation fails with `INVALID_REFRESH_TOKEN` but
  does not trigger session revocation.
- **Rate limiting is per-IP only**, not per-account; an attacker rotating IPs could still attempt
  credential stuffing up to the IP limit, and shared NAT IPs share limits. No CAPTCHA or account
  lockout is implemented.
- **No email verification enforcement on login bypass** beyond the `EMAIL_NOT_VERIFIED` check; there
  is no admin endpoint to change account status yet (`auth.user.account_status_changed` is
  reserved).
- **No cleanup job for expired tokens/sessions**: expired token/session rows remain until
  overwritten or purged; queries always filter by expiry/revocation so correctness is unaffected. A
  future scheduled cleanup job is recommended.
- **Failed-login audit trail / security notifications** are not implemented (only structured log
  lines without PII in bodies).
- **`auth.user.registered` can be emitted before email delivery failure** (account exists), as
  documented in §6.1/§10.
- **Local `.env` reconciliation:** the git-ignored root `.env` is a local combination of existing
  infrastructure credentials plus new auth-service variables (JWT secret, host ports, etc.); it is
  not committed. `.env.example` is the template.
- **No Nginx/API Gateway routing, no other microservice, no frontend** in this step; the
  `services/auth-service` endpoints are reachable directly on localhost only.

---

## 15. Scripts

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start with `tsx watch` (loads root `.env` for host-side values) |
| `npm run build` | Compile `src` to `dist` with `tsconfig.build.json` |
| `npm start` | Run compiled `dist/server.js` |
| `npm run typecheck` | Strict TypeScript checking (src + tests) |
| `npm run lint` | ESLint flat config (typescript-eslint recommended, no `any`) |
| `npm test` | All Vitest tests |
| `npm run test:unit` / `test:integration` | Unit / integration suites |
| `npm run prisma:generate` | Regenerate Prisma Client |
| `npm run prisma:migrate:deploy` | Apply migrations using `DATABASE_URL` |
| `npm run db:test:setup` | Idempotently create isolated `auth_db_test` |
