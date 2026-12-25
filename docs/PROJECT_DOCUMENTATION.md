# P11. Photo Gallery System — Software Component Design Project Documentation

**Course:** SWEG5107 — Software Component Design (5th Year Software Engineering)  
**Institution:** Addis Ababa Science and Technology University · Department of Software Engineering  
**Selected Project Option:** **P11. Photo Gallery System**  
**Repository:** `photo-gallery-system` (Branch verified at `develop` commit `a603472`, `2026-12-24`)  
**Contributing Team Members Verified in Repository:** Mahlet (`Mahi` — Workstream A + Frontend Foundation/Account) & Meaza Mulatu Tale (`Meaza` — Workstream B + Frontend Gallery/E2E)

---

## 1. Purpose, Scope, and Platform Overview

### 1.1 What the Platform Is

The **Photo Gallery System (P11)** is a **self-hosted, container-native, component-based web application** that enables users to register and verify accounts, organize photos into ordered albums, upload images with automatic asynchronous thumbnail and display-variant generation, comment on both photos and albums, share albums or individual photos securely with named users or via expiring public share links, receive event-driven email and in-app notifications, and monitor usage through event-projected activity and storage reports.

Instead of relying on hosted third-party platforms (such as Supabase or Cloudinary), the system runs **100% locally via Docker Compose** (`photo-gallery-infra`). Every domain capability is isolated into an independent **microservice** or **background worker** with strict database-per-service ownership, well-defined synchronous REST and asynchronous RabbitMQ event contracts, a stateless **API Gateway** behind an **Nginx** edge proxy, private S3-compatible object storage (**MinIO**), and a **React + TypeScript** single-page web application (`client/`).

### 1.2 Alignment with SWEG5107 Learning Outcomes

| Learning Outcome | Concrete Realization in P11 |
| --- | --- |
| **Identify components and define provided/required interfaces** | 11 deployable application components (9 backend services, 1 background worker, 1 SPA) plus 1 edge proxy and 5 infrastructure components, each with explicit HTTP/REST provided endpoints, RabbitMQ published/consumed event schemas, and isolated PostgreSQL/MinIO/Redis interfaces. |
| **Compose and integrate components, including reused components** | Hybrid composition combining synchronous REST mediation (Nginx → API Gateway → Services), point-to-point REST validation/access checks, and asynchronous event-driven choreography (Transactional Outbox → RabbitMQ → Idempotent Consumers), integrating OSS infrastructure and libraries (`PostgreSQL`, `Prisma`, `MinIO`, `Sharp`, `RabbitMQ`, `Redis`, `Mailpit`, `Nginx`, `Express`, `React`). |
| **Document component interfaces with a standard contract** | Detailed contract baseline in [`docs/MICROSERVICE_CONTRACTS.md`](MICROSERVICE_CONTRACTS.md) covering REST envelopes (`{ data, meta }` / `{ error }`), JWT claims, standard status codes, RabbitMQ event envelopes (`eventId`, `eventType`, `occurredAt`, `service`, `version`, `correlationId`, `data`), TypeScript interfaces, and service-level Zod schemas. *(Gap noted in Section 9 regarding machine-readable OpenAPI/AsyncAPI YAML export.)* |
| **Package and deploy components independently** | Multi-stage, non-root (`node`) `Dockerfile`s per service (`migrator` + `runtime` targets), `image-processing-worker`, and `client` Nginx image, all orchestrated by [`docker-compose.yml`](../docker-compose.yml) with dedicated health/readiness checks and startup dependency ordering. |
| **Use professional tools for version control, project management, design, and data analysis** | GitHub feature-branch workflow (`feature/*` → `develop` → `main`), Conventional Commits, pull-request reviews (`PR #10`–`PR #16`), shared architecture/ownership trackers ([`PROGRESS.md`](../PROGRESS.md), [`docs/FRONTEND_OWNERSHIP.md`](FRONTEND_OWNERSHIP.md)), plus Mermaid architecture/workflow models in documentation. *(External Section 3 tool status noted in Section 2.)* |

---

## 2. Tool Plan & Selection (Assignment Section 3)

Section 3 of the SWEG5107 guideline requires **at least two tools** from five industry categories (Repositories, Collaboration, Design, Data Analysis, Front-end Design) with a rationale. Below is the exact status of tools used and evidenced in this repository versus external deliverables required for final submission.

### 2.1 Chosen Tools and Rationale

| Category | Tool | Status in Repository | Why Chosen & How Used |
| --- | --- | --- | --- |
| **1. Repositories** | **Git & GitHub** (`GroupSixxx/photo-gallery-system`) | **Verified & Active** | Single shared team repository enforcing `main` (stable), `develop` (integration), and per-component `feature/*` branches (`feature/auth-service`, `feature/user-service`, `feature/album-service`, `feature/media-service`, `feature/comment-service`, `feature/sharing-service`, `feature/notification-service`, `feature/reporting-service`, `feature/image-processing-worker`, `feature/api-gateway`, `feature/frontend-foundation`, `feature/frontend-account`, `feature/frontend-gallery`). Enforces Conventional Commits, PR reviews (`#10`–`#16`), setup [`README.md`](../README.md), and disjoint file ownership rules ([`docs/FRONTEND_OWNERSHIP.md`](FRONTEND_OWNERSHIP.md)). *(Note: `.github/workflows/` GitHub Actions CI pipelines are not yet added to the repo.)* |
| **3. Design** | **Architecture & Workflow Modeling** *(Mermaid in Markdown; exportable to Microsoft Visio)* | **Documented in Repo** *(external `.vsdx` not stored in repo)* | Used to design service boundaries, REST/RabbitMQ interaction flows, transactional outbox pipelines, and deployment topology prior to coding ([`docs/MICROSERVICE_CONTRACTS.md`](MICROSERVICE_CONTRACTS.md), [`docs/DOCKER_INFRASTRUCTURE.md`](DOCKER_INFRASTRUCTURE.md), and Section 3 below). If **Microsoft Visio** is submitted as the second graded tool, Section 3 provides the exact 4 workflows ready for `.vsdx` export. |
| **5. Front-end Design** *(Recommended / External)* | **Figma** *(or equivalent external UI/Collaboration tool such as Trello/Jira)* | **Not stored in repo** | The assignment requires evidence of **at least two tools from Section 3** (e.g., **GitHub** + **Figma** / **Trello** / **Visio** / **Power BI**). Because `client/` is already built with a reusable design system in `client/src/shared/ui/` (Button, Card, Dialog, Tabs, Pagination, Badge, Avatar, Toast, Charts), attach your team's external **Figma** prototype link, **Trello/Jira** board, **Visio `.vsdx`** workflows, or **Power BI / Colab** export in Deliverable 3 alongside this GitHub repository. |
| **Container & Runtime Tooling** *(Supporting Engineering)* | **Docker & Docker Compose** | **Verified & Active** | Packages all 9 services, 8 Prisma migrators, 1 Sharp worker, 1 React/Nginx SPA, and 5 local backing stores reproducibly on `127.0.0.1` (`photo-gallery-infra`). |

---

## 3. System Workflows (Assignment Section 4 Reference)

The four core workflows below correspond to the four standard workflows specified in Section 4 of the SWEG5107 guideline (useful both for documentation and for Visio `.vsdx` submission).

### 3.1 Business Process Workflow — End-to-End User Lifecycle

```mermaid
flowchart LR
    A["Register Account - POST /api/v1/auth/register"] --> B["Receive Verification Email - Mailpit SMTP"]
    B --> C["Verify Email and Login - JWT Access and Refresh Token"]
    C --> D["Create Album and Update Profile"]
    D --> E["Upload Image Binary - POST /api/v1/media-items"]
    E --> F["Background Thumbnail and Display Generation - Sharp and MinIO"]
    F --> G["Organize Album Order and Post Comments or Replies"]
    G --> H["Share Privately or via Expiring Public Link"]
    H --> I["Email or In-App Notifications and Usage Reports"]
```

### 3.2 Component Interaction Workflow — Image Upload, Processing, and Sharing Access

```mermaid
sequenceDiagram
    autonumber
    actor User as Browser (React SPA)
    participant Edge as Nginx Edge (:8080)
    participant GW as API Gateway (:4000)
    participant Media as Media Service (:4004)
    participant MinIO as MinIO (photo-gallery)
    participant RMQ as RabbitMQ (media.events)
    participant Worker as image-processing-worker
    participant Sharing as Sharing Service (:4006)
    participant Notif as Notification Service (:4007)
    participant Report as Reporting Service (:4008)

    User->>Edge: POST /api/v1/media-items (multipart image + Bearer JWT)
    Edge->>GW: Proxy /api/v1/* (strip spoofed headers)
    GW->>Media: Forward + trusted X-Request-Id
    Media->>Media: Validate JWT + magic bytes + dimensions
    Media->>MinIO: PutObject originals/{ownerId}/{mediaId}/...
    Media->>Media: Tx: Insert MediaItem (PENDING) + Outbox events
    Media-->>User: 201 Created (mediaId, status=PENDING)

    Media->>RMQ: Outbox dispatcher publishes media.uploaded & media.processing_requested
    RMQ->>Worker: Deliver media.processing_requested (q.image-processing-worker.media-events)
    Worker->>MinIO: GetObject original
    Worker->>Worker: Sharp resize -> thumbnail (320px WebP) & display (1600px WebP), strip EXIF
    Worker->>MinIO: PutObject variants/{ownerId}/{mediaId}/{variant}.webp
    Worker->>Media: POST /internal/v1/media-items/{mediaId}/processing-results (INTERNAL_CALLBACK_TOKEN)
    Media->>Media: Tx: Mark READY + save MediaVariants + emit media.processing_completed
    RMQ->>Report: Update UserSummaryMetric & MediaProjection
    RMQ->>Notif: On media.processing_failed -> send Mailpit alert & persist Notification

    Note over User,Sharing: Anonymous Public Share View Flow
    User->>GW: GET /api/v1/media-items/{id}/content (X-Share-Token header)
    GW->>Media: Proxy request
    Media->>Sharing: POST /internal/v1/sharing/access-checks (INTERNAL_SERVICE_TOKEN)
    Sharing-->>Media: { allowed: true, grantedPermission: "VIEW" }
    Media->>MinIO: Stream variant bytes
    Media-->>User: 200 OK image/webp
```

### 3.3 Data Flow Workflow — Polyglot Persistence & Event-Driven Reporting

```mermaid
flowchart TD
    SPA["React SPA (client/)"] -->|HTTP JSON & Multipart| GW["API Gateway (:4000)"]

    subgraph Synchronous Ownership Databases ["Isolated Logical DBs in PostgreSQL 17 (No Cross-Service FKs)"]
        AuthDB[("auth_db: users, sessions, tokens, outbox")]
        UserDB[("user_db: profiles, preferences, auth_projection")]
        AlbumDB[("album_db: albums, album_media, outbox")]
        MediaDB[("media_db: media_items, variants, callbacks, outbox")]
        CommentDB[("comment_db: comments, outbox")]
        SharingDB[("sharing_db: shares, audits, outbox")]
        NotifDB[("notification_db: notifications, processed_events")]
        ReportDB[("reporting_db: summary, daily_activity, projections")]
    end

    GW --> AuthSvc["auth-service"] --> AuthDB
    GW --> UserSvc["user-service"] --> UserDB
    GW --> AlbumSvc["album-service"] --> AlbumDB
    GW --> MediaSvc["media-service"] --> MediaDB
    GW --> CommentSvc["comment-service"] --> CommentDB
    GW --> SharingSvc["sharing-service"] --> SharingDB
    GW --> NotifSvc["notification-service"] --> NotifDB
    GW --> ReportSvc["reporting-service"] --> ReportDB

    MediaSvc -->|Originals S3 API| MinIO[("MinIO Bucket photo-gallery")]
    Worker["image-processing-worker"] -->|Read original and Write WebP variants| MinIO

    AuthSvc -->|Outbox| RMQ[["RabbitMQ 4.0.5 (*.events)"]]
    AlbumSvc -->|Outbox| RMQ
    MediaSvc -->|Outbox| RMQ
    CommentSvc -->|Outbox| RMQ
    SharingSvc -->|Outbox| RMQ
    NotifSvc -->|Events| RMQ
    RMQ -->|q.*.events + .retry + .dlq| UserSvc
    RMQ -->|q.*.events + .retry + .dlq| Worker
    RMQ -->|q.*.events + .retry + .dlq| AlbumSvc
    RMQ -->|q.*.events + .retry + .dlq| CommentSvc
    RMQ -->|q.*.events + .retry + .dlq| SharingSvc
    RMQ -->|q.*.events + .retry + .dlq| NotifSvc
    RMQ -->|q.*.events + .retry + .dlq| ReportSvc
    AuthSvc -->|Rate limits| Redis[("Redis 7.4.2")]
    UserSvc -->|Rate limits| Redis
    AlbumSvc -->|Rate limits| Redis
    CommentSvc -->|Rate limits| Redis
    SharingSvc -->|Rate limits| Redis
    AuthSvc -->|SMTP :1025| Mailpit["Mailpit Local Email"]
    NotifSvc -->|SMTP :1025| Mailpit
```

### 3.4 Deployment & Integration Workflow

```mermaid
flowchart LR
    Dev["Feature Branch (feature/*)"] -->|typecheck + lint + test + build| PR["Pull Request and Review into develop"]
    PR -->|Merge --no-ff| DevBranch["develop Integration Branch"]
    DevBranch -->|docker compose build / up -d| Migrate["8 One-Shot Prisma Migrators + minio-init"]
    Migrate -->|service_completed_successfully| Runtime["9 Microservices + Worker + SPA (non-root Node and Alpine)"]
    Runtime -->|health /health/ready| Nginx["Nginx Edge (:8080) -> / SPA, /api Gateway, /internal 404"]
```

---

## 4. Component Design & Architecture (Assignment Section 5)

### 4.1 Architectural Overview & Component Count

The system exceeds the minimum requirement of 5 components by decomposing P11 into **11 deployable application components** (9 backend microservices + 1 background worker + 1 React SPA), behind **1 Nginx edge proxy**, supported by **5 containerized infrastructure components**:

- **Stateless Routing / Edge Layer:** `nginx` (`127.0.0.1:8080`), `api-gateway` (`:4000`)
- **Workstream A Core Services (Mahlet):** `auth-service` (`:4001`), `user-service` (`:4002`), `album-service` (`:4003`), `comment-service` (`:4005`), `sharing-service` (`:4006`)
- **Workstream B Media, Async & Gateway Services (Meaza):** `media-service` (`:4004`), `image-processing-worker` (background), `notification-service` (`:4007`), `reporting-service` (`:4008`), `api-gateway` (`:4000`)
- **Presentation Component (Shared Split):** `client` (React 19 SPA served internally via Nginx `:80`)

### 4.2 Detailed Component Catalog (Responsibility, Provided Interfaces, Required Interfaces, Owned Data)

#### Component 1: Nginx Edge (`infrastructure/nginx/`)
- **Responsibility:** Public HTTP entry point on `127.0.0.1:8080` unifying the SPA and backend API under one origin while blocking internal endpoints from external access.
- **Provided Interfaces:**
  - `GET /healthz` → edge JSON health check
  - `GET /*` → proxies SPA static bundle and React Router history fallback to `client:80`
  - `/api/*` → proxies REST requests to `api-gateway:4000` (`25m` upload cap on `POST /api/v1/media-items`, `1m` elsewhere; strips spoofed headers `X-User-Id`, `X-User-Email`, `X-User-Role`, `X-Service-Identity`, `X-Internal-Token`)
  - `/internal/*` → hard-blocked with `404 NOT_FOUND`
- **Required Interfaces:** `client:80`, `api-gateway:4000`.

#### Component 2: API Gateway (`services/api-gateway/`, Port `4000`)
- **Responsibility:** Stateless application gateway proxying `/api/v1/*` routes to domain microservices behind feature flags, generating trusted `X-Request-Id` UUIDs, normalizing timeout (`504`) and upstream (`502`) errors, enforcing CORS allow-lists and body size caps, and stripping spoofed client identity/internal headers.
- **Provided Interfaces:**
  - `GET /health`, `GET /health/ready` (aggregates readiness across enabled downstream services)
  - Conditional route proxies controlled by `ENABLE_*_ROUTE` env flags: `/api/v1/auth`, `/api/v1/users`, `/api/v1/albums`, `/api/v1/media-items`, `/api/v1/comments`, `/api/v1/sharing`, `/api/v1/notifications`, `/api/v1/reports`
  - `/internal/*` explicit `404` block
- **Required Interfaces:** HTTP downstream URLs of all 8 domain microservices.
- **Owned Database:** None (stateless).

#### Component 3: Authentication Service (`services/auth-service/`, Port `4001`)
- **Responsibility:** Sole owner of user credentials, registration, email verification tokens, password reset tokens, `bcryptjs` password hashing, HS256 JWT access token issuance, rotating opaque refresh sessions, Mailpit verification/reset email delivery, and reliable auth lifecycle event publication.
- **Provided Interfaces (REST `/api/v1/auth`):**
  - `POST /register`, `POST /login`, `POST /refresh`, `POST /logout`, `POST /logout-all`
  - `POST /verify-email`, `POST /resend-verification`, `POST /forgot-password`, `POST /reset-password`
  - `GET /me` (Bearer JWT)
  - `GET /health`, `GET /health/ready`
- **Provided Events (`auth.events` topic exchange via transactional outbox):** `auth.user.registered`, `auth.user.email_verified`, `auth.user.password_reset` *(and `auth.user.account_status_changed` reserved constant)*.
- **Required Interfaces:** `auth_db` (`auth_service` PostgreSQL role), Redis (per-endpoint rate limiters), RabbitMQ (`auth.events`), Mailpit SMTP (`mailpit:1025`).
- **Owned Schema Models:** `User`, `AuthSession`, `EmailVerificationToken`, `PasswordResetToken`, `AuthOutboxEvent`.

#### Component 4: User / Profile Service (`services/user-service/`, Port `4002`)
- **Responsibility:** Manages user profiles (`displayName`, `bio`), account preferences (`locale`, `notificationPreferences.emailEnabled`), read-only projections of Auth identity status, and internal notification contact resolution.
- **Provided Interfaces:**
  - Public REST (`/api/v1/users`): `GET /me`, `PATCH /me`, `GET /me/preferences`, `PATCH /me/preferences`, `GET /:userId`
  - Internal REST (`/internal/v1`): `GET /users/:userId/notification-contact` (authenticated via `INTERNAL_SERVICE_TOKEN` with `timingSafeEqual`)
  - `GET /health`, `GET /health/ready`
- **Required Interfaces:** `user_db` (`user_service`), Redis, RabbitMQ consumer (`q.user-service.auth-events` consuming `auth.events` with `.retry.1..5` + `.dlq`).
- **Owned Schema Models:** `Profile`, `UserPreference`, `AuthUserProjection`, `ProcessedAuthEvent`.

#### Component 5: Album Service (`services/album-service/`, Port `4003`)
- **Responsibility:** Exclusive authority for album metadata, album-media membership, and deterministic media ordering inside an album, plus outbox event publishing and media deletion cleanup.
- **Provided Interfaces:**
  - Public REST (`/api/v1/albums`): `GET /`, `POST /`, `GET /:albumId`, `PATCH /:albumId`, `DELETE /:albumId`, `GET /:albumId/media`, `POST /:albumId/media`, `PUT /:albumId/media/order`, `DELETE /:albumId/media/:mediaId`
  - Internal REST (`/internal/v1/albums`): `GET /:albumId/media/:mediaId` (`INTERNAL_SERVICE_TOKEN` membership check used by Media Service for shared-album viewing)
  - `GET /health`, `GET /health/ready`
- **Provided Events (`album.events` via outbox):** `album.created`, `album.updated`, `album.deleted`, `album.media_added`, `album.media_removed`, `album.media_reordered`.
- **Required Interfaces:** `album_db`, Redis, Media Service REST (validate media existence before membership add), Sharing Service REST (`POST /api/v1/sharing/access-checks` or internal access check for non-owner/public share-token reads), RabbitMQ consumer (`q.album-service.media-events` consuming `media.deleted`).
- **Owned Schema Models:** `Album`, `AlbumMedia`, `ProcessedMediaEvent`, `AlbumOutboxEvent` (with canonical PostgreSQL UUID advisory locks for concurrent add vs delete serialization).

#### Component 6: Media Service (`services/media-service/`, Port `4004`)
- **Responsibility:** Handles multipart image upload intake, magic-byte & dimension validation, private MinIO storage (`originals/*`), metadata/variant tracking, processing job dispatch via outbox, authenticated/public content streaming (`thumbnail`, `display`, `original`), orphan object cleanup on failure, and deletion lifecycle.
- **Provided Interfaces:**
  - Public REST (`/api/v1/media-items`): `POST /`, `GET /`, `GET /:mediaId`, `GET /:mediaId/content`, `DELETE /:mediaId`
  - Internal REST (`/internal/v1`): `POST /media-items/:mediaId/processing-results` (authenticated via `INTERNAL_CALLBACK_TOKEN` with `timingSafeEqual` for worker completion/failure callbacks)
  - `GET /health`, `GET /health/ready`
- **Provided Events (`media.events` via outbox):** `media.uploaded`, `media.processing_requested`, `media.processing_completed`, `media.processing_failed`, `media.deleted`.
- **Required Interfaces:** `media_db`, MinIO S3 API (`@aws-sdk/client-s3` with `media_service` least-privilege policy), RabbitMQ (`media.events`), Sharing Service (`access-checks`), Album Service (`GET /internal/v1/albums/:albumId/media/:mediaId`).
- **Owned Schema Models:** `MediaItem`, `MediaVariant`, `MediaProcessingCallback`, `MediaOutboxEvent`.

#### Component 7: Image Processing Worker (`workers/image-processing-worker/`)
- **Responsibility:** Stateless background processor consuming `media.processing_requested` from RabbitMQ, optimizing images with **Sharp** (auto-orientation from EXIF, stripping EXIF/GPS metadata, `320px` thumbnail WebP @ q80 and `1600px` display WebP @ q82 without upscaling), writing variants to MinIO, and reporting results via authenticated HTTP callback.
- **Provided Interfaces:** None (no HTTP API, no PostgreSQL database).
- **Required Interfaces:** RabbitMQ consumer (`q.image-processing-worker.media-events` with `.retry.1..5` + `.dlq`), MinIO (`image_worker` policy: `s3:GetObject` on `originals/*`, `s3:PutObject` on `variants/*`), Media Service internal callback (`POST /internal/v1/media-items/:mediaId/processing-results` with `INTERNAL_CALLBACK_TOKEN`).

#### Component 8: Comment Service (`services/comment-service/`, Port `4005`)
- **Responsibility:** Manages comments and nested replies (`parentId`) on `ALBUM` and `MEDIA` targets, verifies target existence and caller `COMMENT` permissions, performs recursive soft deletion, and ignores deleted targets via tombstone deduplication.
- **Provided Interfaces:**
  - Public REST (`/api/v1/comments`): `GET /`, `POST /`, `GET /:commentId`, `PATCH /:commentId`, `DELETE /:commentId`
  - `GET /health`, `GET /health/ready`
- **Provided Events (`comment.events` via outbox):** `comment.created`, `comment.updated`, `comment.deleted`.
- **Required Interfaces:** `comment_db`, Redis, Album Service & Media Service REST (target validation), Sharing Service REST (`COMMENT` access verification for non-owners), RabbitMQ consumer (`album.deleted` / `media.deleted`).
- **Owned Schema Models:** `Comment`, `ProcessedTargetEvent`, `CommentOutboxEvent`.

#### Component 9: Sharing Service (`services/sharing-service/`, Port `4006`)
- **Responsibility:** Owns user-to-user grants and expiring public link shares on `ALBUM` and `MEDIA` resources, enforces `VIEW < COMMENT < EDIT` permission hierarchy, stores only SHA-256 `tokenHash` for public links, records audit entries (`ShareAccessAudit`), evaluates cross-service access decisions, and revokes shares on resource deletion.
- **Provided Interfaces:**
  - Public REST (`/api/v1/sharing`): `GET /shares`, `GET /shares/incoming`, `POST /shares`, `GET /shares/:shareId`, `PATCH /shares/:shareId`, `DELETE /shares/:shareId`, `POST /public/resolve`, `POST /access-checks`
  - Internal REST (`/internal/v1`): `POST /sharing/access-checks` (`INTERNAL_SERVICE_TOKEN` for anonymous public share checks + service evaluation)
  - `GET /health`, `GET /health/ready`
- **Provided Events (`sharing.events` via outbox):** `sharing.created`, `sharing.updated`, `sharing.revoked`.
- **Required Interfaces:** `sharing_db`, Redis, Album Service & Media Service REST (verify resource existence & ownership before creating grants), RabbitMQ consumers (`album.deleted`, `media.deleted`).
- **Owned Schema Models:** `Share`, `ShareAccessAudit`, `ProcessedTargetEvent`, `SharingOutboxEvent`.

#### Component 10: Notification Service (`services/notification-service/`, Port `4007`)
- **Responsibility:** Consumes domain events (`media.processing_failed`, `sharing.created`, `sharing.revoked`, `comment.created` — explicitly excluding Auth credential emails per D-12), skips self-actions and opted-out users, renders HTML-escaped email via Mailpit SMTP, persists notification inbox records, and emits delivery telemetry events.
- **Provided Interfaces:**
  - Public REST (`/api/v1/notifications`): `GET /`, `PATCH /:notificationId/read`
  - `GET /health`, `GET /health/ready`
- **Provided Events (`notification.events`):** `notification.created`, `notification.sent`, `notification.failed`.
- **Required Interfaces:** `notification_db`, Mailpit SMTP (`mailpit:1025`), User Service internal REST (`GET /internal/v1/users/:userId/notification-contact` via `INTERNAL_SERVICE_TOKEN`), RabbitMQ consumers (`q.notification-service.<domain>-events` + `.retry.1..5` + `.dlq`).
- **Owned Schema Models:** `Notification`, `ProcessedEvent`.

#### Component 11: Reporting Service (`services/reporting-service/`, Port `4008`)
- **Responsibility:** Read-only CQRS-style analytics projection service consuming domain events across 6 RabbitMQ exchanges into materialized summary, daily activity, and resource projections scoped to the authenticated user (`req.auth.sub`, D-14).
- **Provided Interfaces (REST `/api/v1/reports`):**
  - `GET /summary` (counts + original/variant/total storage bytes)
  - `GET /activity?from=&to=&page=&limit=` (paginated UTC daily activity metrics)
  - `GET /storage` (storage breakdown by MIME type and processing status)
  - `GET /health`, `GET /health/ready`
- **Provided Events:** None (read-only consumer).
- **Required Interfaces:** `reporting_db`, RabbitMQ consumers (`auth.events`, `album.events`, `media.events`, `comment.events`, `sharing.events`, `notification.events` with `.retry.1..5` + `.dlq`).
- **Owned Schema Models:** `ProcessedEvent`, `UserSummaryMetric`, `DailyActivityMetric`, `AlbumProjection`, `MediaProjection`, `ShareProjection`, `CommentProjection`.

#### Component 12: Frontend Single-Page Application (`client/`)
- **Responsibility:** React 19 + TypeScript + Vite 8 + Tailwind CSS 4 client built into a dedicated internal Nginx static image (`client:80`), communicating strictly with `/api/v1/*` via Nginx edge.
- **Feature Modules:**
  - `auth` (`/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password`)
  - `profile` (`/settings/profile`, `/settings/account`)
  - `notifications` (`/notifications`)
  - `media` (`/gallery`, `/media/:mediaId`, multi-file upload queue with progress, lightbox, authenticated `fetchBlob` image rendering)
  - `albums` (`/albums`, `/albums/:albumId`, create/edit/delete, media picker & reordering)
  - `comments` (`CommentSection` embedded inside album & media detail views)
  - `sharing` (`/shared`, `/share/:token` public album & media viewer sending `X-Share-Token` header)
  - `reporting` (`/reports` overview cards, Recharts format/status charts, filterable activity table)

---

### 4.3 UML Component Diagram (Provided & Required Interfaces)

Below is the system-wide component diagram illustrating provided interfaces (`(([Provided]))`), required dependencies (`-->`), and clear separation between edge/gateway mediation, synchronous service REST calls, MinIO binary storage, and asynchronous RabbitMQ event flows.

```mermaid
flowchart TB
    Browser["Component: client (React 19 SPA)"]
    Nginx["Component: Nginx Edge (:8080)"]
    GW["Component: api-gateway (:4000)"]

    Auth["Component: auth-service (:4001)"]
    User["Component: user-service (:4002)"]
    Album["Component: album-service (:4003)"]
    Media["Component: media-service (:4004)"]
    Comment["Component: comment-service (:4005)"]
    Sharing["Component: sharing-service (:4006)"]
    Notif["Component: notification-service (:4007)"]
    Report["Component: reporting-service (:4008)"]
    Worker["Component: image-processing-worker"]

    MinIO[("MinIO S3 Storage - photo-gallery")]
    RMQ[["RabbitMQ Event Bus - *.events exchanges"]]
    Mailpit["Mailpit SMTP (:1025)"]
    PG[("PostgreSQL 17 - 8 Isolated DBs")]
    Redis[("Redis 7.4.2 - Rate Limiting")]

    Browser -->|"HTTP / and /api/v1/*"| Nginx
    Nginx -->|"HTTP /"| Browser
    Nginx -->|"REST /api/v1/* (blocks /internal/*)"| GW

    GW -->|"REST /api/v1/auth"| Auth
    GW -->|"REST /api/v1/users"| User
    GW -->|"REST /api/v1/albums"| Album
    GW -->|"REST /api/v1/media-items"| Media
    GW -->|"REST /api/v1/comments"| Comment
    GW -->|"REST /api/v1/sharing"| Sharing
    GW -->|"REST /api/v1/notifications"| Notif
    GW -->|"REST /api/v1/reports"| Report

    Album -->|"validate media"| Media
    Album -->|"access check"| Sharing
    Media -->|"access check"| Sharing
    Media -->|"album membership"| Album
    Comment -->|"validate target"| Album
    Comment -->|"validate target"| Media
    Comment -->|"COMMENT check"| Sharing
    Sharing -->|"verify ownership"| Album
    Sharing -->|"verify ownership"| Media
    Notif -->|"internal contact lookup"| User
    Worker -->|"internal processing callback"| Media

    Media -->|"Put/Get/Delete originals and variants"| MinIO
    Worker -->|"Get originals / Put variants"| MinIO

    Auth -->|"Publish events"| RMQ
    Album -->|"Publish events"| RMQ
    Media -->|"Publish events"| RMQ
    Comment -->|"Publish events"| RMQ
    Sharing -->|"Publish events"| RMQ
    Notif -->|"Publish events"| RMQ

    RMQ -->|"Subscribe durable queues"| User
    RMQ -->|"Subscribe durable queues"| Album
    RMQ -->|"Subscribe durable queues"| Comment
    RMQ -->|"Subscribe durable queues"| Sharing
    RMQ -->|"Subscribe durable queues"| Worker
    RMQ -->|"Subscribe durable queues"| Notif
    RMQ -->|"Subscribe durable queues"| Report

    Auth -->|"SMTP email"| Mailpit
    Notif -->|"SMTP email"| Mailpit
    Auth -->|"Exclusive DB role"| PG
    User -->|"Exclusive DB role"| PG
    Album -->|"Exclusive DB role"| PG
    Media -->|"Exclusive DB role"| PG
    Comment -->|"Exclusive DB role"| PG
    Sharing -->|"Exclusive DB role"| PG
    Notif -->|"Exclusive DB role"| PG
    Report -->|"Exclusive DB role"| PG
    Auth -->|"Rate limit store"| Redis
    User -->|"Rate limit store"| Redis
    Album -->|"Rate limit store"| Redis
    Comment -->|"Rate limit store"| Redis
    Sharing -->|"Rate limit store"| Redis
```

---

### 4.4 Reused Components & Evaluation Rationale (Chapter 5 Criteria)

Every third-party library and infrastructure component was evaluated against **functional fit, license/local-first compatibility (zero external SaaS), maturity/community support, type safety, security defaults, and operational footprint**:

| Reused Component / Library | Layer | Selection Rationale (Chapter 5 Evaluation Criteria) |
| --- | --- | --- |
| **PostgreSQL 17.4 (`postgres:17.4-alpine`)** | Data Store | Proven ACID transactions, UUID & `timestamptz` support, partial unique indexes, transaction-scoped advisory locks (`hashtextextended`), and role-based logical database isolation (8 roles/DBs in one container). |
| **Prisma ORM 6.19.3 (`@prisma/client`)** | Data Access | Compile-time TypeScript model generation per service, repeatable SQL migrations (`migrator` container targets), and safe parameterized queries preventing SQL injection. |
| **MinIO (`alpine/minio`) + `@aws-sdk/client-s3`** | Object Storage | Self-hosted drop-in S3-compatible object storage replacing cloud Cloudinary; uses standard AWS SDK v3 path-style client with scoped IAM-style bucket policies (`media-service-policy.json`, `image-worker-policy.json`). |
| **Sharp (`^0.33.5`)** | Image Processing | Industry-standard `libvips`-backed Node image processor; supports fast WebP conversion, EXIF auto-orientation + metadata stripping, and pixel/dimension limits against decompression bombs. |
| **RabbitMQ 4.0.5 + `amqplib`** | Event Bus | Mature AMQP broker supporting durable topic exchanges, publisher confirms, manual `ack`/`nack`, TTL retry queues (`.retry.1..5`), and DLQs (`.dlq`). Chosen over Kafka for lightweight local footprint. |
| **Redis 7.4.2 + `ioredis` + `rate-limit-redis`** | Caching / Rate Limiting | Atomic shared rate-limit counters across routes (`express-rate-limit` + `rate-limit-redis`) configured with AOF persistence and `noeviction` memory policy. |
| **Mailpit (`axllent/mailpit`) + `nodemailer`** | Local Email | Zero-config local SMTP capture and inspection UI (`/livez` healthcheck + JSON message query API used in `scripts/e2e-smoke.mjs`) eliminating external SMTP risk. |
| **Express 5.3 + Helmet 9 + Zod 4.6** | Service Framework | Lightweight HTTP composition, secure HTTP headers by default (`helmet`), strict runtime schema parsing (`zod`) aligned with TypeScript types, and centralized async error propagation. |
| **`jsonwebtoken` + `bcryptjs`** | Security | Standard HS256 JWT verification (`typ`, `iss`, `aud`, `exp`) and adaptive salted password hashing (`bcryptjs`) combined with Node `crypto.timingSafeEqual` for internal service tokens. |
| **React 19 + Vite 8 + TanStack Query + Recharts + Tailwind CSS 4** | Frontend | Component-driven UI primitives, declarative server-state caching & single-flight token refresh (`@tanstack/react-query`), form validation (`react-hook-form` + `zod`), and SVG reporting charts (`recharts`). |
| **Vitest + React Testing Library + MSW + Playwright** | Verification | Fast unit/component test runner, realistic API mocking (`msw`) without network flakiness, and real Chromium browser E2E testing against Docker Compose. |

---

### 4.5 Composition Styles & Integration Patterns

1. **Composition Styles:**
   - **Hierarchical / Mediated Composition:** External requests flow `Browser -> Nginx (:8080) -> api-gateway (:4000) -> Owning Microservice`, centralizing TLS/origin presentation, request-ID generation (`X-Request-Id`), header sanitization, CORS, and payload size bounds.
   - **Layered Internal Service Composition:** Every microservice follows the strict 6-layer pattern mandated by [`docs/DEVELOPMENT_STANDARDS.md`](DEVELOPMENT_STANDARDS.md): `routes -> middleware & zod validators -> controllers -> services -> repositories -> Prisma`.
   - **Event-Driven Composition:** Cross-domain side effects (user projection creation, media processing triggers, deletion cleanup tombstones, email notifications, analytics projections) are decoupled asynchronously via RabbitMQ topic exchanges and the **Transactional Outbox Pattern**.

2. **Integration Patterns:**
   - **Loose Coupling (Publish–Subscribe via Transactional Outbox):** Services persist state changes and outbox rows in a single PostgreSQL ACID transaction; a background dispatcher publishes with publisher confirms, lease fencing, and exponential backoff. Consumers deduplicate using `event_id` primary-key tables (`ProcessedEvent` / `ProcessedAuthEvent` / `ProcessedTargetEvent` / `ProcessedMediaEvent`) and route transient failures through `.retry.1..5` to `.dlq`.
   - **Direct Point-to-Point Synchronous REST (Internal Network):** Used strictly where immediate consistency or authorization decisions are mandatory before mutating/returning data (e.g., Comment validating targets against Album/Media, Media/Album checking non-owner or public-share access via Sharing `POST /internal/v1/sharing/access-checks`, Worker callback to Media, Notification contact lookup from User Service).
   - **Shared Design System Composition (Frontend):** `client/src/shared/` freezes `httpClient` (including `uploadWithProgress` and `fetchBlob` for authenticated/share-token media rendering), `AuthProvider`, `FeatureRoutes` contracts, and `shared/ui` primitives, allowing vertical slices (`auth`, `profile`, `notifications`, `albums`, `media`, `comments`, `sharing`, `reporting`) to compose cleanly without circular dependencies.

---

### 4.6 Independent Packaging & Containerization

Every deployable component has its own `Dockerfile` using multi-stage builds and an unprivileged `node` user (`USER node`). Stateful services separate schema migration into dedicated one-shot Compose services (`*-service-migrate`, `condition: service_completed_successfully`) so application containers run migrations cleanly before serving traffic.

[`docker-compose.yml`](../docker-compose.yml) (project `photo-gallery-infra`) wires **27 Compose service definitions** on private network `photo-gallery-internal` with host ports bound exclusively to `127.0.0.1`:
- **5 Infrastructure containers:** `postgres` (`:5436`), `redis` (`:6380`), `rabbitmq` (`:5672` / `:15672`), `minio` (`:9000` / `:9001`), `mailpit` (`:1025` / `:8025`)
- **2 Edge/UI containers:** `nginx` (`:8080`), `client` (internal `:80`)
- **1 One-shot MinIO bootstrapper:** `minio-init` (applies `infrastructure/minio/media-service-policy.json` and `image-worker-policy.json`)
- **8 One-shot Prisma migrators:** `auth-service-migrate` through `reporting-service-migrate`
- **10 Backend runtime containers:** `api-gateway` (`:4000`), `auth-service` (`:4001`), `user-service` (`:4002`), `album-service` (`:4003`), `media-service` (`:4004`), `comment-service` (`:4005`), `sharing-service` (`:4006`), `notification-service` (`:4007`), `reporting-service` (`:4008`), `image-processing-worker`

*Verified on `2026-12-24` via `docker compose ps`: all 18 long-running containers (5 infrastructure + `client` + `nginx` + `api-gateway` + 8 backend microservices + `image-processing-worker`) were running and reporting `(healthy)` (worker running without HTTP port).*

---

## 5. Common Features Required by SWEG5107 (Assignment Section 6)

| Common Feature | How Implemented in P11 | Verified Gaps / Scope Notes |
| --- | --- | --- |
| **1. Notification Component** (`notification-service`) | Consumes `media.processing_failed`, `sharing.created`, `sharing.revoked`, `comment.created`; skips self-actions & disabled preferences (fetched via `user-service` internal API); renders HTML-escaped email via **Mailpit** (`mailpit:1025`); stores in-app history in `notification_db`; exposes `GET /api/v1/notifications` & `PATCH /api/v1/notifications/:id/read`; frontend `/notifications` page polls & marks read. Auth verification/reset emails stay in `auth-service` (D-12). | Email only (no SMS/WebSocket push); local Mailpit capture by design. |
| **2. Report Management Component** (`reporting-service`) | Event-driven projections across 6 domain exchanges into `reporting_db` (`UserSummaryMetric`, `DailyActivityMetric`, `AlbumProjection`, `MediaProjection`, `ShareProjection`, `CommentProjection`); exposes `GET /api/v1/reports/summary`, `/storage`, `/activity?from=&to=&page=&limit=`; frontend `/reports` renders overview cards, Recharts storage-by-MIME and status breakdown charts, and date-filtered activity table. | **Gap vs Guideline:** Reports are returned as interactive JSON UI/charts and tables; **PDF / Excel export is not yet implemented**. Also scoped strictly to authenticated user's own data (`D-14` system-wide admin report deferred). |
| **3. Payment Integration** | Guideline Table P11 lists Payment Integration as **Optional** (*"photo prints or premium storage"*). Intentionally omitted in P11 v1 so all core gallery, storage, and sharing features remain free and self-hosted. | Not applicable for core P11 scope (no real or mock payment adapter needed). |
| **4. Authentication & Roles** (`auth-service` + `sharing-service`) | Full registration, `bcryptjs` hashing, Mailpit email verification, HS256 JWT (`15m` TTL), opaque rotating refresh sessions, logout/logout-all, password reset, and per-endpoint Redis rate limits. Authorization enforces **Owner vs Shared Collaborator (`EDIT` / `COMMENT` / `VIEW`) vs Anonymous Public Share Link Viewer**. | **Nuance vs Guideline:** `auth-service` issues standard user accounts without a global `ADMIN` role flag; access control distinguishes **resource owners**, **shared-grant roles (`EDIT`, `COMMENT`, `VIEW`)**, and **anonymous token viewers** rather than system-wide admin roles (`D-13`/`D-14`). |

---

## 6. Verification & Testing Evidence (Assignment Section 5 & 9)

### 6.1 Directly Executed Checks on Workspace (`2026-12-22` / `2026-12-24`)

The following suites were executed directly against local workspace packages and local PostgreSQL/Redis/RabbitMQ test databases (`*_db_test`):

| Component | Command Executed | Directly Observed Result |
| --- | --- | --- |
| **Frontend (`client/`)** | `npm test` (`vitest run`) | **15 test files passed · 37 tests passed** (Auth, Profile, Notifications, Albums, Media, Comments, Sharing, Reporting, Routing Guards, HTTP Client via RTL + MSW) |
| **Album Service** | `npm run typecheck && npm test` | **22 test files passed · 113 tests passed** (unit + real `album_db_test` concurrency/canonical UUID lock & outbox tests) |
| **User Service** | `npm run typecheck && npm run test:unit && npm run test:integration` | **Unit: 12 files / 65 passed · Integration: 8 files / 43 passed** (`108` total tests covering auth events, profiles, preferences, health, rate limit) |
| **Sharing Service** | `npm run typecheck && npm test` | **21 test files passed · 64 tests passed** (expired share atomic recreation, `VIEW<COMMENT<EDIT`, public token hashing, audit, RabbitMQ retry/DLQ) |
| **Notification Service** | `npm run typecheck && npm test` | **2 unit files passed · 13 tests passed** (D-12 exclusion, HTML escaping, opt-out `SKIPPED`, retry/DLQ, HTTP ownership) |
| **Media Service** | `prisma validate/generate`, `typecheck`, `lint`, `build`, `npm test` | **4 unit files passed · 21 tests passed**; **`tests/integration/media-flow.test.ts` (1 test) skipped** because `RUN_MEDIA_INTEGRATION=true` requires live MinIO scoped test credentials in `.env.test` |
| **Compose Stack Runtime** | `docker compose ps` + `docker compose --env-file .env.example config --quiet` | Compose config valid (exit `0`); **all 18 runtime containers running and healthy** on `photo-gallery-infra` |

### 6.2 Additional Test Suites & E2E Artifacts Present in Repository

- **Backend suites running via Docker / host `npm install`** *(dependencies not installed on host `node_modules/` outside Docker, test files verified on disk and tracked in [`PROGRESS.md`](../PROGRESS.md))*:
  - `auth-service`: **19 test files** under `services/auth-service/tests/` (README/PROGRESS baseline: 113/113 tests passing across unit + PostgreSQL/Redis/RabbitMQ/Mailpit integration)
  - `comment-service`: **22 test files** under `services/comment-service/tests/` (recursive soft deletion, advisory lock vs target deletion, RabbitMQ DLQ, fail-closed Redis rate limiting)
  - `reporting-service`: **2 test files** under `services/reporting-service/tests/` (9 unit tests per PROGRESS)
  - `image-processing-worker`: **3 test files** under `workers/image-processing-worker/tests/` (11 unit tests per PROGRESS)
  - `api-gateway`: **1 test file** under `services/api-gateway/tests/` (7 unit tests per PROGRESS)
- **End-to-End Suites:**
  - [`scripts/e2e-smoke.mjs`](../scripts/e2e-smoke.mjs): automated HTTP smoke script exercising Nginx `/healthz`, `/internal/*` `404` isolation, registration, Mailpit token extraction, email verification, login, and downstream gateway routes.
  - [`client/e2e/gallery-flows.spec.ts`](../client/e2e/gallery-flows.spec.ts): Playwright Chromium smoke spec covering public route guards and live Gallery/Albums/Shared/Reports flows (`2/2` passed on `2026-12-24` per [`PROGRESS.md`](../PROGRESS.md)).

---

## 7. Team Contributions & Git History (Assignment Section 10)

Repository contributor counts (`git shortlog -sn --no-merges develop`) show active commits from both workstream leads (`Mahi`: 20 commits; `Meaza Mulatu Tale`: 9 commits across feature branches and PRs `#10`–`#16`):

| Team Member | Backend Ownership | Frontend & Integration Ownership |
| --- | --- | --- |
| **Mahlet (`Mahi`)** | `auth-service` + Transactional Outbox reliability, `user-service`, `album-service`, `comment-service`, `sharing-service` | `client/` Foundation (`A1`–`A13`, `shared/api`, `shared/auth`, `shared/ui`), Auth UI, Profile/Settings UI, Notifications UI, Compose/Nginx shared docs & `PROGRESS.md` |
| **Meaza Mulatu Tale (`Meaza`)** | `media-service` + MinIO least-privilege policies, `image-processing-worker`, `notification-service`, `reporting-service`, `api-gateway` | Albums UI, Media Gallery/Upload/Lightbox UI, `CommentSection`, Sharing/Public Share UI, Reporting Dashboard UI, `client/e2e/` Playwright E2E, `scripts/e2e-smoke.mjs` |

---

## 8. Deliverables & Grading Rubric Checklist (Assignment Sections 8 & 9)

| Deliverable / Criterion | Marks | Current Readiness & Evidence | Action Remaining Before Final Submission |
| --- | --- | --- | --- |
| **Component Design** (interfaces, contracts, composition, reuse) | 8 | 11 app components + 5 infra stores, `docs/MICROSERVICE_CONTRACTS.md`, Mermaid diagrams, reuse evaluation | Export UML Component Diagram + 4 workflows into Visio/PDF if required; optionally generate OpenAPI/AsyncAPI YAML specs |
| **Implementation & Code Quality** | 7 | All 9 services, worker, Nginx/gateway, and React SPA implemented in strict TypeScript + ESLint + Zod + Prisma | Confirm `ENABLE_SHARING_ROUTE` / security review (`D-16` / `D-22`) & optionally add PDF/Excel report export + QR share code if desired for P11 |
| **Testing** | 2 | Unit, DB/RabbitMQ/Redis/Mailpit integration, MSW frontend (`37/37`), Playwright E2E (`2/2`), `e2e-smoke.mjs` | Provision `services/media-service/.env.test` + run `minio-init` so `media-flow.test.ts` runs unskipped; push remaining local `develop` commits to `origin/develop` |
| **Use of Selected Tools** (at least 2 from Section 3) | 6 | **GitHub** (branches, PRs #10–#16, commits, docs) verified | Add `.github/workflows/` CI (optional) & attach/link at least **one additional Section 3 tool** output (e.g., **Figma** mockups, **Trello/Jira** board, **Visio** `.vsdx`, or **Power BI / Colab** export) |
| **Project Documentation** | 3 | Root `README.md`, `docs/*`, service `README.md`s, and this 8–12 page `docs/PROJECT_DOCUMENTATION.md` | Convert/export this document (with rendered diagrams & team/citation metadata) to final PDF/DOCX report if instructor requires hard/soft copy |
| **Presentation & Live Demo** | 4 | Full `docker compose up -d` stack healthy on `http://localhost:8080` with Mailpit (`:8025`), RabbitMQ UI (`:15672`), MinIO (`:9001`) | Prepare 15-minute walkthrough script demonstrating register -> verify in Mailpit -> upload -> Sharp thumbnail -> album/comment/public share -> notification -> report |

---

## 9. Known Limitations, Technical Debt & Academic Honesty Citations

### 9.1 Open Gaps & Honest Technical Limitations

1. **Machine-readable API Contracts:** Endpoints and event payloads are documented thoroughly in [`docs/MICROSERVICE_CONTRACTS.md`](MICROSERVICE_CONTRACTS.md) and enforced via runtime Zod schemas, rather than standalone `openapi.yaml` / `asyncapi.yaml` files.
2. **Reporting Export & P11 Extras:** Reporting currently exposes JSON APIs and interactive Recharts dashboards (`summary`, `storage`, `activity`) without PDF/Excel export; public shares generate `/share/:token` links without QR code rendering; albums use `title`/`description` without a separate `category` enum column.
3. **Symmetric JWT (`HS256`) & Shared Internal Token (`D-16` / `D-22`):** Services verify access JWTs using shared `JWT_SECRET` and authenticate internal calls (`/internal/v1/*`) using `INTERNAL_SERVICE_TOKEN` / `INTERNAL_CALLBACK_TOKEN` rather than asymmetric RS256/EdDSA keys and short-lived per-service tokens. Access tokens remain valid up to their 15-minute `exp` after logout.
4. **RabbitMQ Shared Account (`D-17`):** [`infrastructure/rabbitmq/SECURITY_TOPOLOGY.md`](../infrastructure/rabbitmq/SECURITY_TOPOLOGY.md) defines per-service least-privilege RabbitMQ permissions, while local Compose currently uses a single application RabbitMQ user (`guest` removed).
5. **Git Sync State & Untracked Directories:** Local `develop` contains unpushed test/merge updates (`a603472`, `f189975`) relative to `origin/develop`; untracked `shared/` and legacy `supabase/` directories exist locally in the workspace and are excluded from the active local-only architecture.
6. **External Section 3 Tool Evidence:** GitHub is fully evidenced inside this repo; a second Section 3 tool deliverable (Visio, Figma, Trello/Jira, or Power BI/Colab) should be linked/bundled with the final submission package.

### 9.2 Citations — Reused Components, Libraries, and Data

- **Runtime & Data Infrastructure:** PostgreSQL 17.4, Redis 7.4.2, RabbitMQ 4.0.5, MinIO (`alpine/minio`), Mailpit (`axllent/mailpit`), Nginx 1.27.4, Docker & Docker Compose.
- **Backend Libraries:** Node.js, Express 5, TypeScript 5.9, Prisma ORM 6 (`@prisma/client`), Zod 4, `amqplib`, `@aws-sdk/client-s3`, Sharp (`libvips`), `multer`, `ioredis`, `express-rate-limit`, `rate-limit-redis`, `jsonwebtoken`, `bcryptjs`, `nodemailer`, `helmet`, `cors`, `dotenv`.
- **Frontend & Testing Libraries:** React 19, React Router DOM 7, Vite 8, Tailwind CSS 4, TanStack Query 5, React Hook Form + `@hookform/resolvers`, `lucide-react`, Recharts 3, Vitest 5, Testing Library (`@testing-library/react`), Mock Service Worker (`msw`), Supertest, Playwright.
- **Data & AI Attribution Statement:** All accounts, albums, comments, shares, and images used during testing and live browser verification are **synthetic local test data** stored only in local Docker volumes (no real personal data). AI engineering assistants were used for architecture review, contract verification, boilerplate/test scaffolding, and documentation synthesis under developer review and verification.
