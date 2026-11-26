# Romù Backend

REST API for the Romù meditation and breathwork app and its Content Studio admin dashboard.

- **Spec (meaning and business rules):** [docs/SPEC.md](docs/SPEC.md)
- **Mongo schema (collections, fields, indexes, delete rules):** [docs/SCHEMA.md](docs/SCHEMA.md)
- **Designs:** [docs/designs/](docs/designs/) (`Romu_App.pdf`, `Romu_Dashboard.pdf`)
- **API (app content endpoints, card shape, rate limits):** [docs/API.md](docs/API.md)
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

On boot the server connects to MongoDB, creates a default admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` if none exists, and starts the scheduled jobs (hourly cleanup of email signups not verified within 48 h).

### App auth in short

| Endpoint | What it does |
|---|---|
| `POST /users/create` → `POST /users/create-user-verify-otp` | Email signup: creates an unverified user and emails a 6-digit code; verifying it signs the user in |
| `POST /auth/login` | Email + password (verified users only) |
| `POST /auth/social` | Apple / Google identity token; signs up, signs in or links by verified email |
| `POST /auth/refresh` | `{ refreshToken }` → new access + refresh token (rotation; a reused token revokes all sessions) |
| `POST /auth/logout` | Revokes the current session |
| `DELETE /users/me` | `{ confirm: "DELETE" }`: deletes the account and its data |

Sign-in endpoints accept `device` (`platform`, `model`, `osVersion`, `appVersion`, `pushToken`, and the `deviceId` returned earlier), `rememberMe` (90-day instead of 30-day refresh token) and `timezone`. Access tokens last 15 minutes.

`GET /` serves a server monitoring page (CPU, error log, response times) behind HTTP Basic auth using `MONITOR_USERNAME` / `MONITOR_PASSWORD`.

## Media storage

Uploads go through `src/app/storage` and the database stores **object keys** (`public/avatars/<uuid>.jpg`, `private/audio/<uuid>.m4a`), never URLs. Keys are unique, so a replaced file always gets a new key and objects are uploaded with `Cache-Control: max-age=31536000, immutable`.

| Prefix | Contents | Served |
|---|---|---|
| `public/` | avatars, practice covers, category and breathing icons | directly from `PUBLIC_MEDIA_BASE_URL` |
| `private/` | meditation audio | only via presigned GET URLs, valid 15 min, made per request for users who pass the premium check |

- `STORAGE_DRIVER=local` (default): files under `UPLOAD_DIR`, served by the API at `/media`. **Dev and tests only**: private files are not protected.
- `STORAGE_DRIVER=s3`: AWS S3, or Cloudflare R2 / MinIO with `S3_ENDPOINT`. Needs `S3_BUCKET`, `S3_REGION` (default `eu-central-1`), `PUBLIC_MEDIA_BASE_URL` and credentials (`S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, or an IAM role).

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

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Start in watch mode (`ts-node-dev`) |
| `npm run build` | Compile to `dist/` |
| `npm run start:prod` | Run `dist/server.js` |
| `npm test` | Jest (in-memory MongoDB replica set; first run downloads mongod) |
| `npm run typecheck` | `tsc` for `src` and `tests` |
| `npm run seed` | Idempotent sample data: 4 categories, the meditations and breathing exercises from the designs, and the owner admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` (8+ chars, optional `ADMIN_NAME`). Never overwrites existing documents |
| `npm run lint` / `lint:fix` | ESLint |
| `npm run prettier` | Format `src/` |
