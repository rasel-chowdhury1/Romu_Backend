# Romù API

Base URL: `{BACKEND_URL}/api/v1`. Every response uses one envelope:

```json
{ "success": true, "statusCode": 200, "message": "…", "meta": { … }, "data": { … } }
```

Errors: `{ "success": false, "message": "…", "errorSources": [{ "path": "…", "message": "…" }] }`. Validation errors are 400.

Auth: send `Authorization: Bearer <accessToken>`. Access tokens last 15 minutes; get a new pair from `POST /auth/refresh`. Sign-in endpoints are summarised in the [README](../README.md#app-auth-in-short).

## App content (`/app`)

All `/app` endpoints need a signed-in user (admins may call them to preview). They only ever return practices that are **published and not deleted**; anything else behaves as if it doesn't exist (404 or absent from lists).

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
  "audio": { "url": "…", "durationSeconds": 860, "codec": "AAC", "bitrateKbps": 128, "sizeBytes": 13002342 },
  "sessionLengthsMinutes": null,     // breathing: [1, 3, 5]
  "publishedAt": "2026-09-12T00:00:00.000Z"
}
```

Drafts, deleted and unknown ids are 404; a malformed id is 400. **Premium-gated** (below).

### `GET /app/practices/:id/up-next`

For the completion screen: `{ "reason": "category" | "recommended" | null, "practice": card | null }`.
For a meditation, the next practice in its category's list (newest first, wrapping round to the start); otherwise, or for breathing, the newest recommended practice other than this one.

### Premium gating

`GET /app/practices/:id` (the only response with audio) goes through `requirePremium`. It is **off** unless `ENFORCE_PREMIUM=true`, because which content is free is still open (SPEC §10). When on, users without a live subscription (status trial/active/cancelled/grace_period and `currentPeriodEnd` in the future) get 403; admins always pass.

## Sessions (`/app/sessions`)

A session is one play of a practice. The app generates `clientSessionId` (a UUID) so retries and offline sync are safe: every call below is idempotent. App users only (not admins).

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

## Profile

### `GET /app/profile`

```json
{
  "name": "Natasha Kazlauskaitė",
  "email": "natasha@example.com",
  "avatarUrl": null,
  "memberSince": "2026-03-12T…",
  "stats": { "currentStreak": 8, "bestStreak": 12, "totalSessions": 36, "totalMinutes": 428 },
  "subscription": null  // until billing: { plan, store, status, autoRenew, trialEndsAt, currentPeriodEnd, startedAt }
}
```

## Rate limits

Per 15 minutes: signed-in requests 600 per user, anonymous requests 100 per IP; login and social sign-in 10, signup 10, OTP verify 10, OTP resend 3, forgot password 5 and contact form 5 per IP. Over the limit: 429.
