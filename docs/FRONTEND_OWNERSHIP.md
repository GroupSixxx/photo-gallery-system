# Frontend Ownership and Work Split — Mahi & Meaza

**Status:** Proposed plan · **Scope:** `client/` and the root integration files needed to serve it
**Related:** [`PROGRESS.md`](../PROGRESS.md) Section 5, [`DEVELOPMENT_STANDARDS.md`](DEVELOPMENT_STANDARDS.md),
[`MICROSERVICE_CONTRACTS.md`](MICROSERVICE_CONTRACTS.md)

This plan splits **all** frontend work (Foundation A–J) between **Mahi (Mahlet)** and **Meaza**
while keeping file ownership disjoint so the two branches can progress in parallel without merge
conflicts.

The guiding rule is simple: **one file, one owner, one branch at a time.** A developer does not edit
a file outside their section below. If they need a change in someone else's section, the owner makes
that change; they never both edit the same file.

---

## 1. High-level split

| Area | Owner | Why |
| --- | --- | --- |
| Frontend foundation, tooling, shared shell, shared API/UI kit, root integration (Compose/Nginx/docs) | **Mahi** | Single owner of every shared file avoids foundation conflicts |
| Auth UI, User/Profile UI, Notifications UI | **Mahi** | Account-facing flows; all consume the shared auth/API layer Mahi owns |
| Albums UI, Media Gallery UI, Comments UI, Sharing UI, Reporting UI | **Meaza** | One coherent gallery/sharing/reporting vertical slice; all cross-feature composition stays inside Meaza's own folders |
| Feature tests | Each owner, inside their own feature folder | No shared test files |
| Full-stack browser E2E suite (`client/e2e/**`) | **Meaza** | Exercises the gallery/sharing flow Meaza owns |
| Final typecheck/lint/build verification scripts, shared docs, `PROGRESS.md` updates | **Mahi** | Single writer for shared config and tracking files |

### Working branches

| Branch | Owner | Starts from | Contains |
| --- | --- | --- | --- |
| `feature/frontend-foundation` | Mahi only | latest `origin/develop` | `client/` scaffold, configs, shared code, route contracts, placeholders, Docker/Nginx/Compose integration, all dependencies |
| `feature/frontend-account` | Mahi only | `develop` after foundation merged | `features/auth/`, `features/profile/`, `features/notifications/` + any shared fixes |
| `feature/frontend-gallery` | Meaza only | `develop` after foundation merged | `features/albums/`, `features/media/`, `features/comments/`, `features/sharing/`, `features/reporting/`, `client/e2e/` |

**Order:** foundation PR first. After it is merged, the account and gallery branches run in parallel.
They touch disjoint files, so they can be merged in either order; the second one rebases on
`develop` before its final PR.

---

## 2. File ownership map (single-writer rule)

```text
client/
├── package.json, package-lock.json                 Mahi
├── tsconfig*.json, vite.config.ts                 Mahi
├── tailwind.config.*, postcss.config.*             Mahi
├── eslint.config.*, vitest.config.*                Mahi
├── index.html, .env.example, Dockerfile            Mahi
├── .dockerignore                                   Mahi
├── e2e/                                            Meaza (Playwright tests only)
└── src/
    ├── main.tsx                                    Mahi
    ├── app/                                        Mahi
    │   ├── App.tsx, providers.tsx, router.tsx
    │   ├── layouts/ (AppLayout, AuthLayout, PublicLayout)
    │   └── routing/ (FeatureRoutes contract, guards, 404/error pages)
    ├── styles/                                     Mahi
    ├── shared/                                     Mahi (frozen after foundation)
    │   ├── api/ (httpClient, uploadWithProgress, fetchBlob, queryClient, errors)
    │   ├── auth/ (AuthProvider, useAuth, token storage)
    │   ├── config/ (env + typed import.meta.env)
    │   ├── lib/ (formatters, route path constants)
    │   ├── types/ (common API envelope, PaginationMeta)
    │   └── ui/ (design system + reusable primitives)
    ├── test/                                       Mahi (setup, renderWithProviders, MSW server)
    └── features/
        ├── auth/                                   Mahi
        │   ├── api/ components/ hooks/ pages/ routes.tsx schemas/ __tests__/
        ├── profile/                                Mahi
        ├── notifications/                          Mahi
        ├── albums/                                 Meaza
        ├── media/                                  Meaza
        ├── comments/                               Meaza (exports reusable CommentSection; no route file)
        ├── sharing/                                Meaza
        └── reporting/                              Meaza
```

### Root shared files — Mahi only

Meaza does **not** edit these files. Requests go to Mahi; Mahi makes the change in a small shared
PR and Meaza rebases.

- `docker-compose.yml` (frontend serving service)
- `infrastructure/nginx/conf.d/default.conf` (serve SPA + existing `/api/` proxy)
- `.env.example` and `client/.env.example`
- `README.md`, `PROGRESS.md`, `docs/**` (including this plan after handoff)
- root `scripts/**`
- `services/api-gateway/**` (Meaza owns backend gateway work separately, but in the frontend plan
  Mahi coordinates any root integration edits so no branch conflicts)

`client/package.json` and `client/package-lock.json` are **also Mahi-only**. All frontend
dependencies are chosen and installed in the foundation branch so Meaza never needs to touch them.
If Meaza needs a package later, Mahi adds it in a small dependency PR and Meaza rebases.

`.env` is git-ignored and never committed; local route-flag edits for testing are not merge
conflicts.

---

## 3. Shared contracts created in the foundation branch (frozen before feature work)

These are created once by Mahi and then consumed by both. Only Mahi changes them; contract changes
after the foundation merge must be additive or coordinated before feature work starts.

1. **Routing contract** — `src/app/routing/types.ts`:
   ```ts
   import type { RouteObject } from 'react-router-dom';

   export interface FeatureRoutes {
     public: RouteObject[];     // rendered inside PublicLayout (no auth required)
     protected: RouteObject[];  // rendered inside ProtectedRoute + AppLayout
   }
   ```
   Every route-owning feature exports `routes: FeatureRoutes` from
   `features/<feature>/routes.tsx`. The foundation router statically imports all
   route files and composes them. The foundation branch creates placeholder `routes.tsx` files
   with `{ public: [], protected: [] }`. **After handoff, each owner edits only their own
   `routes.tsx`; nobody edits `src/app/router.tsx` again.**

2. **API client** — `src/shared/api/`:
   - `httpClient` with base URL from env (`VITE_API_BASE_URL`, default `/api/v1`),
     automatic `Authorization: Bearer <access token>` header, normalized `ApiError`
     (`{ code, message, details?, requestId? }`), 204 handling, and single-flight 401 refresh.
   - `uploadWithProgress(url, formData, onProgress)` returning abortable request
     (needed for media upload progress).
   - `fetchBlob(path, { headers? })` returning `Blob` (needed because `/media-items/:id/content`
     requires a Bearer token or `X-Share-Token` header, which `<img src>` cannot send).
   - `queryClient` for TanStack Query.

3. **Auth context** — `src/shared/auth/`:
   `useAuth()` exposes at least:
   ```ts
   {
     user: { userId: string; email: string } | null;
     isAuthenticated: boolean;
     isLoading: boolean;
     login(...): Promise<void>;
     logout(): Promise<void>;
     refreshMe(): Promise<void>;
   }
   ```
   Meaza uses `user.userId` for comment ownership/edit/delete and public-page auth state; she does
   not edit the auth implementation.

4. **Design system** — `src/shared/ui/`:
   Button, IconButton, Input, Textarea, Select, Checkbox, Switch, FormField, Card, Dialog,
   ConfirmDialog, Tabs, Badge, Avatar, Spinner, Skeleton, EmptyState, ErrorState, Alert/Toast,
   Pagination, DropdownMenu, Tooltip, PageHeader, Breadcrumbs plus Tailwind theme tokens.
   Meaza imports these and keeps gallery-only components inside her own feature folders.

5. **Test utilities** — `src/test/`:
   `renderWithProviders`, MSW test server, setup file. Feature tests live in each feature's own
   `__tests__/` folder so there is no shared test file to conflict on.

6. **Route path constants** — `src/shared/lib/routes.ts`:
   All public/app paths declared up front by Mahi so features link to each other by constants instead
   of importing another feature's internals.

---

## 4. Route map (defined before feature work)

| URL | Access | Owner | `routes.tsx` / feature | Backend API through `/api/v1` |
| --- | --- | --- | --- | --- |
| `/login`, `/register`, `/verify-email`, `/forgot-password`, `/reset-password` | Public | Mahi | `features/auth/routes.tsx` | `/auth/*` |
| `/settings/profile` | Protected | Mahi | `features/profile/routes.tsx` | `GET/PATCH /users/me` |
| `/settings/account` | Protected | Mahi | `features/profile/routes.tsx` | `GET /auth/me`, `GET/PATCH /users/me/preferences`, `POST /auth/logout-all` |
| `/notifications` | Protected | Mahi | `features/notifications/routes.tsx` | `GET /notifications`, `PATCH /notifications/:notificationId/read` |
| `/albums`, `/albums/:albumId` | Protected | Meaza | `features/albums/routes.tsx` | `/albums`, `/albums/:albumId`, `/albums/:albumId/media`, `/albums/:albumId/media/order` |
| `/gallery`, `/media/:mediaId` | Protected | Meaza | `features/media/routes.tsx` | `/media-items` (upload/list/details/content/delete) |
| `/shared` | Protected | Meaza | `features/sharing/routes.tsx` | `/sharing/shares`, `/sharing/shares/incoming` |
| `/share/:token` | Public | Meaza | `features/sharing/routes.tsx` | `POST /sharing/public/resolve`; media with `X-Share-Token` |
| `/reports` | Protected | Meaza | `features/reporting/routes.tsx` | `/reports/summary`, `/reports/activity`, `/reports/storage` |
| `/`, `*` redirects and 404 | — | Mahi | `src/app/router.tsx` | — |

`features/comments` has no standalone URL; it exports `CommentSection` used inside album, media,
and shared views (all owned by Meaza).

---

## 5. Complete task split (maps to `PROGRESS.md` Section 5)

### 5.1 Mahi

#### Phase 0 — Frontend Foundation (A1–A13, all)

- [ ] A1 React project setup under `client/` (React + TypeScript + Vite, `npm run dev/build/preview/test/lint/typecheck`).
- [ ] A2 TypeScript configuration (strict, path alias `@/ -> src/`, `vite-env.d.ts`, build tsconfig).
- [ ] A3 Vite configuration (React plugin, `@` alias, dev proxy `/api`).
- [ ] A4 Tailwind CSS configuration (theme tokens, base/component styles, responsive defaults).
- [ ] A5 Folder structure (`app/`, `shared/`, `features/<domain>/`, tests), placeholder folders/routes.
- [ ] A6 Routing (router, `FeatureRoutes` contract, lazy features, route-level error boundary, placeholders for every route in §4).
- [ ] A7 Shared layouts (`AppLayout` with nav for Gallery/Albums/Shared/Notifications/Reports/Settings, `AuthLayout`, `PublicLayout`).
- [ ] A8 Design system (tokens + accessible primitives listed in §3).
- [ ] A9 Reusable components (forms, dialogs, feedback, pagination, skeletons, empty/error blocks).
- [ ] A10 API client (auth header, refresh, error normalization, upload progress helper, blob fetch helper, query client).
- [ ] A11 Environment configuration (`client/.env.example`, typed env access, Vite proxy; update root `.env.example` only if a new compose-side variable is needed).
- [ ] A12 Error handling (`ErrorBoundary`, route error page, API error mapping, global 401 handling).
- [ ] A13 Loading states (`Spinner`, `Skeleton`, Suspense fallback, loading/empty patterns documented).
- [ ] Foundation extras: install **all** needed dependencies in one commit/PR (routing, query, forms/Zod, icons, class helpers, charts library for reporting, Playwright for Meaza's E2E, Vitest/RTL/MSW); add `client/Dockerfile` and Compose/Nginx static SPA serving on port `8080` with SPA fallback and untouched `/api/*` proxy; update README/PROGRESS.
- [ ] Remove `client/src/.gitkeep` / `client/public/.gitkeep` only when real files exist; keep `.gitignore` clean (dist/node_modules ignored).

#### Auth UI — B1–B8 (all Mahi)

- [ ] B1 Registration page (`/register`; request `{ email, password }`, validate password ≥8 ≤72 with letter + number; success state + resend verification link).
- [ ] B2 Login page (`/login`; `{ email, password }`, error states, redirect to `returnTo` or `/gallery`).
- [ ] B3 Email verification page (`/verify-email`; token from query or form, `POST /auth/verify-email`, resend verification form).
- [ ] B4 Forgot password page (`/forgot-password`; generic success message, `POST /auth/forgot-password`).
- [ ] B5 Reset password page (`/reset-password`; token from query + new password, `POST /auth/reset-password`, redirect to login).
- [ ] B6 Authentication state management (`AuthProvider`, token refresh, `/auth/me` bootstrap, logout-all).
- [ ] B7 Protected routes (`ProtectedRoute` redirect `/login?returnTo=...`, `PublicOnlyRoute` redirect authenticated users).
- [ ] B8 Logout (`POST /auth/logout`, clear tokens/query cache, redirect to `/login`).

#### User/Profile UI — C1–C4 (all Mahi)

- [ ] C1 User profile page (`/settings/profile`; `GET /users/me`, display name/bio).
- [ ] C2 Profile editing (`PATCH /users/me` with `displayName`/`bio`, Zod validation: displayName ≤100, bio ≤500).
- [ ] C3 Account settings (`/settings/account`; email from `GET /auth/me`, locale + `notificationPreferences.emailEnabled` via `/users/me/preferences`, logout-all action).
- [ ] C4 Profile image display (initials/identicon avatar built from display name/email; **no avatar field exists in User Service yet** — do not invent one).

#### Notifications UI — H1–H4 (all Mahi)

- [ ] H1 Notification list (`GET /notifications?page&limit&unreadOnly`; pagination).
- [ ] H2 Notification status (unread/read badges and timestamps; distinguish channel/type).
- [ ] H3 Mark as read (`PATCH /notifications/:notificationId/read`, optimistic or invalidate list).
- [ ] H4 Notification updates (refetch on focus/interval/manual refresh; unread count; no WebSocket backend exists).

#### Quality lead — Mahi

- [ ] Shared responsive/a11y primitives, form validation pattern (React Hook Form + Zod), loading/error/empty components.
- [ ] Test infrastructure (`src/test/**`) and unit/component tests for auth/profile/notifications.
- [ ] Final typecheck/lint/test/build verification scripts and CI-ready commands.
- [ ] Own and update `PROGRESS.md`, root README/docs, `.env.example`, Compose/Nginx integration after both feature PRs merge.
- [ ] Review Meaza's PR for shared-contract adherence and cross-feature integration.

---

### 5.2 Meaza

#### Album UI — D1–D6 (all Meaza)

- [ ] D1 Album listing (`/albums`; `GET /albums?page&pageSize&sortBy&sortOrder`, pagination, empty/error/loading states).
- [ ] D2 Album creation (`POST /albums` with `title` ≤120, optional `description` ≤2000; modal/page + validation).
- [ ] D3 Album details (`/albums/:albumId`; `GET /albums/:albumId`, `GET /albums/:albumId/media`; add/remove media membership via `/albums/:albumId/media` and reorder via `PUT /albums/:albumId/media/order`; resolve media metadata/thumbnails through media APIs; embed `CommentSection` and sharing controls owned by Meaza).
- [ ] D4 Album editing (`PATCH /albums/:albumId`, inline form/dialog).
- [ ] D5 Album deletion (`DELETE /albums/:albumId`, confirm dialog, navigate back to `/albums`).
- [ ] D6 Album navigation (breadcrumbs/back links/album switcher within feature; do not edit shared `AppLayout`).

#### Media Gallery UI — E1–E8 (all Meaza)

- [ ] E1 Image upload (`POST /media-items` multipart field `file`, optional `originAlbumId`; accept image/jpeg, image/png, image/webp only, up to configured upload limit; use shared `uploadWithProgress`).
- [ ] E2 Upload progress (per-file progress, queue, cancel/retry if supported, success/error summary; poll/invalidate gallery while status is `PENDING`/`PROCESSING`).
- [ ] E3 Image gallery (`/gallery`; `GET /media-items?page&limit&status`, pagination/infinite scroll, status display).
- [ ] E4 Image details (`/media/:mediaId`; metadata, processing status/error, variants, delete action).
- [ ] E5 Image viewer (lightbox with keyboard controls, focus handling, prev/next, zoom; reused by album/shared views).
- [ ] E6 Thumbnail display (`GET /media-items/:mediaId/content?variant=thumbnail`; fetch via shared `fetchBlob`/blob URL because Bearer header cannot be set on `<img>`; placeholder while `PENDING`/`PROCESSING` or `FAILED`).
- [ ] E7 Image deletion (`DELETE /media-items/:mediaId`; confirm, remove from cache, refresh album views as needed).
- [ ] E8 Pagination or infinite scrolling (accessible pagination/load-more with page metadata from backend).

#### Comments UI — F1–F4 (all Meaza)

- [ ] F1 Comment listing (`GET /comments?targetType=ALBUM|MEDIA&targetId=...&page...`; replies/parentId if needed; resolve author display via `/users/:userId`, fallback label for anonymous/public).
- [ ] F2 Create comment (`POST /comments` with `targetType`, `targetId`, `content` ≤2000, optional `parentId`).
- [ ] F3 Edit comment (`PATCH /comments/:commentId`, own-author check using `useAuth().user.userId`).
- [ ] F4 Delete comment (`DELETE /comments/:commentId`, confirm, cache invalidation).
- [ ] Export `CommentSection` from `features/comments/index.ts` for use in album, media detail, and shared views.

#### Sharing UI — G1–G4 (all Meaza)

- [ ] G1 Share album (create user or public share via `POST /sharing/shares`; choose `ALBUM` + album ID, permission `VIEW`/`COMMENT`/`EDIT`, recipient or public, optional expiry; show returned token **once** for public links).
- [ ] G2 Manage sharing permissions (`/shared`; outgoing `GET /sharing/shares` and incoming `GET /sharing/shares/incoming`; update `PATCH /sharing/shares/:shareId`, revoke `DELETE /sharing/shares/:shareId`; status filters).
- [ ] G3 Public share access (`/share/:token`; `POST /sharing/public/resolve` with token in body — never in a backend URL/log; handle expired/revoked/not-found states).
- [ ] G4 Shared album view (render resolved share metadata and authorized media/content using `X-Share-Token` header; use same-origin shared media components; note backend gap: Album Service currently has owner-only read endpoints, so verify/flag the public album media retrieval contract with the backend owner before final integration).

#### Reporting UI — I1–I4 (all Meaza)

- [ ] I1 Reporting dashboard (`/reports`; overview cards with summary + storage + activity sections).
- [ ] I2 Statistics (`GET /reports/summary`: album/media counts, storage totals, comments, shares, notification counts).
- [ ] I3 Usage information (`GET /reports/storage` breakdown by MIME/status; `GET /reports/activity` date filter + pagination).
- [ ] I4 Appropriate charts and summaries (use the chart dependency installed in foundation or accessible SVG/CSS charts; label units and empty states).

#### Quality + E2E — Meaza

- [ ] Unit/component/integration tests inside each of her five feature folders (`__tests__/**`), mocking HTTP with MSW.
- [ ] Full-stack browser E2E smoke in `client/e2e/**` using the foundation's Playwright setup (auth setup, media upload → gallery, album create/add media, comment create/edit/delete, sharing flow, reports page).
- [ ] Apply responsive design, accessibility, form validation, error/empty/loading states to every feature she owns.
- [ ] Run typecheck/lint/test/build on her branch; report `PROGRESS.md` checkbox status to Mahi for the final docs update.

---

## 6. Quality tasks (J) ownership detail

| PROGRESS item | Primary owner | Applied by |
| --- | --- | --- |
| Responsive design | Mahi | Mahi (shell/shared + account screens), Meaza (gallery screens) |
| Accessibility | Mahi | Mahi (shared primitives + account screens), Meaza (gallery screens) |
| Form validation | Each feature owner | Mahi: auth/profile; Meaza: albums/upload/comments/sharing |
| Error states | Mahi (shared pattern) | Both in their own features |
| Empty states | Mahi (shared primitive) | Both in their own features |
| Loading states | Mahi (shared primitives) | Both in their own features |
| Frontend tests | Mahi (infrastructure) | Both write tests in own feature folders |
| Build verification | Mahi (final gates) | Both run checks before PR; Meaza's E2E in `client/e2e/**` |
| API integration tests | Each feature owner | Both use MSW for own APIs; Meaza owns full-stack E2E |

---

## 7. Conflict-avoidance workflow

1. **Prerequisite before branching:** bring local `develop` up to `origin/develop`; commit/merge the
   current Nginx `/api` activation change so foundation starts from a clean tree.
2. **Foundation first:** Mahi cuts `feature/frontend-foundation` from updated `develop`, creates the
   complete scaffold, shared contracts, dependency set, placeholders, and Compose/Nginx serving;
   opens/merges the PR. No one else commits to the foundation branch.
3. **Parallel feature work:** after foundation merges:
   - Mahi cuts `feature/frontend-account` and works only in `features/auth`, `features/profile`,
     `features/notifications`, shared fixes, and root shared files.
   - Meaza cuts `feature/frontend-gallery` and works only in `features/albums`, `features/media`,
     `features/comments`, `features/sharing`, `features/reporting`, `client/e2e`.
4. **Never edit the other owner's tree.** Do not edit `package.json`, `package-lock.json`,
   `src/shared/**`, `src/app/**`, `src/test/**`, `src/styles/**`, root configs, or the other
   feature folders unless you own them. If blocked, owner-to-owner handoff: the owner makes the
   small change in a separate commit/PR; the other rebases.
5. **Rebase before PR:** `git fetch origin && git rebase origin/develop`; run `npm ci`,
   `npm run typecheck`, `npm run lint`, `npm test`, `npm run build`. Since file sets are disjoint,
   the second feature branch merges cleanly after rebasing.
6. **Docs/tracking single writer:** only Mahi edits `PROGRESS.md`, `README.md`, `docs/**`, root
   `.env.example`, `docker-compose.yml`, `infrastructure/nginx/**`, and root `scripts/**`. Meaza
   reports her completed checklist items in the PR description; Mahi updates tracking docs after
   both feature PRs merge.
7. **Shared contract changes:** during parallel work, shared contracts are frozen; additive changes
   are requested from Mahi and merged quickly so Meaza can rebase. No feature branch edits shared
   files directly.

---

## 8. Integration notes / prerequisites

- **Serving through Nginx:** Foundation serves the built SPA through Nginx on `http://localhost:8080`
  (same origin as `/api/`), with `try_files` fallback to `/index.html`; `/internal/*` stays `404`.
  The existing `/api/*` proxy must remain unchanged.
- **Local route flags:** for full frontend integration, local (ignored) `.env` must enable the
  gateway routes: `ENABLE_USER_ROUTE=true`, `ENABLE_ALBUM_ROUTE=true`, `ENABLE_MEDIA_ROUTE=true`,
  `ENABLE_COMMENT_ROUTE=true`, `ENABLE_SHARING_ROUTE=true`,
  `ENABLE_NOTIFICATION_ROUTE=true`, `ENABLE_REPORTING_ROUTE=true` (auth is already true). This is a
  local test setting only, not committed.
- **Media content auth:** `/api/v1/media-items/:id/content` is not served through plain `<img src>`
  for private media; use the foundation's authenticated blob helper. Public shares pass
  `X-Share-Token` via fetch/header rather than putting the token in a URL.
- **Backend contract gaps to flag during integration:** (a) no avatar field in User Service — use
  initials placeholder; (b) Album Service read endpoints are currently owner-only, so public shared
  album media viewing needs a backend share-token-aware path or must be limited to what current
  APIs expose; (c) comment author names require authenticated User Service reads; show a safe
  fallback for anonymous public viewers.
