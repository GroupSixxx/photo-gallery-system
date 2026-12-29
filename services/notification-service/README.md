# Notification Service

Consumes non-Auth domain events from RabbitMQ, delivers HTML + plain-text emails through local
**Mailpit**, records notification history/status in `notification_db`, and handles retries/DLQs
idempotently.

- **Database:** `notification_db` (role `notification_service`; no cross-service foreign keys)
- **Default port:** `4007` (`NOTIFICATION_SERVICE_HOST_PORT`)
- **SMTP:** Mailpit (`mailpit:1025` inside Compose; `127.0.0.1:1025` host dev)

## Email Ownership Boundary (D-12)

`auth-service` **exclusively** sends verification and password-reset emails. This service
explicitly ignores `auth.*` events and only consumes:

- `media.events` → `media.processing_failed` (owner notice)
- `sharing.events` → `sharing.created`, `sharing.revoked` (recipient notice; skips self/public-only)
- `comment.events` → `comment.created` (target owner notice; skips self-comment)

Durable queues follow `q.notification-service.<domain>-events` with `.retry.1..5` (exponential
backoff + jitter) and `.dlq`.

## REST API

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/health` | None | Liveness probe |
| `GET` | `/health/ready` | None | Readiness probe (`database`, `rabbitmq`) |
| `GET` | `/api/v1/notifications` | Bearer JWT | Caller's paginated notifications (`?page&limit&unreadOnly`) |
| `PATCH` | `/api/v1/notifications/:notificationId/read` | Bearer JWT | Mark caller's own notification read |

## Contact Resolution (D-16)

Uses system-initiated `GET {USER_SERVICE_URL}/api/v1/users/{userId}/notification-contact` with
`INTERNAL_SERVICE_TOKEN`. Respects `notificationPreferences.emailEnabled === false` (marks row
`SKIPPED`).

## Verification

```bash
npx prisma generate
npm run typecheck
npm run lint
npm run test:unit
npm run build
```
