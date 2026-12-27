# Sharing Service

Resource sharing, public share links, and permission evaluation service for the Photo Gallery System (`port 4006`).

## Responsibilities

- Exclusively owns `sharing_db` (`shares`, `share_access_audits`, `processed_target_events`, `sharing_outbox_events`) with zero cross-service database access or foreign keys.
- Creates, lists, inspects, updates, and revokes user-to-user (`recipientUserId`) and public-link (`isPublic: true`) shares on `ALBUM` and `MEDIA` resources.
- Enforces the permission hierarchy `VIEW < COMMENT < EDIT`, owner-only grant management, expiration timestamps (`403 SHARE_EXPIRED` on expired public token resolution), and instant revocation.
- Stores only SHA-256 hashes (`tokenHash`) of generated opaque public tokens; returns the plaintext `shareToken` once on creation (`POST /api/v1/sharing/shares`) and never logs or emits tokens in domain events.
- Validates target existence and caller ownership over HTTP (`GET /api/v1/albums/:albumId` / `GET /api/v1/media-items/:mediaId`) before opening database transactions.
- Evaluates effective permissions (`POST /api/v1/sharing/access-checks`) for Album, Media, and Comment services using the caller's verified JWT identity and/or `shareToken`, recording an audit trail in `share_access_audits`.
- Publishes `sharing.created`, `sharing.updated`, and `sharing.revoked` to RabbitMQ (`sharing.events`) through a transactional outbox with lease fencing, publisher confirms, bounded retries, and retention cleanup.
- Consumes `album.deleted` (`q.sharing-service.album-events`) and `media.deleted` (`q.sharing-service.media-events`) with idempotent tombstones, canonical UUID advisory locks, retry queues, and dead-letter queues.

## API Endpoints

Mounted behind the API Gateway under `/api/v1/sharing`:

- `GET /health` — liveness probe
- `GET /health/ready` — readiness probe (PostgreSQL, Redis, RabbitMQ publisher & consumers)
- `GET /api/v1/sharing/shares` — list outgoing shares owned by the authenticated caller
- `GET /api/v1/sharing/shares/incoming` — list incoming active/expired/revoked user shares addressed to the caller
- `POST /api/v1/sharing/shares` — create a user share or public share link (owner only)
- `GET /api/v1/sharing/shares/:shareId` — inspect share details (owner or user-share recipient)
- `PATCH /api/v1/sharing/shares/:shareId` — update share permission and/or `expiresAt` (owner only)
- `DELETE /api/v1/sharing/shares/:shareId` — revoke a share (owner only; idempotent)
- `POST /api/v1/sharing/public/resolve` — resolve an active non-expired public `shareToken` from JSON body
- `POST /api/v1/sharing/access-checks` — evaluate effective access (`VIEW | COMMENT | EDIT`) for a verified caller and/or `shareToken`

## Architectural Notes

- **Ownership invariant:** Resource owners retain full privileges in their owning service (`Album` / `Media`) and cannot be added as recipients to their own resources (`409 CONFLICT`). Owning services evaluate ownership locally before calling `POST /api/v1/sharing/access-checks` for non-owners.
- **Unresolved `D-16` service-to-service auth:** Caller services currently forward user-context Bearer JWTs and/or `shareToken` to `/api/v1/sharing/access-checks`. Signed service-to-service identity (`D-16`) remains a cross-service infrastructure decision tracked separately.

## Local Development & Testing

```bash
npm install
npm run prisma:validate
npm run prisma:generate
npm run typecheck
npm run lint
npm run db:test:setup
npm test
npm run build
```

Integration tests exclusively target `sharing_db_test` (enforced by `scripts/setup-test-db.mjs` and `src/config/index.ts`).
