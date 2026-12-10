# Romù Backend

REST API for the Romù meditation and breathwork app and its Content Studio admin dashboard.

- **Spec (meaning and business rules):** [docs/SPEC.md](docs/SPEC.md)
- **Mongo schema (collections, fields, indexes, delete rules):** [docs/SCHEMA.md](docs/SCHEMA.md)
- **Designs:** [docs/designs/](docs/designs/) (`Romu_App.pdf`, `Romu_Dashboard.pdf`)
- **API (app content endpoints, card shape, rate limits):** [docs/API.md](docs/API.md)
- **Billing (App Store / Play setup, webhooks, sandbox testing):** [docs/BILLING.md](docs/BILLING.md)
- **Conventions for contributors and Claude Code:** [CLAUDE.md](CLAUDE.md)

## Stack

Node.js, TypeScript, Express 4, MongoDB with Mongoose 8, Zod validation, JWT auth, Nodemailer, Multer uploads, Winston logging.

## Getting started

```bash
npm install
cp .env.example .env   # then fill in the values
docker compose up -d   # local MongoDB replica set (see below)
npm run seed           # sample categories/practices from the designs + owner admin
npm run dev            # API on http://<IP>:<PORT>, routes under /api/v1
```

### Local MongoDB

The backend uses multi-document transactions, which MongoDB only supports on a replica set. A standalone `mongod` will fail on those writes. `docker-compose.yml` runs `mongo:8` as a single-node replica set (`rs0`) and initiates it automatically on first start; `docker compose ps` shows `healthy` once it is ready.

```bash
docker compose up -d
# .env
DATABASE_URL=mongodb://127.0.0.1:27018/romu?directConnection=true
```

It listens on host port **27018** so it doesn't clash with a local `mongod` on 27017 (change it with `MONGO_PORT`). Data persists in the `mongo-data` volume; `docker compose down -v` wipes it.

On boot the server connects to MongoDB, creates the owner Content Studio admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` if no admin exists, and starts the scheduled jobs (see below).

### App auth in short

| Endpoint | What it does |
|---|---|
| `POST /users/create` → `POST /users/create-user-verify-otp` | Email signup: creates an unverified user and emails a 6-digit code; verifying it signs the user in |
| `POST /auth/login` | Email + password (verified users only) |
| `POST /auth/social` | Apple / Google identity token; signs up, signs in or links by verified email |
| `POST /auth/refresh` | `{ refreshToken }` → new access + refresh token (rotation; a reused token revokes all sessions) |
| `POST /auth/logout` | Revokes the current session |
| `DELETE /users/me` | `{ confirm: "DELETE" }`: deletes the account and its data (warns if a store subscription is still renewing) |

Sign-in endpoints accept `device` (`platform`, `model`, `osVersion`, `appVersion`, `pushToken`, and the `deviceId` returned earlier), `rememberMe` (90-day instead of 30-day refresh token) and `timezone`. Access tokens last 15 minutes.

**Codes in development:** with `NODE_ENV=development`, every emailed 6-digit code (signup, resend, forgot password, email change) is also logged: `[dev] verification code for <email>: 123456` in the `npm run dev` terminal and `logs/combined-*.log`. Test accounts such as `test.signup01@example.com` need no inbox. Never deploy with `NODE_ENV=development`.

### Content Studio in short

The admin dashboard has its own accounts (`admins`), sessions and token secret; it never shares tokens with the app. Everything is under `/api/v1/admin` (contracts in [docs/API.md](docs/API.md#content-studio-admin)):

| Area | Endpoints |
|---|---|
| Auth | `/admin/auth/login`, `/refresh`, `/logout` (refresh token in an httpOnly cookie), `/forgot-password`, `/reset-password` (emailed link to `STUDIO_URL`) |
| Settings | `/admin/settings/profile`, `/password`, `/plans` (read-only) |
| Content | `/admin/practices` (list, create/edit, publish, featured, bulk, audio/cover/icon uploads), `/admin/categories` (incl. move-and-delete) |
| Users, legal | `/admin/users` (list, block), `/admin/legal/:type` |

Every Studio write is recorded in `audit_logs`. Production needs `JWT_ADMIN_ACCESS_SECRET` (different from `JWT_ACCESS_SECRET`), `CORS_ORIGINS` (the Studio's origin) and `STUDIO_URL`.

`GET /` serves a server monitoring page (CPU, error log, response times) behind HTTP Basic auth using `MONITOR_USERNAME` / `MONITOR_PASSWORD`.

## Media storage

Uploads go through `src/app/storage` and the database stores **object keys** (`public/avatars/<uuid>.jpg`, `private/audio/<uuid>.m4a`), never URLs. Keys are unique, so a replaced file always gets a new key and objects are uploaded with `Cache-Control: max-age=31536000, immutable`.

| Prefix | Contents | Served |
|---|---|---|
| `public/` | `avatars/`, `covers/` (meditations), `breathing-icons/`, `categories/` | directly from `PUBLIC_MEDIA_BASE_URL` |
| `private/` | meditation audio | only via presigned GET URLs, valid 15 min, made per request for users who pass the premium check |

- `STORAGE_DRIVER=local` (default): files under `UPLOAD_DIR`, served by the API at `/media`. **Dev and tests only**: private files are not protected.
- `STORAGE_DRIVER=s3`: AWS S3, or Cloudflare R2 / MinIO with `S3_ENDPOINT`. Needs `S3_BUCKET`, `S3_REGION` (default `eu-central-1`), `PUBLIC_MEDIA_BASE_URL` and credentials (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, or an IAM role).

Upload checks (all by content, never by file name or declared type):

| Upload | Accepted | Stored as |
|---|---|---|
| Avatar | JPG/PNG, ≥ 200×200, 10 MB | 400×400 JPEG |
| Meditation cover | JPG/PNG, ≥ 1200×1500, 15 MB | centre-cropped 1200×1500 (4:5) JPEG |
| Breathing / category icon | SVG (sanitized: no scripts, handlers, `foreignObject`, links, `<use>`, animations or external references; square `viewBox`) or square PNG ≥ 96 px, 1 MB | SVG, or PNG (≤ 512 px) |
| Meditation audio | M4A/MP3/AAC by magic bytes **and** ffprobe (container and codec must match), up to `AUDIO_MAX_UPLOAD_MB` (200) | as uploaded under `private/audio`; duration, codec and bitrate read with ffprobe |

Audio is streamed to a temp file (never held in memory), checked, streamed to storage, and the temp file is deleted when the response ends, whatever happened (including a client abort mid-upload). At startup, temp uploads older than an hour are swept as a safety net. Images are re-encoded with `sharp`, which drops EXIF and other metadata.

**ffprobe:** set `FFPROBE_PATH` to a maintained binary in production (the Docker image installs Debian's `ffmpeg` package and sets `/usr/bin/ffprobe`). Without it the app falls back to the `ffprobe-static` dev dependency, an ffprobe 4.0.2 build from 2018 that's fine for tests but shouldn't parse untrusted uploads in production.

Bucket policy: keep Block Public Access on for everything except this policy, which makes only `public/` readable (replace `romu-media`):

```json
{
  "Version": "2012-10-17",
  "Statement": [
    {
      "Sid": "PublicReadForPublicPrefix",
      "Effect": "Allow",
      "Principal": "*",
      "Action": "s3:GetObject",
      "Resource": "arn:aws:s3:::romu-media/public/*"
    }
  ]
}
```

With CloudFront in front, use Origin Access Control instead of a public policy and restrict the distribution to `public/*`. The API's own IAM user/role needs `s3:PutObject`, `s3:GetObject` and `s3:DeleteObject` on `arn:aws:s3:::romu-media/*`.

## Scheduled jobs

`src/app/jobs` (node-cron, started by `server.ts`):

| Job | Schedule | What it does |
|---|---|---|
| `unverified-user-cleanup` | hourly at :15 | deletes email signups not verified within 48 h (full account cascade) |
| `abandoned-sessions` | hourly at :45 | marks practice sessions still `started` after 24 h as `abandoned` |
| `store-notification-retry` | every 10 min | reprocesses Apple/Google notifications that failed (see docs/BILLING.md) |
| `google-voided-purchases` | daily at 03:30 | records Google refunds from the Voided Purchases API |

**Several instances are safe.** Every instance schedules every job, but each tick first claims a lock in the `job_locks` collection: a document whose `_id` is `<job>:<scheduled minute>` (e.g. `abandoned-sessions:2026-11-26T10:45:00.000Z`). The `_id` is unique, so exactly one instance's insert succeeds and runs the job; the others get a duplicate-key error and skip that tick. Locks are not released after the run, so an instance whose clock is a few seconds late can't run the same tick again; a TTL index on `expiresAt` deletes them after 6 hours. Instances need clocks within a minute of each other (NTP; standard on EC2/ECS and any VPS).

## Deployment

The API ships as a Docker image (`Dockerfile`: Node 24, multi-stage, runs as the non-root `node` user, `node dist/server.js` as PID 1). It is configured only through environment variables, so the same image runs on a VPS (Docker / compose) or AWS (EC2, ECS/Fargate).

```bash
docker build -t romu-api .
docker run --env-file .env.production -p 5000:5000 romu-api
```

- **MongoDB** must be a replica set (transactions): MongoDB Atlas, or your own replica set. `DATABASE_URL` points at it.
- **Storage:** `STORAGE_DRIVER=s3` in production (the local driver doesn't protect `private/` audio, and container disks are ephemeral).
- **Logs:** the image sets `LOG_TO_FILE=false`, so everything goes to stdout for `docker logs` / CloudWatch. Set it to `true` only with a mounted volume.
- **Health check:** `GET /health` (no auth, not rate-limited) returns `200 {"status":"ok"}` while MongoDB is connected, `503` otherwise. The image's `HEALTHCHECK` and a load balancer target group can both use it.
- **Behind a proxy / load balancer:** set `TRUST_PROXY` (e.g. `1` for one ALB or nginx hop) so client IPs and per-IP rate limits are correct.
- **Shutdown:** on `SIGTERM` (`docker stop`, ECS deployments) the server stops cron, lets in-flight requests finish (up to 10 s), closes MongoDB and exits.
- **Scaling out:** scheduled jobs are protected by `job_locks` (above). Rate-limit counters are in memory per instance, so with N instances the effective limits are up to N times higher.
- **Content Studio:** set `JWT_ADMIN_ACCESS_SECRET`, `CORS_ORIGINS=https://<studio domain>` (cookies need credentials, so `*` is never used) and `STUDIO_URL`. Serve the API over HTTPS: in production the admin refresh cookie is `Secure`. If the Studio is on a different site (not just a different subdomain) than the API, browsers treat the `SameSite=Lax` cookie as third-party and won't send it, so put both under the same registrable domain (e.g. `api.romu.app` and `studio.romu.app`).
- **Memory:** geo-IP for "last sign-in from Vilnius" loads ~150 MB into RAM on the first admin login; set `GEOIP_ENABLED=false` on small instances. Its data is as current as the installed `geoip-lite` version (refreshing it needs a free MaxMind licence key; see the package's `updatedb` script).
- **Audio:** the image includes Debian's `ffmpeg` (for `ffprobe`) and sets `FFPROBE_PATH`. Audio uploads go to a temp file in `os.tmpdir()` first, so give the container enough temporary disk for `AUDIO_MAX_UPLOAD_MB` × concurrent uploads.
- **Phase 9a rollout:** run `npm run migrate:admins` once (it is idempotent) so admins stored as users move to `admins`.
- **Password hashing cost:** `BCRYPT_SALT_ROUNDS=12` (10–14; the server warns at startup outside that range, and uses 12 if it's unset). Each +1 doubles the time: 20 took about 53 s per sign-in. Hashes record their own cost, so changing the value never invalidates a password. After a successful sign-in the password is re-hashed at the new cost (admins and app users). To upgrade the owner admin without depending on that first sign-in, run `npm run migrate:rehash-owner` (a dry run, the default), then `npm run migrate:rehash-owner:apply`. In the Docker image, run `node dist/app/DB/rehashOwnerAdmin.js [--apply]`. It only re-hashes after `ADMIN_PASSWORD` verifies against the stored hash, and never changes the password.
- **DNS:** don't set `DNS_SERVERS` in containers or VPCs; it overrides the OS resolver and breaks private DNS. It exists only for dev networks that can't resolve `mongodb+srv` SRV records.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Start in watch mode (`ts-node-dev`) |
| `npm run build` | Compile to `dist/` |
| `npm run start:prod` | Run `dist/server.js` |
| `npm test` | Jest (in-memory MongoDB replica set; first run downloads mongod) |
| `npm run typecheck` | `tsc` for `src` and `tests` |
| `npm run seed` | Idempotent sample data: 4 categories, the meditations and breathing exercises from the designs, the English privacy policy (design text), and the owner admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (8+ chars, optional `ADMIN_NAME`). Never overwrites existing documents |
| `npm run migrate:admins` | One-off, idempotent: copies legacy `users` with `role: 'admin'` into `admins` as owners (same password), deletes those users with the account cascade and unsets `role` on every user. Run it once when deploying Phase 9a |
| `npm run migrate:rehash-owner` / `migrate:rehash-owner:apply` | **Dry run by default**; `:apply` (`--apply`) writes. Idempotent: if the owner admin's (`ADMIN_EMAIL`) hash isn't at `BCRYPT_SALT_ROUNDS`, verifies `ADMIN_PASSWORD` against it and re-hashes the same password. Never changes the password; exits 2 if `ADMIN_PASSWORD` doesn't match. In the image: `node dist/app/DB/rehashOwnerAdmin.js [--apply]` |
| `npm run check:bcrypt-costs` | **Read-only:** prints `NODE_ENV`, the DB host/name (no credentials), the bcrypt cost in use and how many admin/user/OTP hashes use each cost. In the image: `node dist/app/DB/bcryptCostReport.js`. See [docs/BCRYPT_MIGRATION.md](docs/BCRYPT_MIGRATION.md) |
| `npm run lint` / `lint:fix` | ESLint |
| `npm run prettier` | Format `src/` |
