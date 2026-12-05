# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Romù source of truth: `docs/SPEC.md` = meaning and business rules; `docs/SCHEMA.md` = the Mongo shape (collections, embedded docs, fields, indexes, delete cascades); `docs/designs/` = app + Content Studio PDFs; `docs/API.md` = app and Studio endpoint contracts (update it with any endpoint change). Build models from SCHEMA.md; if it and SPEC.md disagree, ask. Follow the existing patterns in this repo; do not introduce new frameworks unless asked. `docs/SPEC.md` §10 lists open product questions: ask, don't guess.

## Decisions
1. **MongoDB + Mongoose stay.** SCHEMA.md maps SPEC.md: tables → collections, FKs → `ObjectId` refs, 1:1 detail tables → embedded subdocuments (`practices.meditation` / `practices.breathing`), ON DELETE rules → explicit cleanup in the service layer. Multi-document writes marked ⚛ in SCHEMA.md use transactions, so MongoDB must be a replica set (`docker compose up -d` locally).
2. **Billing is Apple/Google in-app purchases** mirrored from store notifications, per the spec. Stripe has been removed; don't reintroduce it.
3. **Admins are a separate `Admin` model** with their own sessions, secret and `adminAuth`. `User` has no `role`: every user is an app user.
4. **Job-portal code is gone** (jobs, applications, candidates/employers, chat, Socket.IO, Stripe, OpenAI CV parsing, Staff Secure branding). Push notifications will be rebuilt with FCM.

## Commands
```bash
docker compose up -d # MongoDB 8 single-node replica set on host port 27018
npm run dev          # ts-node-dev src/server.ts
npm test             # jest; one file: npx jest tests/models/models.test.ts, one test: -t "name"
npm run typecheck    # tsc for src and tests
npm run seed         # idempotent sample data from the designs, privacy policy + owner Admin (src/app/DB/seed.ts)
npm run migrate:admins # idempotent: legacy role:'admin' users -> admins
npm run migrate:rehash-owner # dry run (default); :apply re-hashes the owner admin to BCRYPT_SALT_ROUNDS (same password)
npm run check:bcrypt-costs   # read-only: DB host/name + hash counts per bcrypt cost
npm run build        # tsc -> dist/;  npm run start:prod runs dist/server.js
npm run lint         # eslint
docker build -t romu-api .   # production image (README "Deployment")
```
Tests live in `tests/` (Jest + ts-jest). `globalSetup` starts an in-memory MongoDB 8 replica set, so transactions work; each file connects with `tests/helpers/db.ts`, and `tests/setup/env.ts` pins secrets so `.env` is never read. Mock `utils/eamilNotifiacation` instead of sending mail.

## Architecture
Express 4 + TypeScript (strict, CommonJS). `src/server.ts` connects Mongo, creates the owner Admin if none exists (`DB/createDefaultAdmin.ts`), starts jobs and HTTP, and shuts down cleanly on SIGTERM; `src/app.ts` wires middleware. Code lives in `src/app/`.

Each feature is `src/app/modules/<name>/` with **route → controller → service → model**:
- `x.route.ts`: an Express `Router` chaining per-route middleware in this order: `limiter`, `auth()` or `adminAuth(...roles)`, Multer `upload.single/fields`, `parseData()`, `validateRequest(schema)`, controller. Register it in `routes/index.ts` (`moduleRoutes`, mounted at `/api/v1`).
- `x.controller.ts`: each handler is wrapped in `catchAsync` and replies with `sendResponse(res, { statusCode, success, message, meta?, data })`. No logic and no DB calls here.
- `x.service.ts`: business logic and Mongoose. Fail with `throw new AppError(httpStatus.X, 'message')`.
- `x.model.ts` / `x.interface.ts` / `x.validation.ts` (Zod) / `x.constants.ts`.
- Controllers and services each export one object (`export const userService = { ... }`).

Shared pieces:
- **Validation:** `validateRequest` parses `{ body, params, query, files, file, cookies }`, so schemas are `z.object({ body: …, params: …, query: … })`. It validates only (coerced values aren't written back). Zod 4, with Zod 3's default messages restored in `utils/zodMessages.ts` (the apps match on them; `tests/validationShape.test.ts` pins the 400 bodies): use `requiredError('…')` instead of `required_error` and `{ error: … }` instead of `errorMap`. For multipart, the client sends JSON in a `data` field and `parseData()` swaps it into `req.body`.
- **App content** (`modules/appContent`, `/api/v1/app`, documented in `docs/API.md`): every app query starts from `PUBLISHED_FILTER` (practice.constants) and every list returns `toPracticeCard` from `practice/practice.serializer.ts`; don't hand-build practice JSON. Gate premium-only responses with `requirePremium` (no-op unless `ENFORCE_PREMIUM=true`).
- **Errors:** `middleware/globalErrorhandler.ts` normalizes Zod, Mongoose (validation/cast/11000) and Multer errors plus `AppError` into `{ success:false, message, errorSources }`. `err` and `stack` are only included when `NODE_ENV=development`.
- **Auth (app):** `auth()` reads `Authorization: Bearer` or a `token` header (via `getTokenFromRequest`), verifies the 15-min access JWT, requires its session (`sid`) to be live in `auth_sessions`, rejects blocked users and any token with `kind`/`purpose`, and sets `req.user` to the decoded payload (`userId`, `sid`, …), not the user document.
- **Auth (Studio):** routes under `/api/v1/admin` use `adminAuth(...roles)` (`JWT_ADMIN_ACCESS_SECRET`, `kind: 'admin'`, live `admin_sessions` row, `Admin.isActive`, role from the DB) and read `req.admin` (`adminId`, `role`, `sid`). The admin refresh token lives only in the httpOnly cookie (`adminAuth/adminAuth.cookie.ts`). Every admin write records `auditLogService.record(adminId, entries, session)` inside the write's transaction.
- **Sessions** (`authSession.service`): every sign-in path (login, signup verify, `POST /auth/social`) ends in `createSession(user, { device, rememberMe, timezone })`. Refresh tokens are opaque, stored hashed, rotated on `POST /auth/refresh` with reuse detection (rules in SCHEMA.md). To sign someone out, revoke sessions (`revokeSession` / `revokeAllSessions`); never rely on access-token expiry.
- **Token purposes:** signup and password-reset tokens share the access secret and carry a `purpose` claim (`TOKEN_PURPOSE` in `utils/tokenManage.ts`). Every step checks it, and `auth()` rejects any token with a purpose. Keep this for any new OTP/token flow.
- **Apple/Google:** `auth/socialAuth.verify.ts` verifies identity tokens (audiences from `APPLE_CLIENT_IDS` / `GOOGLE_CLIENT_IDS`); tests mock that module, never the network.
- **Sessions & streaks** (`modules/practiceSession`): day maths lives in `streak.ts` (pure, `'YYYY-MM-DD'` in the user's timezone). Show streaks only through `effectiveCurrentStreak` (0 once a day was missed). Services take an optional `now` so tests control "today" without fake timers.
- **Account deletion:** always `userService.deleteAccount` (one transaction, SCHEMA.md cascade). Add new user-owned collections to it. Scheduled jobs live in `src/app/jobs/` (node-cron, started by `server.ts`); register new ones with `runJob` so `job_locks` runs each tick on one instance only.
- **Rate limits:** `utils/limiter.ts`, skipped when `NODE_ENV=test`. The global limiter counts signed-in requests per user or admin (600 / 15 min) and anonymous ones per IP (100); auth/OTP limiters are per IP. Set `TRUST_PROXY` behind a reverse proxy. Put user input into email HTML only through `utils/escapeHtml.ts`.
- **Lists:** `builder/QueryBuilder.ts`: `new QueryBuilder(Model.find(), req.query).search(fields).filter().sort().paginate().fields()`, then `.modelQuery` and `.countTotal()` for `meta`.
- **Models:** one folder per collection in SCHEMA.md (`x.model.ts` / `x.interface.ts` / `x.constants.ts`), each with an explicit `collection` name; enums live in constants. `User.password` (and `Admin.password`) is `select:false` and hashed in `pre('save')`, so set it on a document and `save()`, never via `updateOne`. Hash secrets only with `utils/passwordHash.ts` (`hashSecret`, cost from `BCRYPT_SALT_ROUNDS`); every password sign-in calls `upgradePasswordHash` after a successful check, so cost changes migrate on their own. Accounts are hard-deleted (no `isDeleted`). New models go in `tests/helpers/models.ts` so index tests cover them.
- **Verification codes:** `otp.service` issues, verifies and consumes hashed 6-digit codes (`verification_codes`, 5 attempts, 20 s resend cooldown). Signup creates an unverified user; login needs `emailVerifiedAt`.
- **Media / uploads** (`src/app/storage`, README "Media storage"): take images with `memoryUpload(field, maxBytes)` and check/re-encode them with `utils/image.ts` (`processCover`, `processIcon`; SVGs only through `utils/svgSanitizer.ts`), then `saveMedia(MEDIA_FOLDERS.x, ext, buffer, contentType)`. Large files (audio) use `diskUpload` (temp file, deleted when the response ends or the client aborts; stale ones swept at startup), `utils/audioProbe.ts` (magic bytes + ffprobe) and `saveMediaFile` (streamed). The DB stores the returned **key** (fields keep their SCHEMA.md `*Url` names); serializers call `toPublicMediaUrl` (public/) or `toSignedMediaUrl` (private/ audio, 15 min, premium-gated routes only). Delete with `deleteMedia` after the replacement is saved. Never store URLs or write files directly; tests use the local driver in the OS temp dir.
- **Profile & settings** (`modules/profile`, `userDevice`, `help`): app-user screens under `/app/profile`, `/app/notifications`, `/app/devices`; `/app/help` and `/app/legal/:type` are public and resolve language with `utils/language.ts` (en fallback). Help FAQ lives in `help/help.content.json`.
- **Content Studio** (`modules/adminAuth`, `adminSettings`, `adminUsers`, `studioPractice`, `studioCategory`, `setting/setting.admin.route.ts`): routes under `/admin/*`, all `adminAuth()`. Practice/category writes run in one transaction with their audit entries; uploads save the new file first, reference it, then `deleteMedia` the old one (delete the new one if the DB step fails). Studio lists exclude soft-deleted practices; app lists use `PUBLISHED_FILTER`.
- **Billing** (`modules/billing`, `storeNotification`, docs/BILLING.md): only `apple.client.ts` / `google.client.ts` talk to the stores (tests mock them). Store data → `billing.mapping.ts` (pure) → `applyStoreState` in `billing.sync.ts` (one transaction: subscription upsert + payments). Always re-read state from the store, never trust a payload alone. Money is integer minor units (`billing/money.ts`).
- **Email:** `utils/mailSender.ts` `sendEmail(to, subject, html)`; templates in `utils/eamilNotifiacation.ts`. There's no queue: background work is `process.nextTick` fire-and-forget.
- **Config:** read env only via `src/app/config/index.ts`. `.env` is git-ignored; keep `.env.example` keys-only.
- **`GET /`:** monitoring page behind HTTP Basic auth (`middleware/monitorAuth.ts`, `MONITOR_USERNAME`/`MONITOR_PASSWORD`).

## Security
- `server.ts` once contained an injected backdoor (base64 URL → fetch → `eval`). Treat any `eval`, `new Function`, decoded URLs or fetch-then-execute code as malicious, and flag it.
- Credentials from the pre-git `.env` should be treated as leaked and rotated.

## Known issues
- Apple nonce is optional until the app sends one; then set `APPLE_REQUIRE_NONCE=true`.
- `mailSender.ts` hardcodes the GoDaddy SMTP host.
