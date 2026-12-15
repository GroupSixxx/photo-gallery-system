# P11 Photo Gallery System

A full-stack photo gallery web application built as a group project, organized into three independent TypeScript applications: a React + Vite frontend, an Express REST API backend, and a dedicated background image processing worker.

> **Current Stage:** Phase 4.1 — Project Structure Setup (environment preparation, application scaffolding, folder organization, and baseline verification).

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
│   │   ├── controllers/
│   │   ├── middleware/
│   │   ├── routes/
│   │   ├── services/
│   │   ├── modules/
│   │   ├── utils/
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
Verify the backend health-check endpoint:
```bash
curl http://localhost:4000/api/health
```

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

## Environment Configuration

See [`.env.example`](.env.example) for all supported environment variables across `frontend`, `backend`, `worker`, Redis, Supabase, and Cloudinary.
- `.env` and `.env.*` files are excluded from Git via `.gitignore`.
- `.env.example` is tracked in Git as a template and must never contain real credentials or API keys.
