# Romù Backend — Mongoose Schema

How each table in [SPEC.md](SPEC.md) maps to MongoDB/Mongoose. SPEC.md stays the source of truth for meaning and business rules. This file decides the physical shape. Field names follow SPEC, converted to camelCase (`avatar_url` → `avatarUrl`).

## Conventions

| SPEC type | Mongoose |
| --- | --- |
| `uuid` PK | `_id: ObjectId` (default) |
| FK | `ObjectId` with `ref: '<Model>'`. Mongo doesn't enforce it, so the service layer does (see "On delete") |
| `created_at` / `updated_at` | `timestamps: true`. Append-only collections use `timestamps: { createdAt: true, updatedAt: false }` |
| `timestamptz` | `Date` |
| `date` (`local_date`, `last_practice_date`) | `String` `'YYYY-MM-DD'`: a calendar day in the user's timezone, with no time to shift. Sorts correctly as a string |
| `time` (`reminder_time`) | `String` `'HH:mm'` |
| `varchar(n)` | `String`, `trim`, `maxlength: n` |
| `char(2)` / `char(3)` | `String`, `uppercase`, `minlength = maxlength = 2/3` (country, currency) |
| `smallint` / `int` | `Number` with `min` (and `max` where SPEC gives one) |
| `enum(...)` | `String` with `enum`. Values defined once in `<module>.constants.ts` |
| `jsonb` | `Schema.Types.Mixed` |
| `inet` | `String` |
| money | integer cents (`Number`, integer validator) + `currency` |

- **Collection names:** each model sets `collection` explicitly to the SPEC table name (`practice_sessions`, not Mongoose's default `practicesessions`).
- **Transactions:** SPEC asks for several multi-document writes to be atomic (marked ⚛ below). MongoDB only runs transactions on a replica set, so local dev uses the single-node replica set from `docker-compose.yml` (see README). Atlas already is one. Don't add non-transactional fallbacks.
- **Scheduled jobs:** cleanups a TTL index can't express run as scheduled jobs started from `src/server.ts` (`node-cron`). Each tick is claimed in `job_locks` first, so with several instances it runs once.
- **Media fields** (`avatarUrl`, `imageUrl`, `iconUrl`, `meditation.audioUrl`) keep their SPEC names but store **storage object keys** (`public/avatars/<uuid>.jpg`, `private/audio/<uuid>.m4a`), never URLs; serializers build public or signed URLs (see README "Media storage"). Values written before the storage layer (paths like `/uploads/...`) are passed through unchanged.
- **Subscription plans** are static config in code (`src/app/config/plans.ts`), not a collection.

## Table → collection decisions

| SPEC table | Decision | Where |
| --- | --- | --- |
| users | Collection | `users` (model `User`) |
| social_accounts | **Embedded array** in User | `users.socialAccounts[]` |
| verification_codes | Collection (replaces the current `Otp` model) | `verification_codes` |
| user_devices | Collection | `user_devices` |
| auth_sessions | Collection | `auth_sessions` |
| notification_preferences | **Embedded** in User | `users.notificationPreferences` |
| user_stats | **Embedded** in User | `users.stats` |
| categories | Collection | `categories` |
| practices | Collection | `practices` |
| meditation_details | **Embedded** in Practice | `practices.meditation` |
| breathing_details | **Embedded** in Practice | `practices.breathing` |
| favorites | Collection | `favorites` |
| practice_sessions | Collection | `practice_sessions` |
| subscriptions | Collection | `subscriptions` |
| payments | Collection | `payments` |
| store_notifications | Collection | `store_notifications` |
| admins | Collection (model `Admin`) | `admins` |
| admin_sessions | Collection | `admin_sessions` |
| admin_password_resets | Collection | `admin_password_resets` |
| audit_logs | Collection | `audit_logs` |
| help_articles *(optional)* | **Not built.** Static JSON until an admin page exists | — |
| legal_documents *(optional)* | **Not built.** The existing `setting` module already serves privacy/terms | existing `settings` |
| user_notifications *(optional)* | **Not built.** Blocked on SPEC §10 "Bell icon" | — |

**Why social_accounts is embedded:** a user has at most two (Apple, Google), they are read at the same moment as the user (sign-in), and the cascade on account deletion comes for free. Uniqueness across users is kept with a partial unique multikey index (see User).

---

## 1. Users, auth and devices

### User — `users`

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| name | String, max 100 | | `''` | |
| email | String, lowercase, trim | ✓ | | unique |
| password | String, `select: false` | | | bcrypt hash (SPEC `password_hash`). Unset for Apple/Google-only accounts |
| emailVerifiedAt | Date | | `null` | set after OTP verify |
| avatarUrl | String | | `''` | |
| language | enum `en, lt` | | `en` | |
| timezone | String, max 64 | | `'UTC'` | IANA name, e.g. `Europe/Vilnius` |
| country | String, 2, uppercase | | | |
| onboardingGoal | enum `anxiety, panic, racing_thoughts, anger_tension, sleep, breathwork, browse` | | | |
| status | enum `active, blocked` | | `active` | |
| blockedAt | Date | | `null` | |
| lastActiveAt | Date | | | |
| appAccountToken | String (UUID), lowercase | | | sent to the stores with every purchase (Apple `appAccountToken`, Google `obfuscatedExternalAccountId`); created by `GET /app/billing/config`. Unique (partial) |
| socialAccounts | `[SocialAccount]` | | `[]` | see below |
| notificationPreferences | NotificationPreferences | | defaults below | created at signup |
| stats | UserStats | | defaults below | |
| createdAt / updatedAt | timestamps | | | |

**SocialAccount** (`_id: false`): `provider` enum `apple, google` ✓, `providerUserId` String ✓ (the provider `sub`), `providerEmail` String.

**NotificationPreferences** (`_id: false`). Defaults agreed for signup:

| Field | Type | Default |
| --- | --- | --- |
| dailyReminder | Boolean | `true` |
| reminderTime | String `'HH:mm'` | `'21:00'` |
| reminderDays | Number 0–127, bitmask Mon=1 … Sun=64 | `31` (Mon–Fri) |
| streakReminders | Boolean | `true` |
| newSessions | Boolean | `true` |
| weeklyRecap | Boolean | `false` |
| billing | Boolean | `true` |
| productNews | Boolean | `false` |

**UserStats** (`_id: false`): `currentStreak` Number ≥0 default 0, `bestStreak` Number ≥0 default 0, `lastPracticeDate` String `'YYYY-MM-DD'` default `null`, `totalSessions` Number ≥0 default 0, `totalSeconds` Number ≥0 default 0.

**Indexes**
- `{ email: 1 }` unique
- `{ 'socialAccounts.provider': 1, 'socialAccounts.providerUserId': 1 }` unique, `partialFilterExpression: { 'socialAccounts.providerUserId': { $exists: true } }`. Mongo can't stop the same pair appearing twice inside *one* document, so the service checks that before `$push`.
- `{ createdAt: -1 }` for "Users last 30 days" and the Joined filter (SPEC §8)

**On delete: hard delete** (SPEC: GDPR; the admin modal or the user's own Delete sheet). ⚛ `userService.deleteAccount` does all of this in one transaction:

| Related | Action |
| --- | --- |
| favorites, practice_sessions, verification_codes, user_devices, auth_sessions | `deleteMany({ userId })` |
| subscriptions, payments | `updateMany({ userId }, { userId: null })`. Payments keep `customerEmail` (when it was recorded) for tax |
| socialAccounts, notificationPreferences, stats | removed with the document |
| avatar file | deleted from `public/uploads` after commit |
| audit_logs (entityType `user`) | kept, with an `user_deleted` entry written by the admin flow |

**Block** (`status = blocked`, set `blockedAt`): ⚛ revoke all `auth_sessions` (set `revokedAt`). Billing is untouched.

**Unverified users** (`emailVerifiedAt: null`, email/password signup only; Apple/Google sign-in sets `emailVerifiedAt` immediately):
- **Signup again with the same email:** if the existing user is still unverified, update `name` and `password`, send a new `email_verify` code, and return as for a new signup. No duplicate error. A verified user still gets the duplicate error.
- **Login** is refused until `emailVerifiedAt` is set (403, with a message telling the app to verify).
- **Cleanup:** a scheduled job deletes unverified users created more than 48 h ago (`{ emailVerifiedAt: null, createdAt: { $lt: now - 48h } }`), running the same cascade as `deleteAccount`. A TTL index can't do this because it can't filter on `emailVerifiedAt: null` alone. Supporting index: `{ emailVerifiedAt: 1, createdAt: 1 }`.

### VerificationCode — `verification_codes`

Replaces the current `Otp` model (plaintext code, keyed by email).

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| userId | ObjectId → User | ✓ | | |
| purpose | enum `email_verify, password_reset, email_change` | ✓ | | |
| targetEmail | String, lowercase, trim | when `purpose = email_change` | | the new address; the code is sent here |
| codeHash | String | ✓ | | bcrypt/SHA-256 of the 6-digit code. Never the plain code |
| attempts | Number 0–5 | | 0 | lock at 5 |
| expiresAt | Date | ✓ | | e.g. now + 10 min |
| consumedAt | Date | | `null` | |
| sentAt | Date | ✓ | now | resend cooldown (20 s on the screen) |
| createdAt | timestamp | | | append-only |

**Indexes:** `{ userId: 1, purpose: 1, sentAt: -1 }` (latest code per purpose); TTL `{ expiresAt: 1 }, expireAfterSeconds: 86400` to clean up old codes (a Mongo-specific addition: SPEC doesn't say how old codes are removed).
**On delete:** removed with the user.
**Email change:** the request is refused if `targetEmail` already belongs to another user, and checked again on verify. On a valid code, set `users.email = targetEmail` and keep `emailVerifiedAt` (the new address was just proven). A `pre('validate')` hook requires `targetEmail` for `email_change` and rejects it for other purposes.
**Consequence for signup:** SPEC ties codes to `userId`, so signup creates the User first (unverified, `emailVerifiedAt: null`) and then verifies. This also removes the plaintext password from the signup token (a known issue in CLAUDE.md).

### UserDevice — `user_devices`

| Field | Type | Req | Default |
| --- | --- | --- | --- |
| userId | ObjectId → User | ✓ | |
| platform | enum `ios, android` | ✓ | |
| model | String | | |
| osVersion | String | | |
| appVersion | String | | |
| pushToken | String | | `null` |
| lastSeenAt | Date | | now |
| createdAt / updatedAt | timestamps | | |

**Indexes:** `{ userId: 1 }`; `{ pushToken: 1 }` unique, `partialFilterExpression: { pushToken: { $type: 'string' } }` (nullable unique).
**On delete:** ⚛ `auth_sessions.updateMany({ deviceId }, { deviceId: null })` (SPEC SET NULL). Removed with the user.

### AuthSession — `auth_sessions`

| Field | Type | Req | Default |
| --- | --- | --- | --- |
| userId | ObjectId → User | ✓ | |
| deviceId | ObjectId → UserDevice | | `null` |
| refreshTokenHash | String | ✓ | |
| previousRefreshTokenHashes | [String] | | `[]` |
| rememberMe | Boolean | | `false` |
| expiresAt | Date | ✓ | |
| revokedAt | Date | | `null` |
| lastUsedAt | Date | | now |
| createdAt / updatedAt | timestamps | | |

**Indexes:** `{ refreshTokenHash: 1 }` unique; `{ previousRefreshTokenHashes: 1 }`; `{ userId: 1, revokedAt: 1 }` ("revoke all except current", "revoke all"); TTL `{ expiresAt: 1 }, expireAfterSeconds: 0` (Mongo removes the session once it expires; revoked sessions stay until then).
**Tokens:** the refresh token is an opaque random string; only its SHA-256 hash is stored. Access tokens (JWT, 15 min) carry the session id as `sid`, and `auth()` rejects them once the session is revoked or expired. Expiry is 30 days, 90 with `rememberMe`, extended on every refresh.
**Rotation:** each refresh replaces `refreshTokenHash` on the same row (the session id never changes) and pushes the old hash onto `previousRefreshTokenHashes` (last 10 kept). Presenting a rotated-out token revokes every session of the user (theft), except within 10 s of the rotation (the app's own parallel refresh), which only gets a 401. The token of a logged-out session also only gets a 401.
**Rules:** change password → revoke every row for the user except the current one; password reset (OTP) and block → revoke all; logout → revoke this row and clear its device's `pushToken`.
**Devices:** SPEC has no install id, so login returns the `user_devices` id and the app sends it back as `device.deviceId`; a known `pushToken` also matches. A push token moving to another account is cleared from the old device.
**On delete:** removed with the user.

---

## 2. Content

### Category — `categories`

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| name | String, max 20 | ✓ | | |
| description | String, max 60 | | `''` | |
| slug | String, lowercase | ✓ | | auto from name (`for-sleep`). Unique |
| iconUrl | String | | `''` | |
| iconFileName / iconSizeBytes / iconWidth / iconHeight | String / Number | | `null` | uploaded file name, stored size, pixel size (SVG: viewBox) |
| color | String `^#[0-9A-Fa-f]{6}$` | | | tile background |
| sortOrder | Number | | 0 | Library grid order |
| createdAt / updatedAt | timestamps | | | |

**Indexes:** `{ slug: 1 }` unique; `{ sortOrder: 1 }`.
**Slug:** regenerated from the name on create and rename (NFKD, accents dropped, `-2`, `-3`… when taken).
**On delete: RESTRICT.** Refuse (409) while any practice, including soft-deleted ones, has `meditation.categoryId` = this id. "Move sessions & delete": ⚛ `practices.updateMany` to the target category, then delete, then write `audit_logs` (`moved_category` per moved practice, `deleted` for the category).
**Library rule:** a category is shown only once it has a published practice. That's a query filter, not a stored field.

### Practice — `practices`

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| type | enum `meditation, breathing` | ✓ | | immutable after create |
| title | String, max 60 | ✓ | | |
| description | String, max 240 | | `''` | |
| imageUrl | String | | `''` | meditation cover or breathing icon |
| status | enum `draft, published` | | `draft` | |
| isFeatured | Boolean | | `false` | Home "Today's pick", max one `true` |
| isRecommended | Boolean | | `false` | |
| playCount | Number ≥0 | | 0 | `$inc` when a session starts |
| publishedAt | Date | | `null` | first publish only |
| createdBy | ObjectId → Admin | | `null` | |
| updatedBy | ObjectId → Admin | | `null` | |
| deletedAt | Date | | `null` | soft delete |
| meditation | MeditationDetails | when `type = meditation` | | |
| breathing | BreathingDetails | when `type = breathing` | | |
| createdAt / updatedAt | timestamps | | | |

**MeditationDetails** (`_id: false`): `categoryId` ObjectId → Category ✓, `narratorName` String max 100, `style` enum `guided, unguided` ✓, `audioUrl` String, `audioFileName` String, `audioSizeBytes` Number ≥0, `audioCodec` String, `audioBitrateKbps` Number ≥0, `durationSeconds` Number ≥0 (read from the file on upload).

**BreathingDetails** (`_id: false`): `subtitle` String max 60, `inhaleSec` Number ≥1 ✓, `holdInSec` Number ≥0 default 0, `exhaleSec` Number ≥1 ✓, `holdOutSec` Number ≥0 default 0 (0 = skip phase); `iconFileName`, `iconSizeBytes`, `iconWidth`, `iconHeight` describe the icon in `imageUrl` (default `null`). Pattern text and cycles per minute are computed, not stored.

**Validation:** a `pre('validate')` hook requires exactly the subdocument matching `type` and rejects the other one.

**Indexes** (SPEC §8)
- `{ isFeatured: 1 }` unique, `partialFilterExpression: { isFeatured: true }`. Only one featured practice across both types (SPEC §10 assumption). Turning it on: ⚛ unset the old one, then set the new one.
- `{ type: 1, status: 1, isRecommended: 1 }`: Home and Breathwork lists
- `{ playCount: -1 }`, `partialFilterExpression: { status: 'published' }`: Popular Practices
- `{ 'meditation.categoryId': 1, publishedAt: -1 }`: covers SPEC's `meditation_details(category_id)` and "newest first" inside a category

**App query rule:** every app-facing query filters `{ status: 'published', deletedAt: null }`. Duration filters use `meditation.durationSeconds` (`< 600` / `>= 600`).
**Publish rule:** a meditation can be published only with `meditation.audioUrl` and `imageUrl` (cover) set; breathing needs nothing beyond its required pattern. `publishedAt` is set on the first publish only. Unpublishing is always allowed.
**On delete: soft delete only** (`deletedAt = now`, and unset `isFeatured` / `isRecommended`), so favorites and history keep working. A hard delete is never exposed (SPEC RESTRICT from practice_sessions). Every admin write appends an `audit_logs` entry.

---

## 3. User activity

### Favorite — `favorites`

| Field | Type | Req |
| --- | --- | --- |
| userId | ObjectId → User | ✓ |
| practiceId | ObjectId → Practice | ✓ |
| createdAt | timestamp (no updatedAt) | |

**Indexes:** `{ userId: 1, practiceId: 1 }` unique (SPEC composite PK); `{ userId: 1, createdAt: -1 }` for the Favorites tab order.
**On delete:** removed with the user. Practices are only soft-deleted, so favorites stay. The Favorites list hides practices that are soft-deleted or unpublished (assumption: SPEC is silent).

### PracticeSession — `practice_sessions`

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| userId | ObjectId → User | ✓ | | |
| practiceId | ObjectId → Practice | ✓ | | |
| clientSessionId | String (UUID from the app) | ✓ | | unique: makes retries and offline sync idempotent |
| status | enum `started, completed, abandoned` | | `started` | |
| startedAt | Date | ✓ | | |
| completedAt | Date | | `null` | |
| listenedSeconds | Number ≥0 | | 0 | meditation progress |
| localDate | String `'YYYY-MM-DD'` | when `status = completed` | `null` | `completedAt` as a day in the user's timezone; streaks count completed sessions |
| selectedMinutes | enum `1, 3, 5` (Number) | | | breathing only |
| cyclesCompleted | Number ≥0 | | | breathing only |
| pauseCount | Number ≥0 | | | breathing only |
| patternSnapshot | `{ inhaleSec, holdInSec, exhaleSec, holdOutSec }` (Numbers, `_id: false`) | breathing only | | copied from `practice.breathing` when the session starts, so "Pattern you breathed" survives later pattern edits |
| createdAt / updatedAt | timestamps | | | |

**Validation:** a `pre('validate')` hook requires `localDate` and `completedAt` when `status = completed`. `patternSnapshot` is required for breathing sessions, but the session document doesn't store the practice type, so the session-start service enforces it (and sets it from the practice).
**Indexes:** `{ clientSessionId: 1 }` unique; `{ userId: 1, localDate: 1 }` for streaks and the week row (SPEC §8). Streak and week-row queries filter `status: 'completed'`.
**Completion:** ⚛ set `status: completed`, `completedAt`, `localDate` (from `completedAt` in `users.timezone`) and update `users.stats` in the same transaction (SPEC §3): `currentStreak`/`lastPracticeDate` are recomputed from all distinct completed `localDate`s (late offline syncs land correctly), `bestStreak` = max(previous, current, longest run), `totalSessions`/`totalSeconds` incremented. Reads return `currentStreak` 0 if `lastPracticeDate` is before yesterday in the user's timezone. Sessions still `started` after 24 h are marked `abandoned` by an hourly job; they can still be completed.
**On delete:** removed with the user. Practices can't be hard-deleted (RESTRICT).

---

## 4. Subscriptions and revenue

### Subscription — `subscriptions`

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| userId | ObjectId → User | | `null` | SET NULL on account delete |
| plan | enum `monthly, yearly` | ✓ | | |
| store | enum `apple, google` | ✓ | | |
| originalTransactionId | String | ✓ | | Apple original txn id / Google purchase token. Unique |
| status | enum `trial, active, cancelled, grace_period, expired, refunded` | ✓ | | |
| autoRenew | Boolean | | `true` | |
| trialEndsAt | Date | | `null` | |
| currentPeriodEnd | Date | ✓ | | |
| startedAt | Date | ✓ | | |
| cancelledAt | Date | | `null` | |
| environment | enum `sandbox, production` | ✓ | | keep sandbox out of earnings |
| productId | String | | `null` | store product (`romu_monthly` / `romu_yearly`) |
| appAccountToken | String, lowercase | | `null` | the purchase's Apple `appAccountToken` / Google `obfuscatedExternalAccountId` |
| lastSyncedAt | Date | | `null` | last re-read from the store |
| createdAt / updatedAt | timestamps | | | |

**Indexes:** `{ originalTransactionId: 1 }` unique; `{ userId: 1, status: 1 }` (SPEC §8).
**Premium** = a subscription with status in `trial, active, cancelled, grace_period` and `currentPeriodEnd > now` (sandbox included; sandbox is only kept out of earnings).
**Status mapping** from the store's current state: see docs/BILLING.md. A trial with auto-renew off stays `trial`; Apple billing retry / Google on hold and paused map to `expired`.
**Linking:** `userId` comes from the purchase's `appAccountToken` = `users.appAccountToken`. A purchase whose token belongs to another live user is never linked to the requester.
**Writes:** only the receipt-validation endpoint and the store-notification processor. There are no admin write endpoints (SPEC §8).
**On delete:** never deleted. Payments reference it (RESTRICT).

### Payment — `payments`

| Field | Type | Req | Notes |
| --- | --- | --- | --- |
| subscriptionId | ObjectId → Subscription | ✓ | |
| userId | ObjectId → User | | SET NULL on account delete |
| customerEmail | String, lowercase | | copied from the user at payment time when known; store webhooks don't include an email, and the user may already be deleted |
| store | enum `apple, google` | ✓ | |
| storeTransactionId | String | ✓ | unique: dedupes repeated notifications |
| type | enum `new, renewal, refund` | ✓ | |
| plan | enum `monthly, yearly` | ✓ | |
| grossCents | Number (integer) | ✓ | negative for refunds |
| storeFeeCents | Number (integer) | ✓ | |
| netCents | Number (integer) | ✓ | |
| currency | String, 3, uppercase | ✓ | |
| country | String, 2, uppercase | | |
| occurredAt | Date | ✓ | |
| environment | enum `sandbox, production` | ✓ | copied from the subscription; earnings use `production` only |
| createdAt | timestamp (no updatedAt) | | append-only |

**Indexes:** `{ storeTransactionId: 1 }` unique; `{ occurredAt: 1 }`; `{ environment: 1, occurredAt: 1 }` (Studio payments list / CSV and earnings: production rows by date); `{ store: 1, type: 1 }` (SPEC §8); `{ userId: 1, occurredAt: 1 }` (Studio user detail "First charge", the account-delete detach).
**On delete:** never deleted (tax records).

### StoreNotification — `store_notifications`

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| store | enum `apple, google` | ✓ | | |
| notificationId | String | ✓ | | Apple `notificationUUID` / Google `messageId`. Unique |
| notificationType | String | ✓ | | `DID_RENEW`, `REFUND`, … |
| payload | Mixed | ✓ | | decoded body |
| processedAt | Date | | `null` | `null` = not processed yet |
| error | String | | `null` | |
| attempts | Number | | 0 | processing attempts; the retry job stops at 10 |
| lastAttemptAt | Date | | `null` | |
| createdAt | timestamp (no updatedAt) | | | |

**Indexes:** `{ notificationId: 1 }` unique (idempotency); `{ processedAt: 1, createdAt: 1 }` (retry job).
**Processing:** insert first (a duplicate means it was already received). Then re-read the subscription from the store and ⚛ update `subscriptions` + insert `payments`; set `processedAt`. Failures keep `error`; a job retries every 10 min (max 10 attempts). Google voided purchases found by the daily job are stored as `voided:<orderId>`.
**On delete:** never deleted. No references.

---

## 5. Admin (Content Studio)

### Admin — `admins`

| Field | Type | Req | Default | Notes |
| --- | --- | --- | --- | --- |
| name | String, max 100 | ✓ | | |
| email | String, lowercase, trim | ✓ | | unique |
| password | String, `select: false` | ✓ | | bcrypt hash; min 8 chars validated in Zod |
| role | enum `owner, editor` | | `editor` | the seeded default admin is `owner` |
| isActive | Boolean | | `true` | |
| lastLoginAt | Date | | `null` | |
| lastLoginIp | String | | `null` | |
| lastLoginCity | String | | `null` | from IP geolocation |
| createdAt / updatedAt | timestamps | | | |

**Indexes:** `{ email: 1 }` unique.
**Auth:** separate from app users: admin tokens carry `kind: 'admin'` and are signed with `JWT_ADMIN_ACCESS_SECRET`; `adminAuth(...roles)` checks the session, loads `Admin` and checks `isActive` and the role.
**On delete:** ⚛ `admin_sessions` and `admin_password_resets` `deleteMany`; `practices.createdBy/updatedBy` and `audit_logs.adminId` `updateMany(..., null)` (SPEC SET NULL). Prefer `isActive: false` over deleting.

### AdminSession — `admin_sessions`

| Field | Type | Req | Default |
| --- | --- | --- | --- |
| adminId | ObjectId → Admin | ✓ | |
| refreshTokenHash | String | ✓ | |
| previousRefreshTokenHashes | [String] | | `[]` |
| keepSignedIn | Boolean | | `false` |
| ip | String | | |
| userAgent | String | | |
| expiresAt | Date | ✓ | |
| revokedAt | Date | | `null` |
| lastUsedAt | Date | | now |
| createdAt / updatedAt | timestamps | | |

**Indexes:** `{ refreshTokenHash: 1 }` unique; `{ previousRefreshTokenHashes: 1 }`; `{ adminId: 1, revokedAt: 1 }`; TTL `{ expiresAt: 1 }, expireAfterSeconds: 0`.
**Rules:** same rotation and reuse detection as `auth_sessions`. Lifetime 12 h, or 30 days with `keepSignedIn`, sliding on refresh. The refresh token travels only in an httpOnly cookie.
**On delete:** removed with the admin.

### AdminPasswordReset — `admin_password_resets`

| Field | Type | Req | Default |
| --- | --- | --- | --- |
| adminId | ObjectId → Admin | ✓ | |
| tokenHash | String | ✓ | |
| expiresAt | Date | ✓ | now + 30 min |
| usedAt | Date | | `null` |
| createdAt | timestamp (no updatedAt) | | |

**Indexes:** `{ tokenHash: 1 }` unique; TTL `{ expiresAt: 1 }, expireAfterSeconds: 86400`.
**Indexes (added):** `{ adminId: 1, createdAt: -1 }` (per-admin throttle).
**Rules:** the token is 32 random bytes, emailed as a Studio link and stored as its SHA-256 hash. A reset claims the row atomically (`usedAt: null`, not expired) in the same transaction as the password change and the revocation of every admin session. A new request marks older unused rows used. At most 3 rows per admin per 15 minutes, 60 s apart.
**On delete:** removed with the admin.

### AuditLog — `audit_logs`

| Field | Type | Req | Notes |
| --- | --- | --- | --- |
| adminId | ObjectId → Admin | | SET NULL on admin delete |
| entityType | enum `practice, category, user, export, legal` | ✓ | `export` = a Studio CSV export (M6, D4): `entityId` is a new id per export. `legal` = a Terms / Privacy document (B9): `entityId` is the `settings` document; `changes` holds type, language and lengths, never the text |
| entityId | ObjectId | ✓ | **no `ref`**: logs outlive the entity |
| action | String | ✓ | values from an `AUDIT_ACTION` constant: `created, published, unpublished, audio_uploaded, cover_replaced, description_edited, moved_category, featured, deleted, user_blocked, user_deleted`, plus `edited` (other fields), `unfeatured`, `recommended`, `unrecommended`, `icon_replaced`, `user_unblocked`, `users_exported`, `payments_exported` |
| entityName | String | | **Name snapshot (decision D4, with M2):** the practice title, category name or user display name once the change is applied (null for a user without a name; **never an email**), so the log still reads after a hard delete. Every new entry sets it. Not in `changes`, where a rename's `name`/`title` before/after would collide. Older entries have none: readers fall back to the step-1 user `changes.name` string, `changes.before/after.name`, `changes.after.title`. |
| changes | Mixed | | before/after of changed fields. `moved_category` also carries `toCategoryName`; a category `deleted` from move-and-delete carries `movedSessionsTo` and `movedCount`. `users_exported` / `payments_exported` carry `{ filters, rowCount, completed }` (never the data or an email; a search is `filters.search: true`, never the term, since 2026-12-06); they are written before the export streams and updated with `rowCount`/`completed` when it ends, the only entries changed after they are written. |
| createdAt | timestamp (no updatedAt) | | |

**Indexes:** `{ entityType: 1, createdAt: -1 }` for Overview "Recently updated" (SPEC §8); `{ entityId: 1, createdAt: -1 }` for the newest entry per entity (`GET /admin/audit-logs?latest=true`).
**On delete:** never deleted.

---

## 6. Infrastructure

### JobLock — `job_locks`

Not in SPEC: makes scheduled jobs safe with more than one API instance.

| Field | Type | Req | Notes |
| --- | --- | --- | --- |
| _id | String | ✓ | `<job>:<scheduled minute ISO>`, e.g. `abandoned-sessions:2026-11-26T10:45:00.000Z` |
| job | String | ✓ | job name |
| owner | String | ✓ | `hostname:pid` of the instance that ran it |
| lockedAt | Date | ✓ | |
| expiresAt | Date | ✓ | lockedAt + 6 h |

**Indexes:** `_id` (unique, built in); TTL `{ expiresAt: 1 }, expireAfterSeconds: 0`.
**Rule:** an instance runs a tick only if its insert succeeds; a duplicate key means another instance has it. Locks are never released early.

---

## Existing `User` model: keep, rename, drop

Current fields: `name, email, password, profileImage, role, phone, status, isDeleted` + timestamps.

| Current | Action | Target |
| --- | --- | --- |
| name | **Keep**, add `maxlength: 100` | `name` |
| email | **Keep**, add `lowercase: true, trim: true` | `email` |
| password | **Keep the name** (the pre-save hook and statics use it), change `required: true` → optional for Apple/Google-only accounts | `password` |
| profileImage | **Rename** | `avatarUrl` |
| role | **Dropped** (Phase 9a). All `users` are app users; `npm run migrate:admins` moved `role: 'admin'` docs to `admins` and unset `role` | — |
| phone | **Drop**: not in SPEC | — |
| status | **Keep**, add `blockedAt` | `status` |
| isDeleted | **Drop**, along with the soft-delete `pre(find/findOne/aggregate)` hooks: SPEC requires a hard delete. Update `isUserActive` accordingly | — |
| — | **Add** | `emailVerifiedAt, language, timezone, country, onboardingGoal, lastActiveAt, socialAccounts, notificationPreferences, stats` |

Other existing models: `Otp` is **replaced** by `verification_codes`; `Setting` (privacy/terms) is **kept** in place of the optional `legal_documents`.

## Open SPEC §10 items that would change this schema

Defaults assumed here until they are answered:
- **Breathing categories:** no `breathing.categoryId` (not in the admin editor).
- **Content translations (EN/LT):** single-language fields. Adding translations later would mean `title/description/subtitle` become `{ en, lt }` or a `translations[]` array.
- **Narrators:** free-text `narratorName`.
- **Free vs premium content:** no `isFree` field ("everything unlocks").
- **Featured across types:** one featured practice in total (partial unique index above).
- **Bell icon:** no `user_notifications` collection.
