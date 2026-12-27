# SWEG5107 Project Documentation — Complete Analysis & AI Generation Brief

> **How to use this file:** Give this entire file to the AI model generating your final SWEG5107 project documentation (8–12 pages). Everything marked **[VERIFIED]** is directly backed by the repository (`GroupSixxx/photo-gallery-system`). Everything marked **[GAP / NOT YET IN REPO]** must **NOT** be falsely claimed as implemented — either describe it honestly as *planned / future work / limitation*, or implement it first and update the evidence before submission. Everything marked **[PLACEHOLDER]** must be filled in by the team before final export.

---

## 0. Master Prompt Instructions for the Documentation AI

You are an academic technical writer helping a 5th-year Software Engineering group at **Addis Ababa Science and Technology University (AASTU)** write the final **8–12 page project documentation** for **SWEG5107 – Software Component Design**, Project **P11: Photo Gallery System**.

Follow these strict rules:
1. **Target length:** **8–12 pages** (short, precise, engineering-focused — no filler paragraphs, prefer tables, bullet points, and clear diagrams).
2. **Strict truthfulness (academic honesty):**
   - Never fabricate metrics, screenshots, external links, benchmark numbers, team member names, or unimplemented features.
   - Distinguish clearly between **[VERIFIED]** implemented features, **[IN PROGRESS]** local uncommitted changes, and **[GAP / FUTURE WORK]** items not yet in the repository.
   - For missing external artifacts (Jira/Trello board links, Figma link, Visio diagrams, Section number, Student IDs, remaining team members, instructor name), insert clear `[PLACEHOLDER: ...]` tags rather than inventing values.
3. **Cover every required SWEG5107 rubric item** (Sections 1–10 of the assignment sheet):
   - Project title, scope, and P11 alignment
   - Tool plan (minimum 2 tools from Section 3) and outputs
   - All components with **Provided Interfaces** and **Required Interfaces**
   - UML Component Diagram (ball-and-socket notation — describe/embed clean Mermaid/PlantUML or Visio instructions)
   - Interface contracts (REST, RabbitMQ events, and honest status on OpenAPI/AsyncAPI)
   - Reuse & Chapter 5 evaluation criteria (why existing components/libraries were selected)
   - Composition style & integration pattern
   - Packaging & deployment (Dockerfiles + `docker-compose.yml`)
   - Testing strategy & verified test results
   - Common features (Notification, Report Management, Payment justification, Authentication & Roles status)
   - Individual contribution mapping (per repository history)
   - Synthetic/non-personal data statement & full **Citations** (reused components, libraries, tools, and **AI tools used and for what**)
4. **Academic tone & originality:** Write clear, structured, understandable prose that students can read, verify, and confidently explain during the 15-minute live presentation and Q&A.
5. **No secrets:** Never include real `.env` values, passwords, tokens, or private credentials.

---

## 1. Assignment & Project Identity

| Field | Value |
| --- | --- |
| **Institution** | Addis Ababa Science and Technology University (AASTU) |
| **Department** | Department of Software Engineering |
| **Course** | SWEG5107 – Software Component Design |
| **Year / Assessment** | 5th Year Software Engineering · 30 marks total |
| **Assignment Deadline** | 18 December 2026 *(Presentation dates announced separately)* |
| **Selected Project Title** | **P11. Photo Gallery System** |
| **GitHub Organization / Repo** | `GroupSixxx/photo-gallery-system` |
| **Group / Section** | `[PLACEHOLDER: Group Number & Section]` |
| **Team Members (from Git)** | 1. **Mahlet Belay ("Mahi")** — GitHub `mahi7000`, email redacted<br>2. **Meaza Mulatu Tale** — GitHub `kidehae`, email redacted<br>3. `[PLACEHOLDER: Add remaining team members (assignment specifies 4–5 students per group) and their Student IDs]` |
| **Instructor** | `[PLACEHOLDER: Instructor Name]` |
| **Repository Snapshot Audited** | Branch `feature/frontend-gallery`, HEAD commit `ca9449b` (`Fix: fixing album sharing bugs`), after merging PR #15 (`c27eeef`, Meaza's frontend gallery) and PR #14 (`d335e8d`, Mahi's frontend account) into `develop`. |

> **Important note about team size:** The assignment states *4–5 students per group*, and the Git history currently shows **2 commit authors** (Mahi: 25 commits; Meaza: 16 commits across two author casing variants). Flag this as a `[PLACEHOLDER]` for the team to list all registered group members and document each member's contribution accurately.

---

## 2. Project Summary & Scope

**One-paragraph summary:**  
The **Photo Gallery System** is a self-hosted, **100% local Docker Compose microservices application** for managing, processing, organizing, commenting on, and sharing digital photos. Users register and verify accounts via a local SMTP sink (Mailpit), manage profiles and preferences, upload JPEG/PNG/WebP images (up to 20 MB), automatically generate WebP thumbnail (`320px`) and display (`1600px`) variants asynchronously via a RabbitMQ-driven Sharp worker, organize photos into ordered albums, comment and reply on albums/media, share photos or albums privately with specific users or via expiring public share links, receive domain notifications, and view personal usage/storage/activity reports. It has **no cloud/hosted dependencies** (no Supabase, Cloudinary, Firebase, or hosted databases/brokers).

### Mapping Against P11 Requirements

| P11 Assignment Requirement | Status in Repository | Actual Evidence / Honest Note |
| --- | --- | --- |
| **Main Components:** Upload service, Image-processing worker (thumbnails/resizing), Object storage component, Album & sharing component, Notification service, Report service | **[VERIFIED]** | Implemented as **10 dedicated backend/worker components** (`api-gateway`, `auth-service`, `user-service`, `album-service`, `media-service`, `image-processing-worker`, `comment-service`, `sharing-service`, `notification-service`, `reporting-service`) + **MinIO**, **PostgreSQL (8 isolated DBs)**, **Redis**, **RabbitMQ**, **Mailpit**, **Nginx**, and **React 19 SPA (`client/`)**. |
| **Feature 1:** Upload photos into albums by purpose (exhibition, wedding, friends, individual, group) with automatic thumbnails | **[PARTIAL]** | Photo upload (magic-byte validated JPEG/PNG/WebP, ≤20 MB), automatic WebP thumbnail/display processing via Sharp + RabbitMQ, album creation, ordering, and photo-to-album attachment are **[VERIFIED]**. **Gap:** Dedicated album *purpose/category* enum (`exhibition`, `wedding`, etc.) is **[NOT IMPLEMENTED]** — albums use free-form `title` (1–120 chars) and `description` (≤2000 chars). |
| **Feature 2:** Share albums as public, private, or expiring links and QR codes | **[PARTIAL]** | Direct user shares, public opaque token links (SHA-256 hashed at rest, returned once on creation), expiration, revocation, access audit, and public **media** + **album** viewing (`/share/:token`) are **[VERIFIED]** (`ca9449b`). **Gap:** QR code generation is **[NOT IMPLEMENTED]**. Collaborator `EDIT`/`COMMENT` write support on shared albums is **[IN PROGRESS]** locally (partially modified in `album-service` and `comment-service`, not yet committed/rebuilt). |
| **Feature 3:** Notifications for new photos, shares, and comments | **[VERIFIED]** | `notification-service` consumes RabbitMQ domain events (`media.processing_failed`, `sharing.created`, `sharing.revoked`, `comment.created`), stores history in `notification_db`, sends HTML-escaped emails via Mailpit, and exposes `GET /api/v1/notifications` + `PATCH /:notificationId/read`. Auth-service exclusively sends verification & password-reset emails (D-12 non-duplication rule). |
| **Feature 4:** Gallery report: views, downloads, and storage used | **[PARTIAL]** | `reporting-service` consumes events from **6 exchanges** into idempotent projections (`reporting_db`) and serves `/summary`, `/storage` (original + variant bytes, by MIME type, by status), and `/activity` (UTC date buckets, filterable by `from`/`to`, paginated). Frontend renders KPI cards and Recharts bar/pie charts. **Gap:** View/download counters and PDF/Excel export are **[NOT IMPLEMENTED]**. |
| **Payment integration** | **Optional (P11)** | Explicitly **out of scope** (no paid prints/premium storage requirement in this MVP). State this clearly in the documentation. |
| **Suggested dashboard** | Optional (if data-analysis tools chosen) | In-app React + Recharts dashboard implemented (`/reports`). External Power BI / Google Cloud / Colab dashboard: `[PLACEHOLDER: State if used or not chosen]`. |

---

## 3. Tool Plan & Outputs (Section 3 of Assignment — 6 Marks)

The assignment requires **at least 2 tools** from Section 3.

### Verified Tool Used in Repository
1. **GitHub (`GroupSixxx/photo-gallery-system`) — [VERIFIED, Partial CI Gap]**
   - **Why chosen:** Industry-standard distributed version control, isolated feature branches, pull request reviews, traceable individual commit history, and centralized Markdown documentation.
   - **Observed workflow:**
     - Branching model: `main` → `develop` → `feature/<component>` (e.g. `feature/auth-service`, `feature/auth-event-reliability`, `feature/user-service`, `feature/album-service`, `feature/comment-service`, `feature/sharing-service`, `feature/media-service`, `feature/image-processing-worker`, `feature/notification-service`, `feature/reporting-service`, `feature/api-gateway`, `feature/frontend-foundation`, `feature/frontend-account`, `feature/frontend-gallery`).
     - Pull requests observed in Git log: **PR #2** (`feature/auth-event-reliability`), **PR #4** (`feature/image-processing-worker`), **PR #6** (`feature/reporting-service`), **PR #7** (`feature/api-gateway`), **PR #8** (`feature/album-service`), **PR #9** (`feature/comment-service`), **PR #10** (`feature/sharing-service`), **PR #11 & #12** (`feature/api-gateway` integration + `.env` split), **PR #13** (`feature/frontend-foundation`), **PR #14** (`feature/frontend-account`), **PR #15** (`feature/frontend-gallery`).
     - Conventional Commits used (`feat(...)`, `fix(...)`, `chore(...)`, `docs(...)`, `test(...)`).
     - Detailed root `README.md`, `PROGRESS.md`, `docs/*.md`, `client/README.md`, and per-service `README.md` files.
   - **Gap:** **GitHub Actions CI/CD workflow (`.github/workflows/`) is [NOT YET IN REPO]**. Include either a note saying CI checks were run locally (`typecheck`, `lint`, `test`, `build`, `docker compose config --quiet`) or add a workflow before final submission.

### Second+ Tool(s) Required by Assignment (Must Be Confirmed by Team)
Because Section 3 mandates **at least two** tools, the AI writer must include a clean Tool Plan table with placeholders for the team's second chosen tool(s):
- `[PLACEHOLDER: e.g., Trello or Jira — insert board link, Sprint 1–3 / To do-Doing-Review-Done screenshots, burndown chart]`
- `[PLACEHOLDER: e.g., Microsoft Visio — insert the 4 required workflows listed below]`
- `[PLACEHOLDER: e.g., Figma — insert wireframes, high-fidelity mockups, interactive prototype link]`
- `[PLACEHOLDER: e.g., Google Colab / Python / Google Cloud / Power BI / Excel — only if chosen]`

### If Microsoft Visio Is Chosen (4 Required Workflows)
Tell the documentation AI to reference/include placeholders for these 4 exact workflows tailored to P11:
1. **Business Process Workflow:** Register → Receive Mailpit verification email → Verify email → Login → Upload photo → Async thumbnail generation → Create album & add media → Share link → View shared album → Receive notifications → View reports.
2. **Component Interaction Workflow (Sequence / Swimlane):** Photo upload & processing lifecycle: `Browser → Nginx → API Gateway → Media Service → MinIO (original) + media_db (metadata + outbox) → RabbitMQ (media.events) → Image Processing Worker → Sharp (WebP thumbnail/display) → MinIO (variants) → HTTP internal callback (INTERNAL_CALLBACK_TOKEN) → Media Service → media_db + RabbitMQ (media.processing_completed) → Reporting Service / Notification Service`.
3. **Data Flow Workflow:** Data sources (`auth`, `user`, `album`, `media`, `comment`, `sharing`, `notification`) → RabbitMQ topic exchanges (`*.events`) → `reporting-service` idempotent projections (`reporting_db`) → `/api/v1/reports/*` → React + Recharts dashboard *(plus external Cloud/Power BI export flow if chosen)*.
4. **Deployment / CI-CD Workflow:** Local Git commit / feature branch → PR to `develop` → Static checks (`typecheck`, `lint`, `test`, `build`, `docker compose config`) → Multi-stage Dockerfiles (`node:24.24.0-bookworm-slim` build + runtime; `nginx:1.27.4-alpine` for SPA) → `docker compose up -d --build` (17 running containers + 8 one-shot migrators + `minio-init` on `photo-gallery-internal` network).

---

## 4. Complete Component Architecture (Section 5 — 8 Marks)

### 4.1 Architecture Rules (Verified)
- **Database-per-service:** One PostgreSQL 17.4 server hosts **8 isolated logical databases** (`auth_db`, `user_db`, `album_db`, `media_db`, `comment_db`, `sharing_db`, `notification_db`, `reporting_db`), each owned by its dedicated role (`auth_service`, `user_service`, ...). Cross-database access is revoked at the PostgreSQL level (verified: `auth_service` gets `permission denied` on `user_db`).
- **No cross-service foreign keys:** Cross-service IDs (`ownerId`, `mediaId`, `albumId`, `authorId`, `userId`) are stored by value (UUIDs) and resolved via REST or RabbitMQ domain events.
- **Single-origin edge:** Browser talks **only** to Nginx (`127.0.0.1:8080`). `/` proxies to `client:80`, `/api/*` proxies to `api-gateway:4000`, `/internal/*` returns hard-coded `404 JSON`.
- **Hybrid API Gateway (Decision D-01):** Nginx edge handles TLS/limits/SPA routing + internal-route blocking; Node/Express `api-gateway` handles route flags, body limits (`1 MB` default / `25 MB` upload), trusted `X-Request-Id` generation, header stripping, timeouts (`504`/`502`), and CORS.
- **Layered backend architecture (`docs/DEVELOPMENT_STANDARDS.md`):** `config → routes → middleware → controllers → services → repositories → prisma`, strict TypeScript, Zod request validation, central error handler, `{ data, meta }` and `{ error: { code, message, details?, requestId? } }` envelopes.
- **Transactional Outbox (at-least-once delivery):** Data-mutating services (`auth`, `album`, `media`, `comment`, `sharing`) write domain row + outbox event inside one PostgreSQL transaction; background dispatcher publishes via RabbitMQ confirm channel with exponential backoff and quarantine for `FAILED` rows.
- **Idempotent Consumers + Retry/DLQ Baseline (D-06):** Durable queues `q.<consumer>.<domain>-events`, 5 retry tiers `.retry.1`..`.retry.5`, final `.dlq`, manual ack (`noAck: false`), bounded prefetch, deduplication by `eventId`.

### 4.2 Full Component Inventory (Provided & Required Interfaces)

Use this table directly for the core Component Design chapter.

| # | Component (Owner) | Port / DB / Role | Responsibility | Provided Interfaces | Required Interfaces |
| --- | --- | --- | --- | --- | --- |
| 1 | **Nginx Edge Gateway** (Shared) | Host `127.0.0.1:8080` → `nginx:80` · Stateless | Single public origin; routes `/` to SPA, `/api/` to `api-gateway`; blocks `/internal/*` (`404`); strips spoofed identity headers; `25m` upload cap on `/api/v1/media-items`. | HTTP `GET /healthz`, `/`, `/api/*` | `client:80` HTTP, `api-gateway:4000` HTTP |
| 2 | **React SPA (`client/`)** (Mahi: A, B, C, H · Meaza: D, E, F, G, I, J) | Served by `client:80` (Nginx) · Dev `5173` | Browser UI (React 19, Vite 8, Tailwind 4, TanStack Query, RHF+Zod, Recharts). Feature routes: `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`, `/gallery`, `/media/:mediaId`, `/albums`, `/albums/:albumId`, `/shared`, `/share/:token` (public), `/notifications`, `/reports`, `/settings/profile`, `/settings/account`. | Browser Routes & UI | REST `/api/v1/*` via Nginx → `api-gateway` (Bearer JWT in memory, refresh token rotation, `X-Share-Token` / `X-Share-Album-Id` headers for public shares, blob image fetch with `URL.revokeObjectURL`) |
| 3 | **API Gateway** (`services/api-gateway/`, Meaza) | `4000` · Stateless | Hybrid D-01 entry point behind Nginx; feature-flagged routing (`ENABLE_*_ROUTE`), fresh `X-Request-Id`, identity-header stripping, `1 MB`/`25 MB` limits, `502`/`504` JSON normalization, CORS. | `GET /health`, `/health/ready`; proxies `/api/v1/{auth,users,albums,media-items,comments,sharing,notifications,reports}/*` | Internal HTTP to all 8 microservices (`:4001`–`:4008`) |
| 4 | **Authentication Service** (`services/auth-service/`, Mahi) | `4001` · `auth_db` / `auth_service` | Registration, email verification, login, HS256 JWT issuance, rotating opaque refresh tokens with reuse detection, logout/logout-all, password reset, transactional outbox. Exclusively owns credential emails. | `GET /health`, `/health/ready`; `/api/v1/auth/{register,verify-email,resend-verification,login,refresh,logout,logout-all,forgot-password,reset-password,me}`; publishes `auth.events` (`auth.user.registered`, `auth.user.email_verified`, `auth.user.password_reset`) | PostgreSQL (`auth_db`), Redis (rate limit), RabbitMQ (`auth.events`), Mailpit SMTP (`mailpit:1025`) |
| 5 | **User/Profile Service** (`services/user-service/`, Mahi) | `4002` · `user_db` / `user_service` | Profiles, display names, bios, notification preferences; lazy initialization; internal contact endpoint for Notification Service; consumes `auth.events`. | `GET /health`, `/health/ready`; `GET/PATCH /api/v1/users/me`, `GET/PATCH /api/v1/users/me/preferences`, `GET /api/v1/users/:userId`; internal `GET /internal/v1/users/:userId/notification-contact` (`INTERNAL_SERVICE_TOKEN`); publishes `user.events` | PostgreSQL (`user_db`), Redis, RabbitMQ (`auth.events` consumer, `user.events` publisher) |
| 6 | **Album Service** (`services/album-service/`, Mahi + share-read fix by Meaza) | `4003` · `album_db` / `album_service` | Exclusive owner of albums, album membership, and item ordering; transactional outbox; anonymous & user `X-Share-Token` reads on `GET /:albumId` and `GET /:albumId/media` (`ca9449b`). | `GET /health`, `/health/ready`; `GET/POST /api/v1/albums`, `GET/PATCH/DELETE /api/v1/albums/:albumId`, `GET/POST /api/v1/albums/:albumId/media`, `PUT /api/v1/albums/:albumId/media/order`, `DELETE /api/v1/albums/:albumId/media/:mediaId`; internal `GET /internal/v1/albums/:albumId/media/:mediaId` (`INTERNAL_SERVICE_TOKEN`); publishes `album.events` | PostgreSQL (`album_db`), Redis, RabbitMQ (`album.events`, consumes `media.deleted`), Media Service REST (validate ownership), Sharing Service REST (`access-checks`) |
| 7 | **Media Service** (`services/media-service/`, Meaza) | `4004` · `media_db` / `media_service` | Multipart upload intake (magic-byte validation JPEG/PNG/WebP, ≤20 MB, dimension/pixel limits), private MinIO object management, metadata + variants, transactional outbox, worker result callback, share-token & album-share read authorization (`X-Share-Token` + `X-Share-Album-Id`). | `GET /health`, `/health/ready`; `POST/GET /api/v1/media-items`, `GET/DELETE /api/v1/media-items/:mediaId`, `GET /api/v1/media-items/:mediaId/content?variant=thumbnail|display`; internal `POST /internal/v1/media-items/:mediaId/processing-result` (`INTERNAL_CALLBACK_TOKEN`); publishes `media.events` | PostgreSQL (`media_db`), MinIO S3 (`minio:9000`, scoped `media_service` user), RabbitMQ (`media.events`), Album Service REST (`originAlbumId` & internal membership check), Sharing Service REST (`access-checks`) |
| 8 | **Image Processing Worker** (`workers/image-processing-worker/`, Meaza) | No HTTP port · No DB | Headless background worker consuming `media.processing_requested` from RabbitMQ (`q.image-processing-worker.media-events`); processes originals via **Sharp** into WebP `thumbnail` (`320px`) & `display` (`1600px`), auto-orients & strips EXIF metadata; writes derivatives to MinIO; reports result via authenticated HTTP callback. | Consumes RabbitMQ `q.image-processing-worker.media-events` (+ `.retry.1..5`, `.dlq`) | RabbitMQ (`media.events`), MinIO S3 (`minio:9000`, scoped `image_worker` user), Media Service internal callback (`INTERNAL_CALLBACK_TOKEN`) |
| 9 | **Comment Service** (`services/comment-service/`, Mahi) | `4005` · `comment_db` / `comment_service` | Threaded comments & replies (`parentId`) on `ALBUM` or `MEDIA` targets; ownership checks on edit/delete; fail-closed `COMMENT` check via Sharing Service; transactional outbox. | `GET /health`, `/health/ready`; `GET/POST /api/v1/comments`, `GET/PATCH/DELETE /api/v1/comments/:commentId`; publishes `comment.events` (`comment.created` includes `targetOwnerId`) | PostgreSQL (`comment_db`), Redis, RabbitMQ (`comment.events`, deletion tombstones), Album/Media REST (target validation), Sharing Service REST (`access-checks`) |
| 10 | **Sharing Service** (`services/sharing-service/`, Mahi) | `4006` · `sharing_db` / `sharing_service` | Direct user shares & expiring public link tokens (SHA-256 hashed at rest, raw token shown once on create), permission ranks (`VIEW` < `COMMENT` < `EDIT`), revocation, access audit trail, transactional outbox. | `GET /health`, `/health/ready`; `GET/POST /api/v1/sharing/shares`, `GET /api/v1/sharing/shares/incoming`, `GET/PATCH/DELETE /api/v1/sharing/shares/:shareId`, `POST /api/v1/sharing/public/resolve`, `POST /api/v1/sharing/access-checks`; internal `POST /internal/v1/sharing/access-checks` (`INTERNAL_SERVICE_TOKEN`); publishes `sharing.events` | PostgreSQL (`sharing_db`), Redis, RabbitMQ (`sharing.events`, deletion tombstones), Album/Media REST (verify ownership on create) |
| 11 | **Notification Service** (`services/notification-service/`, Meaza) | `4007` · `notification_db` / `notification_service` | Non-duplicating domain notifications (D-12): consumes `media.processing_failed`, `sharing.created`, `sharing.revoked`, `comment.created`; persists history; sends HTML-escaped emails via Mailpit; own-scope read/mark-read API. | `GET /health`, `/health/ready`; `GET /api/v1/notifications`, `PATCH /api/v1/notifications/:notificationId/read` | PostgreSQL (`notification_db`), RabbitMQ (`media`, `comment`, `sharing` events + retry/DLQ), User Service internal contact lookup (`INTERNAL_SERVICE_TOKEN`), Mailpit SMTP (`mailpit:1025`) |
| 12 | **Reporting Service** (`services/reporting-service/`, Meaza) | `4008` · `reporting_db` / `reporting_service` | Event-driven read-model projection consuming all 6 domain exchanges (`auth`, `album`, `media`, `comment`, `sharing`, `notification`); deduplicates by `eventId`; exposes user-scoped reports (D-14). Hardened with channel error + bounded reconnect backoff. | `GET /health`, `/health/ready`; `GET /api/v1/reports/summary`, `GET /api/v1/reports/storage`, `GET /api/v1/reports/activity?from&to&page&limit` | PostgreSQL (`reporting_db`), RabbitMQ (6 exchanges + retry/DLQ) |
| 13 | **Infrastructure Components** (Shared) | `postgres:5436`, `redis:6380`, `rabbitmq:5672/15672`, `minio:9000/9001`, `mailpit:1025/8025` | Local persistent backing services on Docker bridge network `photo-gallery-internal`, plus one-shot `minio-init` (creates private bucket + least-privilege `media-service-policy` and `image-worker-policy`) and 8 `*-migrate` Prisma runner containers. | TCP/HTTP/AMQP/S3/SMTP protocols | Named Docker volumes (`postgres_data`, `redis_data`, `rabbitmq_data`, `minio_data`, `mailpit_data`) |

> **Note on `shared/` and `supabase/`:** The repository also contains a small `shared/` package (`ApiError`, `internalAuth`, `correlationAndLogging`, shared event/API types) and a stray/unused `supabase/migrations/0004_create_internal_outbox.sql` file. The documentation AI should **not** claim Supabase is used — the live system runs strictly on local Docker Compose PostgreSQL.

### 4.3 UML Component Diagram (Ball-and-Socket Blueprint)

Provide this architecture diagram (and convert to UML ball-and-socket notation if drawing in Visio/draw.io):

```mermaid
flowchart LR
  Browser["Browser (User / Public Link Viewer)"] --> Nginx["Nginx Edge (:8080)"]
  Nginx -->|"/"| Client["React SPA (client:80)"]
  Nginx -->|"/api/*"| GW["API Gateway (:4000)"]
  Nginx -.->|"/internal/* -> 404 BLOCKED"| Blocked["Denied"]

  GW --> Auth["Auth Service (:4001)"]
  GW --> User["User Service (:4002)"]
  GW --> Album["Album Service (:4003)"]
  GW --> Media["Media Service (:4004)"]
  GW --> Comment["Comment Service (:4005)"]
  GW --> Sharing["Sharing Service (:4006)"]
  GW --> Notif["Notification Service (:4007)"]
  GW --> Report["Reporting Service (:4008)"]

  Media -->|"validate origin"| Album
  Media -->|"access check / internal"| Sharing
  Media -->|"membership check / internal"| Album
  Album -->|"access check / internal"| Sharing
  Album -->|"validate media"| Media
  Comment -->|"target & COMMENT check"| Sharing
  Sharing -->|"verify ownership"| Album
  Sharing -->|"verify ownership"| Media
  Notif -->|"contact lookup / internal"| User

  Worker["Image Processing Worker (Sharp)"] -->|"internal callback"| Media
  Media -->|"S3 (media policy)"| MinIO["MinIO Object Storage (:9000)"]
  Worker -->|"S3 (worker policy)"| MinIO

  Auth --> MQ["RabbitMQ (:5672)"]
  User --> MQ
  Album --> MQ
  Media --> MQ
  Comment --> MQ
  Sharing --> MQ
  MQ --> Worker
  MQ --> User
  MQ --> Album
  MQ --> Comment
  MQ --> Sharing
  MQ --> Notif
  MQ --> Report

  Auth --> Mailpit["Mailpit SMTP (:1025)"]
  Notif --> Mailpit
  Auth --> Redis["Redis (:6380)"]
  User --> Redis
  Album --> Redis
  Comment --> Redis
  Sharing --> Redis

  Auth --> DB1[("auth_db")]
  User --> DB2[("user_db")]
  Album --> DB3[("album_db")]
  Media --> DB4[("media_db")]
  Comment --> DB5[("comment_db")]
  Sharing --> DB6[("sharing_db")]
  Notif --> DB7[("notification_db")]
  Report --> DB8[("reporting_db")]
```

### 4.4 Composition Style & Integration Pattern

- **Composition styles used (explicitly justify each):**
  - **Event-driven composition:** Primary decoupling mechanism — mutations emit domain events via transactional outbox to RabbitMQ topic exchanges (`auth.events`, `user.events`, `album.events`, `media.events`, `comment.events`, `sharing.events`), consumed independently by `image-processing-worker`, `user-service`, `album-service`, `comment-service`, `sharing-service`, `notification-service`, and `reporting-service`.
  - **Layered / hierarchical composition:** Every microservice internally composes `routes → middleware → controllers → services → repositories → database`. The frontend composes shared layout/UI/API contracts with 8 disjoint feature modules.
  - **Sequential / pipeline composition:** Media upload pipeline: `upload → validate magic bytes → write original to MinIO → atomic DB + outbox → RabbitMQ → Sharp resize/strip EXIF → write WebP variants → callback → media READY event`.
- **Integration patterns used:**
  - **Mediated integration:** Nginx + Node `api-gateway` mediate all browser traffic, stripping spoofed headers and isolating internal routes.
  - **Loose coupling (async messaging):** Services share event envelopes, never databases or in-memory state.
  - **Direct synchronous REST (strictly scoped):** Used only for immediate validation/authorization (`access-checks`, target ownership, membership, notification contact lookup, worker callback) with short timeouts and fail-closed defaults.

### 4.5 Interface Contracts Status

- **Documented contracts (Markdown — [VERIFIED]):**
  - [`docs/MICROSERVICE_CONTRACTS.md`](../docs/MICROSERVICE_CONTRACTS.md) — full cross-service API, event envelope, port allocation, caller-context, and decision catalog (`D-01`..`D-22`).
  - [`docs/DEVELOPMENT_STANDARDS.md`](../docs/DEVELOPMENT_STANDARDS.md) — naming, REST envelopes, DB rules.
  - [`infrastructure/rabbitmq/SECURITY_TOPOLOGY.md`](../infrastructure/rabbitmq/SECURITY_TOPOLOGY.md) — RabbitMQ least-privilege ACL matrix (D-17) & retry/DLQ baseline (D-06).
  - [`docs/FRONTEND_OWNERSHIP.md`](../docs/FRONTEND_OWNERSHIP.md) — single-writer ownership map & shared frontend contracts.
  - Per-service `README.md` files (`auth`, `user`, `album`, `media`, `comment`, `sharing`, `notification`, `reporting`, `api-gateway`, `image-processing-worker`, `client`).
- **Known pagination contract difference (document honestly as integration lesson):**
  - `media-service`, `notification-service`, and `reporting-service` use `?page=&limit=`.
  - `album-service`, `comment-service`, and `sharing-service` use `?page=&pageSize=`.
- **Gap — Machine-readable specs ([NOT YET IN REPO]):** No standalone `openapi.yaml` / `swagger.json` / `asyncapi.yaml` / `.wit` files exist in the repository yet. Recommend stating this clearly as a planned follow-up (or generating them from the existing Zod validators before submission).

### 4.6 Reuse & Chapter 5 Evaluation Criteria

Explain **why** existing mature components were reused instead of building from scratch:

| Reused Component / Library | Role | Selection Criteria (Functional, Security, Maturity, Local-Only, License) |
| --- | --- | --- |
| **PostgreSQL 17.4** + **Prisma ORM 6.19.3** | Isolated relational persistence & migrations | ACID transactions (essential for transactional outbox + advisory locks), strict role-based DB isolation, type-safe schema migrations. |
| **MinIO** (`alpine/minio`) + **AWS SDK `@aws-sdk/client-s3`** | Local S3-compatible object storage | Replaces hosted Cloudinary/S3 with zero cloud lock-in; supports IAM-style bucket policies (`media-service-policy`, `image-worker-policy`) and standard S3 API (`forcePathStyle: true`). |
| **RabbitMQ 4.0.5** + **`amqplib`** | Event bus & durable worker queue | Mature topic exchanges, publisher confirms, durable queues, retry/DLQ topologies, management UI for local inspection. |
| **Sharp (`^0.33.5`)** | Image processing (libvips) | Fast native WebP resizing, EXIF orientation & metadata stripping; **note known security advisory (`CVE-2026-96889`, librsvg) — SVG uploads are rejected at intake, and upgrading to `>=0.35.5` is scheduled.** |
| **Redis 7.4.2** + **`express-rate-limit` / `rate-limit-redis`** | Distributed rate limiting | Shared low-latency counters across services; configured with `noeviction` + AOF persistence. |
| **Mailpit v1.21.7** + **`nodemailer`** | Local SMTP email sink | Safe offline testing of verification, reset, and notification emails with zero external SMTP risk or real user emails. |
| **Express 5.3.0** + **Helmet 9** + **Zod 4.6.7** | HTTP runtime, security headers, strict schema validation | Well-understood Node ecosystem; Zod prevents mass-assignment by rejecting unknown fields. |
| **jsonwebtoken 9.0.3** + **bcryptjs 3.0.3** | Auth token & password hashing | Standard HS256 JWT + salted bcrypt password hashing (`timingSafeEqual` used for internal service tokens). |
| **React 19, Vite 8, Tailwind CSS 4, TanStack Query 5, React Hook Form + Zod, Recharts 3, Lucide** | Frontend SPA, server-state caching, forms, charts, icons | Modern component-based UI composition, fast builds, code splitting, accessible primitives, declarative charts. |
| **Vitest 5, Testing Library, MSW 3, Supertest 7, Playwright 1.66** | Unit, integration, API mocking & E2E testing | Unified TypeScript test toolchain across backend and frontend. |

---

## 5. Common Features Verification (Section 6 of Assignment)

| Common Feature | Assignment Requirement | Status in Our Project |
| --- | --- | --- |
| **Notification component** | Email/SMS/in-app notifications triggered by events | **[VERIFIED]** Dedicated `notification-service` consuming RabbitMQ events (`media.processing_failed`, `sharing.created`, `sharing.revoked`, `comment.created`), persisted in `notification_db` (in-app inbox at `/notifications`) and delivered via Mailpit SMTP. |
| **Report management component** | Reports with filters, and **export to PDF or Excel** | **[PARTIAL]** Dedicated `reporting-service` + `/reports` Recharts dashboard with UTC `from`/`to` date-range filter and pagination. **Gap:** PDF/Excel export is **[NOT YET IMPLEMENTED]**. |
| **Payment integration** | Sandbox/mock payment where needed | **Not applicable (optional for P11)** — free self-hosted photo gallery; document justification clearly. |
| **Authentication and roles** | Login and **at least two user roles** | **[PARTIAL]** Complete authentication (`auth-service`: register, email verification, login, JWT + rotating refresh tokens with reuse detection, logout/logout-all, password reset). **Gap:** `auth_db.users` has `accountStatus` (`ACTIVE`, `SUSPENDED`, `DISABLED`) and **no `role` column (e.g. `USER` vs `ADMIN`)**. Access control currently uses **resource ownership + share permission levels (`VIEW`/`COMMENT`/`EDIT`)**, and reports are user-scoped (D-14). Be 100% honest about this gap in the report! |

---

## 6. Packaging, Environment & Deployment

- **Multi-stage Dockerfiles** exist for every deployable component (`client/`, `api-gateway`, `auth`, `user`, `album`, `media`, `comment`, `sharing`, `notification`, `reporting`, `image-processing-worker`).
  - Backend build base: `node:24.24.0-bookworm-slim` (runs `prisma generate`, TypeScript build, `npm prune --omit=dev`).
  - Frontend runtime base: `nginx:1.27.4-alpine` serving built Vite assets with SPA history fallback.
- **Orchestration:** `docker-compose.yml` (project `photo-gallery-infra`) runs:
  - **17 long-running containers:** `postgres`, `redis`, `rabbitmq`, `minio`, `mailpit`, `nginx`, `client`, `api-gateway`, `auth-service`, `user-service`, `album-service`, `media-service`, `comment-service`, `sharing-service`, `notification-service`, `reporting-service`, `image-processing-worker`.
  - **9 one-shot init/migrator containers:** `minio-init` + 8 `*-service-migrate` Prisma runners (`condition: service_completed_successfully`).
  - **Single internal network:** `photo-gallery-internal`.
  - **Host binding:** All published ports bind strictly to `127.0.0.1` only.
- **Environment split:** `.env.example` contains **116 variables** (fairly split 58/58 between Mahlet and Meaza in `PROGRESS.md`). Real `.env` and `.env.test` are git-ignored.
- **Windows compatibility fix discovered during live testing:** `infrastructure/postgres/init/01-create-service-databases.sh` had CRLF line endings causing Postgres init failure on Windows Docker Desktop; converted to LF and verified all 8 DBs/roles created cleanly. (Recommendation: add `*.sh text eol=lf` to `.gitattributes`.)

---

## 7. Security Controls & Hardening

Document these concrete, verified controls (and note the remaining hardening items honestly):
- **Password & token security:** `bcryptjs` hashing, HS256 JWT access tokens (`15 min` default TTL, stored **in memory only** on the frontend), rotating opaque refresh tokens (only SHA-256 hashes stored in DB, previous-token replay revokes the whole session).
- **Public share token security:** Opaque high-entropy token returned **once** on creation; only SHA-256 hash stored in `sharing_db`; resolved via `POST /sharing/public/resolve` body (never in URL query strings for API logs).
- **Internal service-to-service auth (D-16 v1):** `/internal/v1/*` routes protected by `timingSafeEqual` checks (`INTERNAL_SERVICE_TOKEN` for Sharing/User/Album internal endpoints; `INTERNAL_CALLBACK_TOKEN` for Worker → Media callback). Hard-blocked at Nginx & API Gateway (`404`).
- **Upload security:** Client-side + server-side allowlist (`image/jpeg`, `image/png`, `image/webp`), magic-byte content inspection, `20 MB` max size, dimension/pixel limits, filename sanitization, Sharp EXIF stripping, SVG rejected.
- **MinIO least privilege (D-08):** Private bucket (`anonymous set none`), separate `media-service-policy.json` and `image-worker-policy.json` attached by `minio-init`.
- **XSS / Header / Abuse protections:** Helmet headers, HTML-escaped email templates, Redis-backed per-IP rate limiting, CORS origin allow-list, edge header stripping (`X-User-Id`, `X-User-Email`, `X-User-Role`, `X-Service-Identity`, `X-Internal-Token`).
- **Remaining security hardening items (honest disclosure):**
  1. Asymmetric JWT (`RS256`/`EdDSA`) migration tracked as D-22 (currently HS256 shared secret).
  2. Per-service RabbitMQ credentials defined in `SECURITY_TOPOLOGY.md` (D-17), local dev still uses shared `photo_gallery` user (`guest` removed).
  3. Upgrade `sharp` in `image-processing-worker` from `0.33.5` to `>=0.35.5` (`CVE-2026-96889`, librsvg; SVG already blocked).
  4. Rotate any local dev tokens pasted during troubleshooting before submission/demo.

---

## 8. Testing Strategy, Test Inventory & Verified Results

### 8.1 Test File Inventory (Actual Repository Count: 142 Test Files + 1 E2E Spec)

| Component | Test Files (`*.test.*`) | Recorded Passing Results in `PROGRESS.md` / Session |
| --- | --- | --- |
| `services/auth-service` | 20 | **113/113 passed** (12 unit / 64 tests, 7 integration / 49 tests) |
| `services/user-service` | 21 | **108 passed** (per Phase 6B integration report) |
| `services/album-service` | 23 | **113 passed** (per Phase 6B integration report) |
| `services/comment-service` | 23 | Present; re-run pending after contract alignment edits |
| `services/sharing-service` | 22 | **64 passed** (per Phase 6B integration report) |
| `services/media-service` | 6 | **22/22 unit tests passed** (incl. share-token tests) |
| `workers/image-processing-worker` | 4 | **11/11 unit tests passed** (Sharp WebP pipeline) |
| `services/notification-service` | 3 | **13/13 unit tests passed** |
| `services/reporting-service` | 3 | **9/9 unit tests passed** |
| `services/api-gateway` | 2 | **7/7 unit/integration tests passed** |
| `client/src` | 15 | Mahi's 25 baseline tests verified on CI/Node 24; Meaza's 5 new feature suites (`GalleryPage`, `CommentSection`, `AlbumsListPage`, `SharingPages`, `ReportsPage`) written — **local host caveat:** Node `v22.12.0` hits `undici@8.14.1` (`>=22.19.0`) before Vitest starts; must run on Node `22.19+`/`24` |
| `client/e2e/gallery-flows.spec.ts` | 1 E2E spec | Written (Playwright); requires live stack + `E2E_USER_EMAIL`/`E2E_USER_PASSWORD` |
| `scripts/e2e-smoke.mjs` | 1 smoke script | Automated edge, register → Mailpit verify → login → downstream route probes |

### 8.2 Live End-to-End Tests Verified on Running Docker Stack (2026-12-24)
- **All 17 containers running and healthy** (`postgres`, `redis`, `rabbitmq`, `minio`, `mailpit`, `nginx`, `client`, `api-gateway`, 8 services, worker); all 8 DB migrators & `minio-init` exited `0`.
- **Edge & SPA:** `GET /healthz` → `200 OK`; `GET /` → `200 OK`; all `/api/v1/*` routes active (returning `401` unauthenticated, zero `502`/`503`).
- **Auth + Mailpit:** Registration, verification email captured in Mailpit (`:8025`), email verification link (`/verify-email?token=...` on `:8080`), login flow verified live.
- **Media upload & processing:** Real image uploaded through UI → stored in MinIO → processed by worker → displayed in gallery.
- **Public album & media sharing (`ca9449b`):**
  - `POST /api/v1/sharing/public/resolve` → `200` (`ALBUM`, `VIEW` & `EDIT`)
  - `GET /api/v1/albums/:id` (`X-Share-Token`) → `200`
  - `GET /api/v1/albums/:id/media` (`X-Share-Token`) → `200`
  - `GET /api/v1/media-items/:id/content?variant=thumbnail` (`X-Share-Token` + `X-Share-Album-Id`) → `200 image/webp` (13,506 bytes)
  - Negative security check without `X-Share-Album-Id` → `401` (properly denied)
  - Confirmed visually in browser for shared albums `testing` and `test_2`.

### 8.3 Bugs Found & Fixed During Live Integration Testing (Great for "Lessons Learned" Section!)
1. **CRLF init script on Windows:** `01-create-service-databases.sh` failed inside Linux Postgres container until converted to LF line endings.
2. **`.env` chat prefix & port mismatch:** Pasted comment prefixes blocked Compose parsing; `APP_BASE_URL` / `CORS_ORIGINS` pointed at `:3000` instead of Nginx `:8080`.
3. **Gateway feature flags:** All downstream routes defaulted to `false` until explicitly enabled post-healthcheck.
4. **Internal service token mismatch:** `media-service` sent `INTERNAL_CALLBACK_TOKEN` instead of `INTERNAL_SERVICE_TOKEN` to `sharing-service` — fixed in `ca9449b`.
5. **Public album read path:** `album-service` originally enforced owner-only JWT on `GET /:albumId` and `GET /:albumId/media`, breaking anonymous `/share/:token` album previews — resolved in `ca9449b` with `optionalAuthenticate` + `GET /internal/v1/albums/:albumId/media/:mediaId`.
6. **Current known open item:** Collaborator `EDIT` and `COMMENT` writes on shared albums (for signed-in non-owners) are currently in progress locally and should be described accurately until committed and verified.

---

## 9. Development Procedure & Timeline (Git History)

Include a concise chronological summary showing iterative engineering discipline (Dec 21–24, 2026):
1. **Foundation & Infrastructure** (`Initial commit`, `chore: establish project structure and local infrastructure`) — monorepo layout, 8 DBs/roles, Redis, RabbitMQ, MinIO, Mailpit, Nginx, development standards.
2. **Auth Baseline & Reliability** (`feature/auth-service`, `feature/auth-event-reliability`, PR #2) — JWT, sessions, Mailpit, Redis rate limiting, transactional outbox.
3. **Cross-Service Contract Baseline** (`docs: define shared microservice contracts`, `PROGRESS.md`).
4. **Parallel Backend Workstreams:**
   - **Workstream A (Mahi):** `user-service` → `album-service` (PR #8) → `comment-service` (PR #9) → `sharing-service` (PR #10).
   - **Workstream B (Meaza):** `media-service` → `image-processing-worker` (PR #4) → `notification-service` → `reporting-service` (PR #6) → `api-gateway` (PR #7).
5. **Backend Integration & Contract Alignment** (PR #11 & PR #12) — internal service auth, full Compose wiring, 58/58 `.env.example` split, `scripts/e2e-smoke.mjs`, `SECURITY_TOPOLOGY.md`.
6. **Parallel Frontend Workstreams** (`docs/FRONTEND_OWNERSHIP.md`, single-writer rule):
   - **Mahi:** Foundation & shell (PR #13) → Auth, Profile & Notifications (PR #14).
   - **Meaza:** Media Gallery, Comments, Albums, Sharing, Reporting + MSW tests + Playwright spec (PR #15).
7. **Live Full-Stack Debugging & Album Share Fix** (`ca9449b`) — LF init script fix, gateway flag activation, internal token alignment, public album preview.

---

## 10. Recommended 8–12 Page Documentation Outline

Instruct the writer AI to structure the final document as follows:

| Page Est. | Section | Must Include |
| --- | --- | --- |
| 1 | **Cover Page** | AASTU, Dept. of Software Engineering, SWEG5107, **P11: Photo Gallery System**, Group/Section `[PLACEHOLDER]`, Team Members & IDs, Instructor `[PLACEHOLDER]`, Submission Date. |
| 1–2 | **1. Introduction, Scope & P11 Alignment** | Problem statement, local-only Docker constraint, key features table (verified vs partial vs optional payment), non-functional goals, synthetic data declaration. |
| 2–3 | **2. Tool Plan & Outputs** | Section 3 tool selection table & rationale (GitHub verified + `[PLACEHOLDER]` for 2nd+ tools: Visio/Jira/Trello/Figma/Power BI), Git workflow & PR summary, Visio 4-workflow specs/images. |
| 3–6 | **3. Component Design & Architecture** | Architecture rules (DB-per-service, no cross-DB FKs, outbox, single-origin edge), **UML Component Diagram** (ball-and-socket), **13-row Component Inventory Table** (Provided & Required Interfaces), Composition & Integration patterns, Interface Contracts summary & pagination note, **Reuse & Ch. 5 Evaluation Table**. |
| 6–8 | **4. Common Features & Cross-Cutting Design** | Auth & Roles (honest gap note), Notification Service (D-12 non-duplication), Report Management (Recharts + honest PDF/Excel gap note), Payment exclusion justification, Security Controls & Hardening. |
| 8–9 | **5. Packaging, Deployment & Development Process** | Multi-stage Dockerfiles, `docker-compose.yml` topology (17 running + 9 one-shot containers, internal ports table), `.env` split, chronological development phases from Git history. |
| 9–10 | **6. Testing, Verification & Lessons Learned** | Unit/integration/MSW/E2E test inventory table (142 test files), live verified end-to-end checklist, Node `v22.12.0` vs `24` caveat, real integration bugs found & fixed. |
| 10–11 | **7. Individual Contributions, Limitations & Future Work** | Workstream A vs B table (`[PLACEHOLDER]` for any teammates not yet in Git), consolidated Gap / Future Work table (roles, PDF/Excel export, QR links, album categories, OpenAPI/AsyncAPI files, GitHub Actions CI, `sharp >= 0.35.5`, D-22 asymmetric JWT, D-17 per-service RabbitMQ users). |
| 11–12 | **8. References, Citations & AI Usage Disclosure** | Full citations for frameworks/libraries/Docker images/tools, plus mandatory **AI Tool Disclosure Table** (*which AI tool, what it was used for — e.g. scaffolding, debugging, documentation structuring, code review — and confirmation that team members reviewed and understand all submitted work*). |

---

## 11. Presentation (15 min) & Live Demo Cheat Sheet (Optional Appendix)

- **Suggested timing:** 2 min Problem & P11 scope → 4 min Component diagram, Provided/Required interfaces & Event-driven outbox → 5 min Live demo → 2 min Testing, bugs fixed & honest gaps → 2 min Tool outputs & Q&A.
- **Recommended live demo flow:**
  1. Show `docker compose ps` (17 healthy containers) & `/healthz`.
  2. Register → verify in **Mailpit (`:8025`)** → login at `http://localhost:8080`.
  3. Upload JPEG/PNG → show **MinIO (`:9001`)** + **RabbitMQ (`:15672`)** → refresh gallery to `READY` thumbnail & lightbox.
  4. Create album, attach photos, reorder, post comment & reply.
  5. Share album/photo publicly → open `/share/:token` in **Incognito** → show photo grid & lightbox; show negative security check (revoked link fails).
  6. Show `/notifications` & **Mailpit**, then `/reports` (KPIs, Recharts bar/pie charts, UTC date filter).

---

## 12. Academic Honesty & Citations Template

Include in the final document:
- **Synthetic / non-personal data statement:** All demo accounts, emails (captured locally in Mailpit), sample albums, comments, and uploaded test photos use synthetic/public test data only — no real personal user data is stored or transmitted externally.
- **AI tool disclosure table (required by Section 10 of assignment):**
  | AI Tool | Purpose Used | Human Review / Ownership Note |
  | --- | --- | --- |
  | `[PLACEHOLDER: e.g., Google Antigravity / ChatGPT / Claude]` | Architecture review, boilerplate/code assistance, debugging Docker/CRLF/share-token integration, drafting documentation outline & analysis brief | `[PLACEHOLDER: Confirm team reviewed, tested, modified, and understands every component]` |
- **Software & library citations:** Cite Node.js, Express, TypeScript, Prisma, PostgreSQL, Redis, RabbitMQ, MinIO, Sharp, Mailpit, Nginx, Docker/Docker Compose, React, Vite, Tailwind CSS, TanStack Query, React Hook Form, Zod, Recharts, Lucide, Vitest, Testing Library, MSW, Supertest, and Playwright with official documentation URLs.
