# Romù API

API contracts for the two clients of this backend:

- **[Part A: Flutter Mobile App](#part-a-flutter-mobile-app-integration)**: authentication, subscriptions (Apple StoreKit 2, Google Play Billing), entitlement, and the other app endpoints.
- **[Part B: Admin Dashboard (Content Studio)](#part-b-admin-dashboard-integration)**: admin authentication, subscriptions and earnings (mostly **pending**), users, content management.

Postman collection: [`postman/DoctorDost_API.postman_collection.json`](../postman/DoctorDost_API.postman_collection.json) (mobile billing, entitlement and admin endpoints with recorded example responses). Store setup and sandbox testing: [BILLING.md](BILLING.md).

**Status legend:** ✅ implemented · ⏳ pending (not implemented: no route exists yet).

## Conventions

**Base URL:** `{BACKEND_URL}/api/v1` (local: `http://localhost:5000/api/v1`). Store webhooks are under the same prefix.

**Success envelope**

```json
{ "success": true, "statusCode": 200, "message": "…", "meta": { "page": 1, "limit": 10, "total": 42, "totalPage": 5 }, "data": { } }
```

`meta` is present only on paginated lists.

**Error envelope** (no `statusCode` field; use the HTTP status)

```json
{ "success": false, "message": "Validation Error", "errorSources": [{ "path": "signedTransaction", "message": "Required" }] }
```

**Headers**

| Header | When |
|---|---|
| `Content-Type: application/json` | every request with a body (except multipart uploads) |
| `Authorization: Bearer <accessToken>` | every authenticated request (app user token for `/app/*` and `/users/me`; admin token for `/admin/*`) |
| `Accept-Language: lt-LT,en;q=0.8` | optional: initial language at sign-up; content language for help / legal |

**Common status codes**

| Code | Meaning |
|---|---|
| 200 / 201 / 202 | OK / created / accepted (Google purchase pending) |
| 400 | validation error (`message: "Validation Error"`) or a business rule (`message` explains) |
| 401 | missing token (`Authorization token is missing`), session revoked / expired, wrong kind of token |
| 403 | app routes: invalid or expired access token, including an admin token (`Invalid or expired token`); blocked account (`This account is blocked`); premium required; unverified email at login |
| 404 | not found (also unknown routes: `API Not Found !!`) |
| 409 | conflict: value already taken, purchase belongs to another account |
| 413 | upload too large |
| 429 | rate limited |
| 502 / 503 | app store unreachable / billing not configured on the server |

**Media URLs:** image fields (`imageUrl`, `iconUrl`, `avatarUrl`, `coverUrl`) are ready-to-use URLs (CDN in production). Audio URLs are signed and expire after **15 minutes**: fetch the detail again instead of storing them.

---

# Part A: Flutter Mobile App Integration

## A1. Authentication ✅

App users only; admin tokens are rejected on every app route.

**Tokens:** the **access token** (JWT) lasts **15 minutes**. Send it as `Authorization: Bearer <accessToken>`. The **refresh token** is opaque and lasts 30 days, or 90 with `rememberMe: true`. It is single-use: every refresh returns a new pair, and you must store both.

**On 401 / 403 from an app route:** call `POST /auth/refresh` once, retry the request, and send the user to sign-in if the refresh fails too.

Sign-in endpoints accept an optional client context:

```json
{
  "device": { "deviceId": "<from a previous sign-in>", "platform": "ios" | "android", "model": "iPhone 15", "osVersion": "19.2", "appVersion": "1.0.0", "pushToken": "<FCM token or null>" },
  "rememberMe": false,
  "timezone": "Europe/Vilnius"
}
```

### `POST /users/create`: sign up, step 1

No auth. Body `{ "name": "Natasha", "email": "natasha@example.com", "password": "Secret123" }`. `name` is optional (1–100). The password needs 8+ characters, a number and a capital letter.

Creates an unverified account and emails a 6-digit code. `data` is a short-lived **signup token** (a string); send it as the Bearer token of step 2.

```json
{ "success": true, "statusCode": 200, "message": "Check email for OTP", "data": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<signature>" }
```

Errors: 400 validation; 400 `User already exist!!` for a verified email. Rate limit: 10 / 15 min per IP.

### `POST /users/create-user-verify-otp`: sign up, step 2

Auth: `Bearer <signup token>`. Body `{ "otp": "123456", "device": {…}, "rememberMe": false, "timezone": "…" }` (client context optional). Returns `{ user, accessToken, refreshToken, deviceId }`, the same shape as login. Codes allow 5 attempts. Resend with `PATCH /otp/resend-otp` (3 / 15 min).

### `POST /auth/login`

No auth. Body `{ "email", "password", …client context }`.

```json
{
  "success": true, "statusCode": 200, "message": "Logged in successfully",
  "data": {
    "user": { "_id": "6b0bcc517a69c885603560a5", "name": "Natasha", "email": "natasha@example.com", "emailVerifiedAt": "2026-11-29T06:55:13.787Z", "language": "en", "timezone": "Europe/Vilnius", "status": "active", "…": "…" },
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<signature>",
    "refreshToken": "<opaque refresh token>",
    "deviceId": "6b0bcc517a69c885603560b6"
  }
}
```

Errors:
- **400** `User not found. Please contact support.` (the exact same body for an unknown email and a blocked account, so the response does not reveal whether an account exists) / `Password does not match`.
- **403** `Please verify your email before logging in`.

Rate limit: 10 / 15 min per IP.

### `POST /auth/social`: Apple / Google sign-in

No auth. Body `{ "provider": "apple" | "google", "idToken": "…", "nonce": "<raw nonce, Apple>", "name": "<Apple first sign-in only>", …client context }`. Signs up, signs in, or links by verified email. Returns `{ user, accessToken, refreshToken, deviceId, isNewUser }` with **201** for a new account, **200** otherwise.

### `POST /auth/refresh`

No auth. Body `{ "refreshToken": "…", "timezone": "Europe/Vilnius" }` (timezone optional) → `{ "accessToken", "refreshToken" }`. **401** for an invalid, expired or already-used token. A token reused outside the 10 s grace window signs the user out on every device.

### `POST /auth/logout`

Auth: app user. Revokes this session (its access tokens stop working at once) and stops pushes to the device. → `200 { "message": "Logged out successfully", "data": null }`.

### Forgot password (6-digit email code)

Three steps. Each step returns a short-lived token for the next one; send it as `Authorization: Bearer <token>`. These tokens carry a `purpose` claim, so they are rejected on every other route. They expire after `OTP_TOKEN_EXPIRE_TIME` (default 20 minutes). Codes expire after `OTP_EXPIRE_TIME` minutes (default 10). The signup token of `POST /users/create` follows the same rules.

Token errors (steps 2, 3 and resend): **401** `Authorization token is missing` (no header); **403** `You are not authorized!` (expired or badly signed token); **400** `You are not authorised` (a valid token from another step, or an access token; on resend the message is `Token data is not valid`).

1. **`POST /auth/forgot-password-otpByEmail`**: no auth. Body `{ "email": "natasha@example.com" }` (case-insensitive). It emails a 6-digit code and returns `{ "forgetToken": "<jwt>" }` (`message: "An OTP sent to your email!"`).
   - **400** `User not found`: the email is unknown, unverified, or the account is blocked. No email is sent.
   - **429** `Please wait 20 seconds before requesting a new code` if a code was sent less than 20 s ago.
   - Rate limit: 5 / 15 min per IP.
   - **Resend:** `PATCH /otp/resend-otp` with `Bearer <forgetToken>` → `200 "OTP Resent successfully"`. Same 20 s cooldown (429); 3 / 15 min per IP. The new code replaces the old one, and the `forgetToken` stays valid. The step-3 token is refused here (400 `Token data is not valid`).
2. **`PATCH /auth/forgot-password-otp-match`**: auth `Bearer <forgetToken>`. Body `{ "otp": "123456" }`. Returns `{ "forgetOtpMatchToken": "<jwt>" }`.
   - **400** `OTP did not match`. Only the latest code is accepted.
   - **400** `Code expired. Please request a new one.`: the code expired or was already used for a reset.
   - **429** `Too many attempts. Please request a new code.` after 5 wrong tries, even if the 6th is right.
   - Rate limit: 10 / 15 min per IP, **one shared bucket** with every other code check (signup verify, email-change verify, Studio reset-password).
3. **`PATCH /auth/forgot-password-reset`**: auth `Bearer <forgetOtpMatchToken>`. Body `{ "newPassword": "Secret123", "confirmPassword": "Secret123" }`. `newPassword` follows the sign-up rules: 8+ characters, a number and a capital letter (**400** validation error otherwise).
   - It consumes the code, so the token works once, then sets the password and **revokes every session** of the user (old access tokens get 401 at once). → `200 "Password reset successfully"`, `data` = the user (no password, no tokens).
   - **400** for any of: `Password does not match` (the two fields differ), `OTP not verified` (the code was already used), `User not found` (blocked in the meantime). The first and the last leave the code unused, so the user can retry with the same token.
   - The user then signs in with `POST /auth/login` with the new password. The old password gets `400 Password does not match`.

---

## A2. Subscriptions and billing ✅

Romù Premium is sold only through the App Store and Google Play. The backend:
- verifies each purchase with the store,
- keeps the subscription in sync through store server notifications, and
- tells the app whether the user is premium.

**The app never sends prices or statuses.** It sends only the store's proof of purchase.

```
1. GET  /app/billing/config      → plans + the user's appAccountToken (UUID)
2. Store purchase                 with appAccountToken attached
3. POST /app/billing/verify       → subscription summary (isActive = premium)
4. Later changes (renewal, cancel, refund) reach the backend through store webhooks:
   the app just re-reads GET /app/billing/subscription (e.g. on app resume)
5. "Restore purchases"            → POST /app/billing/restore
```

### Apple StoreKit 2 purchase flow

**StoreKit 2 only (iOS 15+).** StoreKit 1 receipts are not accepted.

1. Call `GET /app/billing/config` and keep `appAccountToken`.
2. Buy the product (`romu_monthly` / `romu_yearly`) with that UUID as the **app account token**. In Swift: `product.purchase(options: [.appAccountToken(UUID(uuidString: token)!)])`.
   - **This is required.** A purchase without it, or with another user's token, is rejected with **409**.
3. Take the verified transaction's **`jwsRepresentation`** (a JWS string) and `POST /app/billing/verify` `{ "store": "apple", "signedTransaction": "<jws>" }`.
4. Call `transaction.finish()` once the API answers **200**. On 5xx or a network error, don't finish it: StoreKit redelivers it through `Transaction.updates`.
5. Listen to `Transaction.updates` while the app runs, and send each item to verify the same way. This covers renewals delivered to the device, Ask to Buy and purchases made on other devices.

> Flutter: with the `in_app_purchase` plugin, enable its StoreKit 2 mode and pass the token as `PurchaseParam.applicationUserName`. Send `purchaseDetails.verificationData.serverVerificationData` as `signedTransaction`. Confirm that your plugin version maps these to StoreKit 2's `appAccountToken` and `jwsRepresentation`; if it doesn't, use a small platform channel. The backend contract above is what matters.

### Google Play Billing purchase flow

1. Call `GET /app/billing/config` and keep `appAccountToken`.
2. Launch the billing flow for the subscription (`romu_monthly` / `romu_yearly`). Use the offer token of the base plan, or of the `free-trial-7d` offer. Pass `setObfuscatedAccountId(appAccountToken)`; this is **required** (409 otherwise).
3. For each purchase in `PURCHASED` state, `POST /app/billing/verify` `{ "store": "google", "purchaseToken": "…", "productId": "romu_monthly" }`.
   - **The server acknowledges the purchase** (Google requires it within 3 days). Acknowledging from the app as well is harmless.
4. A **202** means the purchase is `PENDING` (e.g. cash payment not completed). Show "pending" and call verify again when Play reports it as purchased.

> Flutter (`in_app_purchase`): pass the token as `PurchaseParam.applicationUserName` (maps to the obfuscated account ID on Android). Send `purchaseDetails.verificationData.serverVerificationData` as `purchaseToken` and `purchaseDetails.productID` as `productId`.

### `GET /app/billing/config`

- **Auth:** app user.
- **Headers:** `Authorization`.
- **Status codes:** 200, 401.

```json
{
  "success": true, "statusCode": 200, "message": "Billing config",
  "data": {
    "currency": "EUR",
    "trialDays": 7,
    "plans": [
      {
        "plan": "monthly", "productId": "romu_monthly", "price": 7.99, "period": "month",
        "apple": { "productId": "romu_monthly" },
        "google": { "productId": "romu_monthly", "basePlanId": "monthly", "freeTrialOfferId": "free-trial-7d" }
      },
      {
        "plan": "yearly", "productId": "romu_yearly", "price": 39.99, "period": "year",
        "apple": { "productId": "romu_yearly" },
        "google": { "productId": "romu_yearly", "basePlanId": "yearly", "freeTrialOfferId": "free-trial-7d" },
        "pricePerMonth": 3.33, "savePercent": 58
      }
    ],
    "appAccountToken": "e87725e1-1caf-4574-a28d-a955e4a5918c"
  }
}
```

- `appAccountToken` is created on the first call and **never changes** for the user.
- Prices are display prices from server config. The stores charge their own localized prices, so prefer the store's `ProductDetails` price on the paywall.

### `POST /app/billing/verify`

- **Auth:** app user.
- **Headers:** `Authorization`, `Content-Type: application/json`.

Body (one of):

| Store | Body | Rules |
|---|---|---|
| Apple | `{ "store": "apple", "signedTransaction": "<jwsRepresentation>" }` | `signedTransaction` 20–20 000 chars |
| Google | `{ "store": "google", "purchaseToken": "…", "productId": "romu_monthly" }` | `purchaseToken` 10–2 000 chars; `productId` optional (≤ 100), checked against the purchase when sent |

Unknown fields are rejected (400).

**200** (Apple, free trial started):

```json
{
  "success": true, "statusCode": 200, "message": "Purchase verified",
  "data": {
    "pending": false,
    "subscription": {
      "plan": "monthly", "status": "trial", "store": "apple", "isActive": true, "autoRenew": true,
      "startedAt": "2026-11-28T08:00:00.000Z", "currentPeriodEnd": "2026-12-05T08:00:00.000Z",
      "renewsAt": "2026-12-05T08:00:00.000Z", "endsAt": null,
      "trialEndsAt": "2026-12-05T08:00:00.000Z",
      "trial": { "day": 2, "days": 7, "endsAt": "2026-12-05T08:00:00.000Z" },
      "price": { "amountCents": 999, "currency": "EUR", "period": "month" },
      "environment": "production",
      "manageUrl": "https://apps.apple.com/account/subscriptions"
    }
  }
}
```

**202** (Google, payment pending; nothing stored yet):

```json
{ "success": true, "statusCode": 202, "message": "Purchase pending", "data": { "pending": true, "subscription": null } }
```

| Status | `message` | When / what to do |
|---|---|---|
| 200 | `Purchase verified` | saved; `data.subscription` is the current state |
| 202 | `Purchase pending` | Google pending payment: retry verify when completed |
| 400 | `Validation Error` | missing or invalid fields (`errorSources[].path` names the field) |
| 400 | `We couldn't verify this purchase: …` | invalid signature, another app (bundle ID / package name), unknown product, Google doesn't know the token |
| 401 / 403 | | not signed in / token expired: refresh and retry |
| 409 | `This purchase belongs to another Romù account` | made while signed in to another Romù account |
| 409 | `This purchase was not made from this Romù account` | no `appAccountToken` / obfuscated account ID on the purchase |
| 502 | `The store could not be reached. Please try again.` | Apple / Google API down: retry later (don't finish the Apple transaction) |
| 503 | `Purchases are not available right now` | store credentials not configured on the server |

### `POST /app/billing/restore`

- **Auth:** app user.
- **Headers:** `Authorization`, `Content-Type: application/json`.

Body (one of):

| Store | Body | Notes |
|---|---|---|
| Apple | `{ "store": "apple", "signedTransactions": ["<jws>", …] }` | after `AppStore.sync()`, the `jwsRepresentation` of `Transaction.currentEntitlements` (max 20). One is enough: the server reads all of the customer's subscriptions and transaction history from Apple. May be omitted if the account already has Apple purchases. |
| Google | `{ "store": "google", "purchaseTokens": ["…", …] }` | tokens from `queryPurchasesAsync(SUBS)` (max 20); the user's already-known tokens are re-read too |

The server re-reads every purchase from the store and links the ones that belong to this user. A purchase whose original account was **deleted** can be restored by the new account.

```json
{
  "success": true, "statusCode": 200, "message": "Purchases restored",
  "data": {
    "restored": 1,
    "skipped": [{ "id": "9000000000000001", "reason": "other_account" }],
    "subscription": { "plan": "monthly", "status": "active", "store": "apple", "isActive": true, "autoRenew": true, "…": "…" }
  }
}
```

`skipped[].reason`:
- `other_account`: belongs to another live Romù account.
- `not_linked`: no account token on the purchase.
- `not_found`: Google doesn't know the token any more.

Status codes: 200, 400, 401/403, 502, 503 (same meanings as verify).

### `GET /app/billing/subscription`: status and entitlement

- **Auth:** app user.
- **Status codes:** 200, 401.

Returns the **live** subscription, otherwise the **most recent** one (so the screen can say "Expired"), otherwise `null`:

```json
{ "success": true, "statusCode": 200, "message": "Subscription", "data": { "subscription": null } }
```

```json
{
  "success": true, "statusCode": 200, "message": "Subscription",
  "data": {
    "subscription": {
      "plan": "monthly", "status": "active", "store": "apple", "isActive": true, "autoRenew": true,
      "startedAt": "2026-11-28T08:00:00.000Z", "currentPeriodEnd": "2026-12-24T06:55:14.017Z",
      "renewsAt": "2026-12-24T06:55:14.017Z", "endsAt": null,
      "trialEndsAt": "2026-12-05T08:00:00.000Z", "trial": null,
      "price": { "amountCents": 999, "currency": "EUR", "period": "month" },
      "environment": "production",
      "manageUrl": "https://apps.apple.com/account/subscriptions"
    }
  }
}
```

**Subscription summary fields** (same object in verify, restore and `GET /app/profile`):

| Field | Meaning / UI |
|---|---|
| `plan` | `monthly` / `yearly` |
| `status` | `trial`, `active`, `cancelled`, `grace_period`, `expired`, `refunded` (below) |
| `store` | `apple` / `google` ("Billed through App Store") |
| `isActive` | **premium entitlement**: `true` while the user has access |
| `autoRenew` | will it renew |
| `startedAt` | "Started 12 Mar 2026" |
| `currentPeriodEnd` | end of the paid / trial / grace period |
| `renewsAt` | "Renews 12 Oct 2026": set only while active and auto-renewing, else `null` |
| `endsAt` | "Cancels 4 Jan" / "Ended …": set when it won't renew or has ended, else `null` |
| `trialEndsAt` | when the free trial ends / ended (`null` if there was no trial) |
| `trial` | `{ day, days, endsAt }` only while `status = trial` ("Day 2 of 7", counted in the user's timezone), else `null` |
| `price` | `{ amountCents, currency, period }`: the last charge, else the list price (EUR 7.99 = `799`) |
| `environment` | `production` / `sandbox` (TestFlight, sandbox and license-tester purchases) |
| `manageUrl` | open for "Manage in App Store" / Google Play subscription page |

### Premium entitlement

- **The rule:** a user is premium when `subscription.isActive` is `true`. That means a status of `trial`, `active`, `cancelled` or `grace_period` with `currentPeriodEnd` in the future. Sandbox purchases count too (App Review uses them).
- **There is no separate entitlement endpoint.** Read `isActive` from `GET /app/billing/subscription`, or from `GET /app/profile`, whose `subscription` is the live summary or `null`.
- **Server enforcement:** `GET /app/practices/:id` (the only response with the audio URL) is premium-gated **only when** the server has `ENFORCE_PREMIUM=true`. Without a live subscription it then returns **403** `A Romù subscription is required`. While the switch is off (the current default, because free vs premium content is still open in SPEC §10), every signed-in user gets 200.

### Trial, renewal, cancellation and expiration

| Situation | `status` | `isActive` | `autoRenew` | Notes |
|---|---|---|---|---|
| Free trial running | `trial` | ✅ | `true` | `trial.day` 1…7; no payment recorded |
| Trial, user turned auto-renew off | `trial` | ✅ | `false` | stays `trial` until it ends; `renewsAt` null, `endsAt` set |
| Trial converted / paid period | `active` | ✅ | `true` | first charge = payment `new`, then `renewal` |
| Auto-renew turned off (paid) | `cancelled` | ✅ until `currentPeriodEnd` | `false` | "Cancels 4 Jan" (`endsAt`) |
| Renewal failed, in billing grace period | `grace_period` | ✅ | | `currentPeriodEnd` = grace end; the store retries the charge |
| Period ended / billing retry without grace / Google on hold or paused | `expired` | ❌ | | resubscribing creates or updates a subscription |
| Refunded / revoked | `refunded` | ❌ | `false` | negative payment recorded |

These changes come from the stores' server notifications. The app only needs to re-read `GET /app/billing/subscription`, for example on app start and resume, and after a purchase or restore. Cancelling, changing plan and refunds happen only in the store (`manageUrl`). The backend cannot do them.

### Account deletion and subscriptions: `DELETE /users/me`

- **Auth:** app user.
- **Body:** `{ "confirm": "DELETE" }`.
- **Status codes:** 200, 400 `Type DELETE to confirm`, 401.

Deletes the account. Subscription and payment records are kept without the user, as tax records. The **store subscription is not cancelled**, so when one is still renewing the response warns about it:

```json
{
  "success": true, "statusCode": 200, "message": "Account deleted",
  "data": {
    "subscription": { "store": "apple", "plan": "monthly", "renewsAt": "2026-12-24T06:55:14.017Z", "manageUrl": "https://apps.apple.com/account/subscriptions" },
    "warning": "Your subscription is billed by Apple. Deleting the account does not cancel it: cancel it in the App Store to stop future charges."
  }
}
```

Without a renewing subscription: `"data": { "subscription": null, "warning": null }`.

### Billing error handling (summary)

| Situation | App behaviour |
|---|---|
| 401 / 403 on any billing call | refresh the token once and retry; then sign in |
| verify 400 (`We couldn't verify…`) | show "We couldn't verify this purchase"; Apple: still `finish()` (the JWS is not valid for this app) |
| verify / restore 409 | show the `message` (made from another Romù account); suggest signing in to that account |
| verify 502 / network error | keep the purchase unfinished / unacknowledged and retry later (StoreKit redelivers; the server also syncs via webhooks) |
| verify 503 | purchases unavailable on the server: retry later |
| verify 202 (Google) | show "Payment pending"; verify again when Play reports `PURCHASED` |

### Sandbox testing

- **iOS:** use Sandbox Apple Accounts (App Store Connect → Users and Access → Sandbox) or TestFlight builds. Sandbox runs on a compressed clock: a 7-day trial lasts about 3 minutes and a month about 5 minutes. Xcode's local `.storekit` testing can't be verified by the server.
- **Android:** add license testers in Play Console and install from a testing track. Renewals are accelerated: 1 month = 5 min, 1 year = 30 min, trial = 3 min.
- **What the API returns:** sandbox and test purchases come back with `"environment": "sandbox"`. They unlock premium, but they never count as earnings.
- **Webhooks:** the server's sandbox webhook URLs must be configured. Full steps are in [BILLING.md → Testing](BILLING.md#testing-with-sandbox-accounts).

---

## A3. Other app endpoints ✅

All `/app` endpoints below need a signed-in app user unless marked public. They only ever return practices that are **published and not deleted**; anything else behaves as if it doesn't exist (404 or absent from lists).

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

### `GET /app/practices/:id` (premium-gated, see A2)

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

Drafts, deleted and unknown ids are 404; a malformed id is 400; 403 when premium is enforced and the user isn't premium.

### `GET /app/practices/:id/up-next`

For the completion screen: `{ "reason": "category" | "recommended" | null, "practice": card | null }`. For a meditation, the next practice in its category's list (newest first, wrapping round to the start); otherwise, or for breathing, the newest recommended practice other than this one.

### Sessions (`/app/sessions`)

A session is one play of a practice. The app generates `clientSessionId` (a UUID) so retries and offline sync are safe: every call below is idempotent.

**`POST /app/sessions/start`** `{ "clientSessionId": "6f1c…", "practiceId": "665f…", "selectedMinutes": 3, "startedAt": "2026-11-25T08:00:00Z" }`

- `selectedMinutes`: required for breathing (1, 3 or 5), not allowed for meditations.
- `startedAt`: optional, for sessions done offline; not in the future (2 min clock drift tolerated). Defaults to now.
- Starting the same `clientSessionId` again returns the existing session; the play count goes up once per session. Reusing the id for another practice or user is 409. Unpublished practice: 404.
- Breathing sessions keep a copy of the pattern, so later admin edits don't change the completion screen.

Returns `{ clientSessionId, practiceId, status, startedAt, completedAt, listenedSeconds, selectedMinutes }`.

**`PATCH /app/sessions/:clientSessionId/progress`** `{ "listenedSeconds": 264 }`. Clamped to the audio length. Ignored (200, unchanged) once the session is completed.

**`POST /app/sessions/:clientSessionId/complete`** `{ "listenedSeconds": 860, "cyclesCompleted": 15, "pauseCount": 0, "completedAt": "2026-11-25T08:14:20Z" }`

- Meditation: `listenedSeconds` (defaults to the last progress), clamped to the audio length. Breathing: `cyclesCompleted`, `pauseCount`.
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
    { "date": "2026-11-23", "label": "M", "isToday": false, "done": true }
  ],
  "isFavorite": false,
  "upNext": { "reason": "category", "practice": { /* card */ } },
  "breathing": null  // breathing: { selectedMinutes, cyclesCompleted, pauseCount, phases }
}
```

`week` has 7 days, Monday to Sunday of the user's current week. `seconds` counted: meditation = seconds listened; breathing = `selectedMinutes × 60`. `minutes` is rounded.

**Streaks**
- **A session's day:** `localDate` is its `completedAt` in the user's timezone at completion time. Changing timezone later doesn't move past sessions.
- **Current streak:** recomputed from all completed days on every completion, so offline sessions synced late land on the right day. `currentStreak` = consecutive days ending at the latest completed day; several sessions on one day count once.
- **Best streak:** `bestStreak` = the highest of the previous best, the current streak, and the longest run in the history.
- **When read:** a streak whose last day is before yesterday (user's timezone) is returned as **0**; the stored best streak is kept.

### Favorites (`/app/favorites`)

- `PUT /app/favorites/:practiceId`: save (idempotent). Unpublished or unknown practice: 404.
- `DELETE /app/favorites/:practiceId`: remove (idempotent).
- `GET /app/favorites?type=meditation|breathing` → `{ "counts": { "all": 12, "meditation": 9, "breathing": 3 }, "practices": [ /* cards, newest saved first */ ] }`. Practices no longer published are hidden and not counted; `counts` don't depend on `type`.

### Profile (`/app/profile`)

**`GET /app/profile`**

```json
{
  "name": "Natasha Kazlauskaitė",
  "email": "natasha@example.com",
  "avatarUrl": "https://…/public/avatars/….jpg",  // or null
  "language": "en",
  "memberSince": "2026-03-12T…",
  "stats": { "currentStreak": 8, "bestStreak": 12, "totalSessions": 36, "totalMinutes": 428 },
  "subscription": null  // or the live subscription summary (A2)
}
```

- **`PATCH /app/profile`** `{ "name": "Ieva Kazlauskaitė" }` (1–100 characters, trimmed) → the profile.
- **`POST /app/profile/avatar`**: `multipart/form-data`, image in the field **`avatar`** (max 10 MB).
  - Must really be a JPG or PNG (checked by content) and at least 200×200 px.
  - It's centre-cropped, resized to 400×400 and saved as JPEG with all metadata removed. The previous avatar is deleted.
  - Returns `{ "avatarUrl": "…" }`.
- **Email change:**
  1. `POST /app/profile/email` `{ "email": "new@example.com" }` sends a code **to the new address** and returns `{ targetEmail, expiresAt }`. 409 if another account uses it; 400 if it's already yours. 20 s cooldown between sends.
  2. `POST /app/profile/email/verify` `{ "otp": "123456" }` switches the email and returns the profile. 409 if the address was taken in the meantime; 5 attempts.
- **`PATCH /app/profile/password`** `{ "oldPassword": "…", "newPassword": "…" }` (8+ characters, a number, a capital). Signs out every other device and returns a **new token pair for this device**, `{ "accessToken", "refreshToken" }`; store both.
- **`PATCH /app/profile/language`** `{ "language": "en" | "lt" }` → `{ "language": "lt" }`.

### Notification preferences

`GET /app/notifications/preferences`; `PATCH /app/notifications/preferences` with any subset (unknown fields are 400):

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

### Devices

**`PATCH /app/devices/:deviceId`**
- **`deviceId`:** the id returned by sign-in.
- **Body:** any of `{ "pushToken": "…" | null, "appVersion": "1.2.0", "osVersion": "19.2", "timezone": "Europe/Vilnius" }`. Send it whenever the push token changes.
- **Push tokens:** a push token belongs to one device only; sending a token another account registered moves it here. `pushToken: null` stops pushes to this device.
- **`timezone`:** updates the user's timezone.
- **Errors:** another user's device is 404.

### Onboarding

`PATCH /users/me/onboarding` `{ "goal": "anxiety" | "panic" | "racing_thoughts" | "anger_tension" | "sleep" | "breathwork" | "browse" }` → the user.

### Help & legal (public)

No sign-in. Language: `?lang=en|lt`, else `Accept-Language`, else English. If a translation doesn't exist yet, the English version is returned; `language` in the response says which one you got.

- `GET /app/help` → `{ "language": "en", "title": "Help & support", "subtitle": "…", "faqs": [{ "id": "audio-stops-when-locked", "question": "…", "answer": "…" }], "contact": { "email": "hello@romu.app", "responseTime": "replies within one working day" } }`
- `GET /app/legal/privacy`, `GET /app/legal/terms` → `{ "type": "privacy", "language": "en", "content": "…", "updatedAt": "…" }`. `content` is **Markdown**; `updatedAt` is the "Last updated" date to show. 404 until published (edited in the Studio).
- **Public HTML pages** (outside `/api/v1`, for the App Store Connect / Google Play privacy and terms URLs and for browsers): `GET /legal/privacy`, `/legal/privacy/lt`, `/legal/terms`, `/legal/terms/lt`. English has no suffix (`/legal/privacy/en` is 404); `Accept-Language` is ignored, so the links are stable. Same content and English fallback as the JSON (a missing LT version shows the English text with a Lithuanian note). The page shows the title and "Last updated" / "Atnaujinta" date. The Markdown is rendered on the server with `marked`: raw HTML in the source is shown as text, images as their alt text, and the result goes through DOMPurify (headings, paragraphs, lists, emphasis, code, quotes, tables, links only to `https:` / `http:` / `mailto:`). Headers: a CSP with no scripts (`default-src 'none'; style-src 'unsafe-inline'`), `nosniff`, `Referrer-Policy: no-referrer`, `Cache-Control: public, max-age=300`. 404 is an HTML page (unknown type or language, or not published). The legacy `/api/v1/settings/*` reads are removed.

---

# Part B: Admin Dashboard Integration

Content Studio endpoints, all under `/api/v1/admin`. Admins are separate `Admin` accounts. App tokens never pass admin routes (**401** `Invalid or expired token`), and admin tokens never pass app routes (**403** `Invalid or expired token`).

## B1. Admin authentication and authorization ✅

- **Access token:** 15 minutes, returned in the body. Send it as `Authorization: Bearer <adminAccessToken>` on every `/admin/*` call. It carries `kind: "admin"`, `adminId`, `role`, `sid`.
- **Refresh token:** never in a body. It's the **httpOnly cookie** `romu_admin_rt` (`SameSite=Lax`, `Secure` in production, `Path=/api/v1/admin/auth`).
- **Browser setup:** the dashboard must call the auth endpoints with credentials (`fetch(…, { credentials: 'include' })`) from an origin listed in the server's `CORS_ORIGINS`. Host the API and the dashboard under the same site (e.g. `api.romu.app` and `studio.romu.app`), or the browser won't send the cookie.
- **Authorization:** admins have a `role` (`owner` or `editor`), but **no endpoint currently restricts by role**: every active admin can call every admin endpoint. Deactivated admins (`isActive: false`) are rejected.
- **Page load:** call `POST /admin/auth/refresh` to restore the session; send the user to the login page on 401.

### `POST /admin/auth/login`

No auth. Body `{ "email": "admin@romu.app", "password": "…", "keepSignedIn": true }`.

```json
{
  "success": true, "statusCode": 200, "message": "Signed in successfully",
  "data": {
    "accessToken": "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.<payload>.<signature>",
    "admin": { "id": "6b0bcc527a69c8856035615e", "name": "Amanda", "email": "admin@romu.app", "role": "owner", "lastLoginAt": "2026-11-29T06:55:14.404Z", "lastLoginCity": "Vilnius" }
  }
}
```

- **Response header:** `Set-Cookie: romu_admin_rt=…; Max-Age=2592000; Path=/api/v1/admin/auth; HttpOnly; SameSite=Lax`.
- **`keepSignedIn`:** `true` gives a 30-day session and a persistent cookie; otherwise a 12-hour session and a browser-session cookie.
- **Status codes:**
  - 200.
  - 400 validation.
  - 401 `Invalid email or password` (the same message for an unknown email).
  - 403 deactivated admin.
  - 429 (10 / 15 min per IP).

### `POST /admin/auth/refresh`

No body; uses the cookie, rotates it, and returns `{ accessToken, admin }`.
- **401** `Not signed in` (the cookie is also cleared) when the cookie is missing, invalid or expired.
- Reusing an old cookie after rotation signs that admin out everywhere.
- Rate limit: 60 / 15 min per IP.

### `POST /admin/auth/logout`

No body; revokes the session in the cookie and clears it. Always **200** `Signed out`.

### `POST /admin/auth/forgot-password` / `POST /admin/auth/reset-password`

- **Forgot password:** `{ "email": "admin@romu.app" }` always returns 200 with the same message. An active admin gets a link `{STUDIO_URL}/reset-password?token=…`, single-use and valid for 30 minutes. 503 if `STUDIO_URL` isn't configured.
- **Reset password:** `{ "token": "<from the link>", "password": "8+ characters" }` returns 200 and revokes **every** session of that admin. 400 `This reset link is invalid or has expired…` otherwise.

## B2. Subscriptions, payments and earnings

What the dashboard needs versus what exists today:

| Feature (design page) | Status | Endpoint |
|---|---|---|
| Subscription plans (Settings → Subscription plans) | ✅ | `GET /admin/settings/plans` |
| Overview users total + 30-day trend (Overview Users card) | ✅ | `GET /admin/overview` (B5) |
| Subscription overview and statistics (Overview "312 on free trial · 972 subscribed", Users page tabs) | ✅ (M3) | `GET /admin/users/counts` (B3), `GET /admin/overview` `users.subscriptions` (B5) |
| Subscription listing with filters (Users page: plan, status, joined) | ✅ (M3) | `GET /admin/users` (B3) |
| Subscription details (Users modal: plan, trial ends, renews / ends, store, first charge) | ✅ (M3) | `GET /admin/users/:id` (B3) |
| Payment history (Earnings page: payments list, search, store / type / month filters) | ✅ (M4, owner only) | `GET /admin/payments` (below) |
| Earnings summary (gross, store fees, net, refunds per month) | ✅ (M5, owner only) | `GET /admin/earnings/summary` (below), `GET /admin/overview` `earnings` (B5) |
| CSV export (Users, Earnings) | ✅ Users (M6a), Payments (M6b), owner only | `GET /admin/users/export.csv` (B3), `GET /admin/payments/export.csv` (below) |
| Subscription management actions (change plan, cancel, refund) | ✖ not planned | Apple / Google only, by design |

### `GET /admin/settings/plans` ✅

- **Auth:** admin.
- **Status codes:** 200, 401.
- **Read-only:** prices come from server config (`editable: false`); the real prices are set in App Store Connect and Google Play Console. Prices confirmed by the client (SPEC §10): €7.99 monthly, €39.99 yearly, 7-day trial.

```json
{
  "success": true, "statusCode": 200, "message": "Subscription plans",
  "data": {
    "currency": "EUR", "trialDays": 7, "editable": false,
    "plans": [
      { "plan": "monthly", "productId": "romu_monthly", "price": 7.99, "period": "month",
        "apple": { "productId": "romu_monthly" },
        "google": { "productId": "romu_monthly", "basePlanId": "monthly", "freeTrialOfferId": "free-trial-7d" } },
      { "plan": "yearly", "productId": "romu_yearly", "price": 39.99, "period": "year",
        "apple": { "productId": "romu_yearly" },
        "google": { "productId": "romu_yearly", "basePlanId": "yearly", "freeTrialOfferId": "free-trial-7d" },
        "pricePerMonth": 3.33, "savePercent": 58 }
    ]
  }
}
```

### Subscription overview, listing and details ✅ (M3)

Served by the Users endpoints (B3): each user row carries its **current subscription** and one **Studio status**; `GET /admin/users/counts` gives the status cards. The rule is in B3 under "Current subscription and status".

### `GET /admin/payments` ✅ (M4)

`adminAuth('owner')`: **owner only** (editors get 403). Read only, not audited. Status codes: 200, 400, 401, 403.

**Query (strict: an unknown key, a repeated key or an operator object like `searchTerm[$ne]=` is a 400):**
- `searchTerm`: ≤ 100 characters, case-insensitive *contains* on `customerEmail` (regex characters are literal).
- `store`: `apple` / `google`.
- `type`: `new` / `renewal` / `refund`.
- `month`: `YYYY-MM` (UTC), the same rules as the earnings summary (not before `2020-01`, not in the future). Omitted = every month.
- `page`: 1–10 000. `limit`: 1–100, default 20.

Production payments only (D2), newest first (`occurredAt`, then `_id`), on the `{ environment, occurredAt }` index. `meta = { page, limit, total, totalPage }`.

```json
{
  "id": "…", "occurredAt": "2026-11-20T10:00:00.000Z", "type": "refund", "plan": "monthly",
  "store": "apple", "currency": "EUR", "country": "LT",
  "grossCents": -999, "storeFeeCents": -150, "netCents": -849,
  "customer": { "userId": "…", "email": "ieva@example.com", "name": "Ieva", "deleted": false }
}
```

- **Amounts (D3):** minor units of the row's own currency, never converted. Refunds are negative. Fee and net are the stored estimates (`STORE_FEE_RATE`).
- **Customer:** `email` is the `customerEmail` written at purchase time. `name` is the live user's name. **`deleted: true`** when the account is gone: the delete cascade sets `userId` to null and keeps the payment and its email (tax records), so the row shows "Deleted user". A payment whose user was never known has `email: null` and `deleted: true`.
- **Allow-list:** never `storeTransactionId`, `subscriptionId` or any token.

### `GET /admin/payments/export.csv` ✅ (M6b)

`limiter.exportLimiter` (10 / 15 min per IP) → `adminAuth('owner')` → the list's query without `page` / `limit` (strict, 400 otherwise). Streams **every** matching payment in the list's order. Same mechanics as M6a (B3): cursor with backpressure, closed on abort, connection cut on a mid-stream error, UTF-8 BOM, RFC 4180, formula escaping (`= + - @` TAB CR text gets a `'`), `text/csv; charset=utf-8`, `no-store`.

- **File name:** `romu-payments-YYYY-MM.csv` with `month`, otherwise `romu-payments-YYYY-MM-DD.csv` (UTC date).
- **Columns:** Payment ID, Date (UTC), Type, Plan, Store, Currency, Gross, Est. store fee, Est. net, Country, Customer email, Customer name, Deleted user (`yes`/`no`). Amounts are decimal numbers in the currency's own digits (a refund is `-7.99`, JPY has none).
- **Audit (D4), fail closed:** before the first byte, `entityType: 'export'`, `action: 'payments_exported'`, `entityName: 'Payments'`, `changes: { filters: { month?, store?, type?, search?: true }, rowCount: null, completed: false }`. It's updated with `rowCount` / `completed` when the stream ends. **The search term is never stored**, only `search: true` (it's usually an email). A failed audit write is a JSON 500 and nothing is sent. The feed reads "Amanda exported 10 payments" ("started a payments export" when cut off).

### `GET /admin/earnings/summary` ✅ (M5)

`adminAuth('owner')`: **owner only** (editors get 403, 2026-12-06). Read only, not audited. Status codes: 200, 400, 401, 403.

**Query (strict, anything else is a 400):** `month=YYYY-MM` (UTC), optional; the default is the current UTC month. 400 for another format, a month before `2020-01` or a future month.

```json
{
  "month": "2026-11",
  "isCurrentMonth": false,
  "range":    { "month": "2026-11", "from": "2026-11-01T00:00:00.000Z", "to": "2026-12-01T00:00:00.000Z", "partial": false },
  "previous": { "month": "2026-10", "from": "2026-10-01T00:00:00.000Z", "to": "2026-11-01T00:00:00.000Z", "partial": false },
  "feeRate": 0.15,
  "eur": {
    "current":  { "grossCents": 10994, "storeFeeCents": 1650, "netCents": 9344, "payments": 7,
                  "new": { "count": 2, "grossCents": 6998 }, "renewals": { "count": 5, "grossCents": 4995 },
                  "refunds": { "count": 1, "grossCents": -999 } },
    "previous": { "…": "the same totals for the comparison window" },
    "change":   { "netPct": -8.3, "grossPct": -8.3, "paymentsDiff": 0 }
  },
  "otherCurrencies": [
    { "currency": "GBP", "current": { "…": "totals" }, "previous": { "…": "totals" } },
    { "currency": "PLN", "current": { "…": "totals" }, "previous": { "…": "totals" } }
  ],
  "firstMonth": "2026-09"
}
```

- **Production only (D2):** sandbox payments are never counted.
- **Per currency, no FX (D3):** `eur` feeds the € cards. Every other currency with payments in either window has its own totals in `otherCurrencies` (sorted by code) and is **never** added to the € numbers. Amounts are integer minor units of their own currency.
- **Totals:** `new` / `renewals` = charges by type (count + gross). `payments` = charges only (`new.count + renewals.count`). `refunds` = refund rows, **negative** gross as stored. `grossCents` = charges + refunds. `storeFeeCents` = Σ the rows' fees (a refund row holds a negative fee). `netCents` = `grossCents − storeFeeCents`.
- **Store fees and net are estimates:** each row's fee was estimated with `STORE_FEE_RATE` when the row was written. `feeRate` is today's rate, for the label. Real payouts come from the stores' financial reports ([BILLING.md](BILLING.md#status-payments-and-money)).
- **Windows (UTC, `to` exclusive):** a past month is compared with the whole previous month. The **current month** runs from the 1st up to now (`partial: true`) and is compared with **the same elapsed time of the previous month** (Dec 1 – Dec 6 15:30 vs Nov 1 – Nov 6 15:30), capped at that month's end (Mar 31 → all of February).
- **`change`:** `netPct` / `grossPct` = `(current − previous) / previous × 100`, 1 decimal, **`null` when the previous value is 0**. `paymentsDiff` = `current.payments − previous.payments`.
- **`firstMonth`:** the month of the earliest production payment (`null` when there is none), so the month picker can start there.

### Production vs sandbox payments

- **Where `environment` comes from:** every subscription and payment has `environment: "production" | "sandbox"`. Sandbox covers Apple sandbox / TestFlight and Google test purchases.
- **Entitlement:** sandbox subscriptions **do** unlock premium. App Review needs that.
- **Earnings:** sandbox payments are **never** counted. `GET /admin/earnings/summary` and the overview `earnings` block filter `environment: "production"`, and any future earnings endpoint (M4 list, M6b export) must do the same.
- **Refunds:** stored as negative payments (`type: "refund"`) and subtracted from earnings.

### Subscription management actions

There are none, by design. Plans can only be changed, cancelled or refunded by the user in their App Store / Google Play account ("Plans can only be changed by the user in their App Store account"). Blocking a user (B3) signs them out, but **billing is unaffected**.

## B3. Users ✅

### Current subscription and status (M3)

One rule, in `adminUsers.subscription.ts` (aggregation stages shared by the list, the counts, the detail and the Overview). **Production subscriptions only** (decision D2): sandbox purchases never affect a status, a count or a plan; the detail only shows a "Sandbox" flag.

- **Current subscription:** (1) the **live** one that ends last (live = `trial`/`active`/`cancelled`/`grace_period` with `currentPeriodEnd` in the future; the same as the detail's `subscription`); else (2) the one with the latest `currentPeriodEnd` (then `startedAt`, `_id`), so ended subscriptions still show "Expired · Monthly · ended …"; else `null`. A user with a cancelled Apple monthly ending in 6 days and an active Google yearly gets the Google yearly.
- **`subscriptionStatus`** (exactly one per user, first match wins): `blocked` (`User.status` blocked; the subscription is still shown) → `on_trial` (live `trial`) → `subscribed` (live `active` / `grace_period`) → `cancels` (live `cancelled`: auto-renew off, premium until it ends) → `expired` (everything else: no production subscription, sandbox only, `expired`, `refunded`, or a premium status whose period already ended because a store update was missed).
- **`plan`:** `trial` while the current subscription is a live trial, else its `plan` (`monthly` / `yearly`, ended ones included), else `null`.

### `GET /admin/users`

- **Auth:** admin.
- **Status codes:** 200, 400 (invalid or unknown query parameter), 401.

Query parameters (strict: any other parameter, a repeated parameter, `fields`, a filter on another user field, or an operator such as `email[$ne]=`, is a **400**):

| Param | Default | Meaning |
|---|---|---|
| `searchTerm` | | case-insensitive literal search in `name` and `email`, ≤ 100 chars |
| `status` | all | account status: `active` or `blocked` (exact match) |
| `subscriptionStatus` | all | comma list of `subscribed`, `on_trial`, `cancels`, `expired`, `blocked`: 1–5 values, no duplicates (e.g. `expired,cancels`) |
| `plan` | all | `monthly`, `yearly` or `trial` (the row's `plan`) |
| `joined` | any time | `30d` (00:00Z of today − 29 days), `90d` (− 89 days) or `year` (1 Jan 00:00Z, UTC); whole UTC days as in the Overview |
| `sort` | `-createdAt` | one of `createdAt`, `lastActiveAt`, `name`, `email`; prefix `-` for descending; ties broken by `_id` |
| `page` | 1 | page number, ≥ 1 |
| `limit` | 10 | page size, **1–100** |

`meta.total` counts the filtered users. Each row is an allow-list (`adminUsers.serializer.ts`): exactly the fields below. The password hash, `appAccountToken`, `socialAccounts`, `notificationPreferences`, store ids (`originalTransactionId`) and `environment` are never returned. `avatarUrl` is a ready-to-use public URL, or `null`.

```json
{
  "success": true, "statusCode": 200, "message": "Users fetched successfully",
  "meta": { "page": 1, "limit": 10, "total": 1, "totalPage": 1 },
  "data": [
    {
      "id": "6b0bcc527a69c88560356107", "name": "Jonas", "email": "jonas@example.com",
      "emailVerifiedAt": "2026-11-29T06:55:14.095Z",
      "avatarUrl": "https://cdn.romu.app/public/avatars/3f2b6c1e-….jpg",
      "language": "en", "timezone": "Europe/Vilnius", "country": "LT", "onboardingGoal": "sleep",
      "status": "active", "blockedAt": null, "lastActiveAt": "2026-11-29T06:55:14.109Z",
      "createdAt": "2026-11-29T06:55:14.084Z",
      "stats": { "currentStreak": 0, "bestStreak": 0, "lastPracticeDate": null, "totalSessions": 0, "totalSeconds": 0 },
      "subscriptionStatus": "on_trial",
      "plan": "trial",
      "currentSubscription": {
        "plan": "monthly", "store": "apple", "status": "trial", "isLive": true, "autoRenew": true,
        "renewsAt": "2026-12-11T08:00:00.000Z", "endsAt": null, "trialEndsAt": "2026-12-11T08:00:00.000Z",
        "trial": { "day": 3, "days": 7, "endsAt": "2026-12-11T08:00:00.000Z" }
      }
    }
  ]
}
```

`country`, `onboardingGoal`, `emailVerifiedAt`, `blockedAt`, `lastActiveAt` and `avatarUrl` are `null` when not set. `stats.currentStreak` is the effective streak (0 once a day was missed in the user's timezone), as in the app.

`currentSubscription` is `null` when the user has no production subscription. `renewsAt` is set while it is live and auto-renews; otherwise `endsAt` is ("Cancels 4 Jan", "Ended 2 Sep"). `trial` ("Day 3 of 7", counted in the user's timezone as in the app) is set only for a live trial. `status` is the raw store status (`trial`, `active`, `cancelled`, `grace_period`, `expired`, `refunded`).

**Performance:** without `subscriptionStatus` / `plan` the subscription lookup runs only for the page's rows. With one of them, and for `/counts` and the Overview, it runs once per matching user (an index hit on `subscriptions { userId, status }`), so the cost grows with the number of users. That's fine up to tens of thousands of users; past ~50k, count from the subscriptions side or cache the counts.

The CSV export of the same filtered list is `GET /admin/users/export.csv` (M6a, below).

### `GET /admin/users/counts` (M3)

- **Auth:** admin. No query parameters (any parameter is a 400). Read only.
- **Response:** users per `subscriptionStatus` over **all users** (the same set as the list and its unfiltered `meta.total`); list filters don't apply. Every key is always present and `total` is their sum.

```json
{ "data": { "total": 24, "subscribed": 8, "on_trial": 2, "cancels": 1, "expired": 10, "blocked": 3 } }
```

### `GET /admin/users/export.csv` (M6a)

- **Auth:** **owner only** (`adminAuth('owner')`; editors get 403). The file holds every matching user's email.
- **Rate limit:** 10 exports per 15 minutes per IP (`limiter.exportLimiter`).
- **Status codes:** 200 (a CSV file), 400 (invalid or unknown query parameter), 401, 403, 429, 500 (nothing sent if the audit entry can't be written).
- **Query:** the list's filters and sort: `searchTerm`, `status`, `subscriptionStatus`, `plan`, `joined`, `sort`, with the same values and strictness as `GET /admin/users`. There's no paging: `page` / `limit` are a 400. The rows and their order are exactly the list's for the same query (one shared filter builder, `buildUserQuery`).
- **Response:** `Content-Type: text/csv; charset=utf-8`, `Content-Disposition: attachment; filename="romu-users-YYYY-MM-DD.csv"` (UTC date), `Cache-Control: no-store`. The body is streamed from a database cursor (500 per batch) with backpressure, so it is never held in memory whole. If the stream fails after the first byte, the connection is cut, so the download fails instead of looking complete.
- **Format:** UTF-8 **with a BOM** (Excel shows special characters correctly), RFC 4180 (comma, CRLF; a cell with `,` `"` CR/LF or leading/trailing space is quoted, with `"` doubled). **Formula-injection protection:** a text cell starting with `=` `+` `-` `@` TAB or CR gets a leading `'` (numbers are left alone). Dates are ISO 8601 UTC; an empty cell means none.
- **Columns** (built from the list row, so the file has nothing the list doesn't already serve): User ID, Name, Email, Email verified (`yes`/`no`), Account status (`active`/`blocked`), Subscription status, Plan (`monthly`/`yearly`/`trial`), Store, Renews at, Ends at, Trial ends at, Joined, Last active, Country, Language, Timezone, Total sessions, Total minutes, Current streak, Best streak, Blocked at. Never included: the avatar URL, password hash, tokens, push tokens, `appAccountToken`, `socialAccounts`, store transaction ids.
- **Audit (D4):** every export writes an `audit_logs` entry **before the first byte** (`entityType: 'export'`, a new `entityId` per export, `action: 'users_exported'`, `entityName: 'Users'`, `changes: { filters, rowCount: null, completed: false }`). `filters` holds `status`, `subscriptionStatus`, `plan`, `joined`, `sort` and, when a search was used, **`search: true`: never the search term** (it can be an email; owner, 2026-12-06; entries written before that may hold `searchTerm`). When the stream ends, the same entry gets `rowCount` and `completed` (`false` = cut off: the client aborted or an error). It never stores the exported data or any email. `GET /admin/audit-logs` reads it as "Amanda exported 24 users" ("… started a users export" when cut off).

### `PATCH /admin/users/:id/status`

- **Auth:** admin.
- **Body:** `{ "status": "blocked" | "active" }`.
- **Status codes:** 200, 400 (bad id or status), 401, 404.
- **Response:** `200 { "data": { "id": "6b0bcc527a69c88560356107", "status": "blocked", "blockedAt": "2026-11-29T06:55:14.482Z" } }`.
- **Effect:** blocking revokes all of the user's sessions at once; the store subscription keeps running. Each real change is audited (`user_blocked` / `user_unblocked`, with `changes: { status: { from, to }, name }`, where `name` is the display-name snapshot and never the email).

### `GET /admin/users/:id`

- **Auth:** admin.
- **Status codes:** 200, 400 (bad id), 401, 404.
- **Response:** the same allow-listed row as the list (`subscriptionStatus`, `plan`, `currentSubscription` included), plus:
  - `currentSubscription` also carries `productId`, `startedAt`, `cancelledAt` and `manageUrl`.
  - `subscription`: the user's **live production** subscription (status trial/active/cancelled/grace_period with `currentPeriodEnd` in the future; the latest-ending one), or `null`. The delete warning (D5) uses it. Sandbox subscriptions are never returned here (decision D2). `renewsAt` is set only while `autoRenew` is on. When it is set, it is the same subscription as `currentSubscription`.
  - `firstPayment`: the earliest **production** charge (`new` / `renewal`, refunds excluded), across all of the user's subscriptions, or `null`.
  - `favouritesCount`.
  - `lastDevice`: the device seen most recently (`platform`, `model`, `osVersion`, `appVersion`, `lastSeenAt`), or `null`. The push token is never returned.
  - `hasSandboxSubscription`: the user has any sandbox subscription (the D2 "Sandbox" badge).

```json
{
  "data": {
    "id": "6b0bcc527a69c88560356107", "name": "Jonas", "email": "jonas@example.com", "…": "row fields",
    "subscriptionStatus": "subscribed", "plan": "yearly",
    "currentSubscription": {
      "plan": "yearly", "store": "apple", "status": "active", "isLive": true, "autoRenew": true,
      "renewsAt": "2027-01-05T08:00:00.000Z", "endsAt": null, "trialEndsAt": null, "trial": null,
      "productId": "romu_yearly", "startedAt": "2026-01-05T08:00:00.000Z", "cancelledAt": null,
      "manageUrl": "https://apps.apple.com/account/subscriptions"
    },
    "subscription": {
      "store": "apple", "plan": "yearly", "status": "active", "autoRenew": true,
      "renewsAt": "2027-01-05T08:00:00.000Z", "currentPeriodEnd": "2027-01-05T08:00:00.000Z",
      "trialEndsAt": null, "manageUrl": "https://apps.apple.com/account/subscriptions"
    },
    "firstPayment": { "occurredAt": "2026-01-12T08:00:00.000Z", "grossCents": 5999, "currency": "EUR", "store": "apple", "plan": "yearly" },
    "favouritesCount": 4,
    "lastDevice": { "platform": "ios", "model": "iPhone 16", "osVersion": "19.1", "appVersion": "1.2.0", "lastSeenAt": "2026-12-05T18:00:00.000Z" },
    "hasSandboxSubscription": false
  }
}
```

### `DELETE /admin/users/:id` (M7)

- **Auth:** admin.
- **Status codes:** 200, 400 (bad id), 401, 404 (unknown or already deleted).
- **Effect:** the same hard-delete cascade as `DELETE /users/me` (`userService.deleteAccount`, one transaction): favourites, practice sessions, verification codes, devices and auth sessions are deleted, so the user is signed out at once. Subscriptions and payments are kept with `userId: null`, and the avatar file is removed after the commit. Audited in the same transaction as `user_deleted` with `changes: { name }` (no email). Can't be undone.
- **Store subscription:** **not cancelled** (only the user can, in the App Store / Google Play). Deleting is allowed anyway (decision D5). The response's `subscription` is the live production subscription read just before the delete (same shape as `GET /admin/users/:id`), or `null`. If `autoRenew` is true, the store keeps charging; the Studio warns about this before it confirms.
- **Response:** `200 { "data": { "id": "6b0bcc527a69c88560356107", "subscription": null } }`.

## B5. Overview ✅ (users block with trial/subscribed, earnings, audit log)

### `GET /admin/overview` (M1)

`adminAuth()`. No query parameters (any parameter is a 400). Read only, not audited. `earnings` is filled for the **owner** only and is `null` for editors (M5 is owner only).

```json
{
  "users": {
    "total": 24,
    "newLast30Days": 9,
    "newPrevious30Days": 10,
    "changePct": -10,
    "daily": [{ "date": "2026-11-07", "newUsers": 1, "total": 16 }, "… 30 entries, the last is today"],
    "subscriptions": { "onTrial": 2, "subscribed": 8, "cancels": 1 }
  },
  "earnings": {
    "month": "2026-12",
    "partial": true,
    "previous": { "month": "2026-11", "from": "2026-11-01T00:00:00.000Z", "to": "2026-11-06T15:30:00.001Z", "partial": true },
    "netCents": 6797,
    "previousNetCents": 2547,
    "changePct": 166.9,
    "monthly": [{ "month": "2026-01", "netCents": 0 }, "… 12 entries, the last is the current month to date"],
    "otherCurrencyCount": 1
  },
  "generatedAt": "2026-12-06T15:30:00.000Z"
}
```

- **Counted users:** `emailVerifiedAt` set, any status (blocked accounts count). The joined date is `createdAt`. Unverified signups are never counted (they are deleted after 48 h).
- **Windows (whole UTC days):** last 30 days = from 00:00Z of today − 29 days up to now (today included); previous 30 days = the 30 UTC days before that.
- `total`: all counted users now. `newLast30Days` / `newPrevious30Days`: counted users who joined in each window.
- `changePct`: `(newLast30Days − newPrevious30Days) / newPrevious30Days × 100`, rounded to 1 decimal; **`null` when `newPrevious30Days` is 0**.
- `daily`: one entry per UTC day of the last window, oldest first; `total` is the running count at the end of that day (for the sparkline), so the last entry's `total` equals `users.total`.
- `subscriptions` (M3, the "N on free trial · N subscribed" footer): the counted users per Users-page status (B3 rule: production only, blocked users count as `blocked` and so are in none of these). It differs from `GET /admin/users/counts` only by unverified users, who can't buy anything.
- `earnings` (M5, owner only; `null` for editors): the **EUR** estimated net of the current UTC month to date, with the same rules as `GET /admin/earnings/summary` for the current month (production only, compared with the same elapsed time of the previous month, `changePct` `null` when the previous net is 0). `monthly` = the EUR est. net of the last 12 UTC months, oldest first (sparkline). `otherCurrencyCount` = currencies other than EUR with payments this month (never added to the €, D3).

### `GET /admin/audit-logs` (M2)

`adminAuth()`. Read only, not audited. Every admin write is logged (practices, categories, users); this reads it back with names and a ready-made activity text. The Overview "Recently updated" table asks for the newest entry of each listed practice.

**Query (strict: any other parameter, repeated parameter or operator object is a 400):**

| Param | Values | Notes |
|---|---|---|
| `entityType` | `practice` \| `category` \| `user` \| `export` \| `legal` | optional filter (`export` = Studio CSV exports, M6; `legal` = Terms / Privacy, B9) |
| `entityId` | comma-separated ObjectIds, 1–20 | optional filter; duplicates ignored |
| `latest` | `true` \| `false` | `true` = only the newest entry of each entity; **needs `entityId`** |
| `page` | 1–10 000 | default 1 |
| `limit` | 1–50 | default 20 |

Example: `GET /admin/audit-logs?entityType=practice&entityId=<id1>,<id2>&latest=true&limit=6`

```json
{
  "meta": { "page": 1, "limit": 6, "total": 2, "totalPage": 1 },
  "data": [
    {
      "id": "6b0c…",
      "action": "cover_replaced",
      "createdAt": "2026-12-06T10:04:00.000Z",
      "actor": { "id": "6a11…", "name": "Rasel Chowdhury" },
      "entity": { "type": "practice", "id": "6b01…", "name": "Evening Calm", "deleted": false, "practiceType": "meditation" },
      "text": "Rasel updated the cover"
    }
  ]
}
```

- **Order:** newest first (`createdAt`, then `_id`). With `latest=true`, `total` counts entities, not entries.
- **Allow-list:** the stored `changes` (before/after values, media keys) is never returned. **No user email ever appears** (D4): users are named by display name only.
- **`actor`:** `adminId` null → `{ "id": null, "name": "System" }` (system writes, or the admin was deleted: SET NULL); an id with no admin → `"Deleted admin"`. `text` uses the admin's first name.
- **`entity.name`:** the live name (practice title, soft-deleted practices included; category name; user display name), else the entry's `entityName` snapshot, else older entries' names (`changes.name` string, `changes.before.name`, `changes.after.name/title`, a rename's `to`), else `"Deleted practice"` / `"Deleted category"` / `"Deleted user"`. A live user without a name → `"Unnamed user"`.
- **`entity.deleted`:** the document is gone, or the practice is soft-deleted. `practiceType` (`meditation` \| `breathing`) only for live or soft-deleted practices, else `null`.
- **`text`** = `{actor first name} {phrase}`:

| `action` | phrase |
|---|---|
| `created` / `published` / `unpublished` | created / published / unpublished |
| `audio_uploaded` | uploaded the audio · replaced the audio (there was one before) |
| `cover_replaced` | added the cover · updated the cover |
| `icon_replaced` | added the icon · updated the icon · removed the icon (category Remove) |
| `description_edited` | edited the description |
| `edited` | renamed it (only title / name + slug) · edited the details |
| `moved_category` | moved it to {category name} · changed the category (older entries) |
| `featured` / `unfeatured` | featured it / removed it from Featured |
| `recommended` / `unrecommended` | added it to Recommended / removed it from Recommended |
| `deleted` | deleted it · deleted it and moved N sessions (category move-and-delete) |
| `user_blocked` / `user_unblocked` / `user_deleted` | blocked / unblocked / deleted the account |
| `legal_published` / `legal_updated` | published / updated (`entity.name` says which: "Privacy policy (LT)") |
| anything else | made a change |

## B4. Content and settings ✅

### Settings (`/admin/settings`)

| Endpoint | Body | Notes |
|---|---|---|
| `GET /admin/settings/profile` | | the admin JSON (as in login) |
| `PATCH /admin/settings/profile` | `{ name?, email?, currentPassword? }` | changing `email` requires `currentPassword` (400 if missing or wrong); an email used by another admin is 409 |
| `PATCH /admin/settings/password` | `{ currentPassword, newPassword }` | `newPassword` 8+ chars, different from the current one. Revokes the admin's other sessions; returns `{ accessToken }` and a new refresh cookie |
| `GET /admin/settings/plans` | | see B2 |

### Legal documents (`/admin/legal/:type`)

`type` is `privacy` or `terms`.

- `GET /admin/legal/:type?lang=en|lt` (any admin) → `{ type, language, content, updatedAt, publicUrl }` for exactly that language (`content: null` if not written yet; no fallback). `publicUrl` is `{SERVER_URL}/legal/:type` (`/lt` appended for Lithuanian), or `null` when `SERVER_URL` isn't set.
- `PUT /admin/legal/:type` `{ "content": "…markdown…", "language": "lt" }` (`language` defaults to `en`) → same shape, message "Document published". **Owner only** (editors 403, B9). **Direct publish**, no drafts: live immediately at `GET /app/legal/:type` and the public `/legal/:type` page. The content is cleaned first (CRLF → LF, control characters other than tab/newline removed, trimmed; empty after that → 400). Saving the same text again is a **no-op**: nothing is written, no audit entry, `updatedAt` ("Last updated") stays. Otherwise the document and its audit entry commit in one transaction: `entityType: 'legal'`, `entityId` = the document, `action: 'legal_published'` (first save of that document + language) or `'legal_updated'`, `entityName: "Privacy policy (LT)"` / `"Terms of use (EN)"`, `changes: { type, language, length: { from, to } }`. **The text is never stored in the audit log.**

### Meditation & Breathing (`/admin/practices`)

Drafts and published practices; soft-deleted ones are gone (404, not listed, not counted). Every write sets `updatedBy` and writes audit entries in the same transaction.

**`GET /admin/practices?type=meditation|breathing&search=&categoryId=&status=all|published|draft&page=1`**
- **Order and paging:** 8 per page, most recently updated first.
- **`type`:** defaults to `meditation`.
- **`search`:** matches title or narrator for meditations, and title or subtitle for breathing.
- **`categoryId`:** applies to meditations.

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

`counts` are the header and tab numbers (all live practices, ignoring the filters); `meta.total` is the filtered total.

**`GET /admin/practices/:id`**: the edit screen. It includes `createdAt`, `updatedAt`, `playCount` and `publishedAt`, and for meditations `meditation.audio = { fileName, sizeBytes, codec, bitrateKbps, durationSeconds, previewUrl }` (signed for 15 min) and `coverUrl`. For breathing it returns `breathing = { subtitle, pattern, sessionLengthsMinutes, iconUrl, icon }`, where `icon = { url, fileName, sizeBytes, width, height, format }` or `null`.

**`POST /admin/practices`** (201) and **`PATCH /admin/practices/:id`**: both return `{ practice: <detail>, replacedFeatured: { id, title } | null }`.

| Field | Meditation | Breathing | Rules |
|---|---|---|---|
| `type` | `meditation` | `breathing` | create only |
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

- **Publishing:** a meditation needs uploaded audio **and** a cover; otherwise 400. `publishedAt` is set on the first publish only. Unpublishing is always allowed.
- **Featured:** only one practice is featured. Turning it on un-features the current one and returns it as `replacedFeatured`.
- **Other type's fields:** 400.

**`DELETE /admin/practices/:id`**: soft delete (clears featured and recommended).

**`POST /admin/practices/bulk`**: body `{ "action": "publish" | "unpublish" | "delete", "ids": ["…"] }` with 1–100 ids. Returns `{ action, updated: [ids], skipped: [{ id, reason }] }`. Reasons: `not_found`, `needs_audio`, `needs_cover`, `already_published`, `already_draft`.

**Files** (multipart, one file each, return the practice detail):

| Endpoint | Field | Accepts |
|---|---|---|
| `PUT /admin/practices/:id/audio` (meditation) | `audio` | M4A / MP3 / AAC (magic bytes + ffprobe), up to 200 MB; 413 if larger |
| `PUT /admin/practices/:id/cover` (meditation) | `cover` | JPG / PNG ≥ 1200×1500, ≤ 15 MB → 1200×1500 JPEG |
| `PUT /admin/practices/:id/icon` (breathing) | `icon` | sanitized SVG (square) or square PNG ≥ 96 px, ≤ 1 MB |

### Categories (`/admin/categories`)

Category JSON: `{ id, name, description, slug, iconUrl, icon, color, sortOrder, sessions: { published, draft, total }, updatedAt }`.

| Endpoint | Body | Notes |
|---|---|---|
| `GET /admin/categories` | | Library order |
| `GET /admin/categories/:id` | | |
| `POST /admin/categories` | `{ name, description?, color?, sortOrder? }` | 201; `name` 1–20, `description` ≤ 60, `color` `#RRGGBB`; slug generated and kept unique |
| `PATCH /admin/categories/:id` | any of the above | renaming regenerates the slug |
| `PUT /admin/categories/:id/icon` | multipart `icon` | SVG (sanitized, square) or square PNG ≥ 96 px, ≤ 1 MB |
| `DELETE /admin/categories/:id/icon` | | removes the icon |
| `DELETE /admin/categories/:id` | | **409** while any practice uses it (soft-deleted ones included) |
| `POST /admin/categories/:id/move-and-delete` | `{ "targetCategoryId": "…" }` | moves every practice to the target, then deletes; returns `{ movedCount, target }`; 400 for the same or an unknown target |

### Audit log

Every Studio write adds `audit_logs` entries (`adminId`, `entityType`, `entityId`, `action`, `changes` as `{ field: { from, to } }`). Actions:
- `created`, `published` / `unpublished`, `featured` / `unfeatured`, `recommended` / `unrecommended`
- `description_edited`, `moved_category`, `edited`
- `audio_uploaded`, `cover_replaced`, `icon_replaced`
- `deleted`, `user_blocked` / `user_unblocked`, `user_deleted`
- `users_exported` (`entityType: export`, M6a) and `payments_exported` (M6b): `changes = { filters, rowCount, completed }`, no data. A search is stored as `search: true`, never the term (since 2026-12-06; older `users_exported` entries may hold `searchTerm`)

- `legal_published` / `legal_updated` (`entityType: legal`, B9): `changes = { type, language, length: { from, to } }`, never the text

Read them with `GET /admin/audit-logs` (M2, above).

---

# Store webhooks (server-to-server)

Called by Apple and Google, not by the apps or the dashboard. They're authenticated by signature, not by a user token, and aren't rate-limited.

| Endpoint | Auth | Responses |
|---|---|---|
| `POST /api/v1/webhooks/apple` | App Store Server Notifications V2 `{ "signedPayload": "<JWS>" }`, verified against Apple's root CA and the bundle ID | 200 `Received` / `Already received` (duplicate), 400 invalid signature or another app |
| `POST /api/v1/webhooks/google` | Pub/Sub push with a Google-signed OIDC `Authorization: Bearer` token (audience + service account checked) | 200 `Received` / `Already received` (also for other packages, ignored), 400 not a Pub/Sub message, 401 bad token |

Each notification is stored first, answered 200, then processed by re-reading the subscription from the store. Setup: [BILLING.md](BILLING.md#webhook-urls).

# Rate limits

Per 15 minutes:

| What | Limit |
|---|---|
| Signed-in requests | 600 per user (or per admin) |
| Anonymous requests | 100 per IP |
| Login and social sign-in (app and admin) | 10 per IP |
| Signup and email-change requests | 10 per IP |
| OTP verify, one shared bucket (signup verify, forgot-password OTP match, email-change verify, admin reset-password) | 10 per IP |
| OTP resend | 3 per IP |
| Forgot password (app and admin) | 5 per IP |
| Contact form | 5 per IP |
| Admin session refresh | 60 per IP |

Store webhooks are exempt. Over the limit: 429.

# Missing APIs for integration

| Client | Missing | Notes |
|---|---|---|
| Admin Dashboard | Overview "Recently updated" (audit log read) | entries are already written |
| Admin Dashboard | Admin delete of a user ("Delete account & data" in the user modal) | `userService.deleteAccount` exists; no admin route |
| Mobile App | none required for billing | entitlement = `subscription.isActive`; a dedicated entitlement endpoint is not needed |
