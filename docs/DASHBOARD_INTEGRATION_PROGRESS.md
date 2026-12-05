# Dashboard Integration Progress

Tracks [DASHBOARD_INTEGRATION_PLAN.md](DASHBOARD_INTEGRATION_PLAN.md). Update the status columns as work lands.

**Legend:** ⬜ not started · 🟨 in progress · ✅ done · ⛔ blocked · ➖ out of scope

**Current status (2026-12-05):** decisions B1–B9 approved. Phase 0 done except production (BE-8b/BE-8e, prod `STUDIO_URL`): `raseldev`/`romu` is the **development** DB, and the dev bcrypt migration is done and verified (2026-12-02). Production config isn't in the repos and is waiting for identification; the production migration needs its own backup + approval. **Phase 1 done and signed off by the owner after a browser click-through (2026-12-05).** **Phase 2 started:** Categories list/create/edit (C1, C3, C4) done and signed off (2026-12-05); category icons (C5, C6) done and signed off (dashboard `7e5ed8d`); delete / move-and-delete (C7, C8) done and signed off (dashboard `dbf28f1`), so Categories is complete. The practice list (P1) is done and signed off (dashboard `dd1b663`); next is bulk actions (P6). The dev DB holds the TEST practices from `npm run seed:test-practices`, kept for P6; the owner will remove them with `npm run seed:test-practices:clean`. Backend jest runs again (358/358) since the vc_redist install. **Commits (dashboard, not pushed):** Phase 1 + template cleanup = `927f329` (config/proxy), `93f976e` (API client + auth provider/gate), `6d95f2f` (template removal), `df1dd12` (auth pages, sidebar, settings), all 2026-12-05; Categories = `a748862`. Backend Phase 0 is in `8d4aed6`.

## Decisions

All approved by the owner on 2026-12-01.

| ID | Topic | Decision | Date |
|---|---|---|---|
| B1 | Admin reset: link vs OTP | **Email link.** Remove `/verify-otp`. Forgot-password shows "check your email". `/reset-password` reads `?token`, then sends you to `/sign-in`. Backend `STUDIO_URL` must point at the dashboard. | 2026-12-01 |
| B2 | Profile email change needs password | **A small dialog asks for the current password, only when the email changed.** | 2026-12-01 |
| B3 | Plans read-only vs editable | **Read-only** prices and trial length; Save hidden. | 2026-12-01 |
| B4 | Users page scope before the Phase 4 APIs | **"—"** for Plan, Renewal and Store; subscription filters, Delete and Export hidden. | 2026-12-01 |
| B5 | Add Unblock to the user modal | **"Unblock"** button for blocked users. | 2026-12-01 |
| B6 | Breathing session lengths | **1/3/5 min, read-only.** | 2026-12-01 |
| B7 | Recently updated interim source | **Latest edited practices, without activity text**, until the audit-log API exists. | 2026-12-01 |
| B8 | Move-and-delete target picker | **Category dropdown** inside the existing delete confirmation. | 2026-12-01 |
| B9 | Legal editor format and placement | **Terms & Privacy under Settings, later phase, EN/LT switch.** | 2026-12-01 |
| — | Backend user-list security | **Fix before the Users page** (no sensitive fields, never the hash, page-size cap, avatar URLs, tests, API.md). | 2026-12-01 |
| — | Same-origin rewrite proxy (`next.config.ts`) | **Approved, done.** `/api/v1/:path*` → `${BACKEND_URL}/api/v1/:path*` (default `http://localhost:5000`; `BACKEND_URL` is read at build/start time) | 2026-12-01 |
| — | Remove the template pages | **Approved, done.** Analytics, report, notification, notifications and legal/* removed, plus the components only they used | 2026-12-01 |

## Phase 0: Backend hardening

| Task | Status | Notes |
|---|---|---|
| BE-1 admin user serializer (allow-list, public avatar URL) | ✅ | `adminUsers.serializer.ts` `toAdminUserRow`: 14 fixed keys; `avatarUrl` goes through `toPublicMediaUrl` (null when empty). |
| BE-2 block `fields` / verify the password exposure | ✅ | Probe before the fix: `?fields=password` / `?fields=+password` returned 200 **without** the hash, but let the caller choose the projection. Now any unknown parameter is a 400. |
| BE-3/4/5 `/admin/users` list schema (limit cap, status allow-list) | ✅ | `adminUsers.validation.ts` strict query: `searchTerm` ≤100, `status` active\|blocked (exact; before, `status=act` matched), `sort` allow-list, `page` ≥1, `limit` 1–100 (before, 100000 was accepted). New `adminUsers.service.ts`; `userService.getAllUsers` removed. |
| Tests + API.md | ✅ | `tests/admin/adminUsers.test.ts` (6 tests: shape/secrets, null avatar, 8 rejected queries, limits, exact filter + literal search, sort + paging). Full suite 345/345, typecheck and lint clean. API.md B3 updated. The Postman example for `/admin/users` still shows the old row shape. |
| **BE-8a** Code: automatic re-hash, owner script, startup warning | ✅ | `utils/passwordHash.ts` (`bcryptRounds` with default 12, `hashSecret`, `needsRehash`, `upgradePasswordHash`, `bcryptRoundsWarning` for outside 10–14, logged in `server.ts`). Admin and app login re-hash the **same** password after a successful check, before the session is created, so a proxy timeout can't prevent it; failures are logged and never block sign-in. Every bcrypt hash call (both models, auth reset/change, OTP, migrateAdmins) uses `hashSecret`. The admin unknown-email dummy hash is now made at the configured cost (equal timing). New `npm run migrate:rehash-owner` (dry run by default since 2026-12-02; `:apply` writes) (`src/app/DB/rehashOwnerAdmin.ts`). `UserModel` lookup types corrected to documents. Tests: `tests/auth/passwordRehash.test.ts` (11). Full suite 356/356, typecheck and lint clean. README, CLAUDE.md updated. |
| **BE-8b** Read-only cost check | 🟨 | **Development** (owner confirmed: `raseldev` / `romu` = dev): admins `$2b$20$` ×1, 0 users, 0 live codes, via the new `npm run check:bcrypt-costs`. **Production:** not identifiable from either repo. Backend has no remote, CI or deploy files; env is git-ignored; README documents `docker run --env-file .env.production`. The dashboard's `10.10.28.46:8047` didn't answer `/health`. Questions for the owner/DevOps are in `docs/BCRYPT_MIGRATION.md`. |
| **BE-8c** Runbook + read-only report script | ✅ | `docs/BCRYPT_MIGRATION.md` (dev then prod; backup, dry run, run, config, verify, rollback; Docker commands). `src/app/DB/bcryptCostReport.ts` (`check:bcrypt-costs`, read-only, prints the DB host/name without credentials) + 2 tests (13 in the file). |
| **BE-8d** Dev migration | ✅ 2026-12-02 | Owner hash `$2b$20$` → `$2b$12$`, password unchanged. **Deviation:** the "dry run" wrote, because PowerShell 5.1 drops `--` in `npm run x -- --dry-run`; the result was the approved end state. The script is now dry-run by default, with `migrate:rehash-owner:apply` to write. Backend `.env`: `BCRYPT_SALT_ROUNDS=12`; `STUDIO_URL=http://10.10.28.45:3000` added. Backend restarted (PID 9928). Verified: login direct 0.99 s (first, GeoIP load) / proxy 0.39 s; profile, refresh, logout OK; forgot-password 200; full reset end to end on a temporary example.com admin (since deleted). Details in `docs/BCRYPT_MIGRATION.md`. |
| **BE-8e** Production migration | ⛔ waiting for env identification, separate backup and approval | |
| Backend `STUDIO_URL` for B1 reset links | ✅ dev (2026-12-02: `http://10.10.28.45:3000`); prod pending | Forgot-password returned 503 before this was set. Prod = the dashboard's public HTTPS origin. Links go to `{STUDIO_URL}/reset-password?token=…`, which the dashboard serves. |

## Phase 1: Foundation + Auth

| Task | Status | Notes |
|---|---|---|
| Dashboard `.env.local` `BACKEND_URL=http://10.10.28.45:7010` | ✅ | Owner-specified dev API (2026-12-02). A build with no shell override shows the rewrite `/api/v1/:path*` → `http://10.10.28.45:7010/api/v1/:path*`; refresh (401 + cleared cookie) and the unknown-route 404 come from the backend. `.env.example` keeps the `localhost:5000` default. Restart the dashboard dev server to pick it up. |
| Rewrite proxy + env config | ✅ | Cookie lifecycle verified through the proxy (rotation, `Path=/api/v1/admin/auth; HttpOnly; SameSite=Lax`, logout clears). The login timeout was fixed by BE-8d (proxy login now 0.37–0.39 s). Next's proxy timeout is 30 s: check `experimental.proxyTimeout` before audio uploads (Phase 2). `API_BASE = "/api/v1"` lives in `lib/api/client.ts`. |
| API client, errors, single-flight refresh | ✅ | `lib/api/client.ts`: `apiRequest` (Bearer, one refresh + retry on 401, then `sessionEnded`), `publicRequest`, shared single-flight `refreshSession`, access token in memory only, non-JSON and network errors become `ApiError`. `lib/api/errors.ts`: `ApiError`, `errorMessage` (field message for "Validation Error", 429 text), `toastApiError`. `lib/api/auth.ts`, `lib/api/settings.ts`. No new dependencies. |
| Types (`types/api.ts`), formatters | ✅ | Envelope, `PageMeta`, `Admin`, `AdminSession`, `UpdateProfileInput`. `lib/format-date.ts` `formatLastSignIn`. More types arrive with each phase. |
| Hooks: query, mutation, debounce | ➖ moved to Phase 2 | Not needed for auth. `useApiQuery` added with Categories; mutation/debounce come with the practice list. |
| AuthProvider + AuthGate | ✅ | `components/auth/auth-provider.tsx` (restores the session on load via refresh, `signIn` / `signOut` / `updateAdmin`, `safeNextPath`) in the root layout. `auth-gate.tsx` wraps `(dashboard)/dashboard/layout.tsx`: loader while restoring; `/sign-in` after a sign-out, `/sign-in?next=<path>` when the session ended (toast). `LoadingScreen` extracted from `app/loading.tsx`. |
| Sign-in (A1) | ✅ | Real login; "Keep me signed in" maps to `keepSignedIn`; dummy pre-filled credentials removed; already signed in → `next`; Suspense for `useSearchParams`. |
| Forgot / reset (A4, A5) | ✅ | B1: "Send reset link", then a "Check your email" state. `/reset-password?token=…` → reset → `/sign-in`; a used, expired or missing token shows "Link expired" with "Request a new link". `/verify-otp` removed. |
| Logout (A3), sidebar profile (S1) | ✅ | Sidebar shows the admin's name, email and initial; logout calls the API. |
| Settings: profile (S1/S2), password (S3), sign-out card | ✅ | Profile from the session; email change opens the B2 password dialog; password change swaps in the new access token ("Other devices were signed out"); sign-out card shows the real email and "Last sign-in … from {city}". Dummy pre-filled passwords removed. Plans section unchanged (Phase 3, B3). |
| Verification | ✅ 2026-12-05 | **Signed off:** owner's browser click-through passed (2026-12-05). **Automated:** dashboard tsc + `next build` pass; lint 8 = pre-existing (0 new). Client harness: **24/24** — the real `lib/api` code compiled and run against the live backend through the proxy (login, reload-restore, expired-token retry, 3 concurrent 401s → 1 refresh, profile, email change with/without password, password change + token swap, logout, dead-session handler, bogus reset token, forgot-password). Used a temporary `@example.com` admin, since deleted; owner untouched. Pages: all 200, `/verify-otp` 404, `/dashboard/*` server HTML shows only the loader. |

## Phase 2: Content

| Task | APIs | Status | Notes |
|---|---|---|---|
| Categories list / edit / create | C1, C3, C4 | ✅ 2026-12-05 | Dashboard `a748862`. `lib/api/categories.ts` (`categoriesApi.list/create/update`), `hooks/use-api-query.ts` (`useApiQuery`: abort on deps change, `refetch`, `setData`), `Category*` types; mock `CategoryItem`/`INITIAL_CATEGORIES` removed. Page: real list (Library order) with skeleton, error + Retry, empty state; counts from `sessions`; icon tile = `iconUrl` `<img>`, else the old lucide glyph by slug on `color`. Edit panel sends only changed, trimmed fields (the server validates trimmed values but stores what was sent), shows the server slug, re-keys on save. Add modal creates, appends and selects. Icon Replace/Remove, the modal dropzone and "Move sessions & delete" are **disabled ("Coming soon")** until C5–C8. Verified: tsc, `next build`, lint 8 pre-existing (0 new); **owner browser check passed** (list, create, duplicate slug, rename, 20/60 limits, error/retry, Coming soon). Not run: the live API harness (temp dev admin not permitted) and backend jest (in-memory MongoDB won't start on this machine: exit 3221225781, likely missing VC++ redistributable). |
| Category icon replace / remove | C5, C6 | ✅ 2026-12-05 | Dashboard `7e5ed8d` (not pushed); dashboard only (backend + tests already existed). `categoriesApi.replaceIcon` (multipart `icon`, PUT) / `removeIcon`. `lib/icon-file.ts` `checkIconFile`: SVG/PNG, ≤1 MB, PNG square ≥96 px (via `createImageBitmap`); SVG squareness and sanitizing stay server-side, and server 400/413 messages are toasted. Edit panel: Upload/Replace (hidden file input) and Remove (only when set). The panel is now keyed by category id only, so an icon change keeps unsaved name/description edits (after a text save the fields reset from the response). Add modal: dropzone (click, keyboard, drag-and-drop) with preview, name, size and clear; create → icon upload; if the upload fails, the category is kept and a warning toast says to retry from the edit panel. Verified: tsc, `next build`, lint 8 pre-existing (0 new); **owner browser check passed** (upload, replace, remove, validation errors, drag-and-drop, unsaved edits kept). Backend jest still blocked (see change log). |
| Category delete / move-and-delete | C7, C8 | ✅ 2026-12-05 | **Owner browser check passed** (delete empty category, cancel, move & delete with count update and selection). Dashboard `dbf28f1` (not pushed); dashboard only, no backend change. The backend (checked first): **the category is hard-deleted**, its icon file is removed and every delete is audited; **sessions are never deleted**. C7 returns 409 while any practice uses the category, **soft-deleted ones included**. C8 moves every practice (soft-deleted too) in one transaction, audits `moved_category` per practice, and returns `{ movedCount, target }`. There's no server-side confirmation: the confirm step is in the UI only. `categoriesApi.remove` / `moveAndDelete`, `MoveAndDeleteResult` type. The edit panel's "Replace or delete" section confirms inline (B8). With 0 live sessions it shows "Delete category" → confirm → C7; a 409 there (hidden soft-deleted sessions) switches to move mode with the server message. With sessions it shows "Move sessions & delete" → target dropdown (other categories with counts, no default) → "Move & delete" → C8. With no other category it says to create one first. On success: the category is removed from the list; after a move the returned target (new counts) replaces the old row and is selected, after a delete the first category is. 404/400 toast and reload the list. Other panel buttons are disabled while it runs. "Coming soon" is gone from the page. Verified: tsc, `next build`, changed files lint clean (lint total 8 pre-existing). Backend jest 358/358 (existing C7/C8 tests). Note: moved practices get a new `updatedAt`, so they'll show under "Recently updated" (B7). |
| Practice list: tabs, filters, pagination, counts | P1, C1 | ✅ 2026-12-05 | **Owner browser check passed** on seeded TEST data (tabs, counts, search, filters, pagination, reload/back/forward, bad URL, images and fallbacks). Dashboard `dd1b663` (not pushed). | Dashboard only; the backend was checked first and needs no change: `GET /admin/practices` takes `type`, `search` (not `searchTerm`), `categoryId` (meditation only), `status` all/published/draft, `page`; fixed 8 per page, newest update first; a bad status/categoryId/page is a 400; `counts` ignore filters (`published` spans both types). New `lib/api/practices.ts` (`practicesApi.list`), `lib/practice-format.ts` (duration, session lengths, placement label, stable fallback gradient/icon theme per id), `StudioPracticeRow` etc. in `types/api.ts`. Page `/dashboard/meditation`: state lives in the URL (`?tab=breathing&q=&category=<id>&status=&page=`, defaults omitted; bad values are sanitized and the URL replaced, so no 400); tab/filter/page clicks push history, search is debounced 300 ms and replaces. Filter/search changes reset the page; a tab switch clears search, category and page, keeps status. Category dropdown from C1 (Library order); a deleted category in the URL is dropped; a page past the end goes to the last page. Header + tab counts from `data.counts`. Rows: cover `<img>` / breathing icon `<img>`, falling back to the gradient / rings glyph when null or on load error; narrator, category badge, `m:ss`, pattern text, "1 · 3 · 5 min", status, placement, relative "updated". Skeleton on first load and on tab switch, dimmed rows while refetching, error + Retry, empty states (with "Clear filters"). Real pagination from `meta` (prev/next, ellipsis). Pre-ticked rows removed; selection is per page and cleared on any query change; `BulkActionBar` got a `disabled` prop and its actions show "Coming soon" until P6. Still mock: "New …" links, edit pages (P2–P5), the "⋯" menu. Not used after all: the `useDebouncedValue` hook (it raced with back/forward), replaced by a timer in the search handler. Verified: tsc, `next build`, lint 8 pre-existing (0 new); the endpoint answers 401 without a session through the proxy. Not run: an authenticated live check (no dev admin credentials in the session). |
| Practice bulk actions | P6 | ⬜ | |
| Meditation edit + create | P2–P5, C1 | ⬜ | |
| Meditation audio + cover upload | P7, P8 | ⬜ | |
| Breathing edit + create | P2–P5 | ⬜ | Depends on B6 |
| Breathing icon upload | P9 | ⬜ | |
| Overview library counts (interim) | P1, C1 | ⬜ | |

## Phase 3: Settings + Users

| Task | APIs | Status | Notes |
|---|---|---|---|
| Settings profile | S1, S2 | ✅ | Built in Phase 1 (B2 password dialog). |
| Settings password | S3 | ✅ | Built in Phase 1. |
| Settings plans | S4 | ⬜ | Depends on B3 |
| Settings sign-out card | A3 | ✅ | Built in Phase 1. |
| Users list + search + pagination | U1 | ⬜ | After Phase 0 |
| Block / unblock | U2 | ⬜ | Depends on B5 |

## Phase 4: New backend APIs, then integration

| Backend endpoint | Backend | Frontend |
|---|---|---|
| M3 users + subscription, counts, detail | ⬜ | ⬜ |
| M7 admin delete user | ⬜ | ⬜ |
| M4 payments list | ⬜ | ⬜ |
| M5 earnings summary | ⬜ | ⬜ |
| M1 overview stats | ⬜ | ⬜ |
| M2 audit-log read | ⬜ | ⬜ |
| M6 CSV export (users, payments) | ⬜ | ⬜ |

## Phase 5: Deferred

| Task | Status |
|---|---|
| Legal editor (B9) | ⬜ |
| Notifications / push (FCM) | ➖ |
| Analytics / report template pages | ✅ removed |
| Remove template pages | ✅ |
| Remove leftover template code (topbar, notification bell, overview table, profile-security card, NotificationsProvider + mock notifications) and the packages `recharts`, `react-quill-new`, `quill` | ✅ |

## Change log

| Date | Change |
|---|---|
| 2026-12-01 | Inventory, plan and tracker created. |
| 2026-12-01 | Dashboard: rewrite proxy added (`next.config.ts`, `BACKEND_URL` in `.env.Example`). Removed 9 template pages and the 8 components only they used (`components/charts`, `distributors_report_page`, `notification_page`, `legal_page`). tsc and `next build` pass; lint went from 75 to 26 problems (all pre-existing). |
| 2026-12-01 | Dashboard cleanup: removed `layout/topbar.tsx`, `layout/notification-bell.tsx` (the only link to a deleted route), `overview_page/overview_table.tsx`, `setting_page/profile_security.tsx`, `lib/notifications-store.tsx` and its provider in `app/layout.tsx`; uninstalled `recharts`, `react-quill-new`, `quill` (no imports left). Kept the generic `components/ui/*` primitives and `lib/format-relative-time.ts` for later phases. tsc and build pass; lint is down to 8 problems (all pre-existing). Verified the proxy cookie lifecycle; found BE-8 (bcrypt cost 20). |
| 2026-12-01 | Decisions B1–B9 approved. Backend: hardened `GET /admin/users` (BE-1–5) with a strict query schema, allow-list serializer, limit cap 100, exact status match and public avatar URLs; added `tests/admin/adminUsers.test.ts`; updated API.md and the inventory. Full suite 345/345. |
| 2026-12-01 | BE-8 code: automatic password re-hash on sign-in (admin + app), `migrate:rehash-owner` script with `--dry-run`, startup warning outside 10–14, unified `hashSecret`, cost-matched dummy hash; 11 new tests, 356/356. Read-only cost check on the local `.env` DB: 1 admin at cost 20, no user passwords, no live codes. Config and owner script **not** applied (production DB to be confirmed). |
| 2026-12-01 | Owner: `raseldev`/`romu` is development; no migration or `.env` change yet. Investigated production config (none in the repos; questions recorded). Added `npm run check:bcrypt-costs` (read-only) + tests and `docs/BCRYPT_MIGRATION.md` (dev → prod runbook). Ran the report on dev only (read-only). |
| 2026-12-02 | Dashboard `.env.local`: `BACKEND_URL=http://10.10.28.45:7010` (owner-specified) and proxy verified. Confirmed with read-only checks that the backend on `:7010` (`npm run dev` in this repo) uses the dev DB `raseldev`/`romu`. No migration run, no backend `.env` change. |
| 2026-12-02 | Owner: the reset link page wasn't interactive (eye icons) and showed "Link expired". Causes: (1) the email link opens `http://10.10.28.45:3000` and Next 16 blocks dev resources for unlisted hosts (`/_next/webpack-hmr` 403 from that origin) → added `allowedDevOrigins` from `ALLOWED_DEV_ORIGINS` (`.env.local` = `10.10.28.45`, key in `.env.Example`; `next dev` only); now 404 like localhost. (2) Four links were requested (04:34, 04:44, 04:48, 05:19 UTC); each new request cancels the earlier ones (backend rule) and the 04:48 link expired at 05:18, so "Link expired" was correct; none was used and the password is unchanged. Copy now says only the newest link works. |
| 2026-12-02 | Owner's browser login on `:3000` returned 500. Cause: the dev server was started (09:42) before `BACKEND_URL` was added to `.env.local` (09:54), so the proxy still targeted the default `localhost:5000` (log: `Failed to proxy http://localhost:5000/...`). Fixed by touching `next.config.ts` (content unchanged) so `next dev` reloaded its config; a proxy login now reaches `:7010`. The client now shows "Can't reach the Romù API server" for a proxy 5xx without JSON. **Remember:** restart `next dev` after changing `BACKEND_URL`. |
| 2026-12-02 | **Phase 1 (dashboard auth) implemented**: API client + auth/settings modules, AuthProvider/AuthGate, sign-in, forgot/reset (email link, `/verify-otp` removed), sidebar profile + logout, Settings profile (B2 dialog), password, sign-out card. tsc and build pass; lint unchanged (8 pre-existing); client harness 24/24 against the live backend through the proxy. Waiting for the owner's browser click-through. |
| 2026-12-02 | **Dev bcrypt migration done and verified** (see BE-8d). `rehashOwnerAdmin` now dry-runs unless `--apply` (new `migrate:rehash-owner:apply`); README, CLAUDE.md and the runbook updated. Production untouched. |
| 2026-12-05 | `next dev` crashed with a Turbopack panic ("Next.js package not found" during HMR), and the browser's reload loop sent a burst of `POST /admin/auth/refresh` → 401 (one per reload, expected with no refresh cookie). Pinned `turbopack.root` in `next.config.ts`. Fix: stop `next dev`, delete `.next`, restart. |
| 2026-12-05 | **Phase 1 signed off** (owner browser click-through). Status line corrected (Phase 2 not started; backend Phase 0 committed in `8d4aed6`). Phase 3 Settings profile/password/sign-out card marked done (built in Phase 1); only S4, U1, U2 remain. Dashboard Phase 1 committed in logical commits (not pushed). |
| 2026-12-05 | Correction: the Phase 1 dashboard work was still uncommitted when the line above was written. It was committed this day as `927f329`, `93f976e`, `6d95f2f`, `df1dd12` (not pushed). |
| 2026-12-05 | **Phase 2 started: Categories list/create/edit (C1, C3, C4) done**, dashboard `a748862` (not pushed); owner browser check passed. Icons (C5/C6) and delete (C7/C8) are disabled "Coming soon". `10.10.28.45:7010` timed out from this machine during the session (`localhost:7010` fine). |
| 2026-12-05 | **Category icons (C5, C6) + Add-modal dropzone built** (dashboard only; details in the Phase 2 row). Backend jest still can't start the in-memory MongoDB (exit 3221225781 = 0xC0000135, DLL not found): no x64 VC++ 2015–2022 runtime is registered and there is no `System32\vcruntime140_1.dll`. Install `vc_redist.x64.exe`, then rerun `npx jest`. |
| 2026-12-05 | Owner browser check of C5/C6 passed. Backend jest rerun after the owner's vc_redist install + reboot: **still fails the same way**. `mongod-x64-win32-8.0.4.exe --version` alone exits -1073741515 (0xC0000135). No Visual C++ package of any version is listed in the uninstall registry (64- or 32-bit), and there is no `msvcp140.dll` in System32 or SysWOW64, so the install didn't complete. |
| 2026-12-05 | Owner reinstalled vc_redist.x64 as administrator (`msvcp140.dll` present). **Backend jest passes: 35 suites, 358/358** (a `MongoNetworkError ECONNRESET` printed after the summary comes from teardown and doesn't fail the run). |
| 2026-12-05 | **Category delete / move-and-delete (C7, C8) built**, dashboard `dbf28f1` (not pushed); details in the Phase 2 row. Waiting for the owner's browser check. |
| 2026-12-05 | Owner browser check of C7/C8 passed (delete empty, cancel, move & delete with count update and selection). **Categories (C1, C3–C8) complete.** |
| 2026-12-05 | **Practice list (P1) built** on `/dashboard/meditation` (dashboard only; details in the Phase 2 row). Bulk actions (P6) are the next session. Waiting for the owner's browser check. |
| 2026-12-05 | P1 committed: dashboard `dd1b663` (not pushed), status "built, browser check pending". The dev DB has no practices, so there's a dev-only seed for the check: `scripts/seedTestPractices.ts` (`npm run seed:test-practices` / `npm run seed:test-practices:clean`). It creates 8 meditations + 4 breathing exercises titled "TEST …" across the first 3 categories, mixed published/draft, 2 covers + 1 icon, and refuses `NODE_ENV=production`. It uses `studioPracticeService` (create, cover, icon; audited). Status for published meditations, duration, play count and `updatedAt` are written directly, so **published TEST meditations have no audio** (re-publishing one is skipped with `needs_audio`). `--clean` deletes only "TEST " practices and their files; audit entries stay. Type-checked, linted, and the generated images were checked against `processCover`/`processIcon`; not run against a DB. |
| 2026-12-05 | The owner ran `seed:test-practices` on the dev DB; **P1 browser check passed and signed off** (tabs, counts, search, filters, pagination, reload/back/forward, bad URL, images and fallbacks). TEST data kept for P6; the owner will clean it later. |
