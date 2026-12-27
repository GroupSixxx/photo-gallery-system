# API Gateway

Hybrid gateway sitting behind **Nginx** (`127.0.0.1:8080` → `http://api-gateway:4000`, D-01).
Acts as the single public backend entry point for the browser/SPA.

- **Database:** None (stateless)
- **Port:** `4000` (`API_GATEWAY_HOST_PORT` for local debug only; browser hits Nginx `8080`)
- **Rule:** Only routes to **operational, healthy** services are enabled. Unimplemented routes
  return JSON `503 SERVICE_UNAVAILABLE`.

## Security Safeguards

- Generates a **fresh trusted `X-Request-Id`** per external request (D-03) and echoes it back.
- **Strips spoofed identity/internal headers** (`X-User-Id`, `X-User-Email`, `X-User-Role`,
  `X-Service-Identity`, `X-Internal-*`) before proxying upstream (D-02/D-16).
- **Blocks `/internal/*`** outright (`404 NOT_FOUND`) — Worker callbacks and contact lookups are
  strictly internal-only.
- **Body size limits:** `1 MB` default (`DEFAULT_BODY_LIMIT_BYTES`), `25 MB` on
  `/api/v1/media-items` (`UPLOAD_BODY_LIMIT_BYTES`). Oversized bodies return `413 PAYLOAD_TOO_LARGE`.
- **Timeouts & errors:** Explicit upstream timeout (`504 GATEWAY_TIMEOUT`) and unreachable upstream
  handling (`502 BAD_GATEWAY`) in the standard JSON error envelope.
- **CORS allow-list:** `CORS_ORIGINS` allowing `GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `OPTIONS`.

## Route Enablement Flags

| Env Flag | Default | Path Prefix | Target |
| --- | --- | --- | --- |
| `ENABLE_AUTH_ROUTE` | `true` | `/api/v1/auth` | `http://auth-service:4001` |
| `ENABLE_USER_ROUTE` | `false` | `/api/v1/users` | `http://user-service:4002` |
| `ENABLE_ALBUM_ROUTE` | `false` | `/api/v1/albums` | `http://album-service:4003` |
| `ENABLE_MEDIA_ROUTE` | `false` | `/api/v1/media-items` | `http://media-service:4004` |
| `ENABLE_COMMENT_ROUTE` | `false` | `/api/v1/comments` | `http://comment-service:4005` |
| `ENABLE_SHARING_ROUTE` | `false` | `/api/v1/sharing` | `http://sharing-service:4006` |
| `ENABLE_NOTIFICATION_ROUTE` | `false` | `/api/v1/notifications` | `http://notification-service:4007` |
| `ENABLE_REPORTING_ROUTE` | `false` | `/api/v1/reports` | `http://reporting-service:4008` |

## Activating Nginx → Gateway

In [infrastructure/nginx/conf.d/default.conf](../../infrastructure/nginx/conf.d/default.conf), the
`api_gateway` upstream and proxy blocks are enabled: Nginx proxies `/api/*` to
`api-gateway:4000` with body size limits, timeouts, identity/internal header stripping, and a
`/internal/` block. The `api_gateway` upstream is declared at the `http` context (outside `server`)
so Nginx starts cleanly.

## Verification

```bash
npm run typecheck
npm run lint
npm run test:unit
npm run build
```
