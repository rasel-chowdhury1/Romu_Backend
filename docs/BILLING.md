# Romù billing: Apple and Google subscriptions

Romù Premium is sold only through the App Store and Google Play. The backend never charges anyone: it verifies purchases with the stores, mirrors their state into `subscriptions` and `payments` (SPEC §4, SCHEMA.md), and decides who is premium.

- [How it works](#how-it-works)
- [What the apps must do](#what-the-apps-must-do)
- [App Store Connect setup](#app-store-connect-setup)
- [Google Play Console setup](#google-play-console-setup)
- [Environment variables](#environment-variables)
- [Webhook URLs](#webhook-urls)
- [Testing with sandbox accounts](#testing-with-sandbox-accounts)
- [Status, payments and money](#status-payments-and-money)
- [Operations and troubleshooting](#operations-and-troubleshooting)

## How it works

```
App ──GET /app/billing/config──▶ API        plans, product ids, the user's appAccountToken (UUID)
App ──purchase (with that UUID)──▶ Store
App ──POST /app/billing/verify──▶ API ──▶ Store API (current state) ──▶ subscriptions + payments
Store ──server notification──▶ POST /api/v1/webhooks/{apple|google}
                                 └─ stored in store_notifications, 200, then re-read from the store
App ──POST /app/billing/restore──▶ API ──▶ Store API (all of the customer's subscriptions)
```

- **Linking:** every user has an `appAccountToken` (UUID). The app passes it to the store with each purchase, so every store event can be matched to the user even if the app never calls us. A purchase carrying another live user's token is refused.
- **The store is the source of truth:** the app's copy of a purchase only identifies it. On verify, restore and every notification the backend asks the store for the subscription's current state. Duplicate or out-of-order notifications therefore end in the same state.
- **Premium** = a subscription in `trial`, `active`, `cancelled` or `grace_period` whose `currentPeriodEnd` is in the future. `requirePremium` applies it only when `ENFORCE_PREMIUM=true`.

## What the apps must do

### iOS (StoreKit 2 only, iOS 15+)

StoreKit 1 receipts (`verifyReceipt`) are **not** supported.

1. Call `GET /app/billing/config` and keep `appAccountToken`.
2. Purchase with it:
   ```swift
   let token = UUID(uuidString: config.appAccountToken)!
   let result = try await product.purchase(options: [.appAccountToken(token)])
   ```
3. On `.success(let verification)`, send `transaction.jwsRepresentation` (`verification.jwsRepresentation`) to `POST /app/billing/verify` as `{ "store": "apple", "signedTransaction": "…" }`. Call `transaction.finish()` once the API answers 200.
4. Listen to `Transaction.updates` for the app's lifetime and send each update the same way (renewals, Ask to Buy approvals, purchases made on another device).
5. **Restore purchases:** `try await AppStore.sync()`, then send the `jwsRepresentation` of each `Transaction.currentEntitlements` (or `Transaction.all`) to `POST /app/billing/restore` as `{ "store": "apple", "signedTransactions": ["…"] }`. One is enough; the backend reads the rest from Apple.
6. "Manage in App Store": open the `manageUrl` from the subscription summary, or use `AppStore.showManageSubscriptions(in:)`.

### Android (Play Billing Library 7+)

1. Call `GET /app/billing/config` and keep `appAccountToken`.
2. Launch the purchase with it:
   ```kotlin
   BillingFlowParams.newBuilder()
     .setProductDetailsParamsList(listOf(productParams)) // with the offer token of the plan / trial
     .setObfuscatedAccountId(config.appAccountToken)
     .build()
   ```
3. For each purchase in `onPurchasesUpdated` with `PURCHASED` state, send `{ "store": "google", "purchaseToken": "…", "productId": "romu_monthly" }` to `POST /app/billing/verify`. The backend acknowledges the purchase; the app doesn't have to (doing both is harmless). A `PENDING` purchase answers **202**: show "pending" and send it again when it completes.
4. **Restore purchases:** `queryPurchasesAsync(SUBS)` and send all tokens to `POST /app/billing/restore` as `{ "store": "google", "purchaseTokens": ["…"] }`.

## App Store Connect setup

1. **Agreements:** the Paid Apps agreement must be active (Business → Agreements). Join the **App Store Small Business Program** for the 15 % commission that `STORE_FEE_RATE` assumes.
2. **Subscriptions** (your app → Monetization → Subscriptions):
   - One subscription group, e.g. **Romù Premium**.
   - Two auto-renewable subscriptions in it. The product IDs must be exactly:

     | Product ID | Duration | Price |
     |---|---|---|
     | `romu_monthly` | 1 month | €7.99 (client confirmed) |
     | `romu_yearly` | 1 year | €39.99 (shown as €3.33/month) |
   - On each: **Introductory Offer → Free → 7 days**, for new subscribers.
   - Turn on **Billing Grace Period** (Subscriptions → Billing Grace Period), so a failed renewal keeps access while Apple retries (`grace_period`).
3. **App Store Server Notifications** (App Information → App Store Server Notifications): version **2**, production URL and sandbox URL as in [Webhook URLs](#webhook-urls).
4. **In-App Purchase key** (Users and Access → Integrations → In-App Purchase): generate a key and download the `.p8` once.
   - `APPLE_ISSUER_ID` = the issuer ID shown on that page
   - `APPLE_KEY_ID` = the key's ID
   - `APPLE_PRIVATE_KEY` = the `.p8` file contents (newlines may be written as `\n`)
5. `APPLE_BUNDLE_ID` = the app's bundle ID; `APPLE_APP_APPLE_ID` = the numeric **Apple ID** under App Information (required to verify production transactions).

## Google Play Console setup

1. **Payments profile** set up. Google's service fee for auto-renewing subscriptions is 15 % from the first day, which `STORE_FEE_RATE` assumes.
2. **Subscriptions** (Monetize with Play → Products → Subscriptions). The IDs must match `SUBSCRIPTION_PLAN_CONFIG` exactly:

   | Subscription (product ID) | Base plan ID | Base plan | Offer ID | Offer |
   |---|---|---|---|---|
   | `romu_monthly` | `monthly` | auto-renewing, billing period 1 month, €7.99 | `free-trial-7d` | new customer acquisition, eligibility "Never had this subscription", phase: **Free trial, 7 days** |
   | `romu_yearly` | `yearly` | auto-renewing, billing period 1 year, €39.99 | `free-trial-7d` | same |

   Activate both base plans and both offers. On each base plan, turn on the grace period (e.g. 7 days) and account hold. Account hold maps to `expired`, meaning no access.
3. **API access:**
   1. In Google Cloud, enable **Google Play Android Developer API** for the linked project.
   2. Create a service account and a JSON key.
   3. In Play Console → Users and permissions, invite the service account's email with **View financial data** and **Manage orders and subscriptions** for the app.
   4. Put the JSON key on one line in `GOOGLE_SERVICE_ACCOUNT_JSON`. Permissions can take up to 24 h to apply.
4. **Real-time developer notifications:**
   1. In Google Cloud Pub/Sub, create a topic, e.g. `play-rtdn`. Grant `google-play-developer-notifications@system.gserviceaccount.com` the **Pub/Sub Publisher** role on it.
   2. Create a service account for push authentication, e.g. `rtdn-push@<project>.iam.gserviceaccount.com`, and grant the Pub/Sub service agent (`service-<project-number>@gcp-sa-pubsub.iam.gserviceaccount.com`) **Service Account Token Creator** on it.
   3. Create a **push** subscription on the topic:
      - Endpoint: the Google webhook URL.
      - **Enable authentication** with that service account.
      - **Audience:** the same URL.
      - Set `GOOGLE_PUBSUB_SERVICE_ACCOUNT` to that service account's email and `GOOGLE_PUBSUB_AUDIENCE` to the audience.
   4. In Play Console → Monetize with Play → Monetization setup → **Real-time developer notifications**, enter `projects/<project>/topics/play-rtdn`, then click **Send test notification**. It arrives as a `TEST` row in `store_notifications`.
5. `GOOGLE_PACKAGE_NAME` = the app's package name.

## Environment variables

| Variable | What |
|---|---|
| `APPLE_BUNDLE_ID` | iOS bundle ID; transactions and notifications for other apps are rejected |
| `APPLE_APP_APPLE_ID` | numeric App Store app ID (production verification) |
| `APPLE_ISSUER_ID`, `APPLE_KEY_ID`, `APPLE_PRIVATE_KEY` | In-App Purchase key for the App Store Server API |
| `APPLE_ENVIRONMENT` | `production` (default; also accepts sandbox purchases, which App Review uses) or `sandbox` (staging servers: sandbox only) |
| `GOOGLE_PACKAGE_NAME` | Android package name; other packages are rejected / ignored |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | service account key (one line) for the Android Publisher API |
| `GOOGLE_PUBSUB_AUDIENCE` | audience of the push subscription's OIDC token (the webhook URL) |
| `GOOGLE_PUBSUB_SERVICE_ACCOUNT` | email of the push subscription's service account |
| `STORE_FEE_RATE` | estimated store fee for earnings, default `0.15` |

Apple's root certificates are built in (`billing/appleRootCerts.ts`, fingerprint-checked at load). Production also does online OCSP revocation checks.

## Webhook URLs

With the API at `https://api.romu.app`:

| Store | URL | Authenticated by |
|---|---|---|
| Apple (production and sandbox URL) | `https://api.romu.app/api/v1/webhooks/apple` | the JWS signature chain to Apple's root CA, plus the bundle ID |
| Google (Pub/Sub push endpoint and audience) | `https://api.romu.app/api/v1/webhooks/google` | Google-signed OIDC token (audience + service account email) |

Both must be reachable over HTTPS without any extra auth, and are exempt from the per-IP rate limit. A staging server can use its own URLs: Apple's sandbox URL, and a second Pub/Sub subscription on the same topic.

## Testing with sandbox accounts

### Apple
- Create **Sandbox Apple Accounts** in App Store Connect → Users and Access → Sandbox. Sign in on the device under Settings → App Store → Sandbox Account. Use a TestFlight or Xcode build signed for the app; TestFlight purchases are always sandbox.
- **Sandbox runs on a compressed clock:** a 7-day trial lasts about 3 minutes and a month about 5 minutes. Renewals stop after 12. You can change the rate and clear purchase history on the sandbox account.
- Sandbox purchases are stored with `environment: sandbox`. They unlock premium, but they never count as earnings.
- Point the **sandbox** notification URL at the server you're testing. Apple can send a test notification: call `POST /inApps/v1/notifications/test` on the App Store Server API, which arrives as `TEST`.
- Xcode's local StoreKit testing (a `.storekit` configuration file) signs transactions with a local certificate. The server can't verify those, so test against the real sandbox.

### Google
- Add testers under Play Console → Setup → **License testing**, and install from an internal testing track.
- **Test purchases are flagged:** they show "Test card, always approves" and come back with `testPurchase`, so they're stored as `environment: sandbox`.
- **Renewals are accelerated:** 1 month renews every 5 minutes, 1 year every 30 minutes, and free trials last 3 minutes. Subscriptions stop after 6 renewals.
- Use the test cards **Slow test card, approves/declines after a few minutes** to see `pending` (202) and the grace period / account hold.
- Cancel or refund from Play Console → Order management to see `cancelled` / `refunded`; refunds also show up in the daily voided-purchases job.

### Automated tests
`tests/billing/*` mock the two store clients (`apple.client.ts`, `google.client.ts`) and cover trial, conversion, renewal, cancel → expire, grace, refund, duplicates, out-of-order delivery, other user's purchase, restore, sandbox exclusion, invalid signatures and the retry job. `tests/billing/config.test.ts` also runs the **real** Apple verifier against forged JWS.

## Status, payments and money

| Store state | `status` | Premium |
|---|---|---|
| Apple status 1 / Google `ACTIVE`, in the free-trial phase (auto-renew on **or off**) | `trial` | yes |
| active, auto-renew on | `active` | yes |
| active, auto-renew off (Google `CANCELED` before expiry) | `cancelled` ("Cancels 4 Jan") | until `currentPeriodEnd` |
| Apple 4 / Google `IN_GRACE_PERIOD` | `grace_period` (`currentPeriodEnd` = grace end) | yes |
| Apple 2 / 3 (billing retry without grace), Google `EXPIRED`, `ON_HOLD`, `PAUSED` | `expired` | no |
| Apple 5 or a revocation date, Google `REVOKED` / voided with access removed | `refunded` | no |

- **One row per store subscription,** keyed by `originalTransactionId`: Apple's original transaction ID or Google's purchase token. A Google resubscribe or plan change creates a new token, and the old row becomes `expired`.
- **Payments:**
  - One row per charge, unique by `storeTransactionId` (Apple `transactionId`, Google order ID).
  - A subscription's first paid charge is `new`; this includes a trial converting to paid. Later charges are `renewal`. If an earlier charge is recorded late, the types are corrected so that it becomes the `new` one.
  - A free-trial start writes no payment.
  - A refund is a `refund` row with storeTransactionId `<charge>:refund` and the negative of the charge's gross, fee and net.
- **Amounts:**
  - Stored in the currency's minor unit (`grossCents`; JPY has none).
  - Apple prices arrive in milliunits; Google's are the base plan's recurring price.
  - `storeFeeCents = round(gross × STORE_FEE_RATE)` and `netCents = gross − fee`.
  - **These are estimates.** Real payouts (exchange rates, taxes, the exact commission) come from App Store Connect → Payments and Financial Reports and from Play Console → Download reports → Financial.
- **Sandbox:** `payments.environment` is copied from the subscription. Earnings (`GET /admin/earnings/summary`, the overview `earnings` block) count `production` only.
- **Account deletion:** subscriptions and payments are kept with `userId: null` (tax records). `DELETE /users/me` warns when a store subscription is still renewing, because deleting the account does not cancel it.

## Operations and troubleshooting

- **`store_notifications`:** every webhook that passed verification is in this collection. Unprocessed rows have `processedAt: null`, the last failure in `error`, and the number of tries in `attempts`.
- **Jobs** (`job_locks`, one instance per run):
  - Every 10 minutes: retries unprocessed notifications older than a minute, up to 10 attempts. A bad signature or unknown product fails permanently and isn't retried.
  - Daily at 03:30: Google Voided Purchases API, last 7 days. Refunds whose notification was missed are recorded as `voided:<orderId>` notifications.
- **A user says they paid but aren't premium:** check `subscriptions` for their `userId`, and `store_notifications` for errors. Then ask them to tap **Restore purchases**, which re-reads everything from the store.
- **"This purchase belongs to another Romù account" (409):** the purchase was made while signed in to a different Romù account. It can only be restored from that account. If that account was deleted, it can be restored from any account.
