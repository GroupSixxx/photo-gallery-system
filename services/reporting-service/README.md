# Reporting Service

Read-only reporting and analytics microservice consuming domain events from RabbitMQ into
idempotent projections in `reporting_db`.

- **Database:** `reporting_db` (role `reporting_service`; no cross-service foreign keys)
- **Default port:** `4008` (`REPORTING_SERVICE_HOST_PORT`)
- **Outbound event exchange:** None in v1 (read-model consumer only)
- **Scope (D-14):** User-owned reports scoped strictly to the authenticated user (`req.auth.sub`).
  System-wide admin reporting requires a future role/admin design decision (D-13/D-14).

## Consumed Queues (Durable + `.retry.1..5` + `.dlq`)

- `q.reporting-service.auth-events` (`auth.events` / `auth.user.#`)
- `q.reporting-service.album-events` (`album.events` / `album.created`, `album.deleted`)
- `q.reporting-service.media-events` (`media.events` / `media.uploaded`, `media.processing_completed`, `media.processing_failed`, `media.deleted`)
- `q.reporting-service.comment-events` (`comment.events` / `comment.created`, `comment.deleted`)
- `q.reporting-service.sharing-events` (`sharing.events` / `sharing.created`, `sharing.revoked`)
- `q.reporting-service.notification-events` (`notification.events` / `notification.sent`, `notification.failed`)

## Endpoints

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | None | Liveness probe |
| `GET` | `/health/ready` | None | Readiness probe (`database`, `rabbitmq`) |
| `GET` | `/api/v1/reports/summary` | Bearer JWT | Caller's summary metrics (counts + original/variant/total storage bytes) |
| `GET` | `/api/v1/reports/activity?from=&to=&page=&limit=` | Bearer JWT | Paginated daily UTC activity buckets |
| `GET` | `/api/v1/reports/storage` | Bearer JWT | Caller's storage breakdown by MIME type and processing status |

*Note: Projections are eventually consistent with producer services and deduplicated atomically via
`processed_events` (`event_id`).*

## Verification

```bash
npx prisma generate
npm run typecheck
npm run lint
npm run test:unit
npm run build
```
