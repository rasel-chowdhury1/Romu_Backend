# Romù Backend

REST API for the Romù meditation and breathwork app and its Content Studio admin dashboard.

- **Spec (meaning and business rules):** [docs/SPEC.md](docs/SPEC.md)
- **Mongo schema (collections, fields, indexes, delete rules):** [docs/SCHEMA.md](docs/SCHEMA.md)
- **Designs:** [docs/designs/](docs/designs/) (`Romu_App.pdf`, `Romu_Dashboard.pdf`)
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

On boot the server connects to MongoDB and creates a default admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` if none exists.

`GET /` serves a server monitoring page (CPU, error log, response times) behind HTTP Basic auth using `MONITOR_USERNAME` / `MONITOR_PASSWORD`.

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
