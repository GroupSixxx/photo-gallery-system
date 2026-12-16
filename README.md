# P11 Photo Gallery System

A full-stack photo gallery web application built as a group project, organized into three independent TypeScript applications: a React + Vite frontend, an Express REST API backend, and a dedicated background image processing worker.

> **Current Stage:** Phase 4.2 — Database and Backend Foundation (Supabase PostgreSQL 8-table schema, triggers, Row Level Security policies, Express architecture, middleware, centralized error handling, and live health checks).

---

## Technology Stack

### Frontend (`frontend/`)
- **React** + **TypeScript**
- **Vite**
- Progressive Web App (PWA) support *(planned for a later phase)*

### Backend (`backend/`)
- **Node.js** + **Express.js** + **TypeScript**
- REST API architecture

### Image Processing Worker (`worker/`)
- **Node.js** + **TypeScript**
- **Sharp** & **BullMQ** *(planned for a later phase)*

### Database & External Services *(configured in later phases)*
- **Supabase PostgreSQL** & **Supabase Auth**
- **Cloudinary** (image storage)
- **Redis** (background job queue)

### Development & Tooling
- Git & GitHub
- Docker & Docker Compose
- VS Code

---

## Project Folder Structure

```text
photo-gallery-system/
│
├── frontend/
│   ├── public/
│   ├── src/
│   │   ├── assets/
│   │   ├── components/
│   │   ├── pages/
│   │   ├── layouts/
│   │   ├── services/
│   │   ├── hooks/
│   │   ├── types/
│   │   ├── utils/
│   │   ├── App.tsx
│   │   └── main.tsx
│   └── package.json
│
├── backend/
│   ├── src/
│   │   ├── config/
│   │   │   ├── env.ts
│   │   │   ├── database.ts
│   │   │   └── supabase.ts
│   │   ├── controllers/
│   │   │   └── health.controller.ts
│   │   ├── middleware/
│   │   │   ├── error.middleware.ts
│   │   │   ├── not-found.middleware.ts
│   │   │   └── request-logger.middleware.ts
│   │   ├── routes/
│   │   │   ├── index.ts
│   │   │   └── health.routes.ts
│   │   ├── services/
│   │   │   └── health.service.ts
│   │   ├── scripts/
│   │   │   └── migrate.ts
│   │   ├── modules/
│   │   ├── utils/
│   │   │   └── ApiError.ts
│   │   ├── app.ts
│   │   └── server.ts
│   └── package.json
│
├── worker/
│   ├── src/
│   │   ├── config/
│   │   ├── processors/
│   │   ├── jobs/
│   │   └── worker.ts
│   └── package.json
│
├── docs/
├── supabase/
│   └── migrations/
│       ├── 0001_create_core_tables.sql
│       ├── 0002_create_indexes_and_triggers.sql
│       └── 0003_enable_rls_and_policies.sql
├── docker-compose.yml
├── .gitignore
├── .env.example
└── README.md
```

---

## Prerequisites

Ensure the following tools are installed on your machine:

- **Node.js** (v20+ recommended) and **npm**
- **Git**
- **Docker** and **Docker Compose**
- **VS Code** (recommended editor)

---

## Installation Instructions

1. **Clone the repository**
   ```bash
   git clone https://github.com/GroupSixxx/photo-gallery-system.git
   cd photo-gallery-system
   ```

2. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Update `.env` with your local values when external services are integrated in later phases. Never commit `.env` or real secrets to Git.

3. **Install dependencies for each application**
   ```bash
   cd frontend && npm install
   cd ../backend && npm install
   cd ../worker && npm install
   ```

---

## Development Commands

Run each application in a separate terminal from the project root:

### Frontend (Vite dev server — default `http://localhost:5173`)
```bash
cd frontend
npm run dev
```

### Backend (Express API — default `http://localhost:4000`)
```bash
cd backend
npm run dev
```
Verify the backend health-check endpoint (includes live PostgreSQL check):
```bash
curl http://localhost:4000/api/v1/health
```
*(Backwards-compatible alias `GET /api/health` is also available.)*

### Worker
```bash
cd worker
npm run dev
```

### Build & Type-Check Scripts
Each application supports TypeScript checks and builds:
- **Frontend:** `cd frontend && npm run build` and `npm run lint`
- **Backend:** `cd backend && npm run typecheck` and `npm run build`
- **Worker:** `cd worker && npm run typecheck` and `npm run build`

---

## Docker Local Development

A `docker-compose.yml` file is provided at the project root for running local development containers (including Redis for future job queues) without requiring live Supabase or Cloudinary credentials during Phase 4.1.

```bash
# Validate Compose configuration
docker compose config

# Start Redis only (useful when running Node apps directly on host)
docker compose up -d redis

# Start all local development services
docker compose up
```

---

## Supabase & Backend Foundation Setup

### 1. Supabase Project & Credentials
1. Create or open your project in the [Supabase Dashboard](https://supabase.com/dashboard).
2. In **Project Settings → API Keys**, copy:
   - `SUPABASE_URL` (Project URL)
   - `SUPABASE_ANON_KEY` (publishable/anon key)
   - `SUPABASE_SERVICE_ROLE_KEY` (secret key — **backend only**, never expose to `frontend/`)
3. In **Connect → Connection String**, copy:
   - `DATABASE_URL`: Supabase **Session Pooler** or **Transaction Pooler** URI (IPv4-compatible) for runtime queries.
   - `DIRECT_URL`: Direct PostgreSQL URI (or IPv4 Session Pooler URI on port `5432` if your local network is IPv4-only) for database migrations.

### 2. Required Backend Environment Variables
Copy `.env.example` to `.env` and populate the values:
- `NODE_ENV` (`development`, `test`, or `production`)
- `BACKEND_PORT` (or `PORT`, defaults to `4000`)
- `CORS_ORIGIN` (comma-separated allowed frontend origins, e.g. `http://localhost:5173`; wildcard `*` is rejected in production)
- `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`
- `DATABASE_URL`, and optionally `DIRECT_URL`

### 3. Available API Endpoints
- `GET /api/v1/health` — Returns `200` (`status: "healthy"`, `services.database: "connected"`) when PostgreSQL responds to `SELECT 1`, or `503` (`status: "degraded"`, `services.database: "unavailable"`) when the database cannot be reached.
- `GET /api/health` — Alias of the health endpoint for backwards compatibility.

### 4. Testing Database Connectivity
- **Via PostgreSQL CLI:** `psql "$DATABASE_URL" -c "SELECT current_database(), current_user, version();"`
- **Via Backend API:** Start `cd backend && npm run dev` and run `curl -i http://localhost:4000/api/v1/health`.

### 5. Database Schema, Migrations & RLS Security
SQL migrations live in [`supabase/migrations/`](supabase/migrations/) and are tracked in `supabase_migrations.schema_migrations`:
- `0001_create_core_tables.sql` — Creates the 8 approved tables (`profiles`, `albums`, `photos`, `comments`, `album_shares`, `notifications`, `activity_logs`, `album_members`), primary/foreign keys, unique constraints, and check constraints.
- `0002_create_indexes_and_triggers.sql` — Creates non-redundant FK/query indexes, `updated_at` triggers, the `auth.users` profile-creation trigger (`handle_new_user`), and referential integrity triggers (cover photo same-album check, owner not duplicated in `album_members`, non-owner invitation update guard).
- `0003_enable_rls_and_policies.sql` — Enables RLS on all 8 tables, creates `SECURITY DEFINER` (`STABLE`, `SET search_path = ''`) helpers including `can_access_album` and `can_contribute_to_album`, and applies role-based access policies for guests, registered users, album owners, viewers, contributors, and admins.

Apply pending migrations using:
```bash
cd backend
npm run migrate
```

---

## Environment Configuration

See [`.env.example`](.env.example) for all supported environment variables across `frontend`, `backend`, `worker`, Redis, Supabase, and Cloudinary.
- `.env` and `.env.*` files are excluded from Git via `.gitignore`.
- `.env.example` is tracked in Git as a template and must never contain real credentials or API keys.
