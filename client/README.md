# Photo Gallery — Frontend (`client/`)

React 19 + TypeScript + Vite 8 + Tailwind CSS 4 single-page application. It talks only to the
API Gateway through the same-origin `/api/v1` prefix exposed by the Nginx edge.

## Commands

```bash
npm install          # install dependencies
npm run dev          # Vite dev server on http://localhost:5173 (/api proxied to DEV_API_PROXY)
npm run typecheck    # tsc --noEmit
npm run lint         # ESLint
npm test             # Vitest + React Testing Library + MSW
npm run build        # tsc --noEmit && vite build
npm run verify       # typecheck + lint + test + build (run before every PR)
npm run test:e2e     # Playwright full-stack E2E (requires running stack; owned by Meaza)
```

Environment variables (`client/.env.example`, optional; defaults work with Docker):

| Variable | Default | Purpose |
| --- | --- | --- |
| `VITE_API_BASE_URL` | `/api/v1` | Browser API base path (always via Nginx edge) |
| `VITE_APP_NAME` | `Photo Gallery` | Display name |
| `DEV_API_PROXY` | `http://127.0.0.1:8080` | Vite dev-server `/api` proxy target |

## Structure

```text
src/
├── main.tsx                 React entry
├── app/
│   ├── App.tsx              RouterProvider + ErrorBoundary
│   ├── providers.tsx        QueryClient → AuthProvider → ToastProvider
│   ├── router.tsx           Composes feature route lists under shared layouts
│   ├── layouts/             AppLayout (protected), AuthLayout, PublicLayout
│   └── routing/             FeatureRoutes contract, guards, 404, route error page
├── shared/
│   ├── api/                 httpClient, ApiError, queryClient
│   ├── auth/                AuthProvider/useAuth, authApi, tokenStore, types
│   ├── config/              Typed import.meta.env access
│   ├── lib/                 cn, format helpers, ROUTES constants
│   ├── types/               API envelopes, PaginationMeta, error helpers
│   └── ui/                  Design-system primitives
├── features/
│   ├── auth/                B — Mahi
│   ├── profile/             C — Mahi
│   ├── notifications/       H — Mahi
│   ├── albums/              D — Meaza
│   ├── media/               E — Meaza
│   ├── comments/            F — Meaza
│   ├── sharing/             G — Meaza
│   └── reporting/           I — Meaza
├── styles/index.css         Tailwind import + brand theme tokens + base styles
└── test/                    Vitest setup, MSW server, renderWithProviders
```

## Shared contracts

- **Routing:** each feature exports `routes: FeatureRoutes` from
  `features/<feature>/routes.tsx` with `public` and `protected` `RouteObject[]`. The foundation
  router imports each list once; feature owners edit only their own `routes.tsx`. Paths come from
  `shared/lib/routes.ts` (`ROUTES`). Auth routes render inside `AuthLayout` under
  `PublicOnlyRoute`; other public routes render inside `PublicLayout`; protected routes render
  inside `ProtectedRoute` + `AppLayout`.
- **API client (`shared/api`):**
  - `httpClient.get/post/put/patch/delete` attach `Authorization: Bearer <access token>`
    automatically, normalize backend `{ error: { code, message, details, requestId } }` bodies into
    `ApiError`, handle `204`, and perform a single-flight `/auth/refresh` retry on `401`.
  - `httpClient.uploadWithProgress(path, formData, { onProgress, signal })` reports
    `{ loaded, total, percent }` and supports abort; use for media uploads.
  - `httpClient.fetchBlob(path, { headers })` returns a `Blob` for protected media content
    (`/media-items/:id/content`) or public shares with `X-Share-Token`. Do not put share tokens or
    Bearer tokens in URLs.
  - `createQueryClient()` configures TanStack Query defaults; `useQuery`/`useMutation` everywhere.
- **Auth (`shared/auth`):** `useAuth()` exposes `user`, `isAuthenticated`, `isLoading`, `login`,
  `logout`, `logoutAll`, `refreshMe`. Access tokens live in memory only; the refresh token is
  persisted and rotated on bootstrap. Feature code must not read/write tokens directly.
- **UI kit (`shared/ui`):** Button, IconButton, Input, Textarea, Select, Checkbox, Switch,
  FormField, Card family, Dialog, ConfirmDialog, Tabs/TabPanel, Badge, Avatar, Spinner,
  FullPageSpinner, Skeleton/SkeletonCard, EmptyState, ErrorState, Alert, Toast/useToast,
  Pagination, DropdownMenu, Tooltip, PageHeader, Breadcrumbs.

## Patterns

- **Forms:** React Hook Form + `zodResolver` with a feature-local `schemas.ts`; use `FormField`
  for label/error/hint, `invalid` on inputs, `Button loading` while submitting. Show API errors
  with `<Alert variant="error">` using `getErrorMessage(error)`.
- **Loading:** `Skeleton` blocks for initial page data and `Spinner` for actions/route lazy
  fallbacks. Guard loaders render `FullPageSpinner`.
- **Empty / error:** use `EmptyState` with a clear next action and `ErrorState` with `onRetry`
  wired to `refetch()`. Keep page headers visible during error states.
- **Responsive / a11y:** mobile-first Tailwind layouts, `aria-label` on icon-only buttons,
  `role="alert"` for errors, semantic headings, keyboard-operable Dialog (`Escape`, focus trap),
  visible focus styles from `styles/index.css`.
- **Tests:** Vitest + RTL + MSW (`src/test/server.ts`). Use
  `renderWithProviders(ui, { route, queryClient })` (includes Router, QueryClient, AuthProvider,
  ToastProvider) and keep tests in the owning feature's `__tests__/` folder.

## Notes on backend gaps

- User Service has no avatar image field: `Avatar` renders initials from display name/email.
- Private media content cannot be loaded with plain `<img src>`; fetch via `httpClient.fetchBlob`
  and render an object URL.
- Public shared album views are limited to what the backend share-aware endpoints currently
  expose; tokens must be sent in request bodies or `X-Share-Token`, never query strings.

## Docker

`client/Dockerfile` builds the SPA in a Node 24 stage and serves static assets with an internal
Nginx container (`client/nginx.conf`) featuring history fallback. The public edge
(`infrastructure/nginx/conf.d/default.conf`) proxies `/` to `client:80`, keeps `/api/*` on
`api-gateway:4000`, and returns `404` for `/internal/*`.
