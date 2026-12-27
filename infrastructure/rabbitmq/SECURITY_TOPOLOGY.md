# RabbitMQ Least-Privilege Topology (D-17)

Local development currently uses a single shared application account (`photo_gallery`, `guest` removed).
Before production-like security sign-off, replace the shared account with scoped users per service
using the matrix below (`configure` / `write` / `read` regexes on vhost `/`).

| Service User | Configure | Write | Read |
| --- | --- | --- | --- |
| `auth_service` | `^(auth\.events)$` | `^(auth\.events)$` | `^$` |
| `user_service` | `^q\.user-service\.` | `^q\.user-service\.` | `^(auth\.events\|q\.user-service\.)` |
| `album_service` | `^(album\.events\|q\.album-service\.)` | `^(album\.events\|q\.album-service\.)` | `^(media\.events\|q\.album-service\.)` |
| `media_service` | `^(media\.events)$` | `^(media\.events)$` | `^$` |
| `image_processing_worker` | `^q\.image-processing-worker\.` | `^q\.image-processing-worker\.` | `^(media\.events\|q\.image-processing-worker\.)` |
| `comment_service` | `^(comment\.events\|q\.comment-service\.)` | `^(comment\.events\|q\.comment-service\.)` | `^(album\.events\|media\.events\|q\.comment-service\.)` |
| `sharing_service` | `^(sharing\.events\|q\.sharing-service\.)` | `^(sharing\.events\|q\.sharing-service\.)` | `^(album\.events\|media\.events\|q\.sharing-service\.)` |
| `notification_service` | `^(notification\.events\|q\.notification-service\.)` | `^(notification\.events\|q\.notification-service\.)` | `^(album\.events\|media\.events\|comment\.events\|sharing\.events\|q\.notification-service\.)` |
| `reporting_service` | `^q\.reporting-service\.` | `^q\.reporting-service\.` | `^(auth\|album\|media\|comment\|sharing\|notification)\.events$\|^q\.reporting-service\.` |

## Shared Consumer Retry / DLQ Baseline (D-06)

- Main durable queue: `q.<consumer>.<domain>-events`
- Retry durable queues: `q.<consumer>.<domain>-events.retry.1` .. `.retry.5`
- Final DLQ: `q.<consumer>.<domain>-events.dlq`
- Manual ack (`noAck: false`), bounded `prefetch`, exponential backoff (`1s` base, factor `2`, `10m` cap), no tight `nack(requeue=true)` loops.
- Recommended tightening: replace per-message `expiration` with fixed queue-level `x-message-ttl` per retry tier to eliminate head-of-line delay blocking.

## Example Provisioning Commands (Run During Phase 6G / Hardening)

```bash
# Replace <PASSWORD> with a strong unique secret stored only in git-ignored .env
rabbitmqctl add_user media_service '<PASSWORD>'
rabbitmqctl set_permissions -p / media_service '^(media\.events)$' '^(media\.events)$' '^$'
```
