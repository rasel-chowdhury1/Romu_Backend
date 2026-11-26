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
  "stats": { "currentStreak": 8 },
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

## Rate limits

Per 15 minutes: signed-in requests 600 per user, anonymous requests 100 per IP; login and social sign-in 10, signup 10, OTP verify 10, OTP resend 3, forgot password 5 and contact form 5 per IP. Over the limit: 429.
