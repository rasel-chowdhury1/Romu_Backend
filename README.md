# Romù Backend

REST API for the Romù meditation and breathwork app and its Content Studio admin dashboard.

- **Spec (data model and business rules):** [docs/SPEC.md](docs/SPEC.md)
- **Designs:** [docs/designs/](docs/designs/) (`Romu_App.pdf`, `Romu_Dashboard.pdf`)
- **Conventions for contributors and Claude Code:** [CLAUDE.md](CLAUDE.md)

## Stack

Node.js, TypeScript, Express 4, MongoDB with Mongoose 8, Zod validation, JWT auth, Nodemailer, Multer uploads, Winston logging.

## Getting started

```bash
npm install
cp .env.example .env   # then fill in the values
npm run dev            # API on http://<IP>:<PORT>, routes under /api/v1
```

On boot the server connects to MongoDB and creates a default admin from `ADMIN_EMAIL` / `ADMIN_PASSWORD` if none exists.

`GET /` serves a server monitoring page (CPU, error log, response times) behind HTTP Basic auth using `MONITOR_USERNAME` / `MONITOR_PASSWORD`.

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Start in watch mode (`ts-node-dev`) |
| `npm run build` | Compile to `dist/` |
| `npm run start:prod` | Run `dist/server.js` |
| `npm run lint` / `lint:fix` | ESLint |
| `npm run prettier` | Format `src/` |

There is no test suite yet.
