# EcoWaste

Municipal waste and recycling marketplace built as a university course project.
Users list whole lots of recyclable material; other users reserve and collect
them. Officers get a small admin area to monitor the platform and manage users
and lots.

## How it fits together

Two apps in one repo:

- **Backend** — `backend/`, a standalone Express 5 + TypeScript REST API on
  port 4000 with PostgreSQL, Prisma 6, zod, jose (JWT in an httpOnly cookie),
  bcryptjs, and multer. It owns every `/api/*` route, all business rules, the
  database, and photo storage.
- **Frontend** — `frontend/`, Next.js 16 (App Router, TypeScript, `src/`),
  Tailwind CSS 4, recharts, on port 3000. It is UI only: every call goes
  through `frontend/src/lib/api-client.ts`.

```text
Browser ──► Next.js :3000 ──(rewrite /api/:path*)──► Express :4000 ──► PostgreSQL
            frontend/                                 backend/
```

The browser only ever talks to the Next.js origin. `frontend/next.config.ts`
rewrites `/api/:path*` to `${BACKEND_URL}/api/:path*`, so the session cookie is
same-origin and the browser never makes a CORS request. Uploaded photos come
through the same rewrite. See `docs/ARCHITECTURE.md` for the cookie flow.

## Prerequisites

- Node.js 22+ and npm 10+
- PostgreSQL 14+ (Docker is the quickest way to get it)
- Git

## 1. Start the database

```bash
docker run --name ecowaste-db \
  -e POSTGRES_USER=postgres \
  -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=ecowaste \
  -p 5432:5432 -d postgres:16-alpine
```

Later: `docker start ecowaste-db` / `docker stop ecowaste-db`. To use a
PostgreSQL server you already have, create an `ecowaste` database and point
`DATABASE_URL` at it.

## 2. Environment variables

```bash
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
```

`.env` files are never committed; only the `.env.example` files are.

### Backend (`backend/.env`)

| Variable | Default / example | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | `postgresql://postgres:postgres@localhost:5432/ecowaste?schema=public` | Prisma connection (pooled URL on Neon) |
| `DIRECT_URL` | same as `DATABASE_URL` locally | Non-pooled URL used by migrations |
| `JWT_SECRET` | `replace-with-a-long-random-string` | Signs the session JWT. **Required** in production (`AUTH_SECRET` is accepted as a fallback) |
| `PORT` | `4000` | API port |
| `FRONTEND_ORIGIN` | `http://localhost:3000` | Origin allowed by CORS (with credentials) for direct cross-origin calls |
| `NODE_ENV` | `development` | `production` marks the session cookie `Secure` and enforces `JWT_SECRET` |

### Frontend (`frontend/.env`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `BACKEND_URL` | `http://localhost:4000` | Where Next proxies `/api/*` and where server layouts call `GET /api/me`. Read at **build** time for the rewrite |

## 3. Install and seed

```bash
cd backend
npm install            # also runs prisma generate
npm run db:migrate     # apply migrations
npm run db:seed        # demo accounts, 15 lots, 3 orders
cd ../frontend
npm install
cd ..
```

## 4. Run: backend first, then frontend

```bash
# Terminal 1 — Express API on http://localhost:4000
cd backend && npm run dev

# Terminal 2 — Next.js on http://localhost:3000
cd frontend && npm run dev
```

Open <http://localhost:3000>. Start the API first: until port 4000 is listening,
every `/api/*` request through the frontend fails.

Health checks: <http://localhost:4000/api/health> (direct) and
<http://localhost:3000/api/health> (through the rewrite).

### One command: `run.sh`

From the repo root (Git Bash on Windows, or any bash on macOS/Linux):

```bash
./run.sh              # dev mode with hot reload
./run.sh --prod       # production builds (build + start)
./run.sh --no-seed    # skip the demo seed
./run.sh --no-docker  # use the database in backend/.env instead of Docker
```

It checks Node 22+, creates missing `.env` files from the examples, starts (or
creates) the `ecowaste-db` Docker container when Docker is installed, checks that
`DATABASE_URL` is reachable, installs missing dependencies, runs
`prisma migrate deploy` and the idempotent seed, then starts the backend, waits
for `/api/health`, and starts the frontend. Ctrl+C stops both apps.

### Shortcut: both apps from the root

The root `package.json` holds two convenience scripts. It needs its own install
(only `concurrently`), on top of the two app installs above:

```bash
npm install       # root, once
npm run dev       # runs backend and frontend together (prefixed api / web)
npm run smoke     # runs the backend smoke test
```

## Demo accounts

Created by `npm run db:seed` in `backend/`:

| Role | Email | Password | Name |
| --- | --- | --- | --- |
| Officer | `officer@ecowaste.test` | `Officer123!` | Dana Brooks |
| User | `user1@ecowaste.test` | `User1234!` | Alex Rivera |
| User | `user2@ecowaste.test` | `User1234!` | Sam Chen |
| User | `user3@ecowaste.test` | `User1234!` | Jordan Lee |

Users land on `/marketplace`; the officer lands on `/officer/dashboard`.
Public registration creates USER accounts only; officers come from the seed.
The seed also creates 15 demo lots with material-specific Wikimedia Commons
photo links (see `docs/PHOTO_CREDITS.md`), a completed order, and two pending
orders. Re-running the seed is idempotent.

## Smoke tests

`backend/scripts/smoke.mjs` is an end-to-end API check (health, auth, lots,
uploads, orders, timeline, admin) that prints PASS/FAIL per check and exits
non-zero on any failure. It needs a running API and a seeded database.

```bash
# with the API running (step 4)
cd backend && npm run smoke
# or from the root
npm run smoke
```

By default it targets `http://localhost:4000`. To test another API (or the
frontend proxy), set `API_URL`:

```bash
API_URL=http://localhost:3000 npm run smoke   # bash
$env:API_URL="http://localhost:3000"; npm run smoke   # PowerShell
```

## Scripts

Backend (`cd backend`):

| Command | Purpose |
| --- | --- |
| `npm run dev` | API with hot reload on `:4000` |
| `npm run build` | Generate Prisma Client and compile to `dist/` |
| `npm start` | Run the compiled API |
| `npm run db:migrate` | Create and apply Prisma migrations (development) |
| `npm run db:seed` | Seed demo users, lots, and orders |
| `npm run db:generate` | Regenerate Prisma Client |
| `npm run db:studio` | Open Prisma Studio |
| `npm run smoke` | End-to-end API checks |

Frontend (`cd frontend`):

| Command | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server on `:3000` |
| `npm run build` | Production build |
| `npm start` | Production server on `:3000` |
| `npm run lint` | ESLint |

## Production notes

Deploy the two apps separately; the browser only needs to reach the frontend.

**Database** (e.g. Neon): pooled connection string → `DATABASE_URL`, direct
connection string (no `-pooler`) → `DIRECT_URL`. Apply migrations once with
`cd backend && npx prisma migrate deploy`, then `npm run db:seed` if you want
the demo accounts.

**Backend host** (Render, Railway, Fly.io, any Node host):

- Build `npm run build`, start `npm start`.
- Set `DATABASE_URL`, `DIRECT_URL`, `JWT_SECRET`, `PORT`, `NODE_ENV=production`.
  The API refuses to start in production without `JWT_SECRET`.
- Set `FRONTEND_ORIGIN` to the public frontend URL (e.g.
  `https://ecowaste.example.com`). It is the only origin CORS allows with
  credentials. The normal browser flow goes through the frontend proxy and does
  not use CORS, but keep it correct for direct calls.
- Cookie settings: the session cookie `ecowaste_session` is `HttpOnly`,
  `SameSite=Lax`, `Path=/`, valid one day, with no `Domain` attribute, so the
  browser stores it for the frontend host it came through. `NODE_ENV=production`
  adds `Secure`, so the frontend **must** be served over HTTPS or the browser
  drops the cookie and login appears to do nothing.
- Photos are stored in PostgreSQL, so the API has no local-disk dependency.

**Frontend host** (Vercel or any Node host):

- Set `BACKEND_URL` to the API's URL **before** `npm run build`. Next compiles
  the rewrite destination into the build, so changing it later needs a rebuild,
  not just a restart. The URL must be reachable from the frontend server; it
  does not need to be public.
- Start with `npm start`. Uploads are capped at 4 MB (Vercel bodies max out at
  4.5 MB).

## AI classification

Classification is intentionally a stub: `classify()` in
`backend/src/features/classifier/service.ts` returns
`{ label: null, confidence: 0, stub: true }`, and the user always selects the
material. To plug in a real model, replace that function. It receives
`imagePath` (`/api/uploads/<id>`; the `Photo` row already exists) and returns a
`Material` value plus a 0–1 confidence that the user can confirm or override.

## Desktop app (Electron)

`frontend/desktop/` is the EcoWaste desktop app for users and officers. It
opens the full web app in its own window; it contains no UI or business logic
of its own, so it always matches the web version.

One command from the repo root (Git Bash on Windows, or bash on macOS/Linux)
does the full `run.sh` setup (database, `.env`, installs, migrations, seed,
both servers) and then opens the desktop window. Closing the window stops
everything:

```bash
./run-desktop.sh              # desktop app
./run-desktop.sh --officer    # opened on the officer dashboard
./run-desktop.sh --prod       # production builds; also --no-seed, --no-docker
```

`./run-desktop.sh` is the same as `./run.sh --desktop`. Or run the app on its
own:

```bash
cd frontend/desktop
npm install              # once (downloads Electron)
npm start                # open the app on the home page
npm run start:officer    # open straight on the officer dashboard
```

- **Starts the servers for you.** If `http://localhost:3000` is not running, the
  app starts the backend, waits for `/api/health`, then starts the frontend,
  with a progress screen. When you quit, it stops only the servers it started.
  PostgreSQL must already be running, and `backend/` and `frontend/` must have
  their dependencies installed (`./run.sh` once does both).
- **Menus:** Go (Marketplace `Ctrl+1`, New lot `Ctrl+N`, My lots `Ctrl+2`,
  My orders `Ctrl+3`, Profile `Ctrl+4`, Back/Forward), Officer (Dashboard,
  Users, Lots: `Ctrl+Shift+1/2/3`), View (reload, zoom, full screen, DevTools),
  Help (open the page in the browser, API health, server logs folder).
- **Safe by default:** no Node.js in the page (sandboxed, context isolation);
  links to other sites open in the system browser.
- If the app cannot reach the server it shows the reason and a Retry button.
  Server output is written to the logs folder (Help → Open Server Logs Folder).

Environment variables:

| Variable | Default | Purpose |
| --- | --- | --- |
| `APP_URL` | `http://localhost:3000` | Frontend to open, e.g. a deployed site |
| `AUTO_START` | `1` | Set `0` to never start local servers |
| `BACKEND_URL` | `http://localhost:4000` | API health URL used when auto-starting |

```bash
APP_URL=https://ecowaste.example.com npm start   # use a deployed frontend
```

## More documentation

- `AGENTS.md` — layering rules, folder map, definition of done
- `docs/ARCHITECTURE.md` — architecture, proxy rewrite, cookie flow, data model
- `docs/API.md` — endpoint reference
- `docs/RUNNING.md` — detailed step-by-step setup and troubleshooting
- `docs/PROGRESS.md` — task status and notes
