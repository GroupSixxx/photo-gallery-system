# Image Processing Worker

Background worker consuming `media.processing_requested` domain events from RabbitMQ, optimizing
images with **Sharp** into metadata-stripped WebP variants, storing derivatives in private MinIO,
and reporting outcomes back to `media-service` through its authenticated internal callback API.

- **Database:** None (never accesses PostgreSQL)
- **Public HTTP API:** None
- **Queue transport (D-10):** RabbitMQ-primary (`q.image-processing-worker.media-events` bound to
  `media.events` with routing key `media.processing_requested`). No redundant BullMQ queue in v1.
- **MinIO access (D-08):** Least-privilege `image_worker` policy (`s3:GetObject` on `originals/*`,
  `s3:PutObject` on `variants/*`).

## Variants Generated (D-09 / D-10 Defaults)

| Variant | Max Edge | Format | Quality | Notes |
| --- | --- | --- | --- | --- |
| `thumbnail` | `320px` | `image/webp` | `80` | Auto-oriented from EXIF, no enlargement, EXIF/GPS stripped |
| `display` | `1600px` | `image/webp` | `82` | Auto-oriented from EXIF, no enlargement, EXIF/GPS stripped |

Output keys are deterministic so duplicate message deliveries overwrite safely:
`variants/{ownerId}/{mediaId}/{variant}.webp`.

## Retry & DLQ Topology (D-06)

- Main queue: `q.image-processing-worker.media-events` (durable, manual ack, bounded `prefetch=2`)
- Retry queues: `q.image-processing-worker.media-events.retry.1` .. `.retry.5` (durable, per-message
  exponential backoff + jitter TTL, dead-letter back to main queue)
- Dead-letter queue: `q.image-processing-worker.media-events.dlq`

**Error handling:**
- **Permanent** (`IMAGE_CORRUPT`, `UNSUPPORTED_FORMAT`, `IMAGE_TOO_LARGE`, `ORIGINAL_NOT_FOUND`):
  reports `FAILED` callback with safe code and acks (no retry loop).
- **Malformed events / path-traversal keys:** routed straight to `.dlq` (no retry loop).
- **Transient** (`STORAGE_UNAVAILABLE`, `CALLBACK_UNAVAILABLE`): routed to retry queue with
  incremented `x-retry-count`; after `WORKER_MAX_RETRIES`, emits best-effort `FAILED` callback and
  routes to `.dlq`.

## Callback Contract (D-16)

Calls `POST {MEDIA_SERVICE_URL}/internal/v1/media-items/{mediaId}/processing-results` with
`Authorization: Bearer {INTERNAL_CALLBACK_TOKEN}` and `processingRequestId = event.eventId`.

## Verification Commands

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run build
```
