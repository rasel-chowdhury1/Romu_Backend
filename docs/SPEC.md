# Romù Backend — Database Models & Relations

## Overview

Romù needs 20 core tables in 5 groups, plus 3 optional ones. The model is derived screen by screen from the user app (38 screens) and the Content Studio admin dashboard (12 screens). Types below assume PostgreSQL; they map 1:1 to Prisma or TypeORM.

Key design decisions:

- **One `practices` table for both meditations and breathing exercises**, with a `type` column and a 1:1 detail table per type. Favorites, play history, featured/recommended placement and the admin "Recently updated" list all point at one FK instead of two.
- **App users and admins are separate tables.** The admin login says "Admin access only"; mixing them in one table adds risk for no gain.
- **Billing is store-driven.** Apple and Google own the subscription. The backend mirrors their state from server notifications into `subscriptions` and `payments`; it never charges cards itself.
- **Subscription plans are static config in code**, not database tables.
- **Streak and totals are denormalized** into `user_stats`, updated when a session completes, so Home, Profile and completion screens read one row.
- **Every admin change is logged** in `audit_logs`, which powers the Overview "Recently updated" table ("Cover replaced", "Audio uploaded", "Published").
- **Account deletion is a hard delete** (GDPR, per the Privacy screen). `payments` keep their rows with `user_id` set to NULL, because tax law requires payment records.

Conventions: every table has `id` (UUID, PK), `created_at` and `updated_at` (timestamptz) unless noted. Money is stored as integer cents plus a `currency` code.

## Entity map

```mermaid
erDiagram
    users ||--o{ social_accounts : has
    users ||--o{ verification_codes : has
    users ||--o{ user_devices : has
    users ||--o{ auth_sessions : has
    user_devices |o--o{ auth_sessions : "signed in on"
    users ||--|| notification_preferences : has
    users ||--|| user_stats : has
    users ||--o{ favorites : saves
    users ||--o{ practice_sessions : plays
    users |o--o{ subscriptions : owns
    users |o--o{ payments : made

    practices ||--o{ favorites : "saved in"
    practices ||--o{ practice_sessions : "played in"
    practices ||--o| meditation_details : "type = meditation"
    practices ||--o| breathing_details : "type = breathing"
    categories ||--o{ meditation_details : groups

    subscriptions ||--o{ payments : has

    admins |o--o{ practices : "created_by / updated_by"
    admins ||--o{ admin_sessions : has
    admins ||--o{ admin_password_resets : has
    admins |o--o{ audit_logs : writes
```

Everything a user does hangs off `users`; everything playable hangs off `practices`. `store_notifications` has no FK: it is a raw webhook log that updates `subscriptions` and `payments`. The 3 optional tables in section 6 are left out.

## 1. Users, auth & devices

Six tables cover sign-up (email, Apple, Google), the 6-digit OTP, per-device login, and the notification settings screen.

### users

| Column | Type | Notes |
| --- | --- | --- |
| id | uuid PK | |
| name | varchar(100) | "Natasha Kazlauskaitė" |
| email | varchar(255) unique | Lowercased. Apple may give a private relay address |
| password_hash | varchar | NULL for Apple/Google-only accounts |
| email_verified_at | timestamptz | Set after OTP verify |
| avatar_url | varchar | Edit profile: JPG/PNG, square, min 200px |
| language | enum(en, lt) | Default en |
| timezone | varchar(64) | e.g. Europe/Vilnius. Needed for streak days and reminder time |
| country | char(2) | Shown in admin user modal |
| onboarding_goal | enum(anxiety, panic, racing_thoughts, anger_tension, sleep, breathwork, browse) | "What brings you to Romù?" |
| status | enum(active, blocked) | Admin "Block account" |
| blocked_at | timestamptz | |
| last_active_at | timestamptz | Admin Users list "Last active" |
| created_at | timestamptz | "Member since", admin "Joined" |

### social_accounts

Links Apple / Google sign-in to a user. One user can have both.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid FK → users | ON DELETE CASCADE |
| provider | enum(apple, google) | |
| provider_user_id | varchar | Apple `sub` / Google `sub`. Unique with provider |
| provider_email | varchar | Email the provider returned |

### verification_codes

One row per OTP sent. The screen shows a 6-digit code and a 20-second resend timer.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid FK → users | ON DELETE CASCADE |
| purpose | enum(email_verify, password_reset, email_change) | |
| code_hash | varchar | Never store the plain code |
| attempts | smallint | Lock after 5 wrong tries |
| expires_at | timestamptz | e.g. 10 minutes |
| consumed_at | timestamptz | NULL until used |
| sent_at | timestamptz | Enforces the resend cooldown |

### user_devices

One row per phone. Feeds push notifications and the admin modal ("iPhone · iOS 19.2").

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid FK → users | ON DELETE CASCADE |
| platform | enum(ios, android) | |
| model | varchar | "iPhone" |
| os_version | varchar | "19.2" |
| app_version | varchar | |
| push_token | varchar unique | APNs / FCM token, nullable |
| last_seen_at | timestamptz | |

### auth_sessions

Refresh tokens, one per signed-in device. "Change password" revokes every row except the current one; "Block account" revokes all.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid FK → users | ON DELETE CASCADE |
| device_id | uuid FK → user_devices | Nullable |
| refresh_token_hash | varchar unique | |
| remember_me | boolean | Longer expiry when checked |
| expires_at | timestamptz | |
| revoked_at | timestamptz | |
| last_used_at | timestamptz | |

### notification_preferences

1:1 with users (PK = user_id). Created with defaults at sign-up.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid PK, FK → users | ON DELETE CASCADE |
| daily_reminder | boolean | |
| reminder_time | time | "21:00", in user's timezone |
| reminder_days | smallint | Bitmask Mon–Sun (Mon–Fri = 31) |
| streak_reminders | boolean | |
| new_sessions | boolean | |
| weekly_recap | boolean | |
| billing | boolean | "Subscription & billing" |
| product_news | boolean | |

## 2. Content

Four tables hold the library: categories, a shared `practices` table, and one detail table each for meditations and breathing exercises.

### categories

The 4 Library tiles (Calm down, Overthinking, For sleep, For mornings). Managed on the admin Categories page.

| Column | Type | Notes |
| --- | --- | --- |
| name | varchar(20) | Admin limit 20 chars |
| description | varchar(60) | Admin limit 60 chars |
| slug | varchar unique | Auto from name, "for-sleep" |
| icon_url | varchar | SVG/PNG, min 96×96 |
| color | varchar(7) | Tile icon background (#E3EEEA etc.) |
| sort_order | int | Order in the Library grid |

### practices

The shared parent row for every meditation and breathing exercise.

| Column | Type | Notes |
| --- | --- | --- |
| type | enum(meditation, breathing) | |
| title | varchar(60) | Admin limit 60 |
| description | varchar(240) | Admin limit 240, "About this practice" |
| image_url | varchar | Meditation cover (4:5, min 1200×1500) or breathing icon |
| status | enum(draft, published) | Drafts hidden from the app |
| is_featured | boolean | Home "Today's pick". Max one row true |
| is_recommended | boolean | Home "Recommended for you" |
| play_count | int | Admin "Plays" / "Sessions"; sorts "Popular Practices" |
| published_at | timestamptz | First publish time |
| created_by | uuid FK → admins | ON DELETE SET NULL |
| updated_by | uuid FK → admins | ON DELETE SET NULL |
| deleted_at | timestamptz | Soft delete, so history and favorites don't break |

### meditation_details

1:1 with practices where type = meditation (PK = practice_id).

| Column | Type | Notes |
| --- | --- | --- |
| practice_id | uuid PK, FK → practices | ON DELETE CASCADE |
| category_id | uuid FK → categories | ON DELETE RESTRICT ("move sessions first") |
| narrator_name | varchar(100) | Free text in admin, "Elena Rostova" |
| style | enum(guided, unguided) | "Guided" chip on detail screen |
| audio_url | varchar | CDN key, .m4a |
| audio_file_name | varchar | "letting-go-of-the-day.m4a" |
| audio_size_bytes | int | 12.4 MB |
| audio_codec | varchar | "AAC" |
| audio_bitrate_kbps | int | 128 |
| duration_seconds | int | Read from the file on upload (14:20 = 860) |

### breathing_details

1:1 with practices where type = breathing.

| Column | Type | Notes |
| --- | --- | --- |
| practice_id | uuid PK, FK → practices | ON DELETE CASCADE |
| subtitle | varchar(60) | "Settle the nervous system" |
| inhale_sec | smallint | 4 |
| hold_in_sec | smallint | 2. 0 = skip phase |
| exhale_sec | smallint | 6 |
| hold_out_sec | smallint | 0. 0 = skip phase |

Pattern text ("4 · 2 · 6") and cycles per minute (60 ÷ sum of phases) are computed, not stored.

## 3. User activity

Three tables record what users save and play, and keep the streak and totals ready to read.

### favorites

The heart on the player and the Favorites tab. Composite PK, so a user can't save the same practice twice.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid FK → users | PK part. ON DELETE CASCADE |
| practice_id | uuid FK → practices | PK part. ON DELETE CASCADE |
| created_at | timestamptz | Sort order in Favorites |

### practice_sessions

One row each time a user starts a meditation or breathing exercise. This is the source of truth for history, streaks and stats.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid FK → users | ON DELETE CASCADE |
| practice_id | uuid FK → practices | ON DELETE RESTRICT (practices are soft-deleted) |
| client_session_id | uuid unique | Sent by the app, makes retries and offline sync idempotent |
| status | enum(started, completed, abandoned) | |
| started_at | timestamptz | |
| completed_at | timestamptz | |
| listened_seconds | int | Meditation progress (04:24 of 15:00) |
| local_date | date | Day in the user's timezone, used for streaks |
| selected_minutes | smallint | Breathing only: 1 / 3 / 5 |
| cycles_completed | smallint | Breathing only: "15 cycles" |
| pause_count | smallint | Breathing only: "no pauses" |

The breathing completion screen shows "Pattern you breathed". If an admin can later edit a pattern, add a `pattern_snapshot` jsonb column here so old sessions keep the pattern used.

### user_stats

1:1 with users. Updated in the same transaction that marks a session completed.

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid PK, FK → users | ON DELETE CASCADE |
| current_streak | int | "8 day streak" |
| best_streak | int | "Best 12 days" |
| last_practice_date | date | Local date of the last completed session |
| total_sessions | int | "36 sessions" |
| total_seconds | int | Shown as minutes ("428 minutes") |

The week row (M T W T F S S ticks) is a query on `practice_sessions.local_date` for the current week, not a stored field.

## 4. Subscriptions & revenue

Three tables mirror what Apple and Google report. The app sends the purchase receipt once; after that, App Store Server Notifications v2 and Google Real-time Developer Notifications keep these rows current.

**Plans are static, not in the database.** Define them once in code (e.g. `src/config/plans.ts`): `monthly` and `yearly`, price in cents, currency, Apple and Google product IDs, and the 7-day free trial. The paywall endpoint returns this config; `subscriptions` and `payments` store the plan as an enum. Changing a price means a code deploy plus the change in App Store Connect and Google Play Console.

### subscriptions

One row per store subscription (a user who resubscribes later gets a new row).

| Column | Type | Notes |
| --- | --- | --- |
| user_id | uuid FK → users | ON DELETE SET NULL |
| plan | enum(monthly, yearly) | |
| store | enum(apple, google) | "Billed through App Store" |
| original_transaction_id | varchar unique | Apple original txn id or Google purchase token |
| status | enum(trial, active, cancelled, grace_period, expired, refunded) | `cancelled` = auto-renew off, still active until period end ("Cancels 4 Jan") |
| auto_renew | boolean | |
| trial_ends_at | timestamptz | "Day 5 of 7" is computed from this |
| current_period_end | timestamptz | "Renews 12 Oct 2026" |
| started_at | timestamptz | "Started 12 Mar 2026" |
| cancelled_at | timestamptz | |
| environment | enum(sandbox, production) | Keep test purchases out of earnings |

### payments

One row per charge or refund. Powers the admin Earnings page and its CSV export.

| Column | Type | Notes |
| --- | --- | --- |
| subscription_id | uuid FK → subscriptions | |
| user_id | uuid FK → users | ON DELETE SET NULL (keep for tax) |
| customer_email | varchar | Copied at payment time, so the row still reads after account deletion |
| store | enum(apple, google) | |
| store_transaction_id | varchar unique | Dedupes repeated notifications |
| type | enum(new, renewal, refund) | |
| plan | enum(monthly, yearly) | |
| gross_cents | int | Negative for refunds |
| store_fee_cents | int | Gross − net |
| net_cents | int | |
| currency | char(3) | |
| country | char(2) | |
| occurred_at | timestamptz | "26 Sep" |

### store_notifications

Raw log of every webhook from Apple and Google, for idempotency and debugging.

| Column | Type | Notes |
| --- | --- | --- |
| store | enum(apple, google) | |
| notification_id | varchar unique | Apple `notificationUUID` / Google `messageId` |
| notification_type | varchar | DID_RENEW, REFUND, SUBSCRIPTION_CANCELED… |
| payload | jsonb | Decoded body |
| processed_at | timestamptz | NULL = not yet processed |
| error | text | |

A user is "premium" when they have a subscription with status trial, active, cancelled or grace_period and `current_period_end` is in the future.

## 5. Admin (Content Studio)

Four tables cover admin login, password reset and a full change history.

### admins

| Column | Type | Notes |
| --- | --- | --- |
| name | varchar(100) | "Amanda" |
| email | varchar unique | "admin@romu.app" |
| password_hash | varchar | Min 8 chars |
| role | enum(owner, editor) | Only one role is designed; this leaves room for more |
| is_active | boolean | |
| last_login_at | timestamptz | "Last sign-in today at 08:02" |
| last_login_ip | inet | |
| last_login_city | varchar | "from Vilnius" (IP geolocation) |

### admin_sessions

| Column | Type | Notes |
| --- | --- | --- |
| admin_id | uuid FK → admins | ON DELETE CASCADE |
| refresh_token_hash | varchar unique | |
| keep_signed_in | boolean | "Keep me signed in" = longer expiry |
| ip | inet | |
| user_agent | varchar | |
| expires_at | timestamptz | |
| revoked_at | timestamptz | |

### admin_password_resets

For "Forgot password?" on the admin login.

| Column | Type | Notes |
| --- | --- | --- |
| admin_id | uuid FK → admins | ON DELETE CASCADE |
| token_hash | varchar unique | |
| expires_at | timestamptz | e.g. 30 minutes |
| used_at | timestamptz | |

### audit_logs

Every admin write. Filter `entity_type = 'practice'` for Overview "Recently updated"; filter `'user'` to see who blocked or deleted whom.

| Column | Type | Notes |
| --- | --- | --- |
| admin_id | uuid FK → admins | ON DELETE SET NULL |
| entity_type | enum(practice, category, user) | |
| entity_id | uuid | Not an FK, so logs survive deletes |
| action | varchar | created, published, unpublished, audio_uploaded, cover_replaced, description_edited, moved_category, featured, deleted, user_blocked, user_deleted… |
| changes | jsonb | Before/after of changed fields |
| created_at | timestamptz | "2 hours ago" |

## 6. Optional tables

These three screens exist in the app but have no admin page. Build them as tables only if the content should change without an app release; otherwise ship it as static JSON.

| Table | Feeds | Key columns |
| --- | --- | --- |
| help_articles | Help & support (searchable FAQ) | question, answer, language, sort_order, is_published |
| legal_documents | Privacy & terms tabs, "Download as PDF" | type (privacy, terms), language, body (markdown), pdf_url, version, published_at |
| user_notifications | Bell icon with red dot on Home | user_id FK → users (CASCADE), type, title, body, practice_id FK (nullable), read_at |

## 7. Relations

Every foreign key in one list, with what happens on delete.

| From | To | Cardinality | On delete |
| --- | --- | --- | --- |
| social_accounts.user_id | users | many → 1 | CASCADE |
| verification_codes.user_id | users | many → 1 | CASCADE |
| user_devices.user_id | users | many → 1 | CASCADE |
| auth_sessions.user_id | users | many → 1 | CASCADE |
| auth_sessions.device_id | user_devices | many → 1 | SET NULL |
| notification_preferences.user_id | users | 1 → 1 | CASCADE |
| user_stats.user_id | users | 1 → 1 | CASCADE |
| favorites.user_id | users | many → 1 | CASCADE |
| favorites.practice_id | practices | many → 1 | CASCADE |
| practice_sessions.user_id | users | many → 1 | CASCADE |
| practice_sessions.practice_id | practices | many → 1 | RESTRICT |
| meditation_details.practice_id | practices | 1 → 1 | CASCADE |
| breathing_details.practice_id | practices | 1 → 1 | CASCADE |
| meditation_details.category_id | categories | many → 1 | RESTRICT |
| practices.created_by / updated_by | admins | many → 1 | SET NULL |
| subscriptions.user_id | users | many → 1 | SET NULL |
| payments.subscription_id | subscriptions | many → 1 | RESTRICT |
| payments.user_id | users | many → 1 | SET NULL |
| admin_sessions.admin_id | admins | many → 1 | CASCADE |
| admin_password_resets.admin_id | admins | many → 1 | CASCADE |
| audit_logs.admin_id | admins | many → 1 | SET NULL |

In plain terms: a **user** has many devices, sessions, favorites, plays and subscriptions, and exactly one stats row and one notification-settings row. A **practice** is either a meditation (belongs to one category) or a breathing exercise. A **subscription** has many payments.

## 8. Business rules & indexes

These rules come straight from text on the screens; each needs a DB constraint or a service-layer check.

| Rule | Source screen | Enforce with |
| --- | --- | --- |
| Only one practice can be featured; turning it on un-features the old one | Admin meditation edit | Partial unique index on `practices(is_featured) WHERE is_featured` + swap in one transaction |
| Drafts are hidden from the app | Admin status card | Every app query filters `status = 'published' AND deleted_at IS NULL` |
| A category can't be deleted while it has sessions | Admin categories | FK RESTRICT + "Move sessions & delete" endpoint |
| A category shows in Library only once it has a published session | Add new category modal | Filter in the Library query |
| Sessions inside a category are newest first | Admin categories | `ORDER BY published_at DESC` |
| Filters "Under 10 min" / "10 min +" | Category list | `duration_seconds < 600` / `>= 600` |
| Streak counts consecutive local days with at least one completed session | Home, completion screens | Update `user_stats` on completion using `local_date` |
| Password: 8+ chars, one number, one capital | Change password | Validation layer |
| Change password keeps this device signed in, signs out others | Change password | Revoke other `auth_sessions` |
| Block account signs the user out; billing unaffected | Admin user modal | Set `status = blocked`, revoke all `auth_sessions` |
| Delete account needs typing DELETE; removes profile, history, favorites | Delete sheet, admin modal | Hard delete user; cascades; payments set to NULL |
| Admin users list is read-only for plans | Admin Users | No write endpoints on `subscriptions` |
| Trial length applies to both plans | Admin Settings | `trialDays` in static plan config |

Indexes beyond PKs and unique columns:

- `practices (type, status, is_recommended)` for Home and Breathwork lists
- `practices (play_count DESC) WHERE status = 'published'` for Popular Practices
- `meditation_details (category_id)`
- `practice_sessions (user_id, local_date)` for streaks and the week row
- `subscriptions (user_id, status)`
- `payments (occurred_at)` and `payments (store, type)` for monthly earnings
- `users (created_at)` for "Users last 30 days" and the "Joined" filter
- `audit_logs (entity_type, created_at DESC)` for Recently updated

## 9. Screen → table map

Use this as the checklist when building each API module.

| Screen | Reads | Writes |
| --- | --- | --- |
| Onboarding goal picker | — | users.onboarding_goal |
| Create account / Log in / Apple / Google | users, social_accounts | users, social_accounts, auth_sessions, user_devices |
| Enter code (OTP) | verification_codes | verification_codes, users.email_verified_at |
| Paywall | static plan config | subscriptions, payments (via receipt validation) |
| Home | user_stats, practices (featured, recommended), categories | — |
| Meditation detail | practices, meditation_details, categories | — |
| Player | practices, favorites | practice_sessions, favorites |
| Meditation / breathing completion | user_stats, practice_sessions (this week), next practice in category | practice_sessions, user_stats |
| Library + category list | categories, practices, meditation_details | — |
| Breathwork list, sheet, session | practices, breathing_details | practice_sessions, user_stats |
| Favorites | favorites, practices | favorites |
| Profile | users, user_stats, subscriptions | — |
| Edit profile / Change password | users | users, auth_sessions |
| Notifications | notification_preferences | notification_preferences |
| Subscription / Restore purchases | subscriptions, static plan config | subscriptions |
| Language | users.language | users.language |
| Delete account | — | deletes users (+ cascade) |
| Admin login / Forgot password | admins | admin_sessions, admin_password_resets |
| Admin Overview | users, subscriptions, payments, practices, audit_logs | — |
| Admin Meditation & Breathing list + edit | practices, details, categories | practices, details, audit_logs |
| Admin Categories | categories, practice counts | categories, audit_logs |
| Admin Users + user modal | users, subscriptions, user_stats, user_devices, favorites | users.status, auth_sessions, audit_logs |
| Admin Earnings | payments | — |
| Admin Settings | admins, static plan config (read-only) | admins |

## 10. Open questions from the designs

The two PDFs disagree in a few places. Settle these with the designer or client before coding, because several change the schema.

- [x] **Monthly price**: app Profile and Subscription show €9.99/month; admin Settings and Earnings show €11.99. *Client confirmed (2026-12-08): €7.99 monthly, €39.99 yearly (shown as €3.33/month, save 58%), 7-day trial unchanged. App Store Connect and Google Play Console prices must be set to match.*
- [x] **Audio file size**: how large are the meditation audio files? *Client confirmed (2026-12-08): usually ~30 MB. The 200 MB upload limit stays.*
- [x] **Login message for blocked accounts**: "User not found" or "Account blocked"? *Client confirmed (2026-12-08): password login answers "User not found. Please contact support." for both an unknown email and a blocked account (same status and body), so the response does not reveal whether an account exists.*
- [x] **Breathing session lengths**: the admin breathing editor shows per-exercise 1/3/5/10 min toggles. *Decided: no per-exercise field; every breathing exercise offers the same lengths, 1, 3 and 5 min (one shared constant). The toggle will be removed from the design.*
- [ ] **Breathing categories**: the app's breathing sheet groups exercises as Calm down / Focus / Sleep, but the admin breathing editor has no category field. Add `category_id` to `breathing_details`, or drop the grouping?
- [ ] **Onboarding goals vs categories**: onboarding offers 6 goals (Anxiety, Panic, Racing thoughts, Anger/tension, Sleep, Breathwork); Library has 4 categories. How does a goal map to recommendations?
- [ ] **Featured across types**: both meditation and breathing editors have a Featured toggle, but Home has one "Today's pick". Assumed: one featured practice across both types.
- [ ] **Content language**: the app supports EN and LT, but admin has one title/description field. If content must be translated, add a `practice_translations` table (practice_id, language, title, description, subtitle) and the same for categories.
- [ ] **Narrators**: free text today. If a narrator page or filter is planned, make a `narrators` table instead.
- [ ] **Recommended for you**: is it just the admin "Recommended" flag, or personalised by onboarding goal and history?
- [ ] **Free vs premium content**: the paywall says "Everything unlocks". Is any content free without a subscription? If yes, add `practices.is_free`.
- [ ] **Email change**: Edit profile shows an email field. Does a change need OTP re-verification? (Schema already supports `purpose = email_change`.)
- [ ] **Data export**: Privacy says users can "see, export or erase" data, but no export screen exists.
- [x] **Admin forgot password**: the login has "Forgot password?" but also says "Contact your developer to reset access". *Decided: build "Forgot password?" (emailed single-use link, 30 min). The "Contact your developer" line can go from the design.*
- [ ] **Bell icon**: Home shows a notification bell with a red dot but no inbox screen is designed. Needed for `user_notifications`.
- [ ] **Downloads**: the delete sheet mentions "audio downloaded to this phone". Offline downloads are device-only, so no table, but confirm the feature exists.
- [ ] **Small text bugs** (no schema impact): "For mornings" tile reuses the sleep description in the app; "Morning Clam" typo on Home; player says 12 min but timer shows 15:00.
