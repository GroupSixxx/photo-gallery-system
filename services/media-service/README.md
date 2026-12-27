# Media Service

Owns image metadata, MinIO private object storage keys, upload security validation, variant records,
idempotent processing-result callbacks, and reliable `media.events` publishing via a PostgreSQL
transactional outbox.

- **Database:** `media_db` (role `media_service`; no cross-service foreign keys)
- **Default port:** `4004` (`MEDIA_SERVICE_HOST_PORT`, bound to `127.0.0.1` only)
- **RabbitMQ exchange:** `media.events` (durable `topic` exchange)
- **MinIO bucket:** `photo-gallery` (private, path-style S3 API, least-privilege `media_service` user)

## Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | None | Liveness probe (`200 { status: "ok" }`) |
| `GET` | `/health/ready` | None | Readiness probe (`database`, `storage`, `rabbitmq`) |
| `POST` | `/api/v1/media-items` | Bearer JWT | Multipart image upload (`file`, optional `originAlbumId`). Validates magic bytes, size, and dimensions; stores original in MinIO; atomically persists metadata + `media.uploaded` + `media.processing_requested` outbox rows. |
| `GET` | `/api/v1/media-items` | Bearer JWT | Paginated list of caller's active media items (`{ data, meta }`). Query: `page`, `limit`, `status`. |
| `GET` | `/api/v1/media-items/:mediaId` | Bearer JWT | Safe metadata, processing status, and variant descriptors. Owner-only until Sharing Service is connected (fail closed). |
| `GET` | `/api/v1/media-items/:mediaId/content` | Bearer JWT | Authorized streaming from MinIO (`?variant=thumbnail|display` optional) with `X-Content-Type-Options: nosniff`. |
| `DELETE` | `/api/v1/media-items/:mediaId` | Bearer JWT | Owner-only soft-delete tombstone + `media.deleted` outbox event + idempotent MinIO deletion (`204`). |
| `POST` | `/internal/v1/media-items/:mediaId/processing-results` | Internal service token | **Internal-only** (never route via Nginx/Gateway). Authenticated Worker callback recording `COMPLETED` variants or `FAILED` safe error code idempotently by `processingRequestId`. |

## Object Key Layout

Keys are server-generated; untrusted filenames are sanitized strictly for metadata / `Content-Disposition` only.

- Original: `originals/{ownerId}/{mediaId}/original.{jpg|png|webp}`
- Variants: `variants/{ownerId}/{mediaId}/{thumbnail|display}.webp`

## Upload Constraints (D-09 / D-10 Defaults)

- Max file size: `20 MB` (`MAX_UPLOAD_BYTES`)
- Allowed formats (validated from **magic bytes**, not extension): `image/jpeg`, `image/png`, `image/webp`
- Max dimensions: `12000 x 12000`, max pixels: `64,000,000` (decompression-bomb guard)
- `originAlbumId` is stored strictly as non-authoritative historical upload context. Authoritative album membership and ordering live in `album-service`.

## Domain Events (`media.events`)

Published at-least-once via `media_outbox_events` with `FOR UPDATE SKIP LOCKED`, `lock_token` fencing, RabbitMQ publisher confirms, and bounded exponential backoff + jitter:

- `media.uploaded`
- `media.processing_requested` (`eventId` is reused as `processingRequestId`)
- `media.processing_completed`
- `media.processing_failed`
- `media.deleted`

Consumers **must** deduplicate by `eventId`.

## Verification Commands

```bash
npm run typecheck
npm run lint
npm test
npm run build
```

For integration tests against real PostgreSQL (`media_db_test`), MinIO, and RabbitMQ:

```bash
cp .env.test.example .env.test   # fill local credentials
npm run db:test:setup
DATABASE_URL="postgresql://..." npm run prisma:migrate:deploy
npm run test:integration
```

## Known Notes / Security Boundaries

- **D-16 internal callback auth:** Uses a dedicated `INTERNAL_CALLBACK_TOKEN` (≥32 chars) checked with `crypto.timingSafeEqual` for Worker processing callbacks. Anonymous public share access checks call Sharing Service's `/internal/v1/sharing/access-checks` with the shared `INTERNAL_SERVICE_TOKEN`. Both tokens must never be exposed publicly or share user JWT secrets. They can be upgraded to mTLS / short-lived scoped service JWTs with joint team approval.
- **D-22 JWT verification:** Matches the current `auth-service` HS256 baseline (`JWT_SECRET`, issuer, audience, algorithm pinned).
- **Sharing & Album lookups:** `ALBUM_SERVICE_URL` and `SHARING_SERVICE_URL` are optional until Workstream A services are deployed; Sharing access checks **fail closed** (non-owners receive `403`).
