# Dashboard Integration Plan

How the Content Studio dashboard (`../romu-dashboard`) moves from mock data to the backend.
- **Endpoints and field-level details:** [DASHBOARD_API_INVENTORY.md](DASHBOARD_API_INVENTORY.md).
- **Tracking:** [DASHBOARD_INTEGRATION_PROGRESS.md](DASHBOARD_INTEGRATION_PROGRESS.md).

**Status: planning only. Nothing is implemented until this plan is approved.**

## 1. Current state

### Backend (`Romu_Backend`)

- Express 4 + TypeScript + Mongoose.
- Admin endpoints live under `/api/v1/admin/*`. They are guarded by `adminAuth()`: an admin JWT plus a live session, with an httpOnly refresh cookie.
- **Ready:**
  - auth, profile and password
  - plans (read-only)
  - users (basic list and block)
  - practices (full CRUD, bulk actions, uploads)
  - categories (full CRUD, icon, move-and-delete)
  - legal
- **Missing:**
  - subscription and earnings admin APIs
  - overview stats
  - audit-log read
  - admin user delete
  - CSV export

### Frontend (`romu-dashboard`)

- **Stack:** Next.js 16 (App Router), React 19, Tailwind 4, shadcn/base-ui, sonner, recharts, react-quill-new. `react-hook-form` and `zod` are installed but not used.
- **No API layer exists:** no fetch, no env usage, no auth guard, no middleware.
- Every page is a client component with `useState` over mock arrays in `src/lib/romu-data.ts`, and all dates, durations and amounts are display strings.
- **Romu pages** (in the sidebar): overview, meditation (+ breathing tab), meditation edit, breathing edit, categories, users, earnings, settings, and the auth pages.
- **Template leftovers** (not in the sidebar; dark theme from another project): analytics, report, notification, notifications, legal/*. They are out of scope except legal (see B9).
- Lists use hand-written tables with fake pagination. `components/ui/data-table.tsx` supports server pagination but uses the dark theme, and no Romu page uses it.

## 2. Integration requirements

### 2.1 Centralized API configuration

- `src/lib/api/config.ts` reads `NEXT_PUBLIC_BASE_URL`, which is already in `.env.example`. Remove the unused keys (`NEXT_PUBLIC_SOCKET_URL`, `NEXT_PUBLIC_GOOGLE_API`) only with approval.
- **Recommended: same-origin proxy.** Add a Next.js `rewrites()` rule in `next.config.ts`: `/api/v1/:path*` → `${BACKEND_URL}/api/v1/:path*`. This needs no new dependency.
- **Why the proxy:** the refresh cookie is `SameSite=Lax`, with `Path=/api/v1/admin/auth`. A dashboard on `localhost:3000` calling `http://<LAN IP>:7010` is cross-site, so the browser won't send the cookie on `fetch`.
  - With the proxy, the browser only ever talks to the dashboard origin, so the cookie works in dev and prod.
  - CORS is no longer involved.
- **Upload caveat (resolved in P7, 2026-12-05):** audio uploads go up to 200 MB. Next 16 caps proxied bodies at 10 MB and times out after 30 s, so `next.config.ts` sets `experimental.proxyClientMaxBodySize: "210mb"` and `proxyTimeout: 10 min` (both global). Transfers are still capped at 300 s by Node's `requestTimeout` (408). Production: the reverse proxy in front needs matching body/timeout limits. If uploads must be larger or slower, (B) set `CORS_ORIGINS` and send uploads straight to the API with the Bearer token, or (C) add presigned S3 uploads plus a "finalize" endpoint.

### 2.2 API client (no new dependencies)

`src/lib/api/client.ts` is a thin `fetch` wrapper:
- Builds the URL, adds `Authorization: Bearer` from the in-memory token, and sets `credentials: 'include'`.
- Sends a JSON body, or `FormData` for multipart.
- Parses the envelope and returns `{ data, meta }`.
- Throws `ApiError { status, message, errorSources }` on `success:false`.
- **On 401 from a non-auth route:** calls refresh once (single-flight: one shared promise), retries the request once, and otherwise signs out and redirects to `/sign-in`.
  - Refresh must be single-flight, because reusing a rotated cookie revokes every session.
- **Upload progress:** `fetch` has no upload progress. For audio (P7) use `XMLHttpRequest` in a small `uploadWithProgress()` helper; it is still dependency-free.

**Per-module service files** (`src/lib/api/*.ts`), one exported object each, matching the backend style:
- `authApi`, `settingsApi`, `usersApi`, `practicesApi`, `categoriesApi`, `legalApi`
- later `earningsApi`, `overviewApi`

### 2.3 Authentication and token management

- **Where tokens live:**
  - The access token stays **in memory only**, in an `AuthProvider` context, never in localStorage.
  - The refresh token is the httpOnly cookie, which JavaScript never touches.
- **Boot:** `AuthProvider` calls `POST /admin/auth/refresh`. On success it stores `{ accessToken, admin }`; on 401 it goes to `/sign-in`.
- **Guard:** a client-side guard in `(dashboard)/dashboard/layout.tsx`, wrapping children in a client `AuthGate` that shows the existing `loading.tsx` look while booting.
  - Next middleware cannot be used: the cookie path is `/api/v1/admin/auth`, so the cookie never reaches page routes.
- **Sign-in:** on `/sign-in`, redirect to `/dashboard/overview` if a refresh succeeds.
- **Logout:** sidebar and Settings call `POST /admin/auth/logout`, clear context, then go to `/sign-in`.
- **Password change:** replace the stored access token with the one in the response.
- **Token expiry:** proactive refresh is optional; reactive refresh on 401 is enough for a 15-minute token.

### 2.4 Global error handling

`ApiError` is mapped to a sonner toast through a `toastApiError(err)` helper:
- 400 shows `errorSources[0].message` (or `message`), and form-level errors are mapped to fields where a page has inline errors.
- 401 is handled by the client (refresh, then sign-in).
- 403 says "Your account is deactivated" and signs out.
- 409 and 413 show the server message.
- 429 says "Too many attempts, try again later".
- 5xx and network errors show a generic message.

### 2.5 Loading, empty and error states

Reuse what exists:
- `isLoading`/`isSaving` button states, and `loading.tsx` styling.
- Tables need a skeleton row state and an empty row ("No meditations match…"), styled like the Romu tables, not the dark `DataTable`.

### 2.6 Data fetching hooks

There is no React Query in the project, and adding it would be a new dependency, so it is not recommended unless you approve it. Instead, add a small `useApiQuery(key, fn, deps)` hook in `src/hooks/`:
- returns `{ data, meta, error, isLoading, refetch }`, with an abort on dependency change
- a `useApiMutation(fn)` for writes

Lists refetch after mutations. This is enough for a single-admin studio.

### 2.7 Pagination, filtering and search

- **Practices:** server-side. `page`, `type`, `search`, `categoryId` and `status` are synced to URL search params so back/forward works. The page size is fixed at 8 by the server; replace the fake 1/2/3 buttons with real pages from `meta`.
- **Users:** server-side (`searchTerm`, `page`, `limit`, `status`). The plan, joined and subscription-status filters wait for M3.
- **Categories:** client-side; the full list is small.
- **Search:** debounced 300 ms in a hook, with no dependency.
- **Wrap `useSearchParams` users in `<Suspense>`:** `verify-otp` already needs this for Next 16.

### 2.8 TypeScript types

- Add `src/types/api.ts` with backend shapes:
  - `ApiEnvelope<T>`, `PageMeta`, `ApiErrorBody`
  - `Admin`, `PlanConfig`
  - `AdminUserRow`
  - `PracticeRow` (union by `type`), `PracticeDetail`, `BulkResult`
  - `Category`, `LegalDoc`
- Keep the UI view-model types in `romu-data.ts` only while pages migrate, then delete the mocks.
- Formatting helpers go in `src/lib/format.ts`:
  - `formatDuration(seconds)` → `14:20`
  - `formatRelative` (reuse `format-relative-time.ts`)
  - `formatMoney(cents, currency)` → `€59.99`
  - `placementLabel`

### 2.9 Role-based access

- Not needed now: the backend has no role restrictions, and the UI has no role-specific screens.
- Store `admin.role` in context so features can be gated later. Do not hide anything today.

### 2.10 Forms

- Keep the current controlled `useState` forms. Moving to RHF + zod would change component structure.
- Add client-side limits that match the server:
  - title 60, description 240, subtitle 60, narrator 100
  - category name 20, category description 60
  - inhale/exhale 1–60, holds 0–60

## 3. Decisions needed before or during implementation (Issues B1–B9)

| ID | Topic | Conflict | Options (recommended first) |
|---|---|---|---|
| **B1** | Admin password reset | The backend emails a **link** (`/reset-password?token=…`, 30 min, single-use); the dashboard has an **OTP** screen (`/verify-otp`). | (a) Use the link flow: forgot-password shows "Check your email"; `/reset-password` reads `?token`; on success go to `/sign-in`; `/verify-otp` is unused. Small UI copy change. (b) Add an admin OTP flow to the backend (new endpoints). |
| **B2** | Profile email change | The backend requires `currentPassword` to change email; the profile form has no such field. | (a) Show a password prompt (modal) only when the email changed. (b) Make email read-only in the UI. |
| **B3** | Subscription plans | The UI lets you edit prices and trial length and press Save; the backend is read-only by design (real prices live in the stores). | (a) Render the values from `GET /admin/settings/plans` as read-only and hide Save (closest to the backend design). (b) Add a write endpoint for paywall display text only. |
| **B4** | Users page data | The list has no subscription data or counts, the detail and delete endpoints are missing, and the rows are raw documents (BE-1). | Phase 2 integrates what exists (list, search, block/unblock). Phase 4 adds backend endpoints. Fix BE-1/2/3 before shipping the Users page. |
| **B5** | Unblock | The backend supports it; the UI only has Block. | Toggle the button label ("Unblock") for blocked users, using the same component. |
| **B6** | Breathing session lengths | The UI lets you toggle 1/3/5/10 min; the backend fixes `[1,3,5]` and does not accept the field. | (a) Show the server values read-only. (b) Add a backend field. |
| **B7** | Overview "Recently updated" + action notes | No audit-log read endpoint. | Interim: `GET /admin/practices?page=1` (sorted by updated). The action note needs M2. |
| **B8** | Move sessions & delete | The UI has no target picker. | Add a small select inside the existing confirmation area (minimal UI addition). |
| **B9** | Legal pages | The pages are template leftovers outside the sidebar. The editor is Quill (HTML) but the backend and app use Markdown. Help is static. | (a) Add Terms/Privacy to Settings or the sidebar with a plain Markdown textarea and an EN/LT switch. (b) Keep Quill and change the backend/app to HTML. Either way it is a UI or product decision; it is deferred to Phase 5. |

Also open: should the template pages (analytics, report, notification, notifications, `overview_table`, `profile_security`, `topbar`) be deleted? They are unused, unrelated to Romu, and not touched by this plan.

## 4. Roadmap

The phases are ordered by dependency, then by value. Each phase is shippable on its own.

### Phase 0: Backend hardening (backend repo, small)

| | |
|---|---|
| Work | BE-1: an admin user serializer (allow-list, public avatar URL). BE-2/3/4/5: a list validation schema for `/admin/users` (cap `limit`, allow-list `status`, drop `fields`). Update API.md. |
| Tests | Extend the admin users tests: no `appAccountToken`/`socialAccounts`/`password` in rows; `limit` capped; `fields=password` rejected. |
| Risk | Low. The response shape changes for `/admin/users`, but nothing consumes it yet. |

### Phase 1: Foundation + Auth (frontend)

| | |
|---|---|
| APIs | A1–A5, S1 |
| Create | `next.config.ts` rewrite; `lib/api/{config,client,errors}.ts`; `lib/api/auth.ts`; `types/api.ts`; `hooks/useApiQuery.ts`, `useApiMutation.ts`, `useDebounce.ts`; `components/auth/AuthProvider.tsx`, `AuthGate.tsx` |
| Update | `layout.tsx` (provider); `(dashboard)/dashboard/layout.tsx` (gate); `sign-in`, `forgot-password`, `reset-password` (per B1); `verify-otp` (Suspense, or retire it per B1); `app-sidebar.tsx` footer (real name and email) + logout |
| Dependencies | B1 decision. Backend `CORS_ORIGINS`/`STUDIO_URL` set in the env. |
| Tests | Manual: login with and without "keep signed in"; reload keeps the session; logout; expired access token auto-refreshes; deactivated admin; 429 on repeated failures; forgot/reset end-to-end (needs mail or the logged link). |
| Risks | Cookie not sent (cross-site): mitigated by the proxy. A refresh race revoking sessions: mitigated by single-flight. |

### Phase 2: Content (highest value; backend fully ready)

**2a. Categories**

| | |
|---|---|
| APIs | C1, C3–C8 |
| Pages | `/dashboard/categories` |
| Work | Load the list; select by id; save edits (`PATCH`, server slug); create (`POST`, then optionally `PUT icon`); icon replace/remove with a hidden `<input type=file>` wired to the existing buttons; move-and-delete (B8); delete when empty. Render `iconUrl` with an `<img>`, falling back to the existing lucide icon and `color`. |
| Tests | Create/rename (slug changes); 20/60 limits; icon SVG/PNG/invalid file; delete in use → 409 message; move-and-delete count. |
| Risk | The visual difference between the lucide icons and uploaded SVGs. |

**2b. Meditation & Breathing list**

| | |
|---|---|
| APIs | P1, P6, C1 |
| Pages | `/dashboard/meditation` |
| Work | Server-side tabs, search, category (from C1), status and page, with URL-synced params. Header and tab counts from `data.counts`. Real pagination from `meta`. Map rows to the existing table cells (formatters). Bulk actions → P6, then refetch and toast with the skipped reasons. Remove the pre-seeded selections. |
| Tests | Each filter combination; page 2+; bulk publish with a draft lacking audio → skipped reason shown; bulk delete. |
| Risk | Cover/icon images replace the gradient tiles; keep the gradient as a fallback when the URL is null. |

**2c. Meditation edit/create**

| | |
|---|---|
| APIs | P2–P5, P7, P8, C1 |
| Pages | `/dashboard/meditation/edit/[id]` (add `id = "new"` support, or a `new` route) |
| Work | Load the detail; category buttons from C1; save → `PATCH`; featured notice from `replacedFeatured`; delete → `DELETE`; audio upload with progress, and file info from `audio`; preview playback via `<audio src=previewUrl>` (re-fetch on expiry); cover upload; details card (created/updated/plays). Create flow: "New meditation" opens a blank form; the first Save sends `POST` as draft, then `router.replace(edit/{id})` so uploads can follow. |
| Tests | Publish without audio/cover → 400 message; 60/240 limits; 200 MB+ → 413; wrong format; featured swap; preview after 15 min. |
| Risk | Large uploads through the proxy (see 2.1); the UX of create-then-upload. |

**2d. Breathing edit/create**

| | |
|---|---|
| APIs | P2–P5, P9 |
| Pages | `/dashboard/breathing/edit/[id]` |
| Work | The same pattern; phase inputs mapped to `inhaleSec/holdInSec/exhaleSec/holdOutSec` (inhale/exhale min 1); session lengths per B6; icon upload; description loaded from the API. |
| Tests | Phase bounds; type-mismatch fields rejected; icon rules. |

### Phase 3: Settings + Users (existing APIs)

| | |
|---|---|
| APIs | S1–S4, U1, U2 |
| Pages | `/dashboard/settings`, `/dashboard/users` |
| Work | Profile form (B2); password form (swap the token; remove the pre-filled dummy values); plans read-only (B3); sign-out card with real `lastLoginAt`/`lastLoginCity`. Users: server list, search and page; block/unblock (B5); activity fields from `stats` (`totalSessions`, `totalSeconds`, `currentStreak`), `country`, `createdAt`, `lastActiveAt`. Subscription columns, status cards, plan and joined filters, delete and export show "—" or are hidden until Phase 4. **Hiding is a UI change, so confirm.** |
| Dependencies | Phase 0; B2, B3, B5. |
| Tests | Email change with and without the password; 409 email taken; password change keeps this session and kills others; block → that user's app session is rejected. |

### Phase 4: Backend APIs to build, then integrate (Users subscription, Earnings, Overview)

| Backend work (this repo) | Then the frontend |
|---|---|
| M3 `GET /admin/users` enriched with subscription (plan, status, renews/ends, store, trialEndsAt) and `counts`; filters `plan`, `subscriptionStatus`, `joined`; `GET /admin/users/:id` detail (subscription, first payment, favourites count, last device) | Users table columns, stat cards, filters, detail modal |
| M7 `DELETE /admin/users/:id` → `userService.deleteAccount` + audit entry | Users modal Delete (with confirmation) |
| M4 `GET /admin/payments` (search, store, type, month, page; production only) | Earnings table + filters + pagination |
| M5 `GET /admin/earnings/summary?month=YYYY-MM` (gross, fees, net, payments new/renewal, refunds, previous month for deltas; production only) | Earnings KPI cards, month picker; Overview Earnings card |
| M1 `GET /admin/overview` (user totals, 30-day trend, trial/subscribed, library counts, earnings sparkline) | Overview stat cards + sparklines |
| M2 `GET /admin/audit-logs?limit=` (with entity title and admin name) | Overview "Recently updated" action notes |
| M6 CSV export for users and payments (streamed) | Export buttons (download via a blob) |

Each needs SCHEMA.md and SPEC.md alignment, Jest tests, and API.md updates. Several touch SPEC §10 open questions (monthly price), so **ask before building**.

- **Status mapping to agree on:**
  - UI `subscribed` ← `active`/`grace_period`
  - `on_trial` ← `trial`
  - `cancels` ← `cancelled`
  - `expired` ← `expired`/`refunded`/no subscription
  - `blocked` ← `User.status`
- **Risks:** aggregation performance (needs indexes on `payments.occurredAt` and `environment`); currency mixing (EUR only today); the definition of "free" users with no subscription.

### Phase 5: Optional / deferred

- Legal editor (B9).
- Notifications inbox and push (needs FCM; out of current scope).
- Remove the template pages.
- RHF + zod migration.
- React Query.

## 5. Testing approach

- **Backend:** Jest for every new or changed endpoint (`npm test`), and `npm run typecheck`.
- **Frontend:** the project has no test runner, and adding one is a new dependency, so ask first. Until then, each module goes through a manual checklist (recorded in the progress doc) against `npm run dev` + `docker compose up -d` + `npm run seed`, plus `npm run lint` and `next build` (type checks).
- **Seed data:** the backend `npm run seed` creates the owner Admin plus sample practices and categories from the designs, enough for Phases 1–3.

## 6. Risks summary

| Risk | Impact | Mitigation |
|---|---|---|
| Refresh cookie not sent cross-site | Users get logged out on every reload | Same-origin rewrite proxy |
| Refresh race → reuse detection | Signed out everywhere | Single-flight refresh |
| 200 MB audio through the proxy | Upload fails | Verify in Phase 1; direct-to-API fallback |
| Raw user docs leak tokens | Privacy | Phase 0 before the Users page |
| UI built on display strings | Formatting bugs | Central formatters, ISO dates and seconds/cents from the API |
| UI and backend rule mismatches (B1–B9) | Rework | Decide before each phase |
| Template pages confuse scope | Wasted effort | Left untouched; listed for removal |
