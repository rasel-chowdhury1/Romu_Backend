# BCRYPT_SALT_ROUNDS migration (20 → 12)

> **Update (2026-12-05): the production migration step is not needed.** The client has no existing users, so the production DB starts fresh with bcrypt at `BCRYPT_SALT_ROUNDS=12`. The rest of this doc is kept as history (BE-8b / BE-8e in [DASHBOARD_INTEGRATION_PROGRESS.md](DASHBOARD_INTEGRATION_PROGRESS.md)).

**Status:** **development done and verified (2026-12-02).** Production is **not started**: it needs the environment identified, its own backup and the owner's approval.
- Development went first. Production follows with its own backup and the owner's approval.
- Tracked in [DASHBOARD_INTEGRATION_PROGRESS.md](DASHBOARD_INTEGRATION_PROGRESS.md) (BE-8).

## Why

At cost 20, one bcrypt check takes about 53 seconds (measured). That makes every correct sign-in, every app verification code check, and every password change take about a minute. The dashboard proxy times out after 30 seconds, so the Content Studio can't sign in at all.

Cost 12 takes about 0.25 seconds.

## Safety properties (covered by `tests/auth/passwordRehash.test.ts`)

- **No password is ever invalidated.** Each bcrypt hash stores its own cost, and verification works whatever `BCRYPT_SALT_ROUNDS` says.
- **Hashes are only replaced after the password is verified,** and always with the **same** password. Nobody is asked to reset.
  - At every successful admin or app sign-in (`upgradePasswordHash`).
  - By `migrate:rehash-owner` for the owner admin. It checks `ADMIN_PASSWORD` against the stored hash first; if they don't match, it changes nothing and exits 2.
- **Rollback** means setting the old value back. Hashes at any cost keep working.

## Tools

| Command (dev, `ts-node`) | In the Docker image (`dist/`) | Writes? |
|---|---|---|
| `npm run check:bcrypt-costs` | `node dist/app/DB/bcryptCostReport.js` | **No**. It prints `NODE_ENV`, the DB host and name (no credentials), the cost in use, and counts per cost. |
| `npm run migrate:rehash-owner` | `node dist/app/DB/rehashOwnerAdmin.js` | **No, dry run is the default.** It verifies `ADMIN_PASSWORD` and reports what it would do. |
| `npm run migrate:rehash-owner:apply` | `node dist/app/DB/rehashOwnerAdmin.js --apply` | Yes: one admin document (`password`), same password. |

**Writing needs an explicit `--apply`.** Until 2026-12-02 the dry run was opt-in (`-- --dry-run`). In Windows PowerShell 5.1, `npm run x -- --dry-run` loses the `--`: npm took `--dry-run` as its own option, the script never saw it, and the dev "dry run" wrote. The result was still correct (verified password, same password, cost 12). Now a lost flag can only mean "don't write".

**The scripts re-hash to the cost in their own environment.** Pass `BCRYPT_SALT_ROUNDS=12` to the command (as shown below) so they target 12 before the server config changes.

## Environments

| | Development | Production |
|---|---|---|
| Database | Atlas `raseldev.xfh3f.mongodb.net`, db `romu` (local `.env`, `NODE_ENV=development`) | **Not identified yet.** Nothing in either repo configures it (see "Where production config lives"). |
| Env vars live in | `Romu_Backend/.env` (git-ignored) | **To confirm:** `.env.production` passed with `docker run --env-file` (README "Deployment"), or the host or platform settings |
| API | `http://10.10.28.45:7010`: `npm run dev` in `Romu_Backend/` (ts-node-dev, PID 2792 started 2026-12-02 09:42). **Confirmed on `raseldev`/`romu`:** the session from a curl login to `:7010` on 2026-12-01 06:17:20 UTC is in that DB and matches the owner's `lastLoginAt`. `.env` is unchanged since 2026-12-01 11:27 (+06:00), and no user or machine `DATABASE_URL` override exists. | **To confirm** |
| Current costs | Before: admins `$2b$20$` ×1 (2026-12-01). **After: `$2b$12$` ×1**, 0 users, 0 live codes (2026-12-02) | **Unknown.** Run the report there. |

## Development: what was done (2026-12-02)

The owner said no backup was needed: the dev data isn't important.
1. **"Dry run":** it wrote, because of the PowerShell `--` problem described above. Output: `admin@gmail.com re-hashed from cost 20 to 12. The password is unchanged.` (55 s). The report confirmed `$2b$12$ ×1`. The script was then changed to dry-run by default; a re-run reported `already at cost 12: nothing to do`.
2. **Backend `.env`:** `BCRYPT_SALT_ROUNDS=20` → `12`, and added `STUDIO_URL=http://10.10.28.45:3000` (the key was missing). No other line changed.
3. **Restart:** touched `src/server.ts` (content unchanged) so `ts-node-dev` restarted. PID 2792 → 9928; `/health` 200.
4. **Verify:**
   - Report: `BCRYPT_SALT_ROUNDS in use: 12`, no warning, `admins: $2b$12$ ×1`.
   - Owner login: direct 0.99 s (first after restart, includes the one-time GeoIP load), through the dashboard proxy 0.39 s. Profile 0.14 s, refresh 0.14 s, logout 200.
   - Wrong password 401 (0.25 s); unknown email 401 (0.46 s, includes the one-time dummy hash).
   - Forgot password for an unknown email returns 200. It was 503 without `STUDIO_URL`.
   - Reset end to end on a temporary `reset-probe@example.com` admin (link captured, no email sent; deleted afterwards with its 2 sessions and 1 reset row):
     - the link was `http://10.10.28.45:3000/reset-password?token=…`;
     - reset 200; reusing the token 400;
     - the old password 401; the new password 200 in 0.37 s.
   - The owner's password was never changed; the owner signed in with `ADMIN_PASSWORD` after the migration.

## Development runbook (reference)

Run from `Romu_Backend/`, in PowerShell.

1. **Baseline (read-only):** `npm run check:bcrypt-costs`. Expect `admins: $2b$20$ ×1`.
2. **Backup:**
   - Either take an Atlas on-demand snapshot of the cluster,
   - or run `mongodump --uri "<DATABASE_URL>" --collection admins --out backup-dev-<date>`, and the same with `--collection users`. This needs MongoDB Database Tools.
3. **Dry run** (about 1 min at cost 20):
   ```powershell
   $env:BCRYPT_SALT_ROUNDS='12'; npm run migrate:rehash-owner
   ```
   Expect: `Dry run: <owner> would be re-hashed from cost 20 to 12. Nothing written.` If you see `does not match` instead, stop and skip to step 5; the first sign-in will upgrade the hash.
4. **Re-hash the owner** (about 1 min):
   ```powershell
   $env:BCRYPT_SALT_ROUNDS='12'; npm run migrate:rehash-owner:apply
   ```
5. **Config:** in `.env`, set `BCRYPT_SALT_ROUNDS=12` and `STUDIO_URL=http://localhost:3000`. Use `http://10.10.28.45:3000` instead if reset links will be opened from other machines. Then restart `npm run dev`. The startup warning must be gone.
6. **Verify:**
   - `npm run check:bcrypt-costs` shows `admins: $2b$12$ ×1` and no warning.
   - Admin sign-in takes under 1 s, directly and through the dashboard proxy.
   - `migrate:rehash-owner` (dry run) reports `already at cost 12`.
   - Forgot password sends a link to `STUDIO_URL/reset-password?token=…`. Mail is configured in dev.
7. **Rollback** (if needed): set `BCRYPT_SALT_ROUNDS` back and restart. The re-hashed owner password still works.

## Production runbook (separate approval, after development is verified)

The commands assume a Docker deployment, as the README describes. Adapt them to the real platform once it's confirmed.

1. **Identify:** run `docker exec <api-container> node dist/app/DB/bcryptCostReport.js`. Confirm that the printed host and DB are production, and record the counts.
2. **Backup:** Atlas snapshot, or `mongodump` of `admins` and `users`. Confirm the backup exists.
3. **Dry run:**
   ```bash
   docker exec -e BCRYPT_SALT_ROUNDS=12 <api-container> node dist/app/DB/rehashOwnerAdmin.js
   ```
   Check that the first output line says `DRY RUN`.
4. **Owner approval**, then run the same command with `--apply`.
5. **Config:** set `BCRYPT_SALT_ROUNDS=12` and `STUDIO_URL=https://<studio domain>` where production env is managed. `CORS_ORIGINS` should also be the Studio origin. Redeploy or restart the container.
6. **Verify:**
   - Report shows the owner at `$2b$12$`.
   - Sign-in takes under 1 s.
   - The reset email arrives.
   - App users at cost 20 move to 12 at their next sign-in. Re-run the report over the following days to watch it.
7. **Rollback:** restore the previous env value and redeploy. No data restore is needed unless something unrelated went wrong.

## Where production config lives (to confirm with whoever deploys)

What the repos show:
- **Backend:** no git remote, no CI, no deploy files. `.env` and every `.env.*` except `.env.example` are git-ignored.
  - The README's documented path is `docker build -t romu-api .` then `docker run --env-file .env.production -p 5000:5000 romu-api`.
  - So production variables live **outside the repo**: a `.env.production` file on the server, the container or compose environment, or a hosting platform's settings.
  - `DATABASE_URL` there decides the production database. The Dockerfile sets only `NODE_ENV=production`, `PORT=5000`, `LOG_TO_FILE=false` and `FFPROBE_PATH`.
- **Dashboard:** GitHub `Mirza2018/romu-dashboard`, with `.vercel` in `.gitignore`. It is probably deployed or previewed on Vercel; that's not confirmed, and there is no `.vercel/` folder locally.
  - Its `.env.Example` points at `http://10.10.28.46:8047/api/v1`, a LAN host that did not answer `/health` from this machine on 2026-12-01.
  - A Vercel-hosted dashboard can't reach a 10.x address, so production must use a public API URL.

Questions to answer:
1. Which host or platform runs the production API, and how is it started (Docker `--env-file`, compose, a PaaS)?
2. Where is its `DATABASE_URL` set? Only the host and database name are needed, never the credentials.
3. Is `10.10.28.46:8047` a shared dev or staging API? If so, which database does it use?
4. Is the dashboard deployed on Vercel? Its `BACKEND_URL` must be the production API origin, set at build time.
