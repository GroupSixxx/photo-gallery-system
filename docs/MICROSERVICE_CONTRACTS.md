# Photo Gallery System — Shared Microservice Contracts and Integration Standards

**Status:** Documentation-only contract baseline for Mahlet and Meaza. This document does not
implement services, schemas, queues, uploads, or gateway routes.

**Verified snapshot:** 2026-12-21, branch `develop`, commit `f84602d` (`docs: add project-wide
progress tracker`). The Authentication Service implementation is the verified baseline at
`c796843` (merged into `develop` as `6a81e8c`).

**How to read the labels in this document:**

| Label | Meaning |
| --- | --- |
| **Verified** | Present in the repository and verified from code, configuration, documentation, or existing checks. |
| **Proposed** | A shared contract to implement and verify. It is not implemented unless separately marked **Verified**. |
| **Reserved** | Defined as a constant/name in code, but not emitted or used yet. |
| **Unresolved** | Needs agreement between Mahlet and Meaza before implementation; see Section 11 (K). |
| **Existing limitation** | A known gap in already-implemented behavior; not a feature to assume exists. |

The Authentication Service is already implemented. This document does not replace its
implementation or change its API. Where the existing implementation differs from a proposed shared
standard, the difference is called out explicitly instead of being silently normalized.

**Architectural correction note:** This revision corrects ownership, reliability, and security
assumptions across the contract. In particular: access tokens are currently verified with a symmetric
HS256 shared secret, and asymmetric signing is a **proposed** migration; media metadata and outbox
writes are **proposed** to be atomic, with the Worker reporting through an authenticated internal
callback; Album Service exclusively owns album membership/ordering; Auth Service exclusively owns
identity and account status; and system-initiated service calls require dedicated service identity
(distinct from forwarded user JWTs). Security-sensitive mechanisms remain **Unresolved** and require
approval (Section 11, especially D-10, D-12, D-16, and D-22). No Auth implementation, code, schema,
Compose, environment, or infrastructure file is changed by this document.

---

## 1. Architecture and Service Ownership (Section A)

### 1.1 Shared architecture rules

The following rules are **verified** in `README.md` and `docs/DEVELOPMENT_STANDARDS.md` and apply to
every component:

- Each backend service owns exactly one logical PostgreSQL database and uses only its dedicated
  role. There is **no cross-service database access** and there are **no cross-service foreign
  keys**.
- Cross-service references are stored as stable IDs (UUIDs) and resolved through owning-service
  REST APIs or RabbitMQ events.
- Synchronous communication uses **REST** over the internal Docker network. The React frontend
  talks only to the API Gateway/Nginx edge, never directly to an individual service.
- Cross-service data authority is exclusive: **Album Service** owns albums, album membership, and
  ordering; **Media Service** owns media metadata, processing status, storage keys, and variants;
  **MinIO** stores the bytes; **Auth Service** owns identity and account status; **User Service**
  owns profiles/preferences (and may keep only a read-only projection of Auth-owned account status).
  Other services consume authoritative data through owner REST APIs or durable events/projections
  and never write another service's records.
- **Proposed transport contract:** **RabbitMQ** carries domain events and durable asynchronous
  work requests, including image-processing requests. Redis is available for rate limiting and
  optional background-job infrastructure; BullMQ is **not required** for Image Processing Worker
  v1 unless a concrete need is approved (D-10). One primary queue mechanism avoids dual-queue retry
  and failure-ownership ambiguity.
- **Proposed caller-context rule:** service-to-service calls distinguish *user-context* calls
  (forwarded verified access JWT) from *system-initiated* calls (dedicated service identity).
  Services never trust `X-User-Id` or another client-supplied identity header. The credential
  mechanism is unresolved and security-sensitive (Section 3.5, D-16).
- All binaries live in **MinIO**; PostgreSQL stores metadata and MinIO object keys only.
- Everything runs locally with Docker Compose. No Supabase, Cloudinary, hosted database, hosted
  object storage, hosted queue, or external email provider is allowed.

### 1.2 Service ownership

| Component | Responsibility | Owned data | Database / role | Responsible developer | Current status |
| --- | --- | --- | --- | --- | --- |
| `api-gateway` | Single application entry point behind the Nginx edge: REST routing, JWT validation (public verification keys in the proposed asymmetric target), trusted request-ID generation/propagation, request limits, timeouts, CORS coordination, response/error normalization, and stripping of client-supplied identity headers. | None (stateless) | None | **Meaza** (Workstream B) | **Not started** — `services/api-gateway/` is a placeholder; Nginx has only `/healthz`. |
| `auth-service` | Credentials, identity and account status, registration, email verification, login, JWT access tokens, opaque rotating refresh sessions, logout, password reset, `/me`; Auth exclusively owns verification and password-reset emails (including all token-bearing email). Reliable auth event publication is pending. | Credentials/identity/account state, account status, sessions, verification/reset tokens | `auth_db` / `auth_service` | **Mahlet** (Workstream A) | **Baseline complete and verified**; reliability improvements (A1) pending. |
| `user-service` | User profiles, display names, avatars/profile images, account preferences and notification contact preferences; may hold read-only projections of Auth-owned account status/contact data but never modifies identity or account status; consumes auth lifecycle events and serves profile/contact REST APIs. | Profiles and preferences plus derived read-only projections; Auth remains authoritative | `user_db` / `user_service` | **Mahlet** (Workstream A) | **Not started** — placeholder only. |
| `album-service` | Albums, metadata, album membership, ordering, ownership and album access rules. **Exclusive owner** of album membership and ordering; writes its own DB and outbox atomically. | Albums, album membership and ordering | `album_db` / `album_service` | **Mahlet** (Workstream A) | **Not started** — placeholder only. |
| `media-service` | Upload intake and authorization, media metadata, MinIO object keys, variant/processing status, atomic metadata + outbox writes, processing request dispatching, media retrieval/deletion, authenticated worker result callback handling, and `media.events` publication. | Media metadata, object keys, variant records, processing status, outbox | `media_db` / `media_service` | **Meaza** (Workstream B) | **Not started** — placeholder only. |
| `image-processing-worker` | Consumes `media.processing_requested` from RabbitMQ, processes images with Sharp, writes derivative objects to MinIO, and reports completion/failure to Media Service through an authenticated internal callback. Never accesses `media_db`; needs **no PostgreSQL database**; RabbitMQ is its primary work queue in v1 (no BullMQ required unless approved, D-10). | None (no PostgreSQL DB; RabbitMQ delivery state and scoped MinIO derivative writes only) | None | **Meaza** (Workstream B) | **Not started** — placeholder only. |
| `comment-service` | Comments/replies on albums and media, moderation state where required, comment ownership and authorization. | Comments | `comment_db` / `comment_service` | **Mahlet** (Workstream A) | **Not started** — placeholder only. |
| `sharing-service` | Share links, public/private grants, expiring access, permission validation (proposed `VIEW`/`COMMENT`/`EDIT` semantics; `EDIT` is not administrative or destructive blanket access) and access audit for shared albums/media. | Share links, grants, permissions and access audit | `sharing_db` / `sharing_service` | **Mahlet** (Workstream A) | **Not started** — placeholder only. |
| `notification-service` | Consumes domain events, sends **domain** notification email through Mailpit, stores notification history/status and serves notification REST APIs where exposed. Must **not** duplicate Auth-owned verification or password-reset emails. | Domain notifications, delivery attempts and status | `notification_db` / `notification_service` | **Meaza** (Workstream B) | **Not started** — placeholder only. |
| `reporting-service` | Consumes domain events into read-only projections and exposes aggregated usage/activity statistics; default scope is user-owned reports, while system-wide admin reports require an unresolved admin-access design (D-13/D-14). | Reporting projections and aggregates | `reporting_db` / `reporting_service` | **Meaza** (Workstream B) | **Not started** — placeholder only. |

### 1.3 Data entity ownership

| Data entity | Owner | Stored in | What other services may know | Cross-service reference / synchronization |
| --- | --- | --- | --- | --- |
| Credentials, identity email, email verification state, account status, sessions, verification/reset tokens | `auth-service` | `auth_db` | `userId`, `email` from the JWT or auth events; public account fields from auth responses where needed; account status from Auth APIs/future Auth events | Never share credentials/tokens or query `auth_db`. Auth exclusively writes/originates account status; User Service may hold only a read-only status projection and never modifies it. Other services validate JWTs. |
| User profiles, preferences and notification contact preferences (plus derived read-only projections of Auth-owned status/contact data) | `user-service` | `user_db` | `userId`, public profile fields and approved notification-contact/preference fields through User Service REST | User-originated events (`user.profile.updated`, `user.account.updated`) cover only User-owned data; User Service never modifies Auth account status or credentials. Store `userId` by value. |
| Albums, metadata, album membership and ordering | `album-service` | `album_db` | `albumId`, `ownerId`, album metadata, and authoritative membership/ordering through Album Service REST/events | **Exclusive owner of membership and ordering.** Media/owner IDs are values, not foreign keys. Publish album events via outbox for derived consumers. Other services never write membership. |
| Media metadata, object keys, variants, processing status, outbox | `media-service` | `media_db` | `mediaId`, `ownerId`, safe metadata, variant keys/status through Media Service REST/events | Named services reference `mediaId` by value. Media never owns album membership; an optional `originAlbumId` is only historical upload context and is non-authoritative. Binaries live in MinIO only. |
| Image binaries and generated variants | `media-service` storage contract; MinIO stores bytes | MinIO bucket `photo-gallery` | Authorized media/variant metadata and object availability via Media Service REST/events | Only Media Service and Image Processing Worker access MinIO with agreed scoped credentials; worker result reporting uses an authenticated internal callback to Media Service; other services never read MinIO directly. |
| Comments/replies | `comment-service` | `comment_db` | `commentId`, author ID, target type/ID, content via Comment Service REST | Author/target IDs are values. Validation of targets via Album/Media REST. |
| Shares, grants, public links and access audit | `sharing-service` | `sharing_db` | Share IDs and effective permissions through Sharing Service REST; never raw token hashes | Resource/owner/recipient IDs by value. Permission values proposed `VIEW`/`COMMENT`/`EDIT` (semantics unresolved in D-07/D-13). Other services validate access through Sharing Service REST, not its database. |
| Domain notifications and delivery history (not Auth credential emails) | `notification-service` | `notification_db` | A user's own notification records through Notification Service REST | User/event IDs by value; consumed event IDs are deduplicated in `notification_db`. Auth exclusively owns verification/password-reset emails; Notification must not duplicate them. |
| Reporting projections and aggregates | `reporting-service` | `reporting_db` | Reporting responses through Reporting Service REST | Derived from events and IDs only; no cross-database joins. User-owned vs system-wide admin report access is unresolved (D-13/D-14). |

### 1.4 Service communication matrix

| Interaction | Direction | Method | Status / contract notes |
| --- | --- | --- | --- |
| Frontend → API Gateway / Nginx | Browser → Nginx edge (host `8080`) → API Gateway / services | REST/JSON over local HTTP | **Proposed** for gateway routes; Nginx currently has only `/healthz`. Gateway establishes the trusted request ID and strips spoofed identity headers. Authentication Service is currently reachable directly on `127.0.0.1:4001`. |
| API Gateway → Auth / User / Album / Media / Comment / Sharing / Notification / Reporting | Gateway → service over Docker network | REST/JSON | **Proposed** routing; activate a route only when its service is implemented and operational. Never route internal-only endpoints (worker callbacks, service-to-service helpers) publicly. |
| User-context service → service (e.g. Album → Media, Media → Album, Sharing → Album/Media) | Caller service → callee service over Docker network | REST/JSON with forwarded verified Bearer JWT | **Proposed**: originating user JWT is forwarded unchanged; callee derives identity only from verified claims. Never trust `X-User-Id`. |
| System-initiated service → service (worker callback, Notification contact lookup, maintenance) | Caller service → callee service over Docker network | REST/JSON with dedicated service identity/credential | **Proposed and security-sensitive (D-16)**: no user JWT exists; caller authenticates as a scoped service identity over internal network; internal-only endpoints; never reuse DB credentials or JWT signing private keys. |
| Auth → Mailpit, Redis, RabbitMQ, `auth_db` | Auth → local infrastructure | SMTP, Redis protocol, AMQP publish, PostgreSQL | **Verified** for current auth-service. Redis is used only for rate limiting; RabbitMQ is publish-only. Auth directly sends verification and password-reset emails. |
| Auth → User / Notification / Reporting (and other consumers) | Auth → RabbitMQ exchange `auth.events` → consumers | Asynchronous domain events | **Verified producer; proposed consumers.** No durable consumer queues exist yet. Events are currently best-effort after commit. Only Auth originates account-status changes; Auth owns credential emails. |
| User → Auth events | User Service consumes `auth.events` | RabbitMQ consumer | **Proposed**: create/update profile from `auth.user.registered` / `auth.user.email_verified`; maintain only a read-only account-status projection (never modify status); validate JWTs for profile APIs. Never reads `auth_db`. |
| Album → User Service | Album → User REST | Synchronous REST | **Proposed** where profile/owner display data or user validation is required; store `ownerId` by value. Caller context is forwarded user JWT. |
| Album ↔ Media Service | Album → Media REST; Media → Album REST | Synchronous REST | **Proposed**: Album is the exclusive owner of album membership/ordering. Album validates media existence/ownership via Media REST before writing membership in `album_db` + outbox; Media validates caller album access via Album REST when an upload carries optional historical origin context, but Media never writes membership. Both use internal Docker URLs and caller context (Section 3.5). |
| Sharing ↔ Album / Media | Sharing → Album/Media REST; Album/Media → Sharing REST | Synchronous REST | **Proposed**: Sharing verifies resource existence/ownership when creating grants; Album/Media ask Sharing to validate shared access. Effective permissions use proposed `VIEW`/`COMMENT`/`EDIT`; `EDIT` is not admin/destructive blanket access; inheritance vs independent management is unresolved (D-07/D-13). Exact validation endpoint must be documented by Sharing Service before consumption. No direct database access. |
| Comment ↔ Album / Media | Comment → Album/Media REST | Synchronous REST | **Proposed**: Comment validates target existence/access before create/read/update/delete. |
| Media ↔ Image Processing Worker | Media → RabbitMQ `media.processing_requested` via outbox; Worker → Media authenticated internal callback (`COMPLETED`/`FAILED`); Media → RabbitMQ `media.processing_completed` / `media.processing_failed` via outbox | RabbitMQ primary queue in v1; authenticated internal HTTP callback; no PostgreSQL access for worker | **Proposed**. Worker consumes durable queue `q.image-processing-worker.media-events`, uses Sharp, writes variants to MinIO, then reports idempotently via authenticated internal callback. Media updates its own status/variants + outbox atomically and publishes domain events. Worker never accesses `media_db` or any PostgreSQL DB; RabbitMQ is the primary work queue (BullMQ only if later approved, D-10). Callback credential mechanism unresolved D-16. |
| Notification → Auth/User/Album/Media/Comment/Sharing events | RabbitMQ → Notification consumers | RabbitMQ | **Proposed**; Notification stores history and sends domain Mailpit email. It resolves recipient contact/profile data through User Service REST using a scoped system-initiated service credential or from trusted event fields, without reading another service's database. It must **not** send Auth-owned verification/password-reset emails. |
| Reporting → all domain events | RabbitMQ → Reporting consumers | RabbitMQ | **Proposed**; read-only projections, no writes to producer databases. Default scope is user-owned reports; system-wide admin reporting requires unresolved admin authorization (D-13/D-14). |
| Notification / Reporting / other services → own DB | Service → own PostgreSQL database | Prisma/migrations | Each service uses only its own role/database; no shared pools or admin credentials. |
| Service → Mailpit (email) | Auth / Notification → `mailpit:1025` | SMTP | **Verified** for Auth Service (verification/password-reset emails); **proposed** for Notification Service (domain notifications only). Mailpit is local-only. |

---

## 2. Service Ports and Internal URLs (Section B)

### 2.1 Existing and authoritative ports

These values are **verified** in `docker-compose.yml`, `.env.example`, and the infrastructure/auth
documentation. Host ports bind to `127.0.0.1` only.

| Component | Host access (`127.0.0.1`) | Internal Docker URL / address | Container port | Health endpoint / check | Status |
| --- | --- | --- | --- | --- | --- |
| PostgreSQL | `127.0.0.1:5436` (`POSTGRES_HOST_PORT`) | `postgres:5432` | `5432` | Compose `pg_isready -U "$POSTGRES_USER" -d postgres` | Verified |
| Redis | `127.0.0.1:6380` (`REDIS_HOST_PORT`) | `redis:6379` | `6379` | Compose Redis `PING` with password | Verified |
| RabbitMQ | AMQP `127.0.0.1:5672`; management `127.0.0.1:15672` | `rabbitmq:5672`; management `http://rabbitmq:15672` | `5672`, `15672` | Compose `rabbitmq-diagnostics -q ping` | Verified |
| MinIO | API `127.0.0.1:9000`; console `127.0.0.1:9001` | `http://minio:9000`; console `http://minio:9001` | `9000`, `9001` | `GET /minio/health/live` → 200 | Verified |
| Mailpit | SMTP `127.0.0.1:1025`; UI `127.0.0.1:8025` | `mailpit:1025`; UI `http://mailpit:8025` | `1025`, `8025` | `GET /livez` → 200 | Verified |
| Nginx edge | `127.0.0.1:8080` (`NGINX_HOST_PORT`) | `http://nginx:80` | `80` | `GET /healthz` → 200 JSON | Verified |
| `auth-service` | `127.0.0.1:4001` (`AUTH_SERVICE_HOST_PORT`, authoritative) | `http://auth-service:4001` | `4001` | `GET /health` (liveness), `GET /health/ready` (readiness) | Verified; direct host access only, no Nginx route yet |

### 2.2 Proposed application service allocation

The allocation below follows the existing `auth-service` port (`4001`) and the illustrative upstream
ports already mentioned in `infrastructure/nginx/conf.d/default.conf`. **All rows except
`auth-service` and the Nginx edge are proposed and not yet implemented.** No proposed port
conflicts with the existing ports in Section 2.1.

| Service | Proposed host port (`127.0.0.1`) | Internal Docker service URL | Container port | Proposed health endpoints | Status |
| --- | --- | --- | --- | --- | --- |
| `api-gateway` | `4000` (`API_GATEWAY_HOST_PORT`) | `http://api-gateway:4000` | `4000` | `GET /health`, `GET /health/ready` | Proposed (gateway shape unresolved — Section 11 D-01) |
| `auth-service` | `4001` (`AUTH_SERVICE_HOST_PORT`) | `http://auth-service:4001` | `4001` | `GET /health`, `GET /health/ready` | Verified |
| `user-service` | `4002` (`USER_SERVICE_HOST_PORT`) | `http://user-service:4002` | `4002` | `GET /health`, `GET /health/ready` | Proposed |
| `album-service` | `4003` (`ALBUM_SERVICE_HOST_PORT`) | `http://album-service:4003` | `4003` | `GET /health`, `GET /health/ready` | Proposed |
| `media-service` | `4004` (`MEDIA_SERVICE_HOST_PORT`) | `http://media-service:4004` | `4004` | `GET /health`, `GET /health/ready` | Proposed |
| `comment-service` | `4005` (`COMMENT_SERVICE_HOST_PORT`) | `http://comment-service:4005` | `4005` | `GET /health`, `GET /health/ready` | Proposed |
| `sharing-service` | `4006` (`SHARING_SERVICE_HOST_PORT`) | `http://sharing-service:4006` | `4006` | `GET /health`, `GET /health/ready` | Proposed |
| `notification-service` | `4007` (`NOTIFICATION_SERVICE_HOST_PORT`) | `http://notification-service:4007` | `4007` | `GET /health`, `GET /health/ready` | Proposed |
| `reporting-service` | `4008` (`REPORTING_SERVICE_HOST_PORT`) | `http://reporting-service:4008` | `4008` | `GET /health`, `GET /health/ready` | Proposed |
| `image-processing-worker` | None | None (no HTTP API; outbound authenticated callback to `http://media-service:4004`) | None | No public/host HTTP health endpoint; container/process liveness and dependency readiness checks remain to be finalized; worker needs no PostgreSQL DB | Proposed |
| Nginx edge | `8080` (`NGINX_HOST_PORT`) | `http://nginx:80` | `80` | `GET /healthz` | Verified |

### 2.3 Port and URL rules

1. Services inside Docker communicate using **Compose service names and internal container ports**
   (for example `http://album-service:4003`), never `localhost` host mappings.
2. The browser reaches the system through Nginx on host port `8080`; proposed API Gateway direct
   host port `4000` is for local debugging only.
3. Published host ports bind to `127.0.0.1` only and remain configurable through `*_HOST_PORT`
   variables.
4. `GET /health` is liveness and must not check external dependencies. `GET /health/ready` returns
   `200` only when the service's critical dependencies are usable and `503` otherwise, with only
   `up`/`down` flags and no secrets or diagnostics. `GET /healthz` remains the existing Nginx
   infrastructure health endpoint.
5. Do not route gateway requests to unimplemented or non-operational services. The proposed values
   must be confirmed jointly before adding Compose services or gateway upstreams.
6. Internal-only endpoints (for example the Worker → Media Service result callback and system-initiated
   service helpers) must not be exposed through Nginx/API Gateway or published on host ports. Restrict
   them to the internal Docker network and authenticate every system-initiated call (Section 3.5,
   D-16). The public edge strips client-supplied identity headers before forwarding.

---

## 3. Authentication and JWT Contract (Section C)

### 3.1 Verified Authentication Service baseline

The current implementation is in `services/auth-service/` (Express 5, strict TypeScript, Prisma 6,
PostgreSQL `auth_db`, Redis rate limiting, Mailpit SMTP, RabbitMQ publisher). Its HTTP base path is
`/api/v1/auth`; health endpoints are `/health` and `/health/ready`.

| Method | Verified endpoint | Authentication |
| --- | --- | --- |
| `POST` | `/api/v1/auth/register` | None |
| `POST` | `/api/v1/auth/login` | None |
| `POST` | `/api/v1/auth/refresh` | Opaque refresh token in JSON body |
| `POST` | `/api/v1/auth/logout` | Bearer access token |
| `POST` | `/api/v1/auth/logout-all` | Bearer access token |
| `POST` | `/api/v1/auth/verify-email` | Single-use token in JSON body |
| `POST` | `/api/v1/auth/resend-verification` | None |
| `POST` | `/api/v1/auth/forgot-password` | None |
| `POST` | `/api/v1/auth/reset-password` | Single-use token + new password in body |
| `GET` | `/api/v1/auth/me` | Bearer access token |

The service owns only `auth_db` and never accesses another service's database. It uses Redis only
for per-IP rate limiting, Mailpit for verification/reset email, and RabbitMQ only for publishing.
Other services must **not** implement their own registration/login flows and must **not** query or
receive credentials for `auth_db`.

### 3.2 Verified access-token format

Access tokens are signed JWTs produced by `services/auth-service/src/utils/jwt.ts`:

- **Signing algorithm:** `HS256` (pinned during verification; no other algorithm accepted).
- **Signing secret:** `JWT_SECRET`, environment-only, minimum 32 characters. Never commit, log,
  return to clients, or bake into images.
- **Verified HS256 implication:** HS256 is symmetric, so every verifier that locally validates the
  signature must hold the same `JWT_SECRET` and therefore can also **mint** valid access tokens. This
  is the verified baseline, not a least-privilege design. Until a coordinated asymmetric migration
  (proposed D-22), distribute `JWT_SECRET` only to components that actually verify tokens, never to
  the browser/frontend build, the image-processing worker, or logs, and do not change Auth
  implementation silently.
- **Issuer (`iss`):** `JWT_ISSUER`, default `photo-gallery-auth`.
- **Audience (`aud`):** `JWT_AUDIENCE`, default `photo-gallery-api`.
- **Access-token lifetime (`exp`):** `ACCESS_TOKEN_TTL_SECONDS`, default `900` seconds (15
  minutes).
- **User identifier (`sub`):** UUID string of the `users.id` row (Prisma `@db.Uuid`, `uuid()`
  default).
- **Session identifier (`sid`):** UUID string of the `auth_sessions.id` row.
- **Token type (`typ`):** literal `"access"`.
- **Additional claims actually signed:** `email` (normalized account email), standard `iat`, `exp`,
  `iss`, `aud`, and `jti` (a random UUID passed as `jwtid`). The existing README lists the core
  claims but does not enumerate `jti`.
- **No sensitive claims:** no password, password hash, refresh token, or session token is present.

Example decoded access-token payload (illustrative IDs):

```json
{
  "sub": "0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b",
  "sid": "7e2c4d1b-9b4f-4e0f-9c1a-2a6d8f0b3c4d",
  "email": "alice@example.com",
  "typ": "access",
  "iss": "photo-gallery-auth",
  "aud": "photo-gallery-api",
  "iat": 1766320000,
  "exp": 1766320900,
  "jti": "f1d2c3b4-1111-4222-8333-444455556666"
}
```

Clients send access tokens as:

```http
Authorization: Bearer <signed-access-token>
```

The existing `authenticate` middleware requires the header to start with `Bearer ` followed by a
non-empty token. Refresh tokens, email-verification tokens, and password-reset tokens are **opaque
random strings, not JWTs**; they must never be accepted as bearer access tokens. Refresh tokens are
48-byte random URL-safe values and are stored only as SHA-256 hashes.

### 3.3 Verified JWT verification behavior and errors

The existing `verifyAccessToken()` verifies signature, algorithm `HS256`, `iss`, `aud`, and `exp`
using the same environment configuration. It then requires `sub`, `sid`, and `email` to be strings
and `typ` to equal `"access"`. It does **not** currently require `jti`, `iat`, or UUID syntax; UUID
validation is a reasonable additional proposed check, not a verified requirement.

| Condition | HTTP status | Error code | Notes |
| --- | --- | --- | --- |
| Missing `Authorization`, non-`Bearer` scheme, empty token, malformed/invalid signature, wrong `iss`/`aud`/algorithm/`typ`, missing required claim | `401` | `UNAUTHENTICATED` | Same standard error envelope as Section 4. |
| Valid signature but expired `exp` | `401` | `TOKEN_EXPIRED` | Distinct code so clients know to refresh. |
| Protected auth endpoint called with valid token | — | — | `req.auth = { sub, sid, email, typ: "access" }`; `sub` is the user ID and `sid` is the session ID. |
| `/api/v1/auth/me` with valid token whose user no longer exists | `401` | `UNAUTHENTICATED` | Implementation sanity check. |

Existing error example:

```json
{
  "error": {
    "code": "UNAUTHENTICATED",
    "message": "Authentication is required.",
    "requestId": "9f7f8f0e-0e6a-4a5d-9e7f-13c2a9c0b6a1"
  }
}
```

Existing limitation: access tokens are stateless. Logout, logout-all, password reset, suspension,
and refresh-token revocation take effect immediately for refresh sessions, but an already-issued
access token remains accepted until its `exp` (default maximum 15 minutes). Other services cannot
check session revocation through `auth_db`.

**Ownership contract (verified for Auth, proposed for other services):** Auth Service is the sole
authority for identity and `accountStatus` (`ACTIVE`, `SUSPENDED`, `DISABLED`). Only Auth writes or
changes account status and only Auth may originate account-status events (the reserved
`auth.user.account_status_changed`). User Service owns profile/preferences and may store a read-only
projection of Auth account status, but must never modify or independently emit account-status
changes. This remains true even though the reserved Auth event is not emitted yet.

### 3.4 How other services must validate access tokens (current and proposed)

**Current verified shared-secret reality (until coordinated migration):**

1. Read the `Authorization` header; require the `Bearer <token>` scheme and a non-empty token.
2. Verify the token locally with the same symmetric `JWT_SECRET` (HS256 only), pinning the
   algorithm and validating `JWT_ISSUER`, `JWT_AUDIENCE`, and expiry. Do not decode without
   verifying.
3. Require claims `sub`, `sid`, `email`, and `typ === "access"`; reject missing/wrong-type claims.
   Prefer validating `sub` and `sid` as UUIDs if the service's libraries support it.
4. Derive caller identity only from verified claims: `userId = sub`, `sessionId = sid`, `email =
   email`. Never trust a client-supplied `userId`, `ownerId`, or `sessionId` in a body/query/path as
   proof of identity, and never trust `X-User-Id` or similar headers (Section 3.5).
5. On any failure return the standard error envelope with `401`. Use `TOKEN_EXPIRED` only for an
   expired valid token; use `UNAUTHENTICATED` for all other token failures. Do not expose why
   verification failed.
6. Never read `auth_db`, never call a login/registration endpoint on another user's behalf, and do
   not issue a different JWT format. Service-specific data (profile, ownership, roles) is resolved
   from the owning service or events after authentication.
7. Only the Authentication Service signs access tokens and manages refresh/reset/verification
   tokens. Because HS256 requires the signing secret for verification, any service given
   `JWT_SECRET` can also forge tokens. Distribute it only through coordinated environment/Compose
   changes to components that truly enforce token verification, never to the browser/frontend build
   variables, logs, or the image-processing worker. Treat the current shared-secret requirement as a
   known limitation, not a long-term least-privilege contract.

**Proposed target — asymmetric signing and public-key verification (not implemented; D-22):**

- Auth remains the **only** signer and holds the private signing key exclusively in Auth's runtime
  secret configuration. No other service, gateway, worker, frontend, or database receives the
  private signing key or the current `JWT_SECRET` as a signing capability.
- Verifiers receive **public verification keys only**, either from Auth's JWKS endpoint or from
  coordinated mounted/config public key material. Verification selects the key by the JWT header's
  `kid`, pins allowed asymmetric algorithms (for example `RS256`/`ES256`), and still validates
  `iss`, `aud`, `exp`, `typ`, and required claims. Reject `none`, unexpected algorithms, and
  missing/unknown `kid`; any temporary legacy HS256 allowance must be explicit and time-bounded.
- Key rotation introduces a new key and `kid`, publishes the new public key, overlaps old/new
  public keys for at least the maximum access-token lifetime, then retires the old key. Rotation
  runbook, key storage, and migration details are security-sensitive and require joint approval.
- Payload semantics (`sub`, `sid`, `email`, `typ`, `iss`, `aud`, `iat`, `exp`, `jti`) stay
  compatible; only signing/verification key architecture changes. **No Auth implementation is
  changed by this document.**

**Not yet implemented:** asymmetric keys/JWKS/`kid`/rotation, gateway JWT validation, service-side
token verification in any service other than Auth, token deny-lists/JTI revocation, and
service-to-service authentication credentials. Decisions about JWT migration, key distribution, and
service authentication are tracked in Section 11 (D-16, D-22).

### 3.5 Caller contexts and service-to-service authentication (proposed; unresolved D-16)

Internal REST calls fall into two distinct caller-context categories. The distinction must be
explicit in every service client and endpoint; both mechanisms are **proposed** and require security
approval before implementation.

| Context | Typical use | Credential | Required rules |
| --- | --- | --- | --- |
| **User-context** | Caller is acting for an authenticated end user: Album → Media validation, Media → Album target-album validation, Sharing access checks, user profile reads | The originating verified access JWT forwarded unchanged (`Authorization: Bearer …`) | Callee verifies the JWT as in Section 3.4 and derives identity only from verified claims. Caller must not mint/replace user tokens or assert a different user. Gateway strips any spoofed client identity headers. Downstream still enforces ownership/sharing authorization. |
| **System-initiated** | No end-user request exists: Image Processing Worker result callback to Media Service, Notification Service contact/profile lookup after consuming an event, scheduled cleanup/reporting maintenance | Dedicated, scoped **service identity** authenticated by the callee (proposed mTLS client certificate or short-lived scoped service token/client credential; exact mechanism unresolved) | Each service has its own identity and least-privilege operation scopes (for example `media.processing-result:write` or `users:notification-contact:read`). Callee verifies service identity and scope. Credentials are rotated, never shared across services or with users, and never placed in browser/public configuration. System-initiated endpoints are internal-only and not exposed via Nginx/API Gateway. |

Mandatory rules for both contexts:

- **Never trust client-supplied identity headers.** `X-User-Id`, `X-Actor-Id`, `X-Service-Id`, or
  similar headers are not authentication. The public edge/gateway must remove or overwrite any
  client-supplied internal identity headers, and internal services must derive identity from a
  cryptographically verified JWT or verified service credential, not from a raw header.
- **Prevent public impersonation.** A browser or external client must never be able to impersonate a
  user or service via headers, direct host-port calls, or internal-only endpoints. Internal
  credentials are injected only into the containers that need them.
- **No credential over-sharing.** Never distribute another service's PostgreSQL credentials, a
  service's private keys, or Auth's JWT signing private key (or the current shared `JWT_SECRET`
  beyond components that must verify legacy HS256 tokens). Each service keeps only its own DB role
  and its own service credentials.
- **Internal network restriction.** Service-to-service calls and callbacks stay on the internal
  Docker network; host publishing remains `127.0.0.1`-only and internal-only endpoints are not
  routed by the gateway. Additional network policy/mTLS/rotation details require approval.

**Realistic system-initiated example (Notification → User contact lookup):** After consuming
`comment.created` or `media.processing_failed`, Notification Service has a recipient `userId` from
the event but no user request/JWT. It calls User Service's proposed internal endpoint
`GET /api/v1/users/:userId/notification-contact` using its own scoped service credential (for
example scope `users:notification-contact:read`). User Service verifies the service identity and
scope, returns only approved notification-contact/profile fields, and audits the calling service.
Notification never forges `X-User-Id`, never reuses a user's JWT it does not have, and never reads
`user_db` or `auth_db` directly. The contact-email ownership split and exact endpoint fields are
documented in Section 10.2 and remain subject to D-12/D-16 approval.

---

## 4. Standard API Contract (Section D)

### 4.1 Verified Authentication Service response behavior (do not silently change)

The Authentication Service uses the following **verified** conventions. These are the baseline for
shared error handling, but its success bodies are not wrapped in a generic `{ data }` envelope:

- **All responses:** JSON, and every response includes an `X-Request-Id` header. The current
  request-context middleware always generates a random UUID request ID; it does **not** reuse an
  incoming `X-Request-Id` (recorded in Section 11 D-03).
- **Error envelope:** every error, including validation, 404, rate-limit, and unexpected errors, is:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "details": [{ "field": "email", "message": "A valid email address is required" }],
    "requestId": "9f7f8f0e-0e6a-4a5d-9e7f-13c2a9c0b6a1"
  }
}
```

  `details` is optional and appears for validation errors as an array of `{ field, message }`.
  `requestId` is the current request ID (the handler falls back to `null` if none is set). Stack
  traces, database errors, and internal details are never returned.
- **Success bodies currently returned by auth:**
  - `POST /register` → `201` with `{ "message": "…", "user": PublicUser }`
  - `POST /login` → `200` with top-level `{ accessToken, refreshToken, tokenType, expiresIn,
    accessTokenExpiresAt, refreshTokenExpiresAt, user }`
  - `POST /refresh` → `200` with top-level token fields (no `user`)
  - `POST /logout`, `/logout-all` → `204` with an empty body
  - `POST /verify-email`, `/reset-password` → `200` with `{ "message": "…" }`
  - `POST /resend-verification`, `/forgot-password` → `202` with `{ "message": "…" }`
  - `GET /me` → `200` with `{ "user": PublicUser }`
- **Public user object:**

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

`accountStatus` is `ACTIVE`, `SUSPENDED`, or `DISABLED`; `passwordHash` is never returned.
- **Token response fields (login/refresh):**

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

- **Refresh-token storage implication (verified response format; client design unresolved):** Auth
  currently returns `accessToken` and `refreshToken` in the JSON body above, and this response
  format remains verified and must not be changed silently. The opaque refresh token is a
  long-lived credential (default 30 days); storing it in `localStorage` or `sessionStorage` is not
  a recommended default because any XSS can exfiltrate it. Keeping access tokens in memory and
  choosing a refresh strategy requires an explicit frontend/security decision (D-15). Moving refresh
  tokens to `HttpOnly`, `Secure`, appropriate `SameSite` cookies would change the Auth
  response/cookie/CORS/CSRF architecture and requires a coordinated Auth implementation change and
  approval; it is not assumed by this contract.
- **Validation:** Zod strict object schemas reject unknown body fields. Validation failure returns
  `400 VALIDATION_ERROR`; malformed JSON returns `400 VALIDATION_ERROR` with a `body` detail. Body
  size is limited to 16 KB. The README states oversized bodies return `400 VALIDATION_ERROR`, but
  the current error handler only maps `entity.parse.failed`; oversized-body behavior is recorded as
  an inconsistency in Section 11 (D-19).
- **Existing stable error codes:**

| HTTP | Codes currently used by Authentication Service |
| --- | --- |
| `400` | `VALIDATION_ERROR`, `INVALID_TOKEN`, `TOKEN_EXPIRED` (verification/reset tokens) |
| `401` | `INVALID_CREDENTIALS`, `UNAUTHENTICATED`, `TOKEN_EXPIRED` (access token), `INVALID_REFRESH_TOKEN`, `REFRESH_TOKEN_REUSE` |
| `403` | `EMAIL_NOT_VERIFIED`, `ACCOUNT_NOT_ACTIVE` |
| `404` | `NOT_FOUND` |
| `409` | `EMAIL_ALREADY_REGISTERED`, `TOKEN_ALREADY_USED` |
| `429` | `RATE_LIMITED` (with `RateLimit-*` headers) |
| `500` | `INTERNAL_ERROR` |
| `503` | `EMAIL_DELIVERY_FAILED`, `SERVICE_UNAVAILABLE` |

These auth responses remain valid as-is. New services must not change them; if a future shared
envelope is adopted for auth, it requires a coordinated decision and API compatibility plan.

### 4.2 Proposed shared REST conventions for new services

The following is the proposed standard for services not yet implemented. It is consistent with the
verified auth error envelope and current standards document.

#### Versioning and resources

- Base API path: `/api/v1/<resource>`. Breaking API changes require a new version; additive fields
  are allowed within `v1`.
- Resources are plural nouns in `kebab-case`: `/api/v1/albums`, `/api/v1/media-items`,
  `/api/v1/comments`, `/api/v1/share-links`, `/api/v1/notifications`, `/api/v1/reports`.
- Use HTTP methods for actions: `GET` read/list, `POST` create/action, `PATCH` partial update,
  `PUT` full replace only where explicitly documented, `DELETE` remove.
- Avoid verbs in paths. Non-CRUD actions are sub-resources or documented action endpoints only
  when unavoidable (e.g. `PUT /api/v1/albums/:albumId/media/order` for album-owned ordering).
- Nest at most two resource levels (e.g. `/api/v1/albums/:albumId/comments`). Path parameters are
  `camelCase` in Express (`:albumId`) and JSON fields are `camelCase` in all public APIs.
- Route registration must be documented in the owning service README and only enabled in the
  gateway when implemented and operational.

#### Request/response data rules

- JSON content type for normal APIs: `Content-Type: application/json`; responses are JSON except
  `204` empty responses and file/binary streaming endpoints (e.g. authorized media download) which
  use appropriate content types and safe `Content-Disposition`.
- Request bodies are strict: reject unknown fields where practical (as auth does with Zod
  `.strict()`), validate bodies, params, and query strings before business logic.
- JSON field names are `camelCase`. IDs are lowercase RFC 4122 UUID strings. Do not use numeric
  sequence IDs for external resources.
- Timestamps are ISO 8601 UTC strings with milliseconds and `Z` (e.g.
  `2026-12-21T12:00:00.000Z`), matching auth and Prisma `timestamptz` output.
- `null` represents an explicitly absent value; do not use sentinel strings such as `"null"`.
- Do not return password hashes, tokens (unless the endpoint is issuing a client credential to
  its owner), secret keys, internal stack traces, or raw database errors.

#### Success response shapes

To avoid ambiguity, new services use these shapes:

| Situation | Status | Body |
| --- | --- | --- |
| Single resource read/create/update | `200`/`201` | `{ "data": <resource object> }` |
| Collection/list | `200` | `{ "data": [ ... ], "meta": PaginationMeta }` |
| Command/action message only | `200`/`202` | `{ "message": "<human-readable result>" }` |
| Successful delete/logout with no content | `204` | empty body |

**Auth compatibility exception:** Existing auth endpoints keep their verified top-level response
bodies (`{ user }`, top-level token fields, `{ message }`, `204`); they do not gain a `{ data }`
wrapper as part of this contract. Frontend/API clients must handle auth responses according to the
existing shapes and new-service responses according to the proposed `{ data }`/`{ data, meta }`
shapes unless a later decision changes this (Section 11 D-04).

#### Pagination, filtering, and sorting

- Default pagination query: `page` (1-based integer, default `1`, minimum `1`) and `pageSize`
  (integer, default `20`, minimum `1`, maximum `100`). Reject invalid/out-of-range values with
  `400 VALIDATION_ERROR`.
- Collection response metadata is always present for paginated lists:

```json
{
  "data": [],
  "meta": {
    "page": 1,
    "pageSize": 20,
    "total": 0,
    "totalPages": 0,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

- Filtering uses explicit query parameters documented per endpoint (for example
  `?albumId=<uuid>&ownerId=<uuid>`); do not accept arbitrary database query syntax.
- Sorting uses `sortBy=<allowedField>&sortOrder=asc|desc` with a per-endpoint allowlist. Defaults
  must be documented and deterministic (usually `createdAt desc` or endpoint-specific order).
  Unknown `sortBy` values return `400 VALIDATION_ERROR`, not `500`.
- List endpoints must not return unbounded result sets.

#### Request ID propagation

- **Proposed gateway/edge behavior:** The public gateway/edge **establishes the authoritative request
  ID** for every external request (for example a freshly generated UUID). Do not blindly trust a
  client-supplied `X-Request-Id` as authoritative; either ignore/replace it, or (only if a documented
  policy allows) retain a validated well-formed client value as a separate untrusted correlation
  hint that cannot affect authorization or log integrity. The gateway strips client-supplied
  identity headers (`X-User-Id`, internal service headers), forwards a single validated
  `X-Request-Id` to upstream services, echoes it in the response header, and records it in logs.
- **Proposed service behavior:** accept a valid incoming `X-Request-Id` only from the trusted gateway
  or an authenticated internal service; validate UUID/safe format, use it for logs and error
  responses, generate a fresh UUID if absent/untrusted, and propagate it on outbound internal REST
  calls and as the optional event `correlationId`. Return the same ID in the `X-Request-Id` response
  header and `error.requestId`. A request ID is tracing metadata only, never authentication or
  authorization.
- **Verified discrepancy:** auth-service currently generates a new UUID in every request and
  ignores an inbound ID. End-to-end correlation through auth will not work until that is changed
  under coordinated approval (D-03); do not claim it is fixed. Auth retains its verified response
  behavior meanwhile.

#### Error handling and status codes

All new services use the same error envelope as Authentication Service:

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "details": [{ "field": "title", "message": "Title is required" }],
    "requestId": "9f7f8f0e-0e6a-4a5d-9e7f-13c2a9c0b6a1"
  }
}
```

- Use stable `SCREAMING_SNAKE_CASE` machine codes. Reuse generic codes where they match:
  `VALIDATION_ERROR`, `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `CONFLICT`,
  `RATE_LIMITED`, `PAYLOAD_TOO_LARGE`, `INTERNAL_ERROR`, `SERVICE_UNAVAILABLE`. Service-specific
  codes (for example `MEDIA_NOT_FOUND` or `SHARE_EXPIRED`) must be documented in the owning
  service's README and must not leak internal details.
- Use `details: [{ field, message }]` for validation errors, matching auth's verified shape.
- Never return stack traces or raw Prisma/SQL errors, even in development.

| HTTP status | Standard meaning |
| --- | --- |
| `200 OK` | Successful read/update/action with a body |
| `201 Created` | Resource created; include resource data |
| `202 Accepted` | Asynchronous/command accepted with a message |
| `204 No Content` | Successful action/delete with no response body |
| `400 Bad Request` | Validation error, malformed JSON, invalid token |
| `401 Unauthorized` | Missing/invalid/expired authentication |
| `403 Forbidden` | Authenticated but not authorized; email unverified/account inactive where applicable |
| `404 Not Found` | Resource or route does not exist (or hidden for authorization reasons when documented) |
| `409 Conflict` | Duplicate unique resource or state conflict |
| `413 Payload Too Large` | Body/upload exceeds documented limit (proposed for new services; auth discrepancy D-19) |
| `429 Too Many Requests` | Rate limit exceeded; include agreed retry headers |
| `500 Internal Server Error` | Unexpected server failure; generic message only |
| `502 Bad Gateway` | Gateway received an invalid response from upstream |
| `503 Service Unavailable` | Required dependency unavailable or service not ready |
| `504 Gateway Timeout` | Upstream call exceeded agreed timeout |

- Validation errors use `400`; auth already uses `400` for audit-friendly invalid tokens and
  `403` for email-not-verified/account-inactive cases. Do not silently change those existing
  auth mappings.
- Client errors must not be retried automatically except as defined in Section 7. Errors must not
  include another user's data or internal resource existence details that would bypass
  authorization.

#### Realistic API examples

Existing auth login response (`200`, top-level, verified shape):

```json
{
  "accessToken": "<signed-access-token>",
  "refreshToken": "<opaque-refresh-token>",
  "tokenType": "Bearer",
  "expiresIn": 900,
  "accessTokenExpiresAt": "2026-12-21T12:15:00.000Z",
  "refreshTokenExpiresAt": "2027-01-20T12:00:00.000Z",
  "user": {
    "id": "0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b",
    "email": "alice@example.com",
    "emailVerified": true,
    "emailVerifiedAt": "2026-12-21T12:00:00.000Z",
    "accountStatus": "ACTIVE",
    "createdAt": "2026-12-21T11:59:00.000Z"
  }
}
```

Proposed new-service list request and response:

```http
GET /api/v1/albums?page=1&pageSize=20&sortBy=createdAt&sortOrder=desc HTTP/1.1
Authorization: Bearer <signed-access-token>
X-Request-Id: 4a6b8c2d-7e1f-4a0b-9c3d-2e5f6a7b8c9d
```

```json
{
  "data": [
    {
      "id": "a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d",
      "ownerId": "0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b",
      "title": "Summer Trip",
      "description": "Photos from the coast",
      "createdAt": "2026-12-21T12:30:00.000Z",
      "updatedAt": "2026-12-21T12:30:00.000Z"
    }
  ],
  "meta": {
    "page": 1,
    "pageSize": 20,
    "total": 1,
    "totalPages": 1,
    "hasNextPage": false,
    "hasPreviousPage": false
  }
}
```

Proposed validation error (`400`):

```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "Request validation failed.",
    "details": [
      { "field": "title", "message": "Title is required" },
      { "field": "pageSize", "message": "Page size must be at most 100" }
    ],
    "requestId": "4a6b8c2d-7e1f-4a0b-9c3d-2e5f6a7b8c9d"
  }
}
```

Proposed forbidden error (`403`) for an authenticated caller acting on another user's resource:

```json
{
  "error": {
    "code": "FORBIDDEN",
    "message": "You do not have permission to access this resource.",
    "requestId": "4a6b8c2d-7e1f-4a0b-9c3d-2e5f6a7b8c9d"
  }
}
```

---

## 5. RabbitMQ Event Contract (Section E)

### 5.1 Verified existing Authentication Service event publishing

`services/auth-service/src/lib/rabbitmq.ts` and `src/events/` implement the current publisher:

- **Exchange:** durable topic exchange named by `RABBITMQ_EXCHANGE`, default `auth.events`.
- **Publishing:** confirm channel, `persistent: true`, `contentType: application/json`,
  `contentEncoding: utf-8`, `messageId = eventId`, `type = eventType`, `appId = auth-service`,
  AMQP `timestamp` (epoch seconds). Routing key equals `eventType`.
- **Envelope actually published:**

```json
{
  "eventId": "f1d2c3b4-1111-4222-8333-444455556666",
  "eventType": "auth.user.registered",
  "occurredAt": "2026-12-21T12:00:00.000Z",
  "service": "auth-service",
  "version": 1,
  "data": {
    "userId": "0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b",
    "email": "alice@example.com",
    "registeredAt": "2026-12-21T12:00:00.000Z"
  }
}
```

  The current envelope has no `correlationId`; auth-service does not set AMQP correlation IDs.
- **Verified implemented events:**

| Event / routing key | Trigger | `data` fields (verified) |
| --- | --- | --- |
| `auth.user.registered` | Successful registration (the account exists even if verification email delivery later fails) | `userId`, `email`, `registeredAt` |
| `auth.user.email_verified` | Successful `POST /api/v1/auth/verify-email` | `userId`, `email`, `verifiedAt` |
| `auth.user.password_reset` | Successful `POST /api/v1/auth/reset-password` | `userId`, `email`, `resetAt` |
| `auth.user.account_status_changed` | **Reserved only** — constant defined, no endpoint emits it | — |

  Payloads never include passwords, password hashes, tokens, or token hashes. Integration tests
  verify these envelopes and the absence of secret fields using a temporary queue on
  `auth.events.test`.
- **Verified reliability limitations:** no transactional outbox; publish happens after database
  commit; failure logs and returns `false` while the committed HTTP request still succeeds; lazy
  reconnect; no publisher retry queue/DLQ; duplicates are possible. There are no durable queues or
  consumers configured in RabbitMQ. Current delivery is best-effort, not guaranteed.
- **Verified email ownership split:** `auth-service` directly sends verification and password-reset
  emails (including all token-bearing links) through Mailpit in the request flow. This email
  ownership remains with Auth; `auth.user.email_verified` / `auth.user.password_reset` are
  informational events for projections/reporting, and Notification Service must not duplicate those
  emails (Section 5.3, D-12).

### 5.2 Proposed shared event conventions

| Area | Proposed standard |
| --- | --- |
| Exchange naming | One durable topic exchange per domain, `<domain>.events`: `auth.events` (existing), `user.events`, `album.events`, `media.events`, `comment.events`, `sharing.events`, `notification.events`. Reporting has no event exchange in v1. |
| Exchange type | `topic`, declared durable by the producing service; consumers bind queues without redeclaring incompatible settings. |
| Routing key | Same string as `eventType`; format `<domain>.<entity>.<action>` with lowercase snake_case tokens, preserving existing auth names such as `auth.user.email_verified`. |
| Message structure | Same envelope shape as existing auth, with an optional additive `correlationId` field (proposed; absent in current auth events). Never remove or repurpose envelope fields within a version. |
| Event ID | UUID string, generated once when the domain event is created and reused for publish retries/outbox rows; used for message `messageId` and consumer deduplication. |
| Event type | Stable string equal to routing key; added to event catalog before implementation. |
| Event version | Positive integer, starting at `1`. Additive optional payload fields may stay in version 1; breaking changes require a new event version or event name and coordinated rollout. Components must validate supported `eventType`/`version` pairs. |
| Timestamp format | ISO 8601 UTC with milliseconds and `Z` in `occurredAt` and payload timestamps. |
| Producer information | `service` identifies the producer (`auth-service`, `user-service`, `album-service`, `media-service`, `comment-service`, `sharing-service`, `notification-service`); AMQP `appId` matches the producer. Image Processing Worker reports results to Media Service via authenticated internal callback and does not publish domain events directly in this design; Media Service publishes all `media.*` events from its own outbox. |
| Correlation ID | Optional additive `correlationId` in the envelope (and proposed AMQP `correlationId` property) carrying the trusted request ID established by the gateway/service when available, or a generated ID for event-initiated work. Current auth events omit it; consumers must accept its absence indefinitely. |
| Payload | Object under `data` containing only IDs and non-sensitive fields needed by consumers. Never include passwords, tokens/token hashes, credentials, raw SMTP errors, stacks, or unnecessary PII. |
| Persistence and delivery | Persistent messages, durable exchanges/queues, publisher confirms. Target delivery is **at-least-once**, never exactly-once; duplicates and redelivery must be expected. Current auth publication remains best-effort until A1 reliability work. |
| Retry and dead-lettering | Producer-side retry via transactional outbox/dispatcher. Consumer side: initial delivery attempt is not counted as a retry; transient failures retry with bounded **exponential backoff with jitter**, then exhausted/permanent failures go to a durable DLQ. No tight `nack(requeue=true)` loops and no exactly-once claim. Exact schedule/attempts are unresolved in D-06; see Section 7.2. |
| Duplicate delivery / idempotency | At-least-once transport means consumers must be idempotent by `eventId` (deduplication store unique on event ID in the consumer's own database, in the same transaction as state changes where applicable) or by an explicit natural key for non-DB work. Duplicates may arise from publisher retries, ack loss, or redelivery after a crash; ordering is not guaranteed across events. Reconcile via owning-service REST where needed. |

**Proposed exchange table**

| Domain | Exchange | Type | Producer(s) | Status |
| --- | --- | --- | --- | --- |
| Authentication | `auth.events` | durable topic | `auth-service` | **Verified** declared/published by auth; consumers/queues not implemented. |
| User | `user.events` | durable topic | `user-service` | Proposed |
| Album | `album.events` | durable topic | `album-service` | Proposed |
| Media | `media.events` | durable topic | `media-service` (including `media.processing_requested` from its outbox and `media.processing_completed`/`failed` after worker callback updates `media_db`/outbox) | Proposed |
| Comment | `comment.events` | durable topic | `comment-service` | Proposed |
| Sharing | `sharing.events` | durable topic | `sharing-service` | Proposed |
| Notification | `notification.events` | durable topic | `notification-service` | Proposed |
| Reporting | — | — | No reporting event exchange/events required for v1; Reporting is a read-model/consumer only. Add an event only if justified and agreed. | Proposed |

**Proposed durable queue naming and bindings**

Queue names are durable, lowercase with hyphens/dots: `q.<consumer-service>.<source-domain>-events`.
Add `.retry.<level>` for bounded retry queues (or another explicitly agreed delayed-retry
mechanism) and `.dlq` for dead-letter queues. No queues, bindings, or consumers are created by this
documentation task.

| Consumer | Source exchange(s) and proposed binding patterns | Proposed durable queue(s) |
| --- | --- | --- |
| `user-service` | `auth.events` with `auth.user.#` | `q.user-service.auth-events` |
| `image-processing-worker` | `media.events` with `media.processing_requested` (primary work queue in v1; no separate BullMQ queue required) | `q.image-processing-worker.media-events` |
| `media-service` | No RabbitMQ consumer for worker results in this design; Worker reports through authenticated internal callback; Media publishes `media.events` via outbox dispatcher | None for processing results; callback endpoint internal-only |
| `album-service` | `media.events` with `media.deleted` (cleanup of album membership references) | `q.album-service.media-events` |
| `sharing-service` | `album.events` with `album.deleted`; `media.events` with `media.deleted` | `q.sharing-service.album-events`, `q.sharing-service.media-events` |
| `comment-service` | `album.events` with `album.deleted` (optional cleanup/hide comments per contract) | `q.comment-service.album-events` |
| `notification-service` | Selected domain events per D-12: `user.events` (`user.#`), `album.events` (relevant `album.#`), `media.events` (`media.processing_failed` as agreed), `comment.events` (`comment.#`), `sharing.events` (`sharing.#`), and only approved non-duplicating Auth events (never an Auth-owned password-reset/verification email) | Per-source queues, e.g. `q.notification-service.user-events`, `q.notification-service.comment-events`; final binding set confirmed under D-12 |
| `reporting-service` | `auth.events`, `user.events`, `album.events`, `media.events`, `comment.events`, `sharing.events`, `notification.events` with `#` or agreed patterns | Per-source queues, e.g. `q.reporting-service.auth-events` through `q.reporting-service.notification-events` |

Each consumer binds at least one durable queue. Do not bind a service to events it does not need;
the table is the proposed baseline and changes require contract agreement. Retry queue naming for a
main queue `q.<consumer>.<scope>`: `q.<consumer>.<scope>.retry.<level>` (durable, delayed via TTL/DLX
or an agreed delayed-retry mechanism) and `q.<consumer>.<scope>.dlq` (durable final failure queue).
The initial delivery attempt is separate from retries. Suggested starting policy: up to **5
retries** after the initial attempt (6 total deliveries), exponential backoff with jitter (for
example base `1s`, factor `2`, cap `10m`), then DLQ; exact delays/attempts/topology remain unresolved
in Section 11 (D-06). This is at-least-once delivery, not exactly-once.

### 5.3 Proposed event catalog

Consumers marked *proposed* are not implemented; auth producer is **verified**. Example payloads
show only the `data` object; they use placeholder UUIDs/timestamps and omit secrets. Exchange for
each event is `<domain>.events` unless stated otherwise.

#### Authentication events (`auth.events`)

| Event / routing key | Status | Producer | Intended consumers | Purpose | Example `data` payload |
| --- | --- | --- | --- | --- | --- |
| `auth.user.registered` | **Verified producer**; consumers proposed | `auth-service` | `user-service` (create initial profile/read-only contact projection), `reporting-service` (registration count); no other consumer required | Announces a newly created unverified account. Auth itself sends the verification email; Notification must not send a duplicate. | `{"userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","email":"alice@example.com","registeredAt":"2026-12-21T12:00:00.000Z"}` |
| `auth.user.email_verified` | **Verified producer**; consumers proposed | `auth-service` | `user-service` (sync read-only verified state if kept), `reporting-service` (verification metric); `notification-service` only for an optional welcome email if explicitly approved and never a duplicate verification email | Announces successful email verification. Auth owns the verification email. | `{"userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","email":"alice@example.com","verifiedAt":"2026-12-21T12:05:00.000Z"}` |
| `auth.user.password_reset` | **Verified producer**; consumers proposed | `auth-service` | `reporting-service` (security metric); **not** `notification-service` for password-reset/security email duplication unless a separately approved, non-duplicative notice is designed | Announces successful password reset and session revocation. Auth owns the password-reset email. | `{"userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","email":"alice@example.com","resetAt":"2026-12-21T12:20:00.000Z"}` |
| `auth.user.account_status_changed` | **Reserved** (constant only; not emitted) | `auth-service` (future; **only Auth may originate**) | Proposed `user-service` (read-only status projection), `notification-service` (optional account-status notice if approved; not credential email duplication), `reporting-service` | Future Auth-originated account suspension/disable/reactivation. User Service never modifies status or emits this event. Payload fields below are proposed, not implemented. | `{"userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","email":"alice@example.com","accountStatus":"SUSPENDED","changedAt":"2026-12-21T12:25:00.000Z"}` |

#### User events (`user.events`)

| Event / routing key | Status | Producer | Intended consumers | Purpose | Example `data` payload |
| --- | --- | --- | --- | --- | --- |
| `user.profile.updated` | Proposed | `user-service` | `reporting-service` (activity/projection refresh); other services should read profile via REST when needed | Announces changed User-owned profile fields without embedding sensitive data. | `{"userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","changedFields":["displayName","bio"],"updatedAt":"2026-12-21T12:30:00.000Z"}` |
| `user.account.updated` | Proposed | `user-service` | `reporting-service` (preference/account-settings metric); `notification-service` only if approved for User-owned preference changes | Announces changes to **User-owned account preferences/settings** (for example notification preferences or locale) only. It does **not** represent Auth-owned account status; status changes originate only from Auth's reserved `auth.user.account_status_changed`. | `{"userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","changedFields":["notificationPreferences.emailEnabled","locale"],"updatedAt":"2026-12-21T12:35:00.000Z"}` |

#### Album events (`album.events`)

| Event / routing key | Status | Producer | Intended consumers | Purpose | Example `data` payload |
| --- | --- | --- | --- | --- | --- |
| `album.created` | Proposed | `album-service` | `reporting-service` | Announces a new album for activity/storage reports. Album Service owns album metadata. | `{"albumId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","title":"Summer Trip","createdAt":"2026-12-21T12:30:00.000Z"}` |
| `album.updated` | Proposed | `album-service` | `reporting-service` | Announces album metadata changes (membership/order use `album.media_*` events). Written to `album_db` with outbox atomically. | `{"albumId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","changedFields":["title"],"updatedAt":"2026-12-21T12:40:00.000Z"}` |
| `album.deleted` | Proposed | `album-service` | `sharing-service` (revoke shares for album), `comment-service` (cleanup/hide album comments), `reporting-service` | Announces album deletion for asynchronous cleanup of derived references without cross-database writes. | `{"albumId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","deletedAt":"2026-12-21T12:45:00.000Z"}` |
| `album.media_added` | Proposed | `album-service` | `reporting-service` | Announces **authoritative** album membership addition and its ordering position in `album_db`. Other services treat Album Service as the sole membership/order authority. | `{"albumId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","mediaId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","position":0,"addedAt":"2026-12-21T12:42:00.000Z"}` |
| `album.media_removed` | Proposed | `album-service` | `reporting-service` | Announces **authoritative** album membership removal. | `{"albumId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","mediaId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","removedAt":"2026-12-21T12:43:00.000Z"}` |
| `album.media_reordered` | Proposed | `album-service` | `reporting-service`; other services read Album Service REST for authoritative ordering | Announces a complete authoritative ordering change for album membership; ordering is owned only by Album Service. | `{"albumId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","orderedMediaIds":["c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f"],"reorderedAt":"2026-12-21T12:44:00.000Z"}` |

#### Media events (`media.events`)

| Event / routing key | Status | Producer | Intended consumers | Purpose | Example `data` payload |
| --- | --- | --- | --- | --- | --- |
| `media.uploaded` | Proposed | `media-service` | `reporting-service` | Announces a stored original and its safe metadata. `originAlbumId` is nullable **historical upload context only**, not album membership and never used for authorization; authoritative membership lives only in Album Service. Triggers no processing by itself if `media.processing_requested` is published separately. | `{"mediaId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","originAlbumId":null,"mimeType":"image/jpeg","sizeBytes":2456789,"uploadedAt":"2026-12-21T12:50:00.000Z"}` |
| `media.deleted` | Proposed | `media-service` | `album-service` (remove own membership references via Album-owned cleanup), `sharing-service` (revoke media shares), `reporting-service` | Announces media deletion for asynchronous reference cleanup and metrics without cross-database writes. | `{"mediaId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","deletedAt":"2026-12-21T13:10:00.000Z"}` |
| `media.processing_requested` | Proposed | `media-service` (outbox dispatcher) | `image-processing-worker` | Published from Media's atomic metadata+outbox transaction after upload. The event's `eventId` is the idempotent `processingRequestId` for the worker and callback. Payload identifies original key and requested variants; exact variants are under D-10. | `{"mediaId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","originalObjectKey":"originals/0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b/c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f/original.jpg","requestedVariants":["thumbnail","display"],"requestedAt":"2026-12-21T12:51:00.000Z"}` |
| `media.processing_completed` | Proposed | `media-service` (after authenticated Worker callback writes status/outbox) | `reporting-service` | Announces that Media Service persisted variants/status in `media_db` after a verified callback. Worker never writes `media_db` or publishes this event directly. | `{"processingRequestId":"f1d2c3b4-1111-4222-8333-444455556666","mediaId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","variants":[{"variant":"thumbnail","objectKey":"variants/0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b/c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f/thumbnail.webp","mimeType":"image/webp","width":320,"height":240,"sizeBytes":18422}],"completedAt":"2026-12-21T12:52:00.000Z"}` |
| `media.processing_failed` | Proposed | `media-service` (after terminal Worker callback or approved reconciliation) | `notification-service` (notify owner as agreed), `reporting-service` | Announces terminal/persistent processing failure without internal stack details; Media owns authoritative failure state and event publication. | `{"processingRequestId":"f1d2c3b4-1111-4222-8333-444455556666","mediaId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","errorCode":"IMAGE_CORRUPT","retryable":false,"failedAt":"2026-12-21T12:53:00.000Z"}` |

#### Comment events (`comment.events`)

| Event / routing key | Status | Producer | Intended consumers | Purpose | Example `data` payload |
| --- | --- | --- | --- | --- | --- |
| `comment.created` | Proposed | `comment-service` | `notification-service` (notify target owner/participants), `reporting-service` (engagement metric) | Announces a new comment; payload omits comment text to avoid unnecessary PII/content duplication. | `{"commentId":"d4e5f6a7-b8c9-4d0e-8f1a-2b3c4d5e6f70","authorId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","targetType":"MEDIA","targetId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","createdAt":"2026-12-21T13:00:00.000Z"}` |
| `comment.updated` | Proposed | `comment-service` | `reporting-service` (activity/audit projection) | Announces a comment edit; no content in payload. | `{"commentId":"d4e5f6a7-b8c9-4d0e-8f1a-2b3c4d5e6f70","authorId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","targetType":"MEDIA","targetId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","updatedAt":"2026-12-21T13:02:00.000Z"}` |
| `comment.deleted` | Proposed | `comment-service` | `reporting-service` (engagement metric); optional Notification cleanup if notification records reference the comment | Announces comment deletion. | `{"commentId":"d4e5f6a7-b8c9-4d0e-8f1a-2b3c4d5e6f70","authorId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","targetType":"MEDIA","targetId":"c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f","deletedAt":"2026-12-21T13:03:00.000Z"}` |

#### Sharing events (`sharing.events`)

| Event / routing key | Status | Producer | Intended consumers | Purpose | Example `data` payload |
| --- | --- | --- | --- | --- | --- |
| `sharing.created` | Proposed | `sharing-service` | `notification-service` (notify recipient when a user-targeted share is created), `reporting-service` | Announces a new share grant/link without including secret share tokens. | `{"shareId":"e5f6a7b8-c9d0-4e1f-8a2b-3c4d5e6f7081","resourceType":"ALBUM","resourceId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","ownerId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","recipientUserId":null,"permission":"VIEW","expiresAt":"2026-12-28T12:00:00.000Z","isPublic":true,"createdAt":"2026-12-21T13:20:00.000Z"}` |
| `sharing.updated` | Proposed | `sharing-service` | `notification-service` (notify recipient/permission change where applicable), `reporting-service` | Announces changes to permission/expiry. | `{"shareId":"e5f6a7b8-c9d0-4e1f-8a2b-3c4d5e6f7081","resourceType":"ALBUM","resourceId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","permission":"COMMENT","expiresAt":null,"updatedAt":"2026-12-21T13:25:00.000Z"}` |
| `sharing.revoked` | Proposed | `sharing-service` | `notification-service` (optional revocation notice), `reporting-service` | Announces that a share no longer grants access. | `{"shareId":"e5f6a7b8-c9d0-4e1f-8a2b-3c4d5e6f7081","resourceType":"ALBUM","resourceId":"a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d","revokedAt":"2026-12-21T13:30:00.000Z"}` |

`sharing.created`/`sharing.updated` carry the proposed permission enum `VIEW`, `COMMENT`, `EDIT`.
`EDIT` is not an administrative or destructive blanket capability; exact permission semantics and
album-to-media inheritance are unresolved in Section 10.2/D-07/D-13.

#### Notification events (`notification.events`)

| Event / routing key | Status | Producer | Intended consumers | Purpose | Example `data` payload |
| --- | --- | --- | --- | --- | --- |
| `notification.created` | Proposed | `notification-service` | `reporting-service` | Records that a notification record was created/pending. | `{"notificationId":"f6a7b8c9-d0e1-4f2a-8b3c-4d5e6f708192","userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","channel":"EMAIL","status":"PENDING","sourceEventId":"f1d2c3b4-1111-4222-8333-444455556666","createdAt":"2026-12-21T13:40:00.000Z"}` |
| `notification.sent` | Proposed | `notification-service` | `reporting-service` | Records successful delivery. | `{"notificationId":"f6a7b8c9-d0e1-4f2a-8b3c-4d5e6f708192","userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","channel":"EMAIL","sentAt":"2026-12-21T13:40:01.000Z"}` |
| `notification.failed` | Proposed | `notification-service` | `reporting-service` | Records failed delivery attempts for metrics/troubleshooting without raw SMTP details. | `{"notificationId":"f6a7b8c9-d0e1-4f2a-8b3c-4d5e6f708192","userId":"0b6f2a6e-6a1a-4d9b-bf6e-5d9f8c3f1a2b","channel":"EMAIL","errorCode":"SMTP_UNAVAILABLE","attempt":1,"retryable":true,"failedAt":"2026-12-21T13:40:02.000Z"}` |

#### Reporting events

No reporting events are required for v1. Reporting Service consumes events from the other domains
and exposes read-only reporting through REST. If asynchronous report exports or scheduled digest
alerts are later introduced, a separate `reporting.events` contract must be proposed and agreed
under Section 11 before implementation.

---

## 6. Database Ownership and Data Contracts (Section F)

### 6.1 Verified database infrastructure and rules

PostgreSQL 17.4 runs in Docker Compose (`photo-gallery-infra-postgres-1`) with eight logical
databases and eight dedicated login roles created by
`infrastructure/postgres/init/01-create-service-databases.sh`. The initialization script revokes
`PUBLIC` access and grants each database only to its owning role; the maintenance database is
locked down (verified by cross-database connection denial). Current verified rules:

- Each data-owning service connects **only** with its own role and only to its own database.
- No cross-database SQL queries, joins, credentials sharing, or cross-service foreign keys.
- A column such as `owner_id`, `album_id`, or `media_id` in another service is a **reference by
  value**, not a foreign key constraint.
- Prisma schema and migrations for a service live only in that service's `prisma/` directory.
- Only the admin role may perform initialization/maintenance; application services never receive
  admin credentials.
- Integration tests use isolated test databases and namespaces; `auth_db_test` is verified and
  must never be confused with `auth_db`. Future services should use `<service>_db_test` (for
  example `user_db_test`) and never point tests at production/development service databases.

### 6.2 Database ownership and data contracts

| Database / role | Owning service and developer | Main entities (verified for auth; proposed for others) | What other services may know | Cross-service references and synchronization |
| --- | --- | --- | --- | --- |
| `auth_db` / `auth_service` | `auth-service` — **Mahlet** | **Verified:** `users` (credentials/identity/account status), `auth_sessions` (refresh sessions), `email_verification_tokens`, `password_reset_tokens`, `_prisma_migrations`. | `userId`, credential email, public account fields returned by auth, and event payload IDs/emails. Never password hashes, refresh/reset/verification tokens. Auth is sole authority for account status. | IDs/email only; consume auth events or call auth endpoints. User Service may keep only a read-only status projection; only Auth changes status. No other service has DB access. |
| `user_db` / `user_service` | `user-service` — **Mahlet** | **Proposed:** profiles (display name, bio/public fields, avatar reference), account preferences/settings, notification contact preferences, optional read-only projections derived from Auth account status/contact events. | `userId`, allowed public profile fields and approved notification-contact/preference fields via User Service REST; profile-updated and User-owned preference events for derived consumers. | `userId` by value (auth identity); no FK to `auth_db`. User Service never modifies account status, identity email, or credentials. Sync via auth events + REST. |
| `album_db` / `album_service` | `album-service` — **Mahlet** | **Proposed:** albums (title/description/visibility metadata), **authoritative album membership and ordering** between albums and media IDs, owner ID, outbox rows. | `albumId`, `ownerId`, album metadata, and authoritative media membership/order via Album Service REST/events. | `ownerId` references auth user; `mediaId` references Media Service; no FKs. Album exclusively updates membership/order and publishes `album.*` events via outbox; REST is authoritative. |
| `media_db` / `media_service` | `media-service` — **Meaza** | **Proposed:** media metadata, MinIO object keys, variant records, processing status/attempts, owner ID, optional nullable `origin_album_id` **historical upload context only**, outbox rows. | `mediaId`, `ownerId`, safe metadata, variant keys/dimensions/MIME/size/status, availability via REST/events. Binaries are never in this database. | `ownerId` and optional historical `originAlbumId` by value; no FKs. Media never owns album membership/order. Atomic metadata + outbox; consumes Worker authenticated callback, updates own status/outbox, publishes media events. |
| `comment_db` / `comment_service` | `comment-service` — **Mahlet** | **Proposed:** comments/replies/revisions as designed, author ID, target type and target ID (album/media), moderation state if required, timestamps/soft-delete. | `commentId`, author ID, target type/ID, content/moderation fields via Comment Service REST; event IDs/metrics. | `authorId` references auth user; target ID references album/media by value. Validate targets via owning-service REST; publish comment events. |
| `sharing_db` / `sharing_service` | `sharing-service` — **Mahlet** | **Proposed:** share grants/links for albums/media, owner ID, recipient ID/permission, public/private state, expiry, token hash (never raw tokens if hashed at rest), revocation and access audit records. | Effective share decision/permissions via Sharing Service REST; share metadata safe for callers; never password/secret credentials or raw stored token hashes. | `ownerId`/recipient IDs reference auth users; resource IDs reference album/media by value. Validate resource ownership via REST; publish sharing events. Permission semantics/inheritance remain D-07/D-13. |
| `notification_db` / `notification_service` | `notification-service` — **Meaza** | **Proposed:** notification records, recipient user ID, channel/type/status, delivery attempts/status history, read state (if in-app notifications implemented), source event ID/dedup records. | A user's own domain notifications/status via Notification Service REST; delivery metrics to Reporting Service. Does not own Auth credential emails. | `userId` and source `eventId`/domain IDs by value; no cross-DB FKs. Deduplicates consumed event IDs in its own DB. Never duplicates Auth verification/password-reset emails. |
| `reporting_db` / `reporting_service` | `reporting-service` — **Meaza** | **Proposed:** processed event ledger/dedup records and read-only projections/aggregates for accounts, albums, media/storage usage, comments and sharing/notification metrics. | Reporting aggregates via Reporting Service REST; derived IDs only; no direct access to producer records. | Domain IDs and event IDs by value; no FKs. Built from consumed events and reconciled via owning-service REST if required. User-owned vs system-wide admin scope unresolved (D-13/D-14). |

No database is owned by `api-gateway` or `image-processing-worker`. The Worker needs **no PostgreSQL
database** and must never create, connect to, or query `media_db` (or any other service DB). It
consumes `media.processing_requested` from RabbitMQ, reads originals/writes derivatives in MinIO
under scoped credentials, and reports completion/failure through an authenticated internal callback
to Media Service (Section 9.2, D-10/D-16). Media Service atomically writes metadata + outbox in
`media_db`, dispatches requests, and atomically updates status/variants + outbox after the callback.
Redis/BullMQ is not required by the Worker in v1; if a concrete BullMQ need is later approved,
handoff acknowledgement and retry ownership must be explicitly resolved (D-10).

### 6.3 Synchronization rules

- **Synchronous authoritative reads/authorization:** use the owning service's versioned REST API
  over the internal network. For example, Album/Media availability and ownership, User profile/
  notification-contact lookup, and Sharing permission checks must go through the owning service
  rather than a local database copy. Caller context must follow Section 3.5: forwarded user JWT for
  user-context calls and dedicated service identity for system-initiated calls.
- **Single-writer ownership:** Album Service is the only writer of album metadata, media membership,
  and ordering; Media Service is the only writer of media metadata/variants/processing status; Auth
  Service is the only writer of identity/account status; MinIO stores bytes only. Events/projections
  from other services never confer write ownership.
- **Asynchronous derived state:** use RabbitMQ events for notifications, reporting projections,
  cleanup of derived references, and processing status notifications. Event transport is
  **at-least-once, not exactly-once**. Consumers store `eventId` deduplication records in their
  **own** database and tolerate duplicate/out-of-order delivery; no service may claim exactly-once
  processing.
- **Eventual consistency:** do not assume an event has already been consumed when a caller makes
  the next request. Reconcile through REST or idempotent retries where correctness requires it.
- **Immutable identifiers:** use UUIDs assigned by the owning service (`userId`, `albumId`,
  `mediaId`, `commentId`, `shareId`, `notificationId`). Never reuse deleted IDs or parse business
  meaning from an ID.
- **No direct data mutation:** a service may never update another service's rows, run migrations
  against another database, or attach credentials for another database. Cross-service changes are
  requested through the owning API or expressed as events consumed by the owner. Never distribute
  database credentials between services, trust `X-User-Id`, or share JWT private signing keys.
- Schema designs for all services except auth are **proposed**; they must be finalized in each
  service's Prisma schema/migration and documented in its README before implementation.

---

## 7. Error Handling and Reliability (Section G)

### 7.1 Synchronous REST calls, timeouts, retries, and circuit breakers

The following are **proposed defaults** for service-to-service and gateway calls; they are not
implemented in any new service yet. Values should be configurable and tuned after integration.

| Concern | Proposed rule |
| --- | --- |
| Timeouts | Set explicit connect and response timeouts on every internal HTTP client. Suggested starting defaults: connect timeout `2s`; normal JSON request timeout `5s`; upload/download streaming may need a longer documented timeout (e.g. `30–60s`) and must not be unbounded. Nginx/gateway proxy timeouts must be coordinated with service timeouts and return `504` on timeout. |
| Client retries | Retry only transient failures: connection refusal/reset, DNS/network error, timeout, `502`, `503`, `504`, and `429` with `Retry-After` only where safe. Retry idempotent operations (`GET`, `HEAD`, `PUT`, `DELETE`) with bounded exponential backoff and jitter, e.g. max 3 attempts, base `200ms`, factor `2`, cap `2s`. Do **not** blindly retry `POST`/non-idempotent writes unless the endpoint supports an idempotency key. |
| Non-retryable client errors | `400`, `401`, `403`, `404`, `409`, `413`, most `422`/validation failures: do not retry; propagate a safe error response. |
| Idempotency | Proposed optional `Idempotency-Key` header for unsafe creation/action endpoints where duplicate client retries are expected (for example upload/create commands). The owning service stores a scoped key-to-result record in its own DB and replays the same result for duplicates. Never enable automatic POST retries without an idempotency guarantee. |
| Circuit breakers | Use only around repeated remote service calls where a dependency outage could cause cascading latency (for example Album → Media, Sharing → Album/Media, or Notification resolving profiles). Suggested local default if implemented: open after 5 consecutive qualifying failures in 30s, stay open for 30s, allow a half-open probe. Circuit breaker behavior must not hide authorization failures; return `503`/`502` safely. Not required for simple single-call reads in v1 if timeouts/retries are bounded. |
| Service authentication | Every internal call declares its caller context per Section 3.5: **user-context** calls forward the verified originating access JWT; **system-initiated** calls use a dedicated least-privilege service identity/credential (proposed mTLS or short-lived scoped token; unresolved D-16). Never trust `X-User-Id` or other client-asserted identity headers; strip them at the public edge. Internal-only/callback endpoints are not routed publicly. Never send DB credentials or JWT signing private keys. |
| Error propagation | Preserve the standard error envelope and request ID. Gateway maps upstream connection failure → `502`/`503` and timeout → `504` using safe generic messages; pass through safe `4xx` error codes/messages where appropriate. Never expose upstream stacks, SQL, URLs with credentials, or internal host details. |
| Correlation ID | Propagate `X-Request-Id` on all internal REST calls from the trusted gateway/service request ID (after coordination; auth gap D-03) and optional `correlationId` on events; include it in error responses. Never blindly trust client-supplied request IDs at the public edge or log authorization headers/bodies. |

**Important:** do not retry a `POST` that creates an album, uploads media, creates a comment, or
creates a share without server-side idempotency. A network timeout does not prove the write did
not commit.

### 7.2 Asynchronous publishing and consumer retries

**Producer/publication (target contract; auth baseline is best-effort):**

- Use a **transactional outbox** for state-changing services whose events matter to other services:
  persist the domain event/outbox row in the same database transaction as the domain change, then a
  dispatcher/relay publishes it with publisher confirms and bounded retries. This applies to Auth
  reliability (A1, not implemented yet), Album membership/order changes (`album.events`), and Media
  Service metadata/status changes (`media.events`). For Media, the upload transaction atomically
  writes media metadata/status **and** the `media.processing_requested` outbox row in `media_db`;
  the dispatcher publishes it; after the Worker callback, Media atomically updates variant/status
  records and completion/failure outbox rows and the dispatcher publishes those domain events too.
- Publish persistent messages to durable exchanges on a confirm channel; wait for confirms; keep a
  stable `eventId` across publish retries to support consumer deduplication. Use additive versioning
  as in Section 5. Delivery is **at-least-once**; do not claim exactly-once publishing.
- If broker connectivity is unavailable, retain the outbox event and retry with bounded exponential
  backoff/jitter rather than silently losing it. Current auth service logs and continues after a
  failed publish; that limitation must not be copied as a guarantee for other services.
- Record delivery failures/metrics; alert or expose readiness/health degradation as appropriate.
  Do not block an already-committed database transaction for an unbounded broker wait. Duplicate
  publication after a crash is expected and must be harmless to idempotent consumers.

**Consumer retry and failure handling (RabbitMQ):**

1. Consume with manual acknowledgement from a durable queue; set a bounded prefetch (suggested
   `10`). Do not use `noAck: true`.
2. Validate routing key/type, JSON parsing, envelope fields, event version, and payload schema
   before side effects. Invalid/permanent poison messages go directly to the consumer's DLQ with
   reason metadata in logs (no secrets); do not loop forever.
3. Perform the idempotent state change and deduplication record in the consumer's own database
   transaction where applicable; acknowledge only after the transaction/processing succeeds or a
   safe retry/DLQ handoff is durably established. Never acknowledge after an unhandled exception.
4. Separate transient failures (broker/DB/network/SMTP temporary outage, worker resource
   exhaustion) from permanent failures (malformed payload, unsupported version, impossible
   reference). The **initial delivery attempt is not a retry**. For transient failure, publish/re-
   publish to a durable retry queue with TTL/DLX (or an explicitly agreed delayed-retry mechanism)
   using **exponential backoff with jitter** matching the next level. Proposed starting default:
   base `1s`, multiplier `2`, cap `10m`, maximum `5` retries after the initial attempt (6 total
   delivery attempts); exact timers/attempts are unresolved (D-06). After retries are exhausted,
   move to the durable DLQ. No tight `nack(requeue=true)` loops and no unbounded retry counts.
5. Permanent failures go directly to the durable DLQ (after safe logging), never infinite retry.
   DLQ monitoring/replay must be an explicit owner responsibility and must not silently mutate
   another service's data.
6. On duplicate `eventId`, acknowledge and skip the side effect; if processing previously failed
   before commit, allow safe retry. Consumers must tolerate events arriving out of order or before
   a local projection exists, using reconciliation via owning-service REST where required.
   **At-least-once is the target; exactly-once delivery/processing is not claimed.**
7. **Media ↔ Worker handoff and failure ownership:** in v1 RabbitMQ is the primary work queue for
   Image Processing Worker; no second BullMQ queue is introduced by default. The Worker consumes
   `media.processing_requested` (event `eventId` = idempotent `processingRequestId`), validates and
   processes work with bounded concurrency/prefetch, runs Sharp, and writes derivative objects to
   deterministic MinIO keys idempotently. It acknowledges the RabbitMQ message only after a safe
   outcome: authenticated Media callback is durably accepted (or idempotently already recorded), a
   terminal failure callback is accepted, or the message is durably placed on the retry/DLQ path.
   Transient processing failures retry within the bounded RabbitMQ policy; permanent/unsupported
   image failures are reported as an idempotent terminal failure via callback. Worker owns Sharp/MinIO derivative
   processing and callback attempts; RabbitMQ owns delivery retries and final DLQ; Media Service owns
   authoritative status/variant metadata, outbox, and domain failure/completion event publication.
   If retries exhaust to DLQ before a callback, monitoring/reconciliation must cause Media Service
   to mark the item failed via an approved idempotent mechanism (exact reconciliation is D-10/D-21).
   If BullMQ is later approved for a concrete need, do not run ambiguous dual retries: RabbitMQ may
   be acknowledged only after the BullMQ job is **durably established** with an idempotent job ID
   derived from `mediaId` + `processingRequestId`/event ID, and ownership of retries, DLQ, and
   terminal failure reporting must be documented first (D-10).
8. Never delete another service's queue; declare only the exchanges/queues/DLX bindings assigned
   to the consumer by the agreed topology. Worker result callbacks use system-initiated service
   authentication and idempotent request keys (Section 3.5); callback duplicates must not create
   duplicate variants/status events.

**Synchronous vs asynchronous retry distinction:** REST retries are caller-driven and bounded, and
must respect idempotency; RabbitMQ retries are consumer-driven delivery retries with explicit
retry queues/DLQ, manual ack, exponential backoff with jitter, and event deduplication. Do not apply
one policy blindly to the other, and do not claim exactly-once semantics for either.

### 7.3 Duplicate handling and idempotency summary

- **Delivery guarantee:** RabbitMQ delivery is **at-least-once**; exactly-once delivery or
  exactly-once side effects are not claimed. Duplicates may come from publisher retries, consumer
  redelivery after ack loss/crash, or duplicate callbacks.
- **Events:** `eventId` is the primary deduplication key; store processed IDs in the consumer's own
  database (or a durable worker idempotency mechanism) with a unique constraint. Natural-key
  uniqueness (for example one share validation per resource) is also required where relevant.
- **Consumers:** handle duplicate delivery gracefully even if the same event arrives after a
  previous success; handle redelivery after a crash between state commit and ack using the same
  transaction/dedupe record.
- **Worker callbacks/processing:** `processingRequestId` (the `media.processing_requested`
  `eventId`) plus `mediaId` is the idempotency key. Worker variant writes use deterministic keys;
  Media Service callback handling must be idempotent and must not create duplicate variant records
  or duplicate completion/failure events.
- **Publishers:** keep event ID stable per domain occurrence across retries; never generate a new
  ID for a retry of the same outbox event.
- **HTTP writes:** support `Idempotency-Key` where agreed; otherwise clients must not retry unsafe
  requests automatically.

### 7.4 Correlation IDs and logging

- **Verified auth logging:** structured JSON logs with `time`, `level`, `service`, `message`, and
  redaction of keys matching password, token, secret, authorization, cookie, or hash. Auth logs
  requests as method/path/status/duration/requestId only, never bodies or headers.
- **Proposed shared rule:** all services log JSON with `service`, timestamp, level, `requestId` or
  `correlationId`, and relevant non-sensitive identifiers (`eventId`, `mediaId`, etc.). Never log
  passwords, tokens, authorization headers, cookies, connection strings, raw request bodies, or
  secrets. Redact defensively as auth does. Use the trusted `X-Request-Id` established by the
  gateway/service to correlate REST calls and the optional `correlationId`/`eventId` for
  asynchronous work once propagation is agreed (D-03, D-05). Log service identity for system-initiated
  calls, never credentials.
- Logs must not become a side channel for PII or raw infrastructure credentials; error logs include
  reason codes, not full connection strings.

### 7.5 Graceful shutdown

**Verified auth behavior:** on `SIGTERM`/`SIGINT`, auth stops accepting new connections via
`server.close()`, waits for in-flight requests, closes the RabbitMQ publisher, quits Redis, and
disconnects Prisma; a 10-second forced-exit timer prevents hanging forever.

**Proposed for every service and worker:**

- On `SIGTERM`/`SIGINT`, mark readiness not ready, stop accepting new HTTP requests, and drain
  in-flight requests within a bounded grace period (Compose should allow enough `stop_grace_period`
  once configured).
- Stop consuming new RabbitMQ messages, cancel consumers, finish the current handler (bounded),
  then close channels/connections. Close Prisma/HTTP clients and release HTTP server resources;
  the Worker has no PostgreSQL client and does not ack a processing message until its result
  callback/retry/DLQ outcome is durably established (Section 7.2 item 7). No BullMQ workers are
  required in v1; if later approved, stop them after completing/requeueing active jobs and close
  BullMQ queues/Redis clients within the grace period.
- Never acknowledge a message/job before its idempotent state change or safe retry handoff is
  committed. Force exit only after the grace deadline and log the reason without secrets.
- Docker Compose stop/start should not lose persisted source images, queued jobs, or DB data
  (existing named volumes preserve infrastructure data).

### 7.6 Health and readiness checks

- **`GET /health` — liveness (HTTP services):** process can serve HTTP; no external dependency
  checks; returns `200` with service identity/version/uptime/timestamp, as verified for auth. A
  dependency outage must not cause a liveness restart loop. A worker process with no HTTP API does
  not expose a public/host HTTP health endpoint; it uses an agreed non-public container/process
  health check instead.
- **`GET /health/ready` — readiness:** checks the service's critical dependencies and returns
  `200` only when ready, otherwise `503` with per-dependency `up`/`down` flags and no connection
  strings or stack traces. Verified for auth: PostgreSQL (`SELECT 1`), Redis `PING`, RabbitMQ
  publisher channel. Proposed for other HTTP services: own PostgreSQL DB where applicable and
  required broker connectivity; Media checks its own PostgreSQL DB, RabbitMQ, and MinIO access as
  appropriate; Notification checks own DB and RabbitMQ and reports Mailpit degradation safely. The
  Worker's non-public readiness check verifies RabbitMQ and MinIO and needs no PostgreSQL/Redis
  check in v1 (Redis only if an approved BullMQ dependency is later added); Gateway checks its own
  process, required public-key/JWKS availability as applicable, and only configured/operational
  upstreams. Do not make readiness fail solely because an unrelated optional service is down. Each
  service README must state its exact checks.
- **`GET /healthz`:** remains the Nginx infrastructure health endpoint (verified). Do not treat it
  as a backend readiness check.
- No health response may reveal credentials, hostnames with secrets, error internals, or stack
  traces.

### 7.7 Service availability behavior

- Authorization-critical failures (auth token invalid, ownership/permission service unavailable)
  must **fail closed** with `401`/`403`/`503` and never fall back to direct DB access or bypass
  checks.
- Asynchronous consumers (notifications, reporting, cleanup) should fail/retry independently so a
  notification or reporting outage does not roll back a successfully committed media/album/comment
  write where the event can be retained via the producer's reliability mechanism.
- Do not call an unimplemented service; return `503 SERVICE_UNAVAILABLE` at the gateway or omit
  the route until operational, and document degradation in the service README.
- When a downstream timeout/outage affects a user-visible request, return the safe standard error
  envelope; never leak internal URLs or credentials in the error.

---

## 8. Environment and Configuration (Section H)

### 8.1 Verified configuration baseline

The root `.env.example` is the verified local configuration template; `.env` is git-ignored.
`docker-compose.yml` runs the Compose project `photo-gallery-infra` and constructs internal
connection strings with Compose service hostnames. Verified variables and defaults include:

| Area | Verified variables / behavior |
| --- | --- |
| PostgreSQL admin and ports | `POSTGRES_ADMIN_USER`, `POSTGRES_ADMIN_PASSWORD`, `POSTGRES_HOST_PORT=5436`. Admin credentials are for infrastructure initialization/maintenance only, never for application services. |
| Service databases/roles | `AUTH_DB_NAME`/`AUTH_DB_USER`/`AUTH_DB_PASSWORD` through `REPORTING_DB_NAME`/`REPORTING_DB_USER`/`REPORTING_DB_PASSWORD` for all eight databases in Section 6. |
| Redis | `REDIS_PASSWORD`, `REDIS_HOST_PORT=6380`; auth currently uses `REDIS_HOST`, `REDIS_PORT`, `REDIS_PASSWORD`, `REDIS_KEY_PREFIX`. Compose overrides host/port to `redis:6379`. Redis runs AOF persistence with `maxmemory-policy noeviction` (BullMQ-compatible; no BullMQ queues/workers implemented). **Proposed:** Redis remains available for rate limiting/optional jobs, but Image Processing Worker does not require Redis/BullMQ in v1 (D-10). |
| RabbitMQ | `RABBITMQ_USER=photo_gallery`, `RABBITMQ_PASSWORD`, `RABBITMQ_AMQP_HOST_PORT=5672`, `RABBITMQ_MANAGEMENT_HOST_PORT=15672`; auth uses `RABBITMQ_URL` (Compose builds internal `amqp://...@rabbitmq:5672`) and `RABBITMQ_EXCHANGE=auth.events`. There is one application/admin user today; per-service RabbitMQ users/policies are not configured (D-17). **Proposed:** RabbitMQ is the primary transport for domain events and worker processing requests. |
| MinIO | `MINIO_ROOT_USER`, `MINIO_ROOT_PASSWORD` (minimum 8 characters), `MINIO_API_HOST_PORT=9000`, `MINIO_CONSOLE_HOST_PORT=9001`, `MINIO_BUCKET=photo-gallery`. These are root credentials today; service-specific MinIO credentials are unresolved (D-08). |
| Mailpit | `MAILPIT_SMTP_HOST_PORT=1025`, `MAILPIT_UI_HOST_PORT=8025`. Compose overrides auth SMTP host to `mailpit:1025`. **Verified:** Auth sends verification/password-reset emails directly through Mailpit; **proposed:** Notification uses Mailpit only for domain notifications and must not duplicate Auth credential emails. |
| Nginx edge | `NGINX_HOST_PORT=8080`; container port `80`. |
| Auth host port | `AUTH_SERVICE_HOST_PORT=4001`; `PORT=4001` for host development (container port is fixed to `4001` in Compose). |
| Auth JWT and tokens | `JWT_SECRET` (minimum 32 characters), `JWT_ISSUER=photo-gallery-auth`, `JWT_AUDIENCE=photo-gallery-api`, `ACCESS_TOKEN_TTL_SECONDS=900`, `REFRESH_TOKEN_TTL_SECONDS=2592000`, `EMAIL_VERIFICATION_TOKEN_TTL_SECONDS=86400`, `PASSWORD_RESET_TOKEN_TTL_SECONDS=3600`, `BCRYPT_SALT_ROUNDS=12`. **Verified:** `JWT_SECRET` is a symmetric HS256 secret; any holder can sign tokens. Proposed asymmetric key/JWKS migration is D-22. |
| Auth application/HTTP/SMTP | `APP_BASE_URL=http://localhost:3000`, `CORS_ORIGINS=http://localhost:3000`, `LOG_LEVEL=info`, `TRUST_PROXY=false`, `SMTP_HOST=127.0.0.1`, `SMTP_PORT=1025`, `SMTP_SECURE=false`, `SMTP_USER`, `SMTP_PASSWORD`, `EMAIL_FROM`. Auth's current CORS configuration allows `GET`/`POST` methods with `Content-Type` and `Authorization` headers only. |
| Auth rate limits | `RATE_LIMIT_ENABLED=true`, `RATE_LIMIT_WINDOW_MS=900000`, `RATE_LIMIT_REGISTER_MAX=5`, `RATE_LIMIT_LOGIN_MAX=10`, `RATE_LIMIT_REFRESH_MAX=30`, `RATE_LIMIT_PASSWORD_RESET_MAX=5`, `RATE_LIMIT_VERIFICATION_MAX=10`. |
| Auth database connection | `DATABASE_URL` is the host-side connection (`127.0.0.1:5436/auth_db`); Compose builds the internal connection using `postgres:5432`, `auth_service`, and `AUTH_DB_PASSWORD`. |

Verified operational rules:

- `.env` and real credentials are never committed, logged, or copied into docs/examples.
- `TRUST_PROXY=true` is safe only behind a trusted reverse proxy that sets
  `X-Forwarded-For`; default `false` is required for direct exposure.
- Compose injects credentials only into containers that need them; Mailpit and Nginx receive no
  database/broker credentials.
- `CORS_ORIGINS` is a comma-separated browser-origin allowlist. The frontend is not implemented
  yet, so `http://localhost:3000` remains the intended local origin.
- The existing `.env.example` is authoritative for auth; proposed variable names in Section 8.2
  are not present there until coordinated implementation updates.

### 8.2 Proposed configuration conventions for new services

All new services and workers should load typed configuration from environment variables at
startup, validate it, and fail fast with a clear non-secret error if required values are missing or
malformed. Never hardcode internal hostnames, ports, credentials, or secrets in source or client
bundles.

| Concern | Proposed convention | Not implemented yet |
| --- | --- | --- |
| Service binding | `PORT` (container port from Section 2.2), `SERVICE_NAME` for logs/events, `LOG_LEVEL=info`, `TRUST_PROXY=false`. Host-port env follows Section 2.2 (`USER_SERVICE_HOST_PORT=4002`, etc.). | New-service Compose services. |
| Database | `DATABASE_URL=postgresql://<own-role>:<password>@postgres:5432/<own-db>?schema=public`, built by Compose from `<SERVICE>_DB_*`. Each service validates it owns the expected database name and never accepts another service's URL. | All except auth. |
| JWT verification | **Current verified HS256 reality:** `JWT_SECRET`, `JWT_ISSUER=photo-gallery-auth`, `JWT_AUDIENCE=photo-gallery-api`, `ACCESS_TOKEN_TTL_SECONDS=900`; any verifier needs `JWT_SECRET` and can therefore mint tokens. **Proposed target (D-22):** Gateway/services receive only public verification keys/JWKS (`JWT_PUBLIC_KEYS` or agreed JWKS URL, issuer/audience, allowed algorithms); only Auth holds the private signing key and active `kid`. Never distribute a JWT private signing key or DB credentials to verifiers. | Shared-secret distribution is a verified limitation; asymmetric migration/key rotation unresolved (D-22). |
| CORS and edge | `CORS_ORIGINS=http://localhost:3000` allowlist, coordinated with the gateway and frontend. Gateway CORS must allow the methods actually used by new endpoints (`GET`, `POST`, `PATCH`, `PUT`, `DELETE`, `OPTIONS` as applicable); do not assume auth's `GET`/`POST`-only config is sufficient. Cookie-based refresh (D-15) would additionally require credentials/CORS/CSRF architecture decisions and is not assumed. | Gateway CORS and frontend origin decisions. |
| Service-to-service identity | Proposed `SERVICE_ID` plus scoped service credential provisioned only to the calling/callee containers (mTLS client cert or short-lived scoped token/client credential; exact mechanism unresolved D-16). Include key/cert rotation and least-privilege scopes; never reuse DB credentials or JWT signing keys across services. | All system-initiated calls/callbacks (D-16). |
| Internal service URLs | `AUTH_SERVICE_URL=http://auth-service:4001`, `USER_SERVICE_URL=http://user-service:4002`, `ALBUM_SERVICE_URL=http://album-service:4003`, `MEDIA_SERVICE_URL=http://media-service:4004`, `COMMENT_SERVICE_URL=http://comment-service:4005`, `SHARING_SERVICE_URL=http://sharing-service:4006`, `NOTIFICATION_SERVICE_URL=http://notification-service:4007`, `REPORTING_SERVICE_URL=http://reporting-service:4008`. Worker has no HTTP API and uses `MEDIA_SERVICE_URL` only for its internal callback. | All new upstreams/callbacks. |
| RabbitMQ | `RABBITMQ_URL`, plus producer-specific exchange variable if following auth (`USER_EVENTS_EXCHANGE=user.events`, etc.). Consumers use the durable queues/bindings in Section 5.2; no service assumes another service's queue exists before coordinated Compose/topology setup. Worker consumes `q.image-processing-worker.media-events`. | Per-service RabbitMQ users/policies and queue topology (D-17). |
| Redis/BullMQ | Shared `REDIS_HOST=redis`, `REDIS_PORT=6379`, `REDIS_PASSWORD`, and a service-specific `REDIS_KEY_PREFIX` (for example `auth-service`) so keys do not collide; preserve `noeviction`. Auth uses Redis for rate limiting. **Proposed:** Image Processing Worker does not require Redis/BullMQ in v1 (RabbitMQ primary queue, D-10); only add a prefixed BullMQ queue/worker if a concrete need is approved, with explicit retry/ack handoff ownership. | Media/worker/other service optional usage. |
| Mailpit/SMTP | `SMTP_HOST=mailpit`, `SMTP_PORT=1025`, `SMTP_SECURE=false`, `SMTP_USER=`, `SMTP_PASSWORD=`, `EMAIL_FROM="Photo Gallery <no-reply@photo-gallery.local>"` (existing auth defaults/Compose override pattern). Auth sends verification/password-reset emails; Notification is proposed only for domain notifications. | Notification Service SMTP integration. |
| MinIO/media | `MINIO_ENDPOINT=http://minio:9000`, `MINIO_REGION=us-east-1`, `MINIO_BUCKET=photo-gallery`, `MINIO_FORCE_PATH_STYLE=true`, plus access key/secret variables from the agreed dedicated credential mechanism (D-08); Media and Worker should use scoped, non-root credentials. Host development may use `http://127.0.0.1:9000`; never commit keys. Upload limits (`MAX_UPLOAD_BYTES`, allowed MIME list) are configuration values to agree under D-09. | Media Service and worker MinIO integration. |
| Worker/job | Worker consumes RabbitMQ `q.image-processing-worker.media-events` via `RABBITMQ_URL`, with `IMAGE_PROCESSING_CONCURRENCY`/prefetch limit, scoped MinIO settings above, `MEDIA_SERVICE_URL` for the authenticated internal callback, and a proposed service credential/ID from D-16. **No `DATABASE_URL` or PostgreSQL client in the worker.** `IMAGE_PROCESSING_QUEUE` is only needed if BullMQ is later approved under D-10. | Image Processing Worker. |
| Gateway | `API_GATEWAY_PORT=4000`, upstream URLs from the table above, issuer/audience and public verification keys/JWKS if validating JWT (legacy `JWT_SECRET` only under D-22 transition), `UPSTREAM_TIMEOUT_MS`, and CORS allowlist; gateway generates trusted request IDs and strips client identity headers. Whether a Node gateway exists at all is D-01. | API Gateway/Nginx routes. |
| Rate limiting | Service-specific limits and headers where implemented; do not reuse auth's per-IP limiter keys blindly. Public share-link endpoints require protection once Sharing Service exists. | Per-service limits. |

### 8.3 Secret and environment-change coordination

- Keep `.env.example` placeholders descriptive and URL-safe for password connection strings, as
  the existing template notes. Never put actual JWT, database, Redis, RabbitMQ, MinIO, or SMTP
  credentials in `.env.example`, docs, tests, or example payloads.
- **Current verified HS256 limitation:** Until a coordinated migration (D-22), any service/gateway
  that verifies access tokens locally must receive the same `JWT_SECRET` as auth, and because HS256
  is symmetric every holder can mint tokens. Deliver it only to components that actually verify
  tokens through coordinated Compose/environment/secret configuration with joint approval
  (D-16/D-22); do not expose it to the browser, frontend build variables, public runtime config,
  logs, image-processing worker, or other non-verifier services. The proposed target distributes
  only public verification keys outside Auth; the private signing key stays only in Auth and is
  never shared.
- Never share another service's PostgreSQL credentials or connection URLs between services, never
  reuse Auth signing keys as service credentials, and never put service-to-service credentials or
  callback secrets in browser/public configuration. Service identities must be least-privilege and
  rotatable (D-16).
- Separate test settings from development settings: integration tests use isolated `<service>_db_test`
  databases/namespaces and test credentials, never the normal service databases. No test may point
  at another service's database or the admin role.
- Changes to `.env.example`, `docker-compose.yml`, Nginx configuration, or shared env names require
  joint coordination before editing (Section 10). Document new variables in the owning service
  README and this contract when accepted.
- Rotate any accidentally exposed local secret and report it without copying the secret into logs
  or commits.

---

## 9. MinIO and Media Storage (Section I)

### 9.1 Verified MinIO baseline

- MinIO is the local S3-compatible object store replacing Cloudinary. Internal endpoint:
  `http://minio:9000`; host endpoint (localhost-only): `http://127.0.0.1:9000`; console:
  `http://127.0.0.1:9001`. Live check: `GET /minio/health/live`.
- The one-shot `minio-init` job creates the single bucket `photo-gallery` idempotently with
  `mc mb --ignore-existing` and secures it as private with `mc anonymous set none`. Data persists
  in the `photo-gallery-infra_minio_data` volume.
- `README.md` and `docs/DOCKER_INFRASTRUCTURE.md` document the intended Media Service settings:
  bucket `photo-gallery`, region `us-east-1`, and path-style addressing (`forcePathStyle: true`
  for `@aws-sdk/client-s3`).
- Only MinIO root credentials exist in `.env` today. No service-specific MinIO user, policy, or
  policy prefix is provisioned; no upload/download API or worker exists yet. Do not interpret the
  private bucket as complete media authorization.

### 9.2 Proposed media object and access contract

| Area | Proposed contract |
| --- | --- |
| Owning services | `media-service` owns media metadata, object-key records, variants, processing status, outbox, upload/retrieve/delete APIs, callback endpoint, and is the sole producer of `media.events` (including processing requests/results). `image-processing-worker` reads originals and writes derivatives under the Media Service/worker storage contract, then reports through authenticated internal callback. No other service accesses MinIO directly. |
| Bucket privacy | `photo-gallery` remains private. Never set anonymous/public bucket policy. Public or shared access is resolved by Sharing Service and media content is delivered through an authorized API path. |
| Object key layout | Stable, server-generated keys: `originals/{ownerId}/{mediaId}/original.{ext}` and `variants/{ownerId}/{mediaId}/{variant}.{ext}` (variant names proposed `thumbnail` and `display`; exact set in D-10). Keys use validated extensions, UUIDs, and no user-supplied path segments. |
| Metadata boundary | Postgres (`media_db`) stores only metadata and object keys (owner ID, nullable historical `origin_album_id` upload context that is **not** album membership, safe display filename, validated MIME type, byte size, dimensions, checksum if used, variant keys/dimensions/MIME/size, processing status and timestamps, outbox rows). Binary image data is never stored in PostgreSQL. Album membership/order is owned solely by `album-service` in `album_db`. |
| Write ownership | `media-service` writes original objects and all `media_db` records; `image-processing-worker` writes only derivative objects for requested variants and reports results through an authenticated internal callback. The Worker never accesses `media_db` (or any PostgreSQL DB); Media verifies callback identity, persists variants/status + outbox atomically, and publishes domain events. |
| Idempotency | Object operations and processing are idempotent by `mediaId`/variant and `processingRequestId` (the `media.processing_requested` `eventId`): duplicate uploads, duplicate event deliveries, or duplicate callbacks must not create duplicate logical records, duplicate status transitions/events, or overwrite a different media item's key. Upload completion, callback handling, and cleanup must be idempotent. |
| Upload flow (proposed target) | Validate caller JWT/identity, optional historical origin album access via Album REST (membership is never written by Media), size, pixel dimensions, and actual file content/MIME before accepting; store the object privately; in one transaction persist media metadata/status **and** the `media.processing_requested` outbox row in `media_db`; a Media outbox dispatcher publishes events with confirms. On partial failure, compensate/delete orphan objects and/or pending metadata; report a safe standard error. Exact ordering is Media Service's implementation detail but must be documented and tested. |
| Delivery/download | Proposed default: authorized streaming through Media Service (or gateway to Media Service) with content-type/content-length and safe `Content-Disposition`, never direct public bucket URLs. If short-lived presigned URLs are later introduced, they require authorization before issuance, short expiry, and no permanent public link; this is unresolved (D-09). |
| Deletion | Only Media Service authorizes and coordinates deletion. Remove or mark metadata as deleted, write `media.deleted` to its outbox, and delete originals/variants from MinIO idempotently; retry/cleanup failures without reviving deleted metadata. Never let another service delete media objects directly. |
| Processing request | Media outbox dispatcher publishes `media.processing_requested` from `media.events`; Worker consumes durable queue `q.image-processing-worker.media-events` with manual ack/bounded prefetch, uses Sharp, and writes deterministic variant keys in MinIO. RabbitMQ is the primary queue in v1 (no BullMQ dual queue required, D-10). |
| Processing completion/failure | Worker reports `COMPLETED` with variant keys/dimensions/MIME/size or `FAILED` with a safe error code via the **authenticated internal callback** to Media Service, keyed idempotently by `processingRequestId` + `mediaId`. Media verifies service identity/scope (Section 3.5/D-16), verifies ownership/keys, atomically updates variant/status records and writes `media.processing_completed`/`media.processing_failed` to its outbox; the dispatcher publishes domain events. Worker never writes `media_db` or publishes domain events directly. Retry/DLQ/failure ownership is detailed in Section 7.2 item 7; terminal reconciliation is D-10/D-21. |

### 9.3 Proposed media security and validation requirements

- Use a dedicated least-privilege MinIO user/policy for Media Service and Worker (prefix-scoped
  permissions where practical). Current root-credential usage is a temporary verification state
  and D-08 must be resolved before considering storage integration complete. Worker credentials
  should allow only reading originals and writing variant prefixes it needs.
- Worker result callbacks are internal-only Media Service endpoints, not exposed via Nginx/API
  Gateway or host ports, and must authenticate the calling service identity/scope (Section 3.5,
  D-16). Worker receives no PostgreSQL credentials and no JWT signing keys; Media verifies callback
  idempotency by `processingRequestId` + `mediaId` before updating state.
- Validate content from bytes, not solely from filename or client `Content-Type`. Initial proposed
  allowlist is `image/jpeg`, `image/png`, and `image/webp`; any additional format (for example GIF)
  must be explicitly approved and tested. Reject HTML/SVG/script/executable/polyglot inputs and
  oversized/decompression-bomb images. Limits and metadata-stripping behavior are D-09.
- Store original filenames only as metadata, normalize them for display/download headers, and never
  concatenate them into filesystem/object paths.
- Generated variants should be re-encoded via Sharp, with location/GPS metadata stripped from
  derivatives; whether originals are preserved byte-for-byte or stripped is D-09. Configure bounded
  decode limits, memory/timeouts, and failure handling for malformed images.
- Never log MinIO credentials, presigned URLs/tokens, image bytes, or private object contents. Do
  not expose a bucket listing endpoint. Keep MinIO ports bound to `127.0.0.1` on the host and
  internal-only otherwise; do not make the bucket publicly readable to simplify frontend display.
- If an orphan object or stale variant is found, reconcile through Media Service's own metadata and
  agreed cleanup jobs; do not let reporting/notification/album services mutate MinIO directly.

---

## 10. Integration Responsibilities and Coordination (Section J)

### 10.1 Ownership and handoff matrix

| Owner | Services / workstreams | Contract deliverables before another service consumes them | Must not do |
| --- | --- | --- | --- |
| **Mahlet** (Workstream A) | Auth baseline + A1 reliability; User/Profile; Album; Comment; Sharing | Reliable Auth outbox/retry (A1) preserving verified API/response/event formats; Auth remains sole owner of identity/account status and verification/password-reset emails; User profile/preferences/notification-contact REST/events with only read-only status projection; Album exclusive membership/ordering REST/events + outbox; Comment REST/events and target validation; Sharing CRUD, public share resolution, permission validation endpoint/events (`VIEW`/`COMMENT`/`EDIT` semantics). | Query/modify another service's DB; implement registration/login outside Auth; modify Auth account status from User or another service; duplicate Auth verification/password-reset emails; let another service write Album membership; let another service access MinIO directly; distribute DB credentials or JWT private keys; trust `X-User-Id`; change shared files without coordination. |
| **Meaza** (Workstream B) | API Gateway; Media; Image Processing Worker; Notification; Reporting | Gateway route table, trusted request-ID/CORS/timeout/error behavior, JWT validation (public keys target or approved transition) and identity-header stripping; Media REST/MinIO keys/scoped creds, atomic metadata+outbox, outbox dispatcher for `media.processing_requested`, authenticated internal callback, status/variant updates and media events; Worker RabbitMQ consumption/Sharp/variants/authenticated callback/no DB (no BullMQ dual queue unless D-10 approves); Notification consumed events/templates/recipients/history (no Auth credential email duplication) and service-authenticated User contact lookup; Reporting consumed events, metric definitions, own-scope report access, admin scope unresolved. | Access another service's DB; let Worker access `media_db`/any PostgreSQL DB or publish conflicting domain events; make bucket public; expose internal callbacks through gateway; trust `X-User-Id`; duplicate Auth credential emails; distribute DB credentials/JWT private keys; activate gateway routes for non-operational services; change shared files without coordination. |
| **Shared (Mahlet + Meaza)** | `docker-compose.yml`, `.env.example`, Nginx config, root `README.md`, `PROGRESS.md`, `docs/`, integration/E2E/security review | Coordinated Compose service/migrator/healthcheck entries; shared env/secrets; service identity/credential mechanism and JWT key migration approval (D-16, D-22); gateway upstreams/routes; updated README/PROGRESS/this contract; cross-service/security test results. | Commit secrets; distribute service DB credentials or JWT private signing keys; rewrite shared infrastructure independently; claim proposed security mechanisms are implemented before approval/testing; merge or push automatically; mark progress complete without verification. |

### 10.2 Proposed minimum cross-service REST lookups

These are proposed baseline integration endpoints, not implemented APIs. Full resource CRUD remains
owned and documented by the owning service. Until the owning README and this contract are updated
with exact fields, the caller must keep the call behind an interface and must not invent additional
required fields. All calls use internal Docker URLs from Section 2.2, the standard error envelope,
and the caller context from Section 3.5: **user-context** calls forward the verified Bearer JWT;
**system-initiated** calls authenticate with a dedicated scoped service identity (mechanism
unresolved D-16). Never trust `X-User-Id` or expose these internal endpoints through the public
gateway.

| Caller → owner | Proposed endpoint | Proposed request / response contract | Purpose and notes |
| --- | --- | --- | --- |
| Album, Comment, Sharing → `user-service` | `GET /api/v1/users/:userId` | User-context Bearer JWT; `200 { "data": { "userId": "<uuid>", "displayName": "Alice", "bio": "...", "createdAt": "<iso>", "updatedAt": "<iso>" } }`; `404 NOT_FOUND` if absent. | Public profile lookup by value ID. Do not return private preferences, credentials, or account-status mutation endpoints. Exact public field set is owned by User Service. |
| Notification → `user-service` **(system-initiated contact lookup)** | `GET /api/v1/users/:userId/notification-contact` (proposed; exact fields/path D-12/D-16) | Service credential with scope `users:notification-contact:read` (no user JWT at call time); `200 { "data": { "userId": "<uuid>", "displayName": "Alice", "locale": "en", "notificationPreferences": { "emailEnabled": true }, "contactEmail": "alice@example.com" } }`; `404 NOT_FOUND` if absent. | Realistic system-initiated example: after consuming `comment.created`/`media.processing_failed`, Notification resolves recipient contact/profile without user request context. `contactEmail` is a notification-contact destination only: if supplied via User Service it must be a **read-only projection** of Auth's account email (Auth remains authoritative; User never modifies it), or it must come from an agreed Auth-owned internal lookup; exact contact-email ownership is part of D-12/D-16 approval. Never exposes passwords/credentials. Internal-only, not routed publicly. |
| Media, Comment, Sharing, Notification → `album-service` | `GET /api/v1/albums/:albumId` | User-context Bearer JWT, or service identity for system-initiated callers (Section 3.5); `200 { "data": { "albumId": "<uuid>", "ownerId": "<uuid>", "title": "Summer Trip", "description": "...", "createdAt": "<iso>", "updatedAt": "<iso>" } }`; `403 FORBIDDEN`/`404 NOT_FOUND` per Album Service authorization policy. | Resource existence/ownership/access lookup. Album Service is the exclusive authority for album metadata, membership, and ordering. Media must call this before accepting an upload that claims optional historical origin-album context; Comment/Sharing validate album targets. Exact membership/access representation is finalized by Album Service/D-07/D-13. |
| Album, Comment, Sharing, Notification → `media-service` | `GET /api/v1/media-items/:mediaId` | User-context Bearer JWT, or service identity for system-initiated callers (Section 3.5); `200 { "data": { "mediaId": "<uuid>", "ownerId": "<uuid>", "originAlbumId": "<uuid or null>", "mimeType": "image/jpeg", "sizeBytes": 2456789, "width": 4000, "height": 3000, "status": "READY", "variants": [ ... ], "createdAt": "<iso>", "updatedAt": "<iso>" } }`; `403`/`404` per authorization. | Safe metadata/status lookup without binary content. `originAlbumId` is historical upload context only (non-authoritative; not album membership) and must never be used for album authorization/membership decisions. Album validates media existence via Media REST before adding membership; Comment/Sharing validate media targets. Binary content uses Media Service's separate authorized delivery endpoint (D-09). |
| Album, Media, Comment → `sharing-service` | `POST /api/v1/sharing/access-checks` (proposed; details D-07) | Optional Bearer JWT for user-context plus body `{ "resourceType": "ALBUM", "resourceId": "<uuid>", "shareToken": "<optional opaque token>" }`; proposed `200 { "data": { "allowed": true, "permission": "VIEW" } }` or `{ "data": { "allowed": false, "permission": null } }`. System-initiated calls use service identity. | Central permission validation for shared/public/private resources. Never leak raw share tokens or allow callers to bypass owner authorization. Permission enum semantics are defined below; exact endpoint, caching, inheritance, and anonymous handling remain unresolved under D-07/D-13. |
| Album → `media-service`; Album owns membership write | Album validates via `GET /api/v1/media-items/:mediaId`, then Album exposes `POST /api/v1/albums/:albumId/media` / `DELETE /api/v1/albums/:albumId/media/:mediaId` plus an agreed Album-owned ordering write action | Album stores authoritative `mediaId` by value + ordering in `album_db` and writes `album.media_added`/`album.media_removed`/`album.media_reordered` outbox events atomically; it never writes `media_db`. Proposed membership write response `{ "data": { "albumId": "<uuid>", "mediaId": "<uuid>", "position": 0, "addedAt": "<iso>" } }`. | **Album Service exclusively owns album membership and ordering.** Media stores at most nullable historical `originAlbumId` context from upload and never treats it as membership. Both sides tolerate eventual consistency and document cleanup behavior on media/album deletion; Album consumes `media.deleted` to clean its own membership references. |
| Notification → `user-service`; Reporting → all consumers | Contact/profile lookup via Notification contact endpoint; reporting reads events only | Notification resolves recipient contact/profile only after event-driven recipient ID is known, using system-initiated service auth; Reporting projects event data and never calls producer DBs. | Notification must not embed sensitive profile data in email logs; Reporting does not own authorization decisions. Default reporting is user-owned scope; system-wide admin reports require unresolved admin auth (D-13/D-14). |

**Proposed sharing permission semantics (unresolved; requires approval under D-07/D-13):**

| Permission | Proposed meaning | Explicitly not implied |
| --- | --- | --- |
| `VIEW` | Read allowed album/media metadata and authorized content/comments for the shared resource. | No create/edit/delete, no membership/order changes, no share management, no admin. |
| `COMMENT` | `VIEW` plus create/edit/delete the grantee's own comments where the target permits comments. | No resource metadata/content edits, no membership changes, no share management, no admin. |
| `EDIT` | `VIEW` + `COMMENT` plus edit/contribute resource content/metadata only where the owning service explicitly permits it (for example editing an album's descriptive fields or uploading/adding media to an album). | Not an administrative or destructive blanket: no owner transfer, no resource deletion, no share/grant management, no member administration, no bypass of owner/sharing checks. Owner/admin capabilities remain separate and unresolved. |

- **Inheritance vs independent management:** a share grant is scoped to the shared resource. Whether
  an album-level share is automatically inherited by current/future media in that album, or whether
  media requires an independent grant, is **unresolved**; album and media direct grants must not
  silently escalate permissions. Define precedence/least-privilege and revocation behavior before
  implementing Sharing/Album/Media authorization. Do not assume `EDIT` grants delete/admin or that
  album sharing automatically makes a user an album owner.
- High-impact permission/admin decisions remain open in D-07, D-13, and D-14 until approved.

### 10.3 Integration order and independent work

1. **Agree high-impact decisions first:** D-01 (gateway shape), D-03 (trusted request ID), D-04
   (success envelope for new services), D-05 (correlation ID), D-06 (retry/backoff/DLQ), D-07
   (sharing access check/permission semantics), D-08 (MinIO credentials), D-09/D-10 (media limits/
   variants and RabbitMQ-primary worker callback design), D-11 (outbox rollout), D-12 (Notification
   ownership split/triggers), D-13 (roles/sharing inheritance/account-status boundaries), D-14
   (own-scope vs admin reporting), D-15 (token storage/cookies), D-16 (service-to-service identity/
   callbacks), and D-22 (asymmetric JWT/key rotation). Until decided, implement local domain logic
   and stubs behind interfaces; do not build speculative security mechanisms. Security-sensitive
   mechanisms (D-10, D-16, D-22) require joint approval and review.
2. **Auth reliability (A1, Mahlet):** add durable outbox/retry while preserving the verified auth
   API, response format, event envelope, and Auth ownership of account status and verification/
   password-reset emails. Meaza's consumers can start against the documented auth event contracts by
   deduplicating by `eventId` and tolerating missing events until A1 is live.
3. **User and foundation APIs:** implement User Service profile/preference update/read and
   notification-contact lookup contract; consume auth events idempotently; if account status is
   projected, keep it read-only (never modify Auth-owned status). Expose the proposed user lookup
   contract early so Notification/Album can integrate later.
4. **Album + Media + Worker:** implement Album exclusive membership/ordering with atomic
   `album_db` + outbox writes; Media upload into private MinIO with atomic metadata+outbox for
   `media.processing_requested` and an outbox dispatcher; Worker consumes RabbitMQ, runs Sharp,
   stores variants in MinIO, and reports via authenticated internal callback; Media updates status/
   variants + outbox and publishes completion/failure events. Worker has no PostgreSQL DB and no
   dual BullMQ queue by default. This is the first critical cross-workstream path; agree
   callback/service-identity and variant/upload details before UI work.
5. **Comment + Sharing:** Comment validates target via Album/Media REST; Sharing validates resources
   and exposes the agreed access-check/public-share path. Agree `VIEW`/`COMMENT`/`EDIT` semantics and
   inheritance vs independent media sharing before integrating checks into Album/Media read
   authorization; test private/public/expired/revoked shares and non-admin `EDIT`.
6. **Notification + Reporting:** register durable consumer queues/bindings from Section 5.2, consume
   real events idempotently, deliver domain Mailpit emails without duplicating Auth verification/
   password-reset emails, resolve contact via service-authenticated lookup, and build read-only
   reporting projections. Implement user-owned reporting scope first; system-wide admin reporting
   waits for admin-access decision (D-13/D-14); default scope is user-owned reports.
7. **Gateway activation:** Meaza configures Nginx/API Gateway routes only for operational services;
   verify auth routing/CORS/JWT validation/public-key delivery or approved transition/trusted
   request ID/identity-header stripping/error mapping/size limits/timeouts/health checks against live
   services. Never route to placeholder services or internal-only callbacks.
8. **End-to-end verification:** run full workflow checks (register/verify/login, profile update,
   account-status non-modification, album create/membership/order, media upload/outbox processing
   variant, comment, share public/private/expired with permission semantics, Mailpit domain
   notification without Auth-email duplication, reporting update) plus failure/duplicate/
   idempotency/authorization/service-auth/callback/DLQ tests before marking progress complete.

### 10.4 Contract change and documentation rules

- **Source of truth:** this document records shared cross-service contracts; each owning service's
  README is the detailed API/schema/security source for that service. Update both in the same
  coordinated change when a contract is finalized (see D-18).
- **Versioning:** additive optional fields are allowed within `v1`/event version `1`; breaking
  changes require a new API version or event version/name and a coordinated rollout. Consumers
  must validate supported `eventType`/`version` pairs.
- **Events:** add an event to Section 5.3 before emitting it; agree producer/consumer ownership and
  durable binding; include contract tests for envelope shape, payload, idempotency, retry, and
  redelivery. Preserve verified auth event names and payloads.
- **Shared files:** both developers coordinate edits to `docker-compose.yml`, `.env.example`, Nginx
  config, root README, `PROGRESS.md`, and docs; never independently rewrite infrastructure. Use
  feature branches from latest `develop`, run tests/lint/typecheck/build, review diffs, and do not
  commit/push/merge outside the agreed workflow.
- **Security-sensitive changes:** asymmetric JWT signing/key rotation (D-22), service-to-service
  identity/callback credentials (D-16), internal callback/workflow (D-10), and any change that
  alters Auth's verified token/signing or email ownership require explicit joint approval, threat
  review, and contract tests. Do not distribute DB credentials or signing private keys as a
  shortcut; do not silently alter verified Auth responses/events.
- **Documentation drift:** `docs/DOCKER_INFRASTRUCTURE.md` predates auth-service Compose
  integration (it states microservices are not part of Compose and refers to auth email in the
  future). Root `README.md` and `PROGRESS.md` are current. Reconcile stale docs in a coordinated
  documentation update (D-20), not silently.

---

## 11. Unresolved Decisions (Section K)

The following decisions are **not implemented** and require agreement before the affected
integration is considered frozen. Unless explicitly stated, proposed defaults are starting
recommendations, not accepted contracts.

| ID | Decision needed | Verified current state / constraint | Proposed default or recommendation | Owner / needed from | Blocks |
| --- | --- | --- | --- | --- | --- |
| **D-01** | API Gateway runtime shape: Nginx-only reverse proxy, standalone Node `api-gateway` service, or hybrid. | Nginx serves `/healthz` only and returns `503` otherwise; `api-gateway:4000` and other upstreams are commented placeholders; `services/api-gateway/` is a placeholder. | Use Nginx edge → Node `api-gateway:4000` if centralized trusted request-ID assignment, JWT/CORS/error normalization and identity-header stripping are required; otherwise document Nginx-only routing with equivalent safeguards. Port `4000` is proposed only. | Meaza + Mahlet (shared infra) | Gateway routing, CORS, JWT enforcement, trusted request-ID propagation, health checks. |
| **D-02** | Public route/auth path exposure through the edge and which auth endpoints require gateway vs auth-service authentication. | Auth is reachable directly at `http://127.0.0.1:4001`; base path `/api/v1/auth`; Nginx has no API routes. | Expose `/api/v1/auth/*` for public register/login/refresh/verify/resend/forgot/reset flows and protected logout/logout-all/me; activate only after gateway/routes are configured. Never expose internal-only endpoints/callbacks; strip client-supplied `X-User-Id`/internal identity headers at the public edge. Keep direct auth host port for local debugging. | Meaza + Mahlet | Frontend login flow, gateway auth config, E2E tests, public-impersonation prevention. |
| **D-03** | Trusted request-ID propagation: how does the gateway establish it, should auth honor trusted inbound IDs, and how are IDs validated on REST/events? | Auth generates a new UUID every request and ignores inbound `X-Request-Id`; errors echo its generated ID. No gateway exists. | The public gateway/edge **establishes a fresh trusted request ID** per external request; do not blindly trust client-supplied `X-Request-Id` (optionally retain validated client values only as untrusted hints). Services honor validated IDs only from trusted gateway/authenticated services, generate if absent/untrusted, propagate on internal REST calls and optional event `correlationId`, and echo/store them. Update auth with tests as coordinated A1/auth change. | Mahlet + Meaza | End-to-end traceability, error correlation, logs, gateway/event contract. |
| **D-04** | Success response envelope for new services and whether auth should align. | Auth returns verified service-specific top-level shapes (`{ user }`, token fields, `{ message }`, `204`) with no generic `{ data }`; development standards require `{ data, meta }` for lists and the error envelope but do not fix auth single-resource shape. | Keep auth response bodies and verified token response format unchanged; use `{ data }` / `{ data, meta }` for new services per Section 4.2, documenting the auth exception in the frontend API client. Revisit only with a coordinated auth API compatibility plan. | Mahlet + Meaza (+ frontend) | API clients, gateway response handling, service REST implementations, tests. |
| **D-05** | Add optional `correlationId` to event envelopes/AMQP properties? | Auth events contain `eventId`, `eventType`, `occurredAt`, `service`, `version`, `data`; no `correlationId` envelope field or AMQP correlation ID. Outbox A1 not implemented. | Add optional additive `correlationId` (the trusted request ID from gateway/service when available, or generated for event-initiated work) and AMQP `correlationId` property for new/reliable events; consumers accept absence indefinitely for backward compatibility. | Mahlet + Meaza | Event schema/types, logging/correlation, A1 outbox, consumer parsing. |
| **D-06** | RabbitMQ retry delays/backoff structure, initial attempt vs retry count, max retries, retry queue TTL/DLX topology, and DLQ operations. | No durable queues or consumer retry/DLQ topology exist; auth publisher has confirm channel only and no retry. | Initial delivery attempt is separate from retries; use up to 5 retries after initial (6 total deliveries) with **exponential backoff + jitter** (draft base `1s`, factor `2`, cap `10m`), durable retry queues and final `.dlq`; permanent failures go directly to DLQ. Document prefetch/redelivery limits and DLQ monitoring per consumer. No exactly-once claim; duplicates expected/idempotent. | Meaza + Mahlet | Consumer implementation, RabbitMQ topology, failure/DLQ tests, alerting. |
| **D-07** | Sharing access-check contract and permission semantics: endpoint fields, `VIEW`/`COMMENT`/`EDIT` boundaries, anonymous share-link resolution, inheritance vs independent management, caching/audit, and how Album/Media/Comment call it. | Sharing Service not implemented; Album/Media/Comment access rules not implemented; no permission enum implemented. | Central Sharing Service `POST /api/v1/sharing/access-checks` (or agreed equivalent) returning allowed/permission. Proposed semantics in Section 10.2: `VIEW` read only; `COMMENT` adds own comments; `EDIT` adds explicitly permitted content/metadata edits but is **not admin/destructive blanket** (no delete/owner transfer/share management). Album/media share inheritance vs independent grants is unresolved; require least-privilege precedence/revocation, public token rate limiting/audit, fail closed on Sharing outage. | Mahlet + Meaza (security/product approval for inheritance) | Shared album/media access, public links, Comment/Album/Media authorization, D-13 permissions. |
| **D-08** | MinIO credential provisioning and least-privilege policies. | Only MinIO root credentials exist in `.env`; bucket is private; no service-specific users/policies or prefix restrictions. | Provision dedicated MinIO users/policies for Media Service and Worker scoped to required `photo-gallery` prefixes (Media original/derivative coordination; Worker read originals/write derivatives); keep root credentials for init/admin only. Coordinate init/config/env update and document rotation; worker receives no DB/JWT signing credentials. | Meaza + Mahlet (shared infra/security) | Media/Worker MinIO integration, security sign-off, Docker Compose/env updates. |
| **D-09** | Upload limits, allowed formats, metadata handling, and media delivery mechanism. | No Media Service/upload API exists; bucket is private; README mentions original/derivative storage only. | Start with configurable max size (suggest 20 MB), pixel/dimension limits, JPEG/PNG/WebP allowlist, content-byte validation; proxy authorized content delivery by default; strip GPS/location from derivatives; define original-metadata policy. Presigned links only if needed, short-lived, never public. | Meaza + Mahlet (Sharing/security) | Upload validation, Worker input assumptions, UI upload UX, download/sharing design. |
| **D-10** | Image-processing transport/reliability architecture: RabbitMQ-primary vs BullMQ dual queues, Worker callback mechanism/auth, handoff ack semantics, idempotent job IDs, retry/DLQ/failure ownership, variants/dimensions/formats/quality, timeouts. | Media/Worker not implemented; README says Media requests processing and Worker uses Sharp; PROGRESS mentions Redis/BullMQ but no queues; no callback, service identity, or result contract exists. | **Recommended v1:** RabbitMQ `q.image-processing-worker.media-events` is the single primary work queue; no BullMQ queue required (avoid unneeded dual queues/ambiguous retries). Media atomically writes metadata + `media.processing_requested` outbox in `media_db`; dispatcher publishes; Worker uses Sharp, writes variants to MinIO, reports idempotently via authenticated internal callback (`processingRequestId` = request `eventId`); Media updates status/variants + outbox and publishes completion/failure events. Worker never accesses `media_db`/any PostgreSQL DB. Ack only after safe callback acceptance, terminal failure reporting, or durable retry/DLQ placement; transient retries use RabbitMQ exponential backoff/DLQ; Media owns authoritative failure reconciliation. If BullMQ is later approved, ack RabbitMQ only after BullMQ job durably established with idempotent job ID and explicit single-owner retry/failure semantics. Initial variants `thumbnail` (~320px longest edge, WebP) and `display` (~1600px longest edge, WebP); final values configurable/documented. Callback/service-credential details need security approval (D-16). | Meaza + Mahlet (security review) | Media/Worker event/callback payloads, Sharp pipeline, MinIO key naming, status UI, reliability/DLQ tests. |
| **D-11** | Rollout scope for transactional outbox/reliable publication across producers. | Auth publishes best-effort after commit; no outbox/retry/DLQ; A1 planned for auth. Other producers not started. | Implement auth outbox first (A1); require transactional outbox + dispatcher/relay with confirms/retries for Album (`album_db` + membership/order events), Media (`media_db` metadata/status + processing request/result outbox), and all new event-producing services before integration completeness. Consumers remain idempotent and reconcile missing events via REST; no exactly-once publish guarantee. | Mahlet + Meaza | Event reliability guarantee, A1 effort, schema/migrations, integration acceptance criteria. |
| **D-12** | Notification ownership split, triggers, recipient/contact resolution, templates, self-notification exclusions, REST/read-state scope. | Notification Service not implemented; Auth directly sends verification/password-reset emails via Mailpit; no templates/notification API; Mailpit infrastructure exists. | **Ownership split:** Auth exclusively sends verification/reset/token-bearing account emails; Notification must never duplicate them. Notification handles domain triggers only: comment on user's album/media (exclude self), share created/revoked to recipient (exclude self), media processing failure to owner, optionally non-duplicating welcome/account notices only if explicitly approved. Resolve contacts via system-initiated authenticated Notification → User contact lookup (Section 10.2) or trusted event fields; never read `auth_db`/`user_db`. Store history/status in `notification_db`; own-notification REST/read state optional/proposed `/api/v1/notifications`. | Meaza + Mahlet (privacy/security approval) | Consumer bindings, email content, Notification API/frontend UI, contact lookup, reporting metrics. |
| **D-13** | Account status ownership, roles/admin model, and sharing permission/visibility/inheritance model. | Auth has sole verified `accountStatus` values `ACTIVE`, `SUSPENDED`, `DISABLED`, no status-change endpoint; reserved `auth.user.account_status_changed` never emitted. User Service not implemented. No roles/admin model; sharing permissions not implemented. Proposed `user.account.updated` covers only User-owned prefs, not status. | Auth exclusively owns identity/account status; User may hold only read-only projection and never modifies/emits status; `auth.user.account_status_changed` remains Auth-only Reserved. Adopt proposed `VIEW`/`COMMENT`/`EDIT` sharing semantics (EDIT not admin/destructive blanket) and decide inheritance vs independent media grants; keep admin/system roles out of v1 unless explicitly required, define admin access separately if needed; define album visibility/public-share rules before coding. | Mahlet + Meaza (+ security/product approval) | Sharing access checks/inheritance, reporting/admin access, User/Notification account handling, UI permissions. |
| **D-14** | Reporting metrics, API endpoints, **user-owned vs system-wide admin report access**, filters/pagination, freshness/reconciliation. | Reporting Service not implemented; no report endpoints/metric definitions; no admin/role model; reporting consumes events into read-only projections. | Define v1 metrics (account/album/media/comment/share/notification activity and storage usage from media metadata). Default to **user-owned reports scoped to the authenticated user's own resources**; system-wide/admin reports require an explicit admin authorization design tied to D-13 and are **unresolved**, not assumed. Document date filters, pagination, and projection lag/eventual consistency. | Meaza + Mahlet (admin/security approval) | Reporting schema/API, consumer bindings, authorization, reporting UI. |
| **D-15** | Frontend session/token handling and shared CORS policy, including refresh-token storage implications. | Frontend does not exist; verified Auth returns access + opaque refresh tokens in JSON (`Bearer`); CORS defaults `http://localhost:3000` allowing only `GET`/`POST`; no refresh-cookie mode implemented. | Keep verified Auth JSON response format and Bearer access contract for v1 unless explicitly migrated. Do **not** casually recommend long-lived refresh tokens in `localStorage`/`sessionStorage` (XSS risk); choose memory/access handling and a secure refresh-storage strategy with frontend/security review. Any HttpOnly cookie-based refresh requires an explicit Auth architecture change (CORS credentials, CSRF protection, cookie attributes/response handling) and approval; gateway CORS allowlist must cover methods used by operational endpoints. | Mahlet + Meaza (+ frontend owner/security) | Frontend auth integration, CORS testing, gateway config, security review. |
| **D-16** | Service-to-service authentication/trust boundary for internal REST calls and callbacks. | Only user access JWTs exist; services share private Docker network; no service identities, mTLS, API keys, or gateway-signed headers; current HS256 shared secret is a verification limitation. | Distinguish **user-context** calls (forward verified user JWT; derive identity only from claims) from **system-initiated** calls (dedicated per-service identity/credential, e.g. mTLS client cert or short-lived scoped service token, least privilege, rotation, audited). Restrict internal/callback endpoints to internal network and exclude from public gateway; authenticate Worker callbacks and Notification contact lookups. **Never trust `X-User-Id`/client identity headers; prevent public impersonation.** Never distribute DB credentials or JWT private signing keys. Approved credential mechanism, scopes, rotation, and threat model remain unresolved and require joint security review/approval. | Mahlet + Meaza (security review/approval) | Access-check endpoints, Notification contact lookup, Worker callback, internal call authorization, security sign-off. |
| **D-17** | RabbitMQ per-service users/permissions/vhosts and topology provisioning. | One RabbitMQ admin user `photo_gallery`; no guest; no durable queues/bindings; exchanges created at runtime by publishers; no RabbitMQ definitions file beyond config. | Provision least-privilege RabbitMQ users/permissions per service for agreed exchanges/queues (including `q.image-processing-worker.media-events`, retry/DLQ queues; no media-service result queue in callback design), keep admin for management only, and version queue/binding/DLX topology with tests before declaring integration complete. | Meaza + Mahlet (shared infra) | Broker security, durable queues/consumers, deployment reproducibility, DLQ operations. |
| **D-18** | Contract source of truth and whether to create a shared TypeScript/JSON Schema package. | This document is documentation only; module/package layout has no shared contract package; services each use TS/Prisma/Zod; Appendix 1 types are documentation only. | Treat this document + owning-service READMEs as source in v1; duplicate minimal types per service with contract tests; if drift becomes costly, propose a shared contract package in a separate agreed task. Do not create/modify shared packages as part of documentation-only work. | Mahlet + Meaza | Type consistency, test strategy, future package planning. |
| **D-19** | Oversized request body response mismatch in auth. | Auth README documents oversized bodies as `400 VALIDATION_ERROR`, but current error handler explicitly maps malformed JSON (`entity.parse.failed`), not necessarily oversized-body errors; new-service proposal uses `413 PAYLOAD_TOO_LARGE`. | Verify actual Express body-parser behavior with a test; proposed shared target is `413 PAYLOAD_TOO_LARGE` standard envelope for oversize, but if auth must keep `400`, document the compatibility exception and align README/tests. Coordinate any auth change without altering verified responses silently. | Mahlet | Auth API docs/tests, gateway limits, frontend error handling, standard API consistency. |
| **D-20** | Reconcile stale shared documentation and keep service docs/progress in sync. | `docs/DOCKER_INFRASTRUCTURE.md` pre-dates auth compose integration and says microservices are not in Compose / auth email is future; root README/PROGRESS are current; this contract is a documentation-only baseline. | Update DOCKER_INFRASTRUCTURE.md, README, PROGRESS, and this contract in coordinated documentation PRs when implementation/decisions land; reflect corrected ownership/security decisions; never silently rewrite docs in a service-only change. | Mahlet + Meaza | Onboarding accuracy, final documentation completeness, final delivery review. |
| **D-21** | Retention/soft-delete policy and cleanup of orphan objects, variants, audit logs, notifications, and reporting projections, including stalled/DLQ processing reconciliation. | No retention jobs or cleanup workers exist; only automatic test cleanup/volumes; auth cascade integrity verified within `auth_db`; MinIO bucket private but no lifecycle policy; Worker has no DB. | Agree soft vs hard delete per resource, media object/variant cleanup timing, reconciliation for Worker jobs stuck due to DLQ/outage (Media marks failed via approved idempotent mechanism), share token/audit retention, notification history retention, and reporting aggregate retention; implement idempotent cleanup jobs in owning services and document privacy expectations. | Mahlet + Meaza | Media/Sharing/Comment/Notification/Reporting deletion flows, storage growth, audit/privacy requirements, E2E deletion tests. |
| **D-22** | JWT signing algorithm/key architecture migration from verified HS256 shared secret to asymmetric signing with private key only in Auth, public verification keys elsewhere, `kid` rotation. | Verified Auth uses HS256 with `JWT_SECRET` shared to verifiers; any verifier can forge tokens. No JWKS/asymmetric keys/`kid` rotation implemented. Auth implementation must not be changed by this documentation task. | Target architecture: Auth exclusively holds private signing key; verifiers/gateway receive only public keys/JWKS, select by `kid`, pin allowed algorithms/issuer/audience, reject `none`/unknown `kid`; rotate keys with overlap at least max access-token lifetime; claims remain compatible; define a coordinated migration/dual-verify window and tests. Exact key algorithm/storage/distribution/rotation runbook requires joint security approval. | Mahlet + Meaza (security approval) | Gateway/service JWT verification, key distribution/rotation, security sign-off, future auth implementation change. |

---

## Appendix 1. TypeScript Contract Interfaces (Documentation Only)

These interfaces document the proposed shared types and are **not** an implemented package or
source file. Existing auth service success bodies deliberately keep their verified shapes in
Section 4.1; the generic `ApiSuccess<T>` wrapper applies to proposed new-service endpoints. Event
types include verified auth payloads and proposed future payloads. `AccountStatus` is owned by
`auth-service`; `UserAccountUpdatedPayload` covers only User-owned preferences, not account status.
`SharePermission` values have proposed semantics in Section 10.2 (unresolved D-07/D-13).
`MediaUploadedPayload.originAlbumId` is historical upload context only, not album membership.
Event consumers must treat `eventId` as an idempotency key under at-least-once delivery; optional
`correlationId` carries the trusted request ID when available and remains absent in current auth
events. JWT types document the verified HS256 claim shape plus the proposed asymmetric
verification target (D-22). Do not create or edit shared packages for this task.

```ts
/** Standard success payload for proposed new-service single-resource endpoints. */
export interface ApiSuccess<T> {
  data: T;
}

/** Standard error body for all services (matches verified auth error envelope). */
export interface ApiErrorBody {
  error: {
    code: string; // SCREAMING_SNAKE_CASE; auth and new-service codes documented per owner
    message: string;
    details?: ValidationErrorDetail[];
    requestId: string | null;
  };
}

export interface ValidationErrorDetail {
  field: string;
  message: string;
}

/** Standard pagination metadata for proposed collection responses. */
export interface PaginationMeta {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface PaginatedResponse<T> {
  data: T[];
  meta: PaginationMeta;
}

/** Verified access-token claims (current auth-service signs HS256 tokens). */
export interface AccessTokenClaims {
  sub: string; // user UUID
  sid: string; // session UUID
  email: string;
  typ: "access";
  iss: string; // default photo-gallery-auth
  aud: string; // default photo-gallery-api
  iat: number;
  exp: number;
  jti: string; // generated random UUID (verified in code)
}

/** Current HS256 access-token header shape (algorithm is pinned during verification). */
export interface AccessTokenHeader {
  alg: "HS256";
  typ?: "JWT";
}

/**
 * Proposed asymmetric JWT header (not implemented; D-22). The verifier selects the public
 * verification key by `kid`; only Auth holds the private signing key.
 */
export interface ProposedAsymmetricAccessTokenHeader {
  alg: "RS256" | "ES256";
  typ: "JWT";
  kid: string;
}

/**
 * Proposed verifier configuration containing public verification material only.
 * Never include a private signing key or distribute the legacy HS256 shared secret as a target design.
 */
export interface AccessTokenVerifierConfig {
  issuer: string;
  audience: string;
  allowedAlgorithms: Array<"RS256" | "ES256">;
  publicKeysByKid: Record<string, string>; // PEM/JWK public keys by key id
}

/** Auth context derived only from a verified access token. */
export interface AuthContext {
  userId: string; // claims.sub
  sessionId: string; // claims.sid
  email: string; // claims.email
  tokenType: "access";
}

/** Account status is owned exclusively by auth-service; other services keep read-only projections only. */
export type AccountStatus = "ACTIVE" | "SUSPENDED" | "DISABLED";

/** Proposed shared envelope; correlationId is additive and absent in current auth events. */
export interface DomainEvent<TType extends string, TData> {
  eventId: string; // stable UUID for publish retries and consumer idempotency/deduplication
  eventType: TType;
  occurredAt: string; // ISO-8601 UTC with milliseconds and Z
  service: string;
  version: number; // positive integer; currently 1; breaking changes require new version/name
  correlationId?: string; // proposed; trusted request ID when available; absent in verified auth events
  data: TData;
}

// ---------------------------------------------------------------------------
// Verified auth event payloads (auth.events)
// ---------------------------------------------------------------------------
export interface AuthUserRegisteredPayload {
  userId: string;
  email: string;
  registeredAt: string;
}

export interface AuthUserEmailVerifiedPayload {
  userId: string;
  email: string;
  verifiedAt: string;
}

export interface AuthUserPasswordResetPayload {
  userId: string;
  email: string;
  resetAt: string;
}

/** Reserved event; not emitted by current auth-service. Only Auth may originate account-status changes. */
export interface AuthUserAccountStatusChangedPayload {
  userId: string;
  email: string;
  accountStatus: AccountStatus;
  changedAt: string;
}

// ---------------------------------------------------------------------------
// Proposed user events (user.events)
// ---------------------------------------------------------------------------
export interface UserProfileUpdatedPayload {
  userId: string;
  changedFields: string[];
  updatedAt: string;
}

/** User-owned account preferences/settings only; never Auth-owned accountStatus. */
export interface UserAccountUpdatedPayload {
  userId: string;
  changedFields: string[];
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Proposed album events (album.events)
// ---------------------------------------------------------------------------
export interface AlbumCreatedPayload {
  albumId: string;
  ownerId: string;
  title: string;
  createdAt: string;
}

export interface AlbumUpdatedPayload {
  albumId: string;
  ownerId: string;
  changedFields: string[];
  updatedAt: string;
}

export interface AlbumDeletedPayload {
  albumId: string;
  ownerId: string;
  deletedAt: string;
}

export interface AlbumMediaAddedPayload {
  albumId: string;
  mediaId: string;
  ownerId: string;
  position: number; // authoritative ordering position owned by album-service
  addedAt: string;
}

export interface AlbumMediaRemovedPayload {
  albumId: string;
  mediaId: string;
  ownerId: string;
  removedAt: string;
}

export interface AlbumMediaReorderedPayload {
  albumId: string;
  ownerId: string;
  orderedMediaIds: string[]; // authoritative order owned by album-service
  reorderedAt: string;
}

// ---------------------------------------------------------------------------
// Proposed media events (media.events)
// ---------------------------------------------------------------------------
export type MediaVariantName = "thumbnail" | "display"; // proposed, D-10

export interface MediaUploadedPayload {
  mediaId: string;
  ownerId: string;
  /** Nullable historical upload context only; NOT authoritative album membership (Album Service owns membership/order). */
  originAlbumId: string | null;
  mimeType: string;
  sizeBytes: number;
  uploadedAt: string;
}

export interface MediaDeletedPayload {
  mediaId: string;
  ownerId: string;
  deletedAt: string;
}

export interface MediaProcessingRequestedPayload {
  mediaId: string;
  ownerId: string;
  originalObjectKey: string;
  requestedVariants: MediaVariantName[];
  requestedAt: string;
  // The envelope eventId of this event is processingRequestId used by Worker callback/idempotency.
}

export interface GeneratedMediaVariant {
  variant: MediaVariantName;
  objectKey: string;
  mimeType: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface MediaProcessingCompletedPayload {
  processingRequestId: string; // eventId of the originating media.processing_requested event
  mediaId: string;
  ownerId: string;
  variants: GeneratedMediaVariant[];
  completedAt: string;
}

export interface MediaProcessingFailedPayload {
  processingRequestId: string; // eventId of the originating media.processing_requested event
  mediaId: string;
  ownerId: string;
  errorCode: string;
  retryable: boolean;
  failedAt: string;
}

/**
 * Proposed internal Worker -> Media Service callback body (authenticated system-initiated call,
 * D-10/D-16; documentation only). Worker never writes media_db.
 */
export interface MediaProcessingCompletedCallback {
  processingRequestId: string;
  mediaId: string;
  ownerId: string;
  variants: GeneratedMediaVariant[];
  completedAt: string;
}

export interface MediaProcessingFailedCallback {
  processingRequestId: string;
  mediaId: string;
  ownerId: string;
  errorCode: string;
  retryable: boolean;
  failedAt: string;
}

export type MediaProcessingCallback =
  | MediaProcessingCompletedCallback
  | MediaProcessingFailedCallback;

// ---------------------------------------------------------------------------
// Proposed comment events (comment.events)
// ---------------------------------------------------------------------------
export type CommentTargetType = "ALBUM" | "MEDIA";

export interface CommentCreatedPayload {
  commentId: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  createdAt: string;
}

export interface CommentUpdatedPayload {
  commentId: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  updatedAt: string;
}

export interface CommentDeletedPayload {
  commentId: string;
  authorId: string;
  targetType: CommentTargetType;
  targetId: string;
  deletedAt: string;
}

// ---------------------------------------------------------------------------
// Proposed sharing events (sharing.events)
// ---------------------------------------------------------------------------
export type ShareResourceType = "ALBUM" | "MEDIA";
export type SharePermission = "VIEW" | "COMMENT" | "EDIT"; // proposed semantics in Section 10.2; EDIT is not admin/destructive blanket; inheritance unresolved D-07/D-13

export interface SharingCreatedPayload {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  ownerId: string;
  recipientUserId: string | null;
  permission: SharePermission;
  expiresAt: string | null;
  isPublic: boolean;
  createdAt: string;
}

export interface SharingUpdatedPayload {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  permission: SharePermission;
  expiresAt: string | null;
  updatedAt: string;
}

export interface SharingRevokedPayload {
  shareId: string;
  resourceType: ShareResourceType;
  resourceId: string;
  revokedAt: string;
}

// ---------------------------------------------------------------------------
// Proposed notification events (notification.events)
// ---------------------------------------------------------------------------
export type NotificationChannel = "EMAIL"; // extend only by contract agreement

export interface NotificationCreatedPayload {
  notificationId: string;
  userId: string;
  channel: NotificationChannel;
  status: "PENDING";
  sourceEventId: string;
  createdAt: string;
}

export interface NotificationSentPayload {
  notificationId: string;
  userId: string;
  channel: NotificationChannel;
  sentAt: string;
}

export interface NotificationFailedPayload {
  notificationId: string;
  userId: string;
  channel: NotificationChannel;
  errorCode: string;
  attempt: number;
  retryable: boolean;
  failedAt: string;
}

// ---------------------------------------------------------------------------
// Event-type map (documentation helper; no reporting events required in v1)
// ---------------------------------------------------------------------------
export interface EventPayloadMap {
  "auth.user.registered": AuthUserRegisteredPayload;
  "auth.user.email_verified": AuthUserEmailVerifiedPayload;
  "auth.user.password_reset": AuthUserPasswordResetPayload;
  "auth.user.account_status_changed": AuthUserAccountStatusChangedPayload;
  "user.profile.updated": UserProfileUpdatedPayload;
  "user.account.updated": UserAccountUpdatedPayload;
  "album.created": AlbumCreatedPayload;
  "album.updated": AlbumUpdatedPayload;
  "album.deleted": AlbumDeletedPayload;
  "album.media_added": AlbumMediaAddedPayload;
  "album.media_removed": AlbumMediaRemovedPayload;
  "album.media_reordered": AlbumMediaReorderedPayload;
  "media.uploaded": MediaUploadedPayload;
  "media.deleted": MediaDeletedPayload;
  "media.processing_requested": MediaProcessingRequestedPayload;
  "media.processing_completed": MediaProcessingCompletedPayload;
  "media.processing_failed": MediaProcessingFailedPayload;
  "comment.created": CommentCreatedPayload;
  "comment.updated": CommentUpdatedPayload;
  "comment.deleted": CommentDeletedPayload;
  "sharing.created": SharingCreatedPayload;
  "sharing.updated": SharingUpdatedPayload;
  "sharing.revoked": SharingRevokedPayload;
  "notification.created": NotificationCreatedPayload;
  "notification.sent": NotificationSentPayload;
  "notification.failed": NotificationFailedPayload;
}

export type EventType = keyof EventPayloadMap;

/** Typed envelope, e.g. DomainEventOf<"auth.user.registered">. */
export type DomainEventOf<TType extends EventType> = DomainEvent<
  TType,
  EventPayloadMap[TType]
>;
```

---

**End of shared contract baseline.** This document is documentation only; implementation,
configuration, queue topology, service activation, and secret provisioning remain future work
tracked in `PROGRESS.md` and the service READMEs.
