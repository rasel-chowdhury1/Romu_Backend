# Romù API

Base URL: `{BACKEND_URL}/api/v1`. Every response uses one envelope:

```json
{ "success": true, "statusCode": 200, "message": "…", "meta": { … }, "data": { … } }
```

Errors: `{ "success": false, "message": "…", "errorSources": [{ "path": "…", "message": "…" }] }`. Validation errors are 400; a value that must be unique and is taken (e.g. an email) is 409.

Auth: send `Authorization: Bearer <accessToken>`. Access tokens last 15 minutes; get a new pair from `POST /auth/refresh`. Sign-in endpoints are summarised in the [README](../README.md#app-auth-in-short). Signup and social sign-up read `Accept-Language` to set the account's initial language (`en` or `lt`, default `en`).

Media URLs: image fields (`imageUrl`, `iconUrl`, `avatarUrl`) are ready-to-use URLs (CDN in production). Audio URLs are signed and expire after **15 minutes**: fetch the practice detail again to get a new one rather than storing it.

## App content (`/app`)

All `/app` endpoints need a signed-in app user (admin tokens are rejected; the Studio previews through its own endpoints). They only ever return practices that are **published and not deleted**; anything else behaves as if it doesn't exist (404 or absent from lists).

### Practice card

Every list returns practices in this shape. Fields that don't apply to the type are `null`.

```json
{
  "id": "665f…",
  "type": "meditation",            // or "breathing"
  "title": "Letting go of the day",
  "imageUrl": null,
  "durationSeconds": 860,          // meditations; null for breathing
  "pattern": null,                 // breathing, see below; null for meditations
  "subtitle": null,                // breathing subtitle
  "narratorName": "Elena Rostova", // meditations
  "category": { "id": "…", "name": "For sleep", "slug": "for-sleep", "color": "#EBE8E3" } // meditations
}
```

Breathing `pattern`:

```json
{
  "inhaleSec": 4, "holdInSec": 2, "exhaleSec": 6, "holdOutSec": 0,
  "text": "4 · 2 · 6",
  "cyclesPerMinute": 5,
  "phases": [
    { "type": "inhale", "seconds": 4 },
    { "type": "hold", "seconds": 2 },
    { "type": "exhale", "seconds": 6 }
  ]
}
```

`text` and `phases` leave out zero-length holds; `phases` is the cycle in order (`type` is `inhale`, `hold` or `exhale`). `cyclesPerMinute` = 60 ÷ (sum of phases), one decimal.

### `GET /app/home`

```json
{
  "firstName": "Natasha",
  "stats": { "currentStreak": 8 },  // see "Streaks": 0 once a day was missed
  "todaysPick": { /* card */ },     // the featured practice, or null
  "categories": [ /* category */ ], // "How are you feeling?": categories with a published practice
  "recommended": [ /* cards */ ]    // isRecommended, both types, newest first, max 10
}
```

Category: `{ id, name, slug, color, description, iconUrl, sortOrder, practiceCount }`, ordered by `sortOrder`.

### `GET /app/library`

```json
{
  "categories": [ /* category, as on Home */ ],
  "popular": [ /* 4 cards */ ]  // most played published meditations
}
```

A category appears only once it has at least one published meditation.

### `GET /app/library/popular?page=1&limit=20`

"See all" for Popular Practices, same order. `limit` max 50. `data` is an array of cards; `meta` = `{ page, limit, total, totalPage }`.

### `GET /app/categories/:slug/practices?duration=under10|over10`

```json
{
  "category": { /* category */ },
  "counts": { "all": 8, "under10": 5, "over10": 3 },  // for the chips; ignore `duration`
  "practices": [ /* cards, newest first */ ]
}
```

`under10` = less than 600 s, `over10` = 600 s or more. Unknown slugs and categories with no published practice are 404; any other `duration` value is 400.

### `GET /app/breathwork`

`{ "practices": [ /* breathing cards */ ] }`, in the order they were created.

### `GET /app/practices/:id`

The card plus:

```json
{
  "description": "Let the day loosen its hold…",
  "isFavorite": false,
  "style": "guided",                 // meditations
  "audio": { "url": "https://…signed, valid 15 min…", "durationSeconds": 860, "codec": "AAC", "bitrateKbps": 128, "sizeBytes": 13002342 },
  "sessionLengthsMinutes": null,     // breathing: [1, 3, 5]
  "publishedAt": "2026-09-12T00:00:00.000Z"
}
```

Drafts, deleted and unknown ids are 404; a malformed id is 400. **Premium-gated** (below).

### `GET /app/practices/:id/up-next`

For the completion screen: `{ "reason": "category" | "recommended" | null, "practice": card | null }`.
For a meditation, the next practice in its category's list (newest first, wrapping round to the start); otherwise, or for breathing, the newest recommended practice other than this one.

### Premium gating

`GET /app/practices/:id` (the only response with audio) goes through `requirePremium`. It is **off** unless `ENFORCE_PREMIUM=true`, because which content is free is still open (SPEC §10). When on, users without a live subscription (status trial/active/cancelled/grace_period and `currentPeriodEnd` in the future, sandbox purchases included) get 403.

## Sessions (`/app/sessions`)

A session is one play of a practice. The app generates `clientSessionId` (a UUID) so retries and offline sync are safe: every call below is idempotent.

### `POST /app/sessions/start`

```json
{ "clientSessionId": "6f1c…", "practiceId": "665f…", "selectedMinutes": 3, "startedAt": "2026-11-25T08:00:00Z" }
```

- `selectedMinutes`: required for breathing (1, 3 or 5), not allowed for meditations.
- `startedAt`: optional, for sessions done offline; not in the future (2 min clock drift tolerated). Defaults to now.
- Starting the same `clientSessionId` again returns the existing session; the practice's play count goes up once per session. Reusing the id for another practice or user is 409. Unpublished practice: 404.
- Breathing sessions keep a copy of the pattern, so later admin edits don't change the completion screen.

Returns `{ clientSessionId, practiceId, status, startedAt, completedAt, listenedSeconds, selectedMinutes }`.

### `PATCH /app/sessions/:clientSessionId/progress`

`{ "listenedSeconds": 264 }`. Clamped to the audio length. Ignored (200, unchanged) once the session is completed.

### `POST /app/sessions/:clientSessionId/complete`

```json
{ "listenedSeconds": 860, "cyclesCompleted": 15, "pauseCount": 0, "completedAt": "2026-11-25T08:14:20Z" }
```

- Meditation: `listenedSeconds` (defaults to the last progress), clamped to the audio length.
- Breathing: `cyclesCompleted`, `pauseCount`.
- `completedAt`: optional (offline sync); must be ≥ `startedAt` and not in the future.
- Completing again returns the same summary and changes nothing. A session marked `abandoned` (still `started` after 24 h) can still be completed.

Summary (the completion screens):

```json
{
  "session": { "clientSessionId": "…", "practiceId": "…", "status": "completed", "startedAt": "…", "completedAt": "…", "localDate": "2026-11-25" },
  "seconds": 860,
  "minutes": 14,
  "stats": { "currentStreak": 8, "bestStreak": 12, "totalSessions": 36 },
  "week": [
    { "date": "2026-11-23", "label": "M", "isToday": false, "done": true },
    …7 days, Monday to Sunday of the user's current week
  ],
  "isFavorite": false,
  "upNext": { "reason": "category", "practice": { /* card */ } },
  "breathing": null  // breathing: { selectedMinutes, cyclesCompleted, pauseCount, phases }
}
```

`seconds` counted: meditation = seconds listened; breathing = `selectedMinutes × 60`. `minutes` is rounded.

### Streaks

- A session's day (`localDate`) is its `completedAt` in the user's timezone at completion time; changing timezone later doesn't move past sessions.
- On every completion the streak is recomputed from all completed days, so offline sessions synced late or out of order land on the right day. `currentStreak` = consecutive days ending at the latest completed day; several sessions on one day count once.
- `bestStreak` = the highest of: the previous best, the current streak, and the longest run in the history (a late sync can reveal a past run).
- When read (Home, Profile, completion), a streak whose last day is before yesterday in the user's timezone is returned as **0**; the stored best streak is kept.

## Favorites (`/app/favorites`)

- `PUT /app/favorites/:practiceId`: save (idempotent). Unpublished or unknown practice: 404.
- `DELETE /app/favorites/:practiceId`: remove (idempotent).
- `GET /app/favorites?type=meditation|breathing`:

```json
{ "counts": { "all": 12, "meditation": 9, "breathing": 3 }, "practices": [ /* cards, newest saved first */ ] }
```

Practices that are no longer published are hidden and not counted. `counts` don't depend on `type`.

## Profile (`/app/profile`)

App users only.

### `GET /app/profile`

```json
{
  "name": "Natasha Kazlauskaitė",
  "email": "natasha@example.com",
  "avatarUrl": "https://…/public/avatars/….jpg",  // or null
  "language": "en",
  "memberSince": "2026-03-12T…",
  "stats": { "currentStreak": 8, "bestStreak": 12, "totalSessions": 36, "totalMinutes": 428 },
  "subscription": null  // or the live subscription summary (see Billing)
}
```

### `PATCH /app/profile`

`{ "name": "Ieva Kazlauskaitė" }` (1–100 characters, trimmed). Returns the profile.

### `POST /app/profile/avatar`

`multipart/form-data` with the image in the field **`avatar`** (max 10 MB). Must really be a JPG or PNG (checked by file content, not name or mimetype) and at least 200×200 px. It is centre-cropped to a square, resized to 400×400, saved as JPEG with all metadata (EXIF, GPS) removed. The previous avatar is deleted. Returns `{ "avatarUrl": "…" }`.

### Email change

1. `POST /app/profile/email` `{ "email": "new@example.com" }` sends a 6-digit code **to the new address**. 409 if another account uses it; 400 if it is already yours. Returns `{ targetEmail, expiresAt }`. Calling again sends a new code (20 s cooldown).
2. `POST /app/profile/email/verify` `{ "otp": "123456" }` switches the email (the account stays verified) and returns the profile. 409 if the address was taken in the meantime. Codes: 5 attempts, then request a new one.

### `PATCH /app/profile/password`

`{ "oldPassword": "…", "newPassword": "…" }` (8+ characters, a number, a capital). Signs out every other device and returns a **new token pair for this device**: `{ "accessToken", "refreshToken" }`. Store both; the previous refresh token stops working.

### `PATCH /app/profile/language`

`{ "language": "en" | "lt" }` → `{ "language": "lt" }`.

## Notification preferences

- `GET /app/notifications/preferences`
- `PATCH /app/notifications/preferences`: any subset of the fields below; unknown fields are 400.

```json
{
  "dailyReminder": true,
  "reminderTime": "21:00",   // 'HH:mm', 24h, in the user's timezone
  "reminderDays": 31,        // bitmask Mon=1, Tue=2, Wed=4, Thu=8, Fri=16, Sat=32, Sun=64 (31 = Mon–Fri), 0–127
  "streakReminders": true,
  "newSessions": true,
  "weeklyRecap": false,
  "billing": true,           // "Subscription & billing"
  "productNews": false
}
```

## Devices

### `PATCH /app/devices/:deviceId`

`deviceId` is the id returned by sign-in. Body: any of `{ "pushToken": "…" | null, "appVersion": "1.2.0", "osVersion": "19.2", "timezone": "Europe/Vilnius" }`. Send it whenever the push token changes. A push token belongs to one device only: sending a token another account registered moves it here. `pushToken: null` stops pushes to this device. `timezone` updates the user's timezone (streaks, reminders). Another user's device: 404.

## Billing (`/app/billing`)

In-app purchases through Apple and Google; setup, app requirements and testing are in [BILLING.md](BILLING.md). All endpoints need an app user.

### `GET /app/billing/config`

```json
{
  "currency": "EUR", "trialDays": 7,
  "appAccountToken": "7d9c3d0e-4a8e-4bde-9b3a-2f0f3a1c9b11",
  "plans": [
    { "plan": "monthly", "price": 11.99, "period": "month",
      "apple": { "productId": "romu_monthly" },
      "google": { "productId": "romu_monthly", "basePlanId": "monthly", "freeTrialOfferId": "free-trial-7d" } },
    { "plan": "yearly", "price": 59.99, "period": "year", "pricePerMonth": 5, "savePercent": 58, "apple": { … }, "google": { … } }
  ]
}
```

`appAccountToken` is created on the first call and never changes. Pass it with every purchase: StoreKit 2 `.appAccountToken(UUID)`, Play Billing `setObfuscatedAccountId`. Prices here are display prices; the stores charge their own.

### `POST /app/billing/verify`

`{ "store": "apple", "signedTransaction": "<Transaction.jwsRepresentation>" }` or `{ "store": "google", "purchaseToken": "…", "productId": "romu_monthly" }` → `{ "pending": false, "subscription": <summary> }`.

- The backend verifies the purchase with the store and stores the store's current state. Google purchases are acknowledged.
- **202** `{ "pending": true }`: a Google purchase still waiting for payment. Send it again when it completes.
- **400**: the signature doesn't verify, it's another app or an unknown product, or Google doesn't know the token.
- **409**: the purchase was made from another Romù account, or without our `appAccountToken`.
- **502 / 503**: the store couldn't be reached, or billing isn't configured.

### `POST /app/billing/restore`

`{ "store": "apple", "signedTransactions": ["…"] }` (at least one from `Transaction.currentEntitlements`, unless the account already has Apple purchases) or `{ "store": "google", "purchaseTokens": ["…"] }` → `{ "restored": 1, "skipped": [{ "id": "…", "reason": "other_account" | "not_linked" | "not_found" }], "subscription": <summary> }`. It re-reads every purchase the store knows for this customer and links the ones that are theirs.

### `GET /app/billing/subscription`

`{ "subscription": <summary> | null }`. Returns the live subscription, otherwise the most recent one (so the screen can say "Expired").

Subscription summary (also `subscription` in `GET /app/profile`, which only shows a live one):

```json
{
  "plan": "monthly", "status": "trial", "store": "apple", "isActive": true, "autoRenew": true,
  "startedAt": "2026-03-12T…", "currentPeriodEnd": "2026-03-19T…",
  "renewsAt": "2026-03-19T…",          // null when it won't renew
  "endsAt": null,                       // set when cancelled / expired ("Cancels 4 Jan")
  "trialEndsAt": "2026-03-19T…",
  "trial": { "day": 5, "days": 7, "endsAt": "2026-03-19T…" },   // only while status = trial ("Day 5 of 7")
  "price": { "amountCents": 1199, "currency": "EUR", "period": "month" },  // last charge, else list price
  "environment": "production",
  "manageUrl": "https://apps.apple.com/account/subscriptions"
}
```

`status`: `trial`, `active`, `cancelled` (auto-renew off, still premium until `currentPeriodEnd`), `grace_period`, `expired`, `refunded`. A trial with auto-renew off stays `trial` (`autoRenew: false`).

### Store webhooks (no user auth)

- `POST /api/v1/webhooks/apple`: App Store Server Notifications V2 `{ signedPayload }`.
- `POST /api/v1/webhooks/google`: Pub/Sub push with a Google OIDC bearer token.

Both store the notification and answer 200, then process it. Duplicates also get 200. 400 for an invalid signature or another app; 401 for a bad Pub/Sub token. See [BILLING.md](BILLING.md#webhook-urls).

## Help & legal

Public (no sign-in), so they work on the sign-up screens too. Language: `?lang=en|lt`, else `Accept-Language`, else English. If a translation doesn't exist yet the English version is returned; `language` in the response says which one you got.

### `GET /app/help`

```json
{
  "language": "en",
  "title": "Help & support",
  "subtitle": "Answers first — a human if you still need one",
  "faqs": [ { "id": "audio-stops-when-locked", "question": "…", "answer": "…" } ],
  "contact": { "email": "hello@romu.app", "responseTime": "replies within one working day" }
}
```

### `GET /app/legal/privacy` and `GET /app/legal/terms`

`{ "type": "privacy", "language": "en", "content": "…", "updatedAt": "…" }`. Content is edited in the Studio (`PUT /admin/legal/:type`). 404 until published. The English privacy policy from the design is published by `npm run seed`.

# Content Studio (`/admin`)

Admin endpoints for the Content Studio web dashboard. Admins are `Admin` documents, separate from app users: app tokens never pass admin routes and admin tokens never pass app routes (401).

## Admin auth (`/admin/auth`)

The **access token** (15 min) is returned in the body; send it as `Authorization: Bearer <token>`. It is signed with its own secret and carries `kind: "admin"`, `adminId`, `role` and `sid`.

The **refresh token** is never in a response body: it is an httpOnly cookie `romu_admin_rt` (`SameSite=Lax`, `Secure` in production, `Path=/api/v1/admin/auth`). The Studio must call these endpoints with credentials (`fetch(…, { credentials: 'include' })`) from an origin listed in `CORS_ORIGINS`.

### `POST /admin/auth/login`

`{ "email": "admin@romu.app", "password": "…", "keepSignedIn": true }` →

```json
{
  "accessToken": "…",
  "admin": { "id": "…", "name": "Amanda", "email": "admin@romu.app", "role": "owner", "lastLoginAt": "2026-11-26T08:02:00.000Z", "lastLoginCity": "Vilnius" }
}
```

- Sets the refresh cookie. `keepSignedIn: true` = 30-day session and a persistent cookie; otherwise a 12-hour session and a browser-session cookie. Both slide on each refresh.
- Records `lastLoginAt`, `lastLoginIp` and `lastLoginCity` (offline geo-IP; `null` for private IPs). `lastLoginCity` feeds "Last sign-in today at 08:02 from Vilnius".
- 401 `Invalid email or password` for an unknown email or wrong password (same message); 403 for a deactivated admin.

### `POST /admin/auth/refresh`

No body; reads the cookie. Returns `{ accessToken, admin }` and rotates the cookie. Call it on page load to restore a session. A refresh token that was already used (outside a 10 s grace window) revokes all of that admin's sessions. 401 (and the cookie is cleared) when the cookie is missing, invalid or expired.

### `POST /admin/auth/logout`

No body; revokes the session in the cookie and clears it. Always 200. Access tokens of that session stop working immediately.

### `POST /admin/auth/forgot-password`

`{ "email": "admin@romu.app" }` → always 200 with the same message, whether or not the email belongs to an active admin. If it does, emails a link `{STUDIO_URL}/reset-password?token=…` that works **once** within **30 minutes**; requesting a new link invalidates older ones. Per admin at most 3 links per 15 minutes and one per 60 s (extra requests silently send nothing), on top of the per-IP limit. 503 if `STUDIO_URL` isn't configured.

### `POST /admin/auth/reset-password`

`{ "token": "<from the link>", "password": "8+ characters" }` → 200, password changed and **every** session of that admin revoked (sign in again). 400 `This reset link is invalid or has expired…` for an unknown, used or expired token.

## Settings (`/admin/settings`)

All need an admin access token.

| Endpoint | Body | Notes |
|---|---|---|
| `GET /profile` | | The admin JSON (as in login) |
| `PATCH /profile` | `{ name?, email?, currentPassword? }` | Changing `email` requires `currentPassword` (400 if missing or wrong); an email used by another admin is 409 |
| `PATCH /password` | `{ currentPassword, newPassword }` | `newPassword` 8+ chars and different from the current one. Revokes the admin's other sessions; returns `{ accessToken }` and a new refresh cookie for this one |
| `GET /plans` | | Read-only paywall plans, below |

```json
{
  "currency": "EUR", "trialDays": 7, "editable": false,
  "plans": [
    { "plan": "monthly", "productId": "romu_monthly", "price": 11.99, "period": "month" },
    { "plan": "yearly", "productId": "romu_yearly", "price": 59.99, "period": "year", "pricePerMonth": 5, "savePercent": 58 }
  ]
}
```

Prices come from static config (`SUBSCRIPTION_PLAN_CONFIG`); the real prices are set in App Store Connect and Google Play Console. The monthly price is still open in SPEC §10.

## Users (`/admin/users`)

Moved from `/users/all` and `/users/update-status/:userId` (both now 404). The full Users page (plans, stats, filters, CSV) comes later.

- `GET /admin/users?searchTerm=&page=&limit=&sort=`: app users (`QueryBuilder`; search over name and email), with `meta`.
- `PATCH /admin/users/:id/status` `{ "status": "blocked" | "active" }` → `{ id, status, blockedAt }`. Blocking revokes all of the user's sessions at once (the app gets 401/403 on the next call); billing is unaffected. Writes an audit entry (`user_blocked` / `user_unblocked`) when the status actually changes. 404 for an unknown user.

## Legal documents (`/admin/legal/:type`)

`type` is `privacy` or `terms`. Moved from `PUT /settings` (now 404).

- `GET /admin/legal/:type?lang=en|lt` → `{ type, language, content, updatedAt }` for exactly that language (`content: null` if not written yet; no fallback, unlike the app).
- `PUT /admin/legal/:type` `{ "content": "…markdown…", "language": "lt" }` (`language` defaults to `en`) → same shape. Live immediately at `GET /app/legal/:type`.

## Meditation & Breathing (`/admin/practices`)

Drafts and published practices; soft-deleted ones are gone (404, not listed, not counted). Every write sets `updatedBy` and writes audit entries (below) in the same transaction.

### `GET /admin/practices?type=meditation|breathing&search=&categoryId=&status=all|published|draft&page=1`

8 per page, most recently updated first. `type` defaults to `meditation`. `search` matches title or narrator (meditations), title or subtitle (breathing), case-insensitive, literally. `categoryId` applies to meditations.

```json
{
  "meta": { "page": 1, "limit": 8, "total": 24, "totalPage": 3 },
  "data": {
    "counts": { "meditations": 24, "breathing": 3, "published": 21 },
    "practices": [
      { "id": "…", "type": "meditation", "title": "Letting go of the day", "narratorName": "Elena Rostova",
        "category": { "id": "…", "name": "For sleep", "slug": "for-sleep" }, "durationSeconds": 860,
        "status": "published", "isFeatured": true, "isRecommended": false, "placement": "featured",
        "playCount": 1284, "coverUrl": "…", "updatedAt": "…" },
      { "id": "…", "type": "breathing", "title": "Calm down — long exhale", "subtitle": "Settle the nervous system",
        "pattern": { "text": "4 · 2 · 6", "inhaleSec": 4, "holdInSec": 2, "exhaleSec": 6, "holdOutSec": 0, "cyclesPerMinute": 5, "phases": [] },
        "sessionLengthsMinutes": [1, 3, 5], "iconUrl": "…", "status": "published", "placement": null }
    ]
  }
}
```

`counts` are the header and tab numbers (all live practices, ignoring the filters); `meta.total` is the filtered total. `placement` is `featured`, `recommended` or `null`.

### `GET /admin/practices/:id`

Everything the edit screen needs, including **Created / Updated / Plays** (`createdAt`, `updatedAt`, `playCount`) and `publishedAt`:

```json
{
  "id": "…", "type": "meditation", "title": "…", "description": "…", "status": "draft",
  "isFeatured": false, "isRecommended": true, "placement": "recommended", "playCount": 1284,
  "publishedAt": null, "createdAt": "…", "updatedAt": "…",
  "meditation": {
    "categoryId": "…", "category": { "id": "…", "name": "For sleep", "slug": "for-sleep" },
    "narratorName": "Elena Rostova", "style": "guided", "coverUrl": "…",
    "audio": { "fileName": "letting-go-of-the-day.m4a", "sizeBytes": 13002342, "codec": "AAC", "bitrateKbps": 128, "durationSeconds": 860, "previewUrl": "…signed, 15 min…" }
  },
  "breathing": null
}
```

For breathing, `meditation` is null and `breathing` is `{ subtitle, pattern, sessionLengthsMinutes, iconUrl, icon }`, where `icon` is `{ url, fileName, sizeBytes, width, height, format: "svg" | "png" }` ("calm-down.svg · SVG · 4 KB · 48×48"; SVG size is the viewBox, `sizeBytes` is the stored, sanitized file) or `null`. `audio` is null until a file is uploaded. `previewUrl` is signed for 15 minutes regardless of any subscription.

### `POST /admin/practices` and `PATCH /admin/practices/:id`

Create (201) with a `type`; edit with any subset of the fields (`type` can't change). Both return `{ practice: <detail>, replacedFeatured: { id, title } | null }`.

| Field | Meditation | Breathing | Rules |
|---|---|---|---|
| `title` | required on create | required on create | 1–60 chars |
| `description` | ✓ | ✓ | ≤ 240 |
| `status` | ✓ | ✓ | `draft` / `published` |
| `isFeatured`, `isRecommended` | ✓ | ✓ | booleans |
| `categoryId` | required on create | — | an existing category |
| `narratorName` | ✓ | — | ≤ 100 |
| `style` | ✓ (`guided` default) | — | `guided` / `unguided` |
| `subtitle` | — | ✓ | ≤ 60 |
| `inhaleSec`, `exhaleSec` | — | required on create | integers 1–60 |
| `holdInSec`, `holdOutSec` | — | ✓ (default 0 = skip) | integers 0–60 |

- **Publishing:** a meditation needs uploaded audio **and** a cover (400 `Upload the audio…` / `Add a cover image…`); a breathing exercise needs nothing more. `publishedAt` is set on the first publish only. Unpublishing (`status: "draft"`) is always allowed.
- **Featured:** only one practice (of either type) is featured. Turning it on un-features the current one in the same transaction and returns it as `replacedFeatured` ("Turning this on replaced *A softer morning*"). **Recommended** is a plain toggle.
- Fields of the other type are 400.

### `DELETE /admin/practices/:id`

Soft delete: sets `deletedAt`, clears `isFeatured` and `isRecommended`. The practice disappears from the Studio and the app; favorites and history keep it.

### `POST /admin/practices/bulk`

`{ "action": "publish" | "unpublish" | "delete", "ids": ["…"] }` (1–100 ids) →

```json
{ "action": "publish", "updated": ["…"], "skipped": [{ "id": "…", "reason": "needs_audio" }] }
```

Runs in one transaction; rows that can't take the action are skipped, not failed. Reasons: `not_found`, `needs_audio`, `needs_cover` (publish), `already_published`, `already_draft`.

### Files

Multipart, one file per request; each returns the practice detail. The old file is deleted only after the new one is saved and referenced; a rejected upload leaves the current file in place.

| Endpoint | Field | Accepts | Errors |
|---|---|---|---|
| `PUT /admin/practices/:id/audio` (meditation) | `audio` | M4A / MP3 / AAC, checked by magic bytes and ffprobe, up to 200 MB (`AUDIO_MAX_UPLOAD_MB`). Duration, codec and bitrate are read from the file; the original file name is kept for display | 400 not audio / unreadable, 413 too large |
| `PUT /admin/practices/:id/cover` (meditation) | `cover` | JPG / PNG ≥ 1200×1500, ≤ 15 MB → stored as a 1200×1500 (4:5) JPEG under `public/covers` | 400, 413 |
| `PUT /admin/practices/:id/icon` (breathing) | `icon` | SVG (sanitized; square `viewBox`) or square PNG ≥ 96 px, ≤ 1 MB → `public/breathing-icons` | 400, 413 |

## Categories (`/admin/categories`)

Category JSON:

```json
{
  "id": "…", "name": "For sleep", "description": "For evenings, winding down and easier rest",
  "slug": "for-sleep", "iconUrl": "…", "color": "#E3EEEA", "sortOrder": 2,
  "icon": { "url": "…", "fileName": "moon-icon.svg", "sizeBytes": 2048, "width": 96, "height": 96, "format": "svg" },
  "sessions": { "published": 7, "draft": 0, "total": 7 }, "updatedAt": "…"
}
```

`sessions` counts live practices (not soft-deleted) for "8 sessions" and "5 published · 1 draft".

| Endpoint | Body | Notes |
|---|---|---|
| `GET /admin/categories` | | Library order (`sortOrder`, then name) |
| `GET /admin/categories/:id` | | |
| `POST /admin/categories` | `{ name, description?, color?, sortOrder? }` | 201. `name` 1–20, `description` ≤ 60, `color` `#RRGGBB`. The slug comes from the name (`For sleep` → `for-sleep`, accents dropped) and gets `-2`, `-3`… if taken. Without `sortOrder` it goes last |
| `PATCH /admin/categories/:id` | any of the above | Renaming regenerates the slug (links to the old slug stop working) |
| `PUT /admin/categories/:id/icon` | multipart `icon` | SVG (sanitized, square) or square PNG ≥ 96 px, ≤ 1 MB → `public/categories`; the old icon is deleted |
| `DELETE /admin/categories/:id/icon` | | "Remove": clears the icon and deletes the file |
| `DELETE /admin/categories/:id` | | **409** while any practice uses it, including soft-deleted ones ("Move them to another category first") |
| `POST /admin/categories/:id/move-and-delete` | `{ "targetCategoryId": "…" }` | In one transaction: every practice of this category (soft-deleted ones too) moves to the target, then the category is deleted. Returns `{ movedCount, target: <category> }`. 400 if the target is this category or doesn't exist. Audit: `moved_category` per practice and `deleted` for the category |

A category appears in the app Library only once it has a published practice.

## Audit log

Every Studio write adds `audit_logs` entries (`adminId`, `entityType`, `entityId`, `action`, `changes` as `{ field: { from, to } }`), one per kind of change:

| Action | When |
|---|---|
| `created` | created (`changes.after` = initial fields) |
| `published` / `unpublished` | status changed (single or bulk) |
| `featured` / `unfeatured` | Featured on/off (the replaced practice gets `unfeatured` with `replacedBy`) |
| `recommended` / `unrecommended` | Recommended on/off |
| `description_edited` | description changed |
| `moved_category` | meditation category changed (also "Move sessions & delete") |
| `edited` | title, narrator, style, subtitle or pattern changed (categories: name, description, colour, order) |
| `audio_uploaded`, `cover_replaced`, `icon_replaced` | file uploads |
| `deleted` | soft delete (single or bulk), category deleted |
| `user_blocked` / `user_unblocked` | `/admin/users/:id/status` |

# Rate limits

Store webhooks (`/api/v1/webhooks/*`) are not rate-limited (signature-authenticated, shared store IPs).

Per 15 minutes: signed-in requests 600 per user (or per admin), anonymous requests 100 per IP; admin login shares the login limit, admin forgot-password shares the forgot-password limit and admin reset-password the OTP-verify limit; admin refresh 60 per IP; login and social sign-in 10, signup and email-change requests 10, OTP verify (incl. email-change verify) 10, OTP resend 3, forgot password 5 and contact form 5 per IP. Over the limit: 429.
