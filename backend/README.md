# P11 Photo Gallery System — Backend API

Express + TypeScript REST API connected to Supabase PostgreSQL and Supabase Auth.

---

## Authentication Architecture

Authentication is handled by **Supabase Auth** on the client and verified on every protected backend request:

1. Clients sign in through Supabase Auth and send `Authorization: Bearer <access_token>`.
2. The `authenticate` middleware (`src/middleware/auth.middleware.ts`) extracts the Bearer token without logging headers or token values.
3. `verifyAccessToken()` (`src/services/auth.service.ts`) calls `supabaseAdmin.auth.getUser(token)` against Supabase Auth rather than merely decoding the JWT locally, ensuring signature, expiration, and revocation are enforced.
4. Once verified, the backend queries `public.profiles` via `createSupabaseUserClient(token)` (respecting RLS) to resolve the caller's trusted database `role` (`"user"` or `"admin"`), attaching `req.user` (`{ id, email, role }`) and `req.accessToken` to the Express `Request`.
5. Registration, login, logout, and password recovery remain on the frontend Supabase Auth client; no custom password/session system is duplicated in the backend.

---

## Middleware Usage

### Authentication (`authenticate`)
Protects any route requiring a verified Supabase user:
```ts
import { authenticate } from "../middleware/auth.middleware.js";

router.get("/me", authenticate, getCurrentUser);
```
- Missing or malformed `Authorization` header → `401 Unauthorized`
- Invalid or expired Supabase token → `401 Unauthorized`
- Upstream Supabase Auth outage → `503 Service Unavailable`

### Role-Based Authorization (`requireRole`)
Enforces role checks after `authenticate`, re-checking the caller's role from `public.profiles` in PostgreSQL (never trusting client-supplied roles):
```ts
import { authenticate } from "../middleware/auth.middleware.js";
import { requireRole } from "../middleware/authorize.middleware.js";

router.get("/status", authenticate, requireRole("admin"), controller.getAdminStatus);
```
- Missing `req.user` → `401 Unauthorized`
- Authenticated user missing required role (or missing profile) → `403 Forbidden`

---

## API Endpoints (`/api/v1`)

### Health Check
- `GET /api/v1/health` *(alias: `GET /api/health`)* — Checks API and live PostgreSQL connectivity.

### Auth
- `POST /api/v1/auth/signup` — Registers a user in Supabase Auth (trigger auto-creates `public.profiles` with `role: "user"`), rejects `role` in body (`403`), and returns `{ user, session }` (`201 Created`). In non-production (`NODE_ENV !== "production"`), uses Supabase Admin auto-confirmation so local testing avoids email rate limits.
- `POST /api/v1/auth/signin` — Signs in via Supabase Auth (`signInWithPassword`) and returns `{ user, session }` (`200 OK`, or `401` on invalid credentials).
- `GET /api/v1/auth/me` *(Protected)* — Returns verified user identity and trusted database role:
  ```json
  {
    "success": true,
    "data": {
      "user": {
        "id": "uuid",
        "email": "user@example.com",
        "role": "user"
      }
    }
  }
  ```

### Profiles
- `GET /api/v1/profiles/me` *(Protected)* — Returns the authenticated user's row from `public.profiles` (`404` if profile is missing).
  ```json
  {
    "success": true,
    "data": {
      "profile": {
        "id": "uuid",
        "full_name": "Jane Doe",
        "avatar_url": "https://example.com/avatar.png",
        "role": "user",
        "created_at": "2026-12-16T00:00:00.000Z",
        "updated_at": "2026-12-16T00:00:00.000Z"
      }
    }
  }
  ```
- `PATCH /api/v1/profiles/me` *(Protected)* — Updates permitted fields (`full_name`, `avatar_url`).
  - Attempting to include `role` returns `403 Forbidden` (and PostgreSQL RLS `profiles_update_own_policy` blocks role self-escalation at the DB layer).
  - Invalid `full_name` or non-HTTP(S) `avatar_url` returns `400 Bad Request`.
- `GET /api/v1/profiles/:id` *(Protected)* — Retrieves a profile if permitted by RLS (`profiles_select_policy` / `public.can_view_profile`); returns `400` for invalid UUIDs and `404` if hidden by RLS or missing.

### Admin
- `GET /api/v1/admin/status` *(Protected, `admin` role required)* — Verifies admin role authorization and reads aggregate `profiles` and `activity_logs` counts using the caller's RLS-scoped Supabase client (respecting `is_admin()` without exposing private photo content).
  ```json
  {
    "success": true,
    "data": {
      "message": "Administrative access verified",
      "user": {
        "id": "uuid",
        "email": "admin@example.com",
        "role": "admin"
      },
      "overview": {
        "totalProfiles": 2,
        "totalActivityLogs": 0,
        "checkedAt": "2026-12-16T00:00:00.000Z"
      }
    }
  }
  ```

---

## Required Environment Variables

Configure these in the repository root `.env` (see [`.env.example`](../.env.example)):

- `NODE_ENV` — `development`, `test`, or `production`
- `BACKEND_PORT` (or `PORT`) — HTTP port (defaults to `4000`)
- `CORS_ORIGIN` — Comma-separated allowed frontend origins (e.g. `http://localhost:5173`; `*` forbidden in production)
- `SUPABASE_URL` — Supabase project URL
- `SUPABASE_ANON_KEY` — Supabase anon/publishable key
- `SUPABASE_SERVICE_ROLE_KEY` — Supabase service-role/secret key (**backend only**)
- `DATABASE_URL` — PostgreSQL pooled connection URI
- `DIRECT_URL` *(optional)* — Direct/IPv4 session pooler URI for migrations

---

## Scripts & Testing

```bash
cd backend

# TypeScript check & production build
npm run typecheck
npm run build

# Run all backend tests (unit + live Supabase Auth & RLS integration)
npm test

# Run individually
npm run test:unit
npm run test:integration
```
