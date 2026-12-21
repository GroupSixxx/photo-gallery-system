# Development Standards — Photo Gallery System

These standards apply to every service, worker, and the frontend in this repository. They are
intended to keep a multi-service codebase consistent, predictable, and easy to review.

---

## 1. Naming Conventions

### 1.1 Directories and files

| Kind | Convention | Example |
| --- | --- | --- |
| Top-level directories | `kebab-case`, plural where they hold many items | `services/`, `workers/`, `docs/` |
| Service and worker directories | `kebab-case`, suffixed with the role | `auth-service/`, `image-processing-worker/` |
| Source files (TypeScript) | `kebab-case` | `album.service.ts`, `auth.middleware.ts` |
| React component files | `PascalCase` | `AlbumCard.tsx`, `UploadDialog.tsx` |
| React hooks and utilities | `camelCase` | `useAuth.ts`, `formatDate.ts` |
| Test files | `<subject>.test.ts` / `<subject>.spec.ts` | `album.service.test.ts` |
| Infrastructure folders | `kebab-case` | `infrastructure/` subfolders: `postgres/`, `nginx/`, `rabbitmq/`, `minio/` |

Rules:

- Each file has one clear primary export. Avoid catch-all files such as `misc.ts` or `helpers.ts`.
- Group by feature/domain inside a service rather than by technical type at the top level when a
  service grows large.
- Do not mix naming styles in the same directory.

### 1.2 Functions, variables, classes, types

| Kind | Convention | Example |
| --- | --- | --- |
| Functions and variables | `camelCase`, descriptive verb phrases | `createAlbum()`, `isOwner`, `remainingUploads` |
| Classes | `PascalCase` | `AlbumRepository`, `TokenService` |
| Types, interfaces, enums | `PascalCase`; interfaces are not prefixed with `I` | `Album`, `CreateAlbumInput`, `MediaStatus` |
| Constants | `SCREAMING_SNAKE_CASE` | `MAX_UPLOAD_BYTES`, `DEFAULT_PAGE_SIZE` |
| Booleans | `is`, `has`, `can`, `should` prefix | `isPublic`, `hasAccess` |
| Async functions | verb describing the operation; no `Async` suffix | `publishEvent()` |
| Environment variables | `SCREAMING_SNAKE_CASE`, prefixed per service where it helps | `AUTH_DATABASE_URL`, `JWT_SECRET`, `REDIS_URL` |
| Database models (Prisma) | `PascalCase` singular model, `@@map` to snake_case table | `model Album { @@map("albums") }` |

Rules:

- Names must describe intent. Avoid abbreviations except well-known ones (`id`, `url`, `db`).
- Do not use single-letter names outside short lambdas and loop indices.
- Prefer explicit units in names: `maxFileSizeBytes`, `timeoutMs`, `expiresInSeconds`.

### 1.3 API endpoint naming

- Base path: `/api/v1/<resource>` exposed through the API Gateway.
- Resources are **plural nouns in `kebab-case`**: `/api/v1/albums`, `/api/v1/media-items`,
  `/api/v1/share-links`.
- Use HTTP methods for actions; do **not** put verbs in paths:
  - `GET /albums` — list
  - `GET /albums/:albumId` — read one
  - `POST /albums` — create
  - `PATCH /albums/:albumId` — partial update
  - `DELETE /albums/:albumId` — remove
- Non-CRUD actions are sub-resources or documented action endpoints only when unavoidable, e.g.
  `POST /media-items/:mediaId/processing-jobs`.
- Nest at most two resource levels: `/albums/:albumId/comments` is fine; deeper nesting is not.
- Path parameters are `camelCase` in Express routes (`:albumId`) and `snake_case` in JSON bodies
  only if already required; prefer `camelCase` JSON everywhere in the public API.
- Responses use a consistent envelope for lists (`{ data, meta }`) and errors
  (`{ error: { code, message, details? } }`).
- Status codes follow HTTP semantics: `201` on create, `204` on delete, `400` validation,
  `401` unauthenticated, `403` forbidden, `404` not found, `409` conflict.

### 1.4 Database naming

- Each microservice owns its own logical PostgreSQL database. Its Prisma schema lives in that
  service's `prisma/` directory and nowhere else.
- Tables: `snake_case`, **plural**: `users`, `albums`, `media_items`, `share_links`.
- Columns: `snake_case`: `display_name`, `created_at`, `owner_id`.
- Primary key: `id`, UUID (application-generated or `gen_random_uuid()`), never a bare serial.
- Foreign keys: `<entity>_id`, e.g. `album_id`, `owner_id`.
- Timestamps: `created_at` and `updated_at`, `timestamptz`, defaulted to `now()`.
- Soft deletes use `deleted_at timestamptz NULL`; do not overload status enums for deletion.
- Enums: singular `PascalCase` in Prisma, `snake_case` values in the database.
- Indexes: `idx_<table>_<columns>`; unique constraints `uq_<table>_<columns>`.
- **No cross-service foreign keys.** A column such as `owner_id` in `album-service` is a
  reference by value, not a database constraint to another service's database.

---

## 2. Backend Service Structure

Every Express microservice follows this layout. Create only the directories a service actually
needs; the list is the full recommended shape, not a requirement to add empty folders.

```text
service-name/
│
├── src/
│   ├── config/          # Typed environment loading and runtime configuration
│   ├── controllers/     # HTTP layer: parse request, call a service, shape response
│   ├── services/        # Business logic and orchestration; no Express types here
│   ├── repositories/    # All Prisma/database access; one per aggregate or table group
│   ├── routes/          # Express routers that bind paths to controllers + middleware
│   ├── middleware/      # Auth, request ID, validation glue, error handler
│   ├── validators/      # Request schemas (Zod) and validation helpers
│   ├── events/          # RabbitMQ publishers, consumers, and event contracts
│   ├── utils/           # Small pure helpers with no service-specific state
│   └── app.ts           # Express app assembly (middleware, routes, error handler)
│
├── prisma/              # Owned schema, migrations, and seed scripts
├── tests/               # Unit and integration tests
├── Dockerfile
├── package.json
└── tsconfig.json
```

### Responsibilities

| Directory | Responsibility | Must not |
| --- | --- | --- |
| `config/` | Read and validate environment variables once, export typed config | Contain secrets or business rules |
| `controllers/` | Translate HTTP in/out; call one service method | Contain business logic or touch Prisma |
| `services/` | Business rules, authorization checks within the service's domain, transactions, publishing events | Import Express `Request`/`Response` or raw SQL |
| `repositories/` | All reads/writes against the service's own database via Prisma | Call other services or know about HTTP |
| `routes/` | Map URL + method to middleware and controller | Contain logic beyond wiring |
| `middleware/` | Cross-cutting concerns: authentication, request IDs, validation, centralized error handling | Encode domain rules |
| `validators/` | Schema-based validation of bodies, params, and queries | Mutate input or hit the database |
| `events/` | Define, publish, and consume domain events on RabbitMQ; idempotent handlers | Deliver HTTP responses or access another service's database |
| `utils/` | Pure, reusable helpers | Hold global mutable state |
| `app.ts` | Compose the Express application | Call `listen()` (the server entrypoint does that) |
| `prisma/` | Schema and migrations for this service's database only | Reference another service's tables |

Services that have no database (for example the API Gateway) omit `prisma/` and
`repositories/`. Workers follow the same `src/` conventions without `routes/`, `controllers/`, or
`middleware/`; their entrypoint is a BullMQ processor.

---

## 3. Development Rules

1. **Keep business logic out of route handlers.** Route files and controllers only translate HTTP.
2. **Use service layers for business operations.** Authorization, invariants, and orchestration
   live in `services/`.
3. **Use repository layers for database access.** Only repositories import Prisma or run queries.
4. **Validate every incoming request.** Bodies, params, and query strings are validated with a
   schema before reaching controllers; reject unknown or malformed input with `400`.
5. **Use centralized error handling.** Throw typed application errors; one Express error
   middleware maps them to the standard error envelope. Do not send ad-hoc error responses from
   controllers.
6. **Keep environment-specific values outside source code.** Read configuration from environment
   variables through each service's `config/` module. Commit only `.env.example` templates; real
   `.env` files are git-ignored.
7. **Never commit secrets.** No credentials, tokens, private keys, or production connection
   strings in code, tests, docs, or commit history.
8. **Keep database ownership within the relevant microservice.** Exactly one service reads and
   writes each logical database. Other services request data through the owning service's API or
   through events.
9. **Do not create cross-service database foreign keys.** References across service boundaries are
   stored as IDs/values and validated through APIs or events.
10. **Use REST APIs for synchronous service communication.** The client reaches backend services
    only through the API Gateway; service-to-service calls use internal REST endpoints and do not
    bypass ownership rules.
11. **Use RabbitMQ for asynchronous events.** Publish domain events for side effects that do not
    need an immediate response (notifications, reports, derived data). Consumers must be
    idempotent and tolerate redelivery.
12. **Use Redis and BullMQ for background processing.** Long-running or retryable work (image
    resizing, thumbnail generation, cleanup) runs in BullMQ workers backed by Redis, not in HTTP
    request handlers.
13. **Write tests for important functionality.** Cover service-layer business rules, validation
    boundaries, and authorization checks. New behavior comes with tests or a documented reason
    why a test is not practical.

### Additional expectations

- **Types:** TypeScript in `strict` mode. Avoid `any`; prefer `unknown` plus narrowing.
- **Storage:** All binaries live in MinIO. The database stores object keys and metadata only.
- **Logging:** Structured logs with a request/correlation ID propagated across gateway and
  services. Never log secrets, passwords, or raw tokens.
- **Security:** Passwords are hashed with bcrypt; JWTs are short-lived and verified at the API
  Gateway and again where authorization decisions are made. Uploads are validated by MIME type
  and size, not by extension alone.
- **Local-first:** Everything must run with Docker Compose on a developer machine. Do not add
  dependencies on hosted databases or backend platforms.
- **Commits:** Keep changes scoped and descriptive. Do not commit generated artifacts,
  `node_modules`, or local data directories.
