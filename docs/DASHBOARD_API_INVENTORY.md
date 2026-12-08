# Dashboard API Inventory

Every backend endpoint the Content Studio dashboard (`../romu-dashboard`) can call, checked against the route, validation and serializer code, and mapped to the dashboard page that needs it.

- **Companion documents:** [DASHBOARD_INTEGRATION_PLAN.md](DASHBOARD_INTEGRATION_PLAN.md) (roadmap) and [DASHBOARD_INTEGRATION_PROGRESS.md](DASHBOARD_INTEGRATION_PROGRESS.md) (tracker).
- **Endpoint contracts:** [API.md](API.md) Part B.
- **Snapshot:** 2026-12-01. Backend `main` @ `2f83572`; dashboard `main` @ `b66ccec`.

> The frontend folder is `romu-dashboard` (with a **u**), one level above this repo.

## 1. Conventions (apply to every endpoint below)

| Item | Value |
|---|---|
| Base URL | `{API}/api/v1` |
| Admin auth | `Authorization: Bearer <adminAccessToken>`. The token lasts 15 minutes and carries `kind: "admin"`. Checked by `middleware/adminAuth.ts`: live `admin_sessions` row and `Admin.isActive`. |
| Refresh | httpOnly cookie `romu_admin_rt`, `Path=/api/v1/admin/auth`, `SameSite=Lax`, `Secure` in production (`adminAuth.cookie.ts`). |
| CORS | `CORS_ORIGINS` allow-list with `credentials: true`. Any origin is allowed outside production when the list is unset (`src/app.ts:49`). |
| Success envelope | `{ success, statusCode, message, meta?, data }`. `meta = { page, limit, total, totalPage }` appears only on paginated lists. |
| Error envelope | `{ success:false, message, errorSources:[{ path, message }] }`. Use the HTTP status; there is no `statusCode` field. |
| Roles | `owner` and `editor` both exist, but **no route restricts by role**: every route uses `adminAuth()` without roles. |
| Rate limit | 600 requests / 15 min per admin. Login: 10 per IP. Refresh: 60 per IP. Forgot password: 5 per IP. Reset password: 10 per IP. |
| Media | Image URLs are ready to use. The audio `previewUrl` is signed and expires after 15 minutes. |

## 2. Inventory

Status legend:
- **Backend:** ✅ exists · ⚠️ exists but has a gap · ⛔ missing.
- **FE:** ⬜ not integrated. No dashboard page calls any API today; everything is mock data from `src/lib/romu-data.ts`.

### 2.1 Admin auth (`modules/adminAuth`)

| # | Method + path | Auth | Request | Response `data` | Dashboard page | Backend | FE | Issues |
|---|---|---|---|---|---|---|---|---|
| A1 | `POST /admin/auth/login` | none | `{ email, password, keepSignedIn? }`, strict | `{ accessToken, admin }`. Also sets the refresh cookie. | `/sign-in` | ✅ | ⬜ | `keepSignedIn` maps to the existing "Keep me signed in" checkbox. 401 `Invalid email or password`; 403 deactivated admin. |
| A2 | `POST /admin/auth/refresh` | cookie | none | `{ accessToken, admin }` | app boot / auth guard | ✅ | ⬜ | Needs `credentials:'include'` and a same-site setup (see P1 in the plan). Reusing an old cookie revokes all of that admin's sessions, so refresh calls must be single-flight. |
| A3 | `POST /admin/auth/logout` | cookie | none | none (always 200) | sidebar logout, Settings → Sign out | ✅ | ⬜ | |
| A4 | `POST /admin/auth/forgot-password` | none | `{ email }` | none (always 200) | `/forgot-password` | ✅ | ⬜ | Sends a **link** to `{STUDIO_URL}/reset-password?token=…`. The dashboard expects a **6-digit OTP** (`/verify-otp`). **Flow mismatch:** see Issue B1. |
| A5 | `POST /admin/auth/reset-password` | none | `{ token (20–200 chars), password (8–128) }` | none | `/reset-password` | ✅ | ⬜ | The page has no token today. Success does **not** sign the admin in; it revokes every session. The UI currently redirects to `/dashboard/overview`. |

`admin` object (from `toAdminJson`): `{ id, name, email, role: "owner"|"editor", lastLoginAt, lastLoginCity }`.

### 2.2 Settings (`modules/adminSettings`)

| # | Method + path | Request | Response `data` | Page | Backend | FE | Issues |
|---|---|---|---|---|---|---|---|
| S1 | `GET /admin/settings/profile` | none | admin object | `/dashboard/settings`, sidebar footer | ✅ | ⬜ | The sidebar is hard-coded to "Amanda". |
| S2 | `PATCH /admin/settings/profile` | `{ name? (1–100), email?, currentPassword? }`, strict, needs at least `name` or `email` | admin object | Settings → Profile | ✅ | ⬜ | Changing `email` needs `currentPassword`, but **the profile form has no password field** (Issue B2). 409 if the email is taken. |
| S3 | `PATCH /admin/settings/password` | `{ currentPassword, newPassword (8–128) }` | `{ accessToken }` plus a new refresh cookie | Settings → Password | ✅ | ⬜ | The client must swap in the new access token. Other sessions are revoked. |
| S4 | `GET /admin/settings/plans` | none | `{ currency, trialDays, editable:false, plans:[{ plan, productId, price, period, apple, google, pricePerMonth?, savePercent? }] }` | Settings → Subscription plans | ⚠️ read-only | ⬜ | The UI has **editable** price inputs, a trial picker and a Save button. There is no write endpoint, by design (Issue B3). |

### 2.3 Users (`modules/adminUsers`)

| # | Method + path | Request | Response `data` | Page | Backend | FE | Issues |
|---|---|---|---|---|---|---|---|
| U1 | `GET /admin/users` | query (strict): `searchTerm` (≤100), `status` (`active`\|`blocked`), **M3:** `subscriptionStatus` (comma list of `subscribed,on_trial,cancels,expired,blocked`), `plan` (`monthly`\|`yearly`\|`trial`), `joined` (`30d`\|`90d`\|`year`); `sort` (`createdAt`/`lastActiveAt`/`name`/`email`, `-` = desc), `page`, `limit` (1–100) | allow-listed rows `{ id, name, email, emailVerifiedAt, avatarUrl (public URL\|null), language, timezone, country, onboardingGoal, status, blockedAt, lastActiveAt, createdAt, stats, subscriptionStatus, plan, currentSubscription }` + `meta` | `/dashboard/users` | ✅ | ✅ (M3 columns/filters in 5b) | Hardened 2026-12-01 (BE-1–5). Subscription data + filters added 2026-12-06 (M3 backend, step 5a; API.md B3). |
| U2 | `PATCH /admin/users/:id/status` | `{ status: "active"\|"blocked" }` | `{ id, status, blockedAt }` | Users → detail modal → Block | ✅ | ⬜ | The backend supports unblocking; the **UI has no Unblock button**. |
| U3 | `GET /admin/users/:id` | none | row + `currentSubscription` (detail fields), `subscription` (live, D5), `firstPayment`, `favouritesCount`, `lastDevice`, `hasSandboxSubscription` | Users detail modal | ✅ 2026-12-06 (M7 + M3) | ⬜ (5b) | |
| U4 | *(missing)* `DELETE /admin/users/:id` | none | none | Users modal → "Delete account & data" | ⛔ | none | `userService.deleteAccount` exists; it needs an admin route plus an audit entry. |
| U5 | `GET /admin/users/counts` | none (strict) | `{ total, subscribed, on_trial, cancels, expired, blocked }` (all users) | Users stat cards; Overview footer uses `GET /admin/overview` `users.subscriptions` | ✅ 2026-12-06 (M3) | ⬜ (5b) | |
| U6 | *(missing)* CSV export | none | none | Users → Export CSV | ⛔ | none | |

Before 2026-12-01, `GET /admin/users` returned raw `User` documents, including `appAccountToken`, `socialAccounts[]`, `notificationPreferences`, `__v`, and `avatarUrl` as a storage key. It is now an allow-list serializer (see U1).

### 2.4 Meditation & Breathing (`modules/studioPractice`)

| # | Method + path | Request | Response `data` | Page | Backend | FE | Issues |
|---|---|---|---|---|---|---|---|
| P1 | `GET /admin/practices` | query: `type` (`meditation`\|`breathing`, default meditation), `search` (≤100), `categoryId`, `status` (`all`\|`published`\|`draft`), `page`. **Fixed 8 per page**; no `limit` or `sort`. | `{ counts:{ meditations, breathing, published }, practices:[row] }` + `meta` | `/dashboard/meditation` (both tabs); Overview "Recently updated" (stand-in) | ✅ | ⬜ | `data` is an object, not an array. `counts` ignore filters. |
| P2 | `GET /admin/practices/:id` | none | detail (below) | `/dashboard/meditation/edit/[id]`, `/dashboard/breathing/edit/[id]` | ✅ | ⬜ | `audio.previewUrl` expires after 15 minutes. |
| P3 | `POST /admin/practices` | discriminated on `type`, strict. Meditation: `title*`, `categoryId*`, `description`, `status`, `isFeatured`, `isRecommended`, `narratorName`, `style`. Breathing: `title*`, `inhaleSec*`, `exhaleSec*`, `holdInSec`, `holdOutSec`, `subtitle`, `description`, `status`, flags. | `{ practice, replacedFeatured }` (201) | "New meditation" / "New breathing exercise" | ✅ | ⬜ | **The UI has no create route** (the buttons open `edit/1` and `edit/b1`). A meditation cannot be published until audio and cover are uploaded, so create as `draft`, then upload. |
| P4 | `PATCH /admin/practices/:id` | any of the fields above, strict. Fields of the other type → 400. | `{ practice, replacedFeatured }` | edit pages → Save | ✅ | ⬜ | Use `replacedFeatured` for the "replaced 'A softer morning'" notice. |
| P5 | `DELETE /admin/practices/:id` | none | none | edit pages → Delete | ✅ | ⬜ | Soft delete. |
| P6 | `POST /admin/practices/bulk` | `{ action: publish\|unpublish\|delete, ids[1..100] }` | `{ action, updated[], skipped[{ id, reason }] }` | list → BulkActionBar | ✅ | ✅ | Show the `skipped` reasons (`needs_audio`, `needs_cover`, …). |
| P7 | `PUT /admin/practices/:id/audio` | multipart `audio` (M4A/MP3/AAC, ≤200 MB) | detail | meditation edit → Replace file | ✅ | ⬜ | Large upload: needs a progress indicator. 413 if too large. |
| P8 | `PUT /admin/practices/:id/cover` | multipart `cover` (JPG/PNG ≥1200×1500, ≤15 MB) | detail | meditation edit → cover dropzone | ✅ | ⬜ | |
| P9 | `PUT /admin/practices/:id/icon` | multipart `icon` (SVG or square PNG ≥96 px, ≤1 MB) | detail | breathing edit → Replace icon | ✅ | ⬜ | |

**Row fields**

| Type | Fields |
|---|---|
| Both | `id`, `type`, `title`, `status`, `isFeatured`, `isRecommended`, `placement` (`featured`\|`recommended`\|null), `playCount`, `updatedAt` |
| Meditation | `narratorName`, `category{ id, name, slug }`\|null, `durationSeconds`, `coverUrl` |
| Breathing | `subtitle`, `pattern{ text, inhaleSec, holdInSec, exhaleSec, holdOutSec, cyclesPerMinute, phases }`, `sessionLengthsMinutes`, `iconUrl` |

**Detail fields**
- `id`, `type`, `title`, `description`, `status`, `isFeatured`, `isRecommended`, `placement`, `playCount`, `publishedAt`, `createdAt`, `updatedAt`
- `meditation{ categoryId, category, narratorName, style, coverUrl, audio{ fileName, sizeBytes, codec, bitrateKbps, durationSeconds, previewUrl }|null }|null`
- `breathing{ subtitle, pattern, sessionLengthsMinutes, iconUrl, icon{ url, fileName, sizeBytes, width, height, format }|null }|null`

**UI ↔ API field differences**

| UI field | API field | Note |
|---|---|---|
| `author` | `narratorName` | |
| `category` (string label) | `category` object / `categoryId` | |
| `duration` "14:20" | `durationSeconds` | |
| `placement` "Featured" | `placement` "featured" | |
| `updated` "2 hours ago" | `updatedAt` ISO | |
| `hold1` / `hold2` | `holdInSec` / `holdOutSec` | |
| inhale/exhale input `min=0` | `min 1` | |
| `selectedLengths` 1/3/5/10, editable | `sessionLengthsMinutes` fixed `[1,3,5]`, not writable | Issue B6 |
| `gradient`, `iconBg`, `iconColor` | none | The UI shows covers and icons as images instead, or keeps the gradient as a fallback. |
| `actionNote` (Recently updated) | none | Needs the audit log read (Issue B7). |

### 2.5 Categories (`modules/studioCategory`)

Category JSON: `{ id, name, description, slug, iconUrl, icon{…}|null, color (#RRGGBB|null), sortOrder, sessions:{ published, draft, total }, updatedAt }`.

| # | Method + path | Request | Response `data` | Page | Backend | FE | Issues |
|---|---|---|---|---|---|---|---|
| C1 | `GET /admin/categories` | none | `category[]`, not paginated, Library order | `/dashboard/categories`; category filter and picker on the meditation list and edit pages | ✅ | ✅ | Replaces the 4 hard-coded categories on 3 pages. |
| C2 | `GET /admin/categories/:id` | none | category | categories edit panel | ✅ | ⬜ | Optional: the list already has every field. |
| C3 | `POST /admin/categories` | `{ name* (1–20), description? (≤60), color?, sortOrder? }`, strict | category (201) | Add-category modal | ✅ | ✅ | The modal's icon dropzone needs a second call (C5) after create. |
| C4 | `PATCH /admin/categories/:id` | same fields, at least one | category | edit panel → Save | ✅ | ✅ | Renaming regenerates `slug`. Use the server value; the UI computes its own today. |
| C5 | `PUT /admin/categories/:id/icon` | multipart `icon` (SVG, or square PNG ≥96 px; ≤1 MB, 413 above) | category | edit panel → Upload/Replace; Add modal dropzone (after create) | ✅ | ✅ | Client pre-check in `lib/icon-file.ts`; the server re-checks. |
| C6 | `DELETE /admin/categories/:id/icon` | none | category | edit panel → Remove | ✅ | ✅ | Shown only when an icon is set. |
| C7 | `DELETE /admin/categories/:id` | none | none | edit panel → "Delete category" (shown when 0 live sessions), inline confirm | ✅ | ✅ | 409 while any practice uses it, soft-deleted ones included; the UI then switches to move mode. |
| C8 | `POST /admin/categories/:id/move-and-delete` | `{ targetCategoryId }` | `{ movedCount, target }` | edit panel → "Move sessions & delete", inline confirm with a target dropdown (B8) | ✅ | ✅ | `movedCount` includes soft-deleted practices. The UI swaps in the returned `target` and selects it. |

UI ↔ API: `iconBg`/`iconColor`/`iconType` → `color` + `iconUrl`; `sessionsCount`/`publishedCount`/`draftsCount` → `sessions.total`/`published`/`draft`; `iconFile`/`iconFileSize` → `icon.fileName`/`icon.sizeBytes`.

### 2.6 Legal (`modules/setting`, admin route)

| # | Method + path | Request | Response `data` | Page | Backend | FE | Issues |
|---|---|---|---|---|---|---|---|
| L1 | `GET /admin/legal/:type?lang=en\|lt` | `type`: `privacy`\|`terms` | `{ type, language, content\|null, updatedAt, publicUrl }` | Settings → Terms & Privacy card (B9) | ✅ | ⬜ | Any admin. No fallback language. |
| L2 | `PUT /admin/legal/:type` | `{ content (1–100 000), language? }`, strict | same shape | Settings → Terms & Privacy card | ✅ | ⬜ | **Owner only** (B9), direct publish, audited (`legal_published` / `legal_updated`, no text); same text again = no-op. Markdown (B9 option a: plain Markdown editor with preview). |
| L4 | `GET /legal/:type[/lt]` (public HTML, outside `/api/v1`) | none | HTML page | store listing URLs (shown with Copy in the card) | ✅ | ➖ | Server-rendered Markdown (marked + DOMPurify), CSP without scripts, EN fallback. |
| L3 | *(none)* Help content | none | none | `legal/help`, `legal/help-edit` | ⛔ by design | none | Help FAQ is the static `help/help.content.json`, with no admin write. |

### 2.7 Endpoints the dashboard needs that don't exist

| # | Need | Page | Notes |
|---|---|---|---|
| M1 | Overview stats: users total and trend, trial vs subscribed, earnings this month and trend, library counts | `/dashboard/overview` | **Users block ✅ 2026-12-06:** `GET /admin/overview` → `users { total, newLast30Days, newPrevious30Days, changePct, daily[30] }` (D1; API.md B5). Trial/subscribed ✅ with M3 (`users.subscriptions`). **Earnings ✅ 2026-12-06 (M5):** `earnings { month, netCents, previousNetCents, changePct, monthly[12], otherCurrencyCount }`, owner only (`null` for editors). Library counts come from P1 `counts` + C1; drafts = `meditations + breathing − published`. |
| M2 | Recently updated, with action notes (audit log read) | Overview table | ✅ 2026-12-06: `GET /admin/audit-logs` (API.md B5): strict, paginated (limit ≤ 50), `latest=true` per listed entity, names + activity text, never user emails. |
| M3 | Subscription list/filter/detail, counts per status | Users | **Backend ✅ 2026-12-06 (step 5a):** see 2.3 U1/U3/U5 and API.md B3; Overview `users.subscriptions` (B5). Dashboard in 5b. |
| M4 | Payments list (search, store, type, month, pagination) | `/dashboard/earnings` | **✅ 2026-12-06:** `GET /admin/payments` (owner only, strict query: `searchTerm` on customerEmail, `store`, `type`, `month` UTC, `page`, `limit` ≤ 100; production only, own currency, newest first, "deleted" marker for removed accounts; `{ environment, occurredAt }` index). API.md B2. |
| M5 | Earnings summary per month (gross, fees, net, payments split new/renewal, refunds, month-over-month) | Earnings KPI cards; Overview Earnings card | **✅ 2026-12-06:** `GET /admin/earnings/summary?month=YYYY-MM` (owner only, UTC months, production only, EUR + `otherCurrencies` without FX, new/renewal split, negative refunds, estimated fees, previous-month comparison; the current month vs the same elapsed days). API.md B2. Replaces the unrouted `paymentService.earningsSummary`. |
| M6 | CSV export (Users, Earnings) | Users, Earnings | **M6a Users ✅ 2026-12-06:** `GET /admin/users/export.csv` (owner only, list filters, streamed, BOM, formula-escaped, audited). **M6b Payments ✅ 2026-12-06:** `GET /admin/payments/export.csv` (owner only, the list filters, streamed, BOM, formula-escaped, decimal amounts, audited as `payments_exported`). Both exports audit `search: true`, never the term. |
| M7 | Admin delete user | Users modal | `userService.deleteAccount` exists. |
| M8 | Admin notifications inbox, push notifications | `notification(s)` pages | Template leftovers; FCM is "to be rebuilt" (CLAUDE.md). Out of scope. |
| M9 | Analytics, distributors report | `analytics`, `report` | Template leftovers from another project, with no Romu meaning. Out of scope. |

## 3. Backend issues found while inspecting (separate from missing APIs)

BE-1 to BE-5 were **fixed on 2026-12-01**: a strict query schema, an allow-list serializer, a limit cap of 100, an exact status match, and avatar public URLs. Tests are in `tests/admin/adminUsers.test.ts`. A probe before the fix showed that `?fields=password` and `?fields=+password` did **not** return the hash, but they did let the caller choose the projection. BE-8 was found later (see the progress doc).

| ID | Severity | Where | Issue | Suggested fix |
|---|---|---|---|---|
| BE-1 | **High** (data exposure) | `adminUsers.controller.ts` → `userService.getAllUsers` | Returns raw `User` documents: `appAccountToken` (the purchase-linking UUID), `socialAccounts` (provider user IDs and emails), and `avatarUrl` as a **storage key**, not a public URL. | Add a `toAdminUserRow` serializer with an allow-list, and run `avatarUrl` through `toPublicMediaUrl`. |
| BE-2 | Medium | `QueryBuilder.fields()` used by `/admin/users` | `fields` is caller-controlled. **Verify** whether `?fields=password` returns the hash, since an explicit inclusion can override `select:false`. | Drop the `fields` support on this route, or allow-list it. |
| BE-3 | Medium | `QueryBuilder.paginate()` | `limit` has no upper bound (`?limit=1000000`). | Cap it (e.g. 100) in a route validation schema. `/admin/users` has no `validateRequest` on GET. |
| BE-4 | Low | `QueryBuilder.filter()` | Every unknown query key becomes a case-insensitive regex. Unindexed scans are possible, and `status=act` matches `active`. | Allow-list filters (`status`) with exact match in the Users route. |
| BE-5 | Low | `adminUsers.route.ts` GET | No query validation at all, unlike other admin lists. | Add a `listSchema`. |
| BE-6 | Info | Admin reset flow | Link + token (`STUDIO_URL/reset-password?token=`), and 503 when `STUDIO_URL` is unset. The dashboard was built for OTP. | Product decision (Issue B1). |
| BE-8 | **High** (availability) | backend `.env` | `BCRYPT_SALT_ROUNDS=20`: one `bcrypt.compare` takes about 53 s, so every correct admin login takes about 54 s and the dashboard proxy times out (30 s). | Set it to 12 and re-hash existing hashes (see the progress doc). |
| BE-7 | Info | Roles | `owner`/`editor` exist but nothing is restricted. There is no admin-management endpoint (invite, deactivate). | Leave as is unless product asks; the UI shows no role-dependent features. |
