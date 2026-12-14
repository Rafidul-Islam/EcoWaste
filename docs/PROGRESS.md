# Progress
Update at the end of every task. Status: todo | in-progress | done

| # | Task | FRs | Status |
|---|------|-----|--------|
| T1 | Foundation: Next.js, Prisma schema, lib helpers, UI shell | - | done |
| T2 | Auth and roles | FR01, FR02 | done |
| T3 | Create lot with manual label | FR03, FR04, FR09 | done |
| T4 | Marketplace search and filters | FR10, FR11 | done |
| T5 | Orders and handover | FR12, FR13, FR14 | done |
| T6 | Lot history and timeline | FR17, FR18, FR19 | done |
| T7 | Officer dashboard and admin | FR20 | done |
| T8 | Hardening, smoke test, README, production readiness | - | done |
| T9 | Optional: Electron wrapper for officer area | - | done |
| T10 | Split into frontend and backend (S1–S3) | - | done |
| T11 | Demo photo links for seeded lots | - | done |

## Last note

T10 complete (S3 docs and run scripts). The repository is now two deployable
apps, and the docs and root scripts describe that layout.

- `AGENTS.md` states the two-app stack and the layering
  `Page/Component -> api-client -> HTTP /api (Next rewrite) -> Express route ->
  service -> Prisma`. It forbids Prisma/server imports in the frontend and
  React imports in the backend, and the Definition of Done runs the checks for
  whichever app changed.
- `docs/ARCHITECTURE.md` has a request-flow diagram (browser → Next rewrite →
  Express middleware/routes → service → Prisma → PostgreSQL) and a dedicated
  "Proxy rewrite and cookie flow"
  section: why the rewrite exists, how `Set-Cookie` becomes a frontend-origin
  cookie, how `getSession()` forwards the cookie for server layouts, and the
  production `BACKEND_URL` / `FRONTEND_ORIGIN` / `Secure` notes.
- `docs/API.md` keeps `http://localhost:4000` as the base URL and documents
  that browser calls go through the frontend rewrite.
- `README.md` is the run book: prerequisites, the Docker database command, env
  var tables per app, backend-then-frontend startup, demo accounts, a smoke
  test section (`API_URL` override), and production notes (`BACKEND_URL` at
  frontend build time; `FRONTEND_ORIGIN`, `NODE_ENV=production`, `JWT_SECRET`
  and the cookie attributes on the backend host).
- Root `package.json` adds two convenience scripts: `npm run dev` (both apps via
  `concurrently`) and `npm run smoke` (delegates to the backend).

- Root `run.sh` (bash, Git Bash on Windows) runs everything in one command:
  `.env` files, Docker `ecowaste-db` (if Docker exists) or a reachability check
  of `DATABASE_URL`, missing installs, `prisma migrate deploy`, seed, backend,
  wait for `/api/health`, frontend. `--prod`, `--no-seed`, `--no-docker`.
  Ctrl+C kills both process trees (`taskkill /T` on Windows).
  `.gitattributes` keeps `*.sh` on LF so bash can run it after a Windows
  checkout. Verified up to the database check here (no PostgreSQL/Docker on
  this machine); start/stop of background servers tested separately.

- `docs/EcoWaste Viva Preparation Guide.pdf` was regenerated for the two-app
  architecture (Express API, proxy rewrite and cookie flow, photos in
  PostgreSQL, Electron wrapper, `run.sh`, 53 Q&As). Its editable source is
  `docs/viva-guide.html`; the regenerate command (headless Edge
  `--print-to-pdf`) is in the comment at the top of that file.

- `frontend/desktop/` is now the full EcoWaste desktop app (users and
  officers), replacing the officer-only wrapper from T9. `main.js` adds Go /
  Officer / View / Help menus, `--officer` (`npm run start:officer`), a
  navigation guard (other origins open in the system browser), sandboxed
  renderer and a single-instance lock. `servers.js` auto-starts `backend` then
  `frontend` (`npm run dev`) when `APP_URL` is local and down, logs to
  `userData/logs`, and stops only the process trees it started on quit.
  `status.html` is the progress/error screen with Retry. Verified with an
  Electron harness (scratch, not committed): cold start → API → frontend → home
  page rendered; `--officer` → `/login` when signed out; `AUTO_START=0` →
  error screen; Retry re-boots; both servers stopped after quit. Not verified:
  signed-in flows inside the desktop window (no PostgreSQL on this machine).
- `run-desktop.sh` (root) = `./run.sh --desktop`: the normal `run.sh` setup and
  server start, then `npm --prefix frontend/desktop run start` (or
  `start:officer` with `--officer`) with `AUTO_START=0`; closing the window
  ends the script and its EXIT trap stops both servers. `run.sh` installs
  `frontend/desktop` dependencies when missing in desktop mode. Verified with
  a copy of `run.sh` whose database/migration steps were stubbed and whose
  window closed itself: servers started by the script, desktop app connected
  without starting its own, both servers stopped after the window closed.

Root install is separate: `npm install` at the root installs only
`concurrently`; `backend/` and `frontend/` still install their own packages.

Verify: `npm install` at the root, then `npm run dev`; both servers start and
`http://localhost:3000/api/health` responds through the rewrite. With the API
running, `npm run smoke` prints the backend PASS/FAIL checks. Docs were
reviewed against the tree.

Gotchas:
- `npm run dev` fails if either app is missing dependencies or its `.env`;
  configure and install each app first.
- `concurrently` is a root-only dependency; the apps do not depend on it.
- `BACKEND_URL` is compiled into the frontend build. Changing it needs a
  rebuild, not just a restart.
- Start the API before the frontend; `/api/*` returns errors until port 4000 is
  listening.

## Previous note (S2 — frontend split)

S2 complete. The Next.js UI now lives in `frontend/` and is a pure client of
the Express API.

- `frontend/` has its own `package.json` (`dev`, `build`, `start`, `lint`),
  `next.config.ts`, `tsconfig.json`, `eslint.config.mjs`, and `.env.example`
  (`BACKEND_URL`, default `http://localhost:4000`). Prisma, `@prisma/client`,
  bcryptjs, jose, zod, all route handlers, feature services/schemas, and
  `lib/db.ts` are gone from the frontend.
- `next.config.ts` rewrites `/api/:path*` to `${BACKEND_URL}/api/:path*`, so
  browser calls stay same-origin, the httpOnly session cookie works, and
  uploaded photos load through `/api/uploads/...`.
- `frontend/src/lib/types.ts` holds the string unions (`Role`, `Material`,
  `LotStatus`, `OrderStatus`, `EventType`) and API response types (`User`,
  `Lot`, `Order`, `LotEvent`, `Paginated<T>`, `AdminStats`, `AdminUser`,
  `AdminLot`, ...). Feature `types.ts` files and the temporary `lib/auth.ts` /
  `lib/http.ts` were deleted.
- `frontend/src/lib/session.ts` calls `${BACKEND_URL}/api/me` with the incoming
  Cookie header. The `(user)`, officer and auth layouts plus the Navbar use it;
  lot detail now passes `session.id` as the viewer.
- Root cleanup: the app moved to `frontend/`; the Electron wrapper is
  `frontend/desktop/`; `RUNNING.md` is `docs/RUNNING.md`; root Prisma/env files
  were removed. Root now holds the agent files, `README.md`, `docs/`,
  `backend/`, and `frontend/` (plus standard dotfiles such as `.gitignore`).

Verify: `cd frontend && npx tsc --noEmit && npm run lint && npm run build`;
`cd backend && npx tsc --noEmit`; start the backend on `:4000` and the frontend
on `:3000`. Register → login → create a lot with a photo → marketplace filters
→ order → handover → timeline → officer dashboard → deactivate/reactivate a
user were all exercised through the `:3000` proxy. `/api/health`,
`/api/uploads/<id>` and the session cookie work through the rewrite.

Gotchas:
- `BACKEND_URL` is compiled into the rewrite at `next build`; set it before
  building in production.
- The browser never calls `:4000` directly, so CORS is not involved. Start the
  API before the frontend or `/api/*` requests fail.
- `npx tsc --noEmit` works without a prior Next build because the root layout
  uses an explicit `children` type instead of generated `LayoutProps`.
- The frontend has no Prisma dependency: enums are mirrored as string unions in
  `frontend/src/lib/types.ts`.

## Previous note (S1 — superseded by S2)

> Historical record. Commands and paths below describe the state after S1;
> S2 moved the UI to `frontend/` and removed the temporary cookie helper.

S1 complete. The server now lives in `backend/` as a standalone Express 5 +
TypeScript API on port 4000.

- `backend/` has its own `package.json`, `tsconfig.json`, `.env.example`, and
  scripts: `dev`, `build`, `start`, `db:migrate`, `db:seed`, `smoke`. Prisma
  schema, migrations, seed, and the smoke script moved there.
- Feature services/schemas and the Prisma singleton moved unchanged (only
  import paths changed). HTTP routes are thin Express routers in
  `backend/src/routes/`; auth uses `req.cookies` / `res.cookie`, and errors go
  through `asyncHandler` plus one global error middleware.
- Every request/response shape in `docs/API.md` is preserved. Smoke passes
  145/145 against `http://localhost:4000`.
- Photos remain PostgreSQL `Photo` rows (production-readiness decision) so uploads still work on
  serverless. Multer uses memory storage with a 5 MB parser cap; the service
  keeps the 4 MB validation and existing error messages. `backend/uploads/` is
  an ignored placeholder only.
- The Next.js UI is intentionally untouched behaviourally: its `api-client`
  still uses same-origin paths and `src/lib/auth.ts` still reads the cookie for
  layouts. The only frontend edits are import paths in the admin components,
  which now get response types from `src/features/admin/types.ts`. S2 must
  point the client at the API and remove the legacy helpers.
- Root scripts delegate: `npm run api:dev`, `npm run smoke`, `npm run db:seed`;
  root `prisma generate` points at `backend/prisma/schema.prisma`.

Verify: `cd backend && npm install`, copy `.env.example` to `.env`,
`npm run dev`; then `npm run smoke` (145 PASS). Also
`cd backend && npx tsc --noEmit && npm run build`. Root `npx tsc --noEmit`,
`npm run lint`, and `npm run build` pass.

Gotchas:
- `JWT_SECRET` (backend) and `AUTH_SECRET` (frontend layouts) must match until
  S2 removes the frontend cookie helper.
- Start the API before `npm run smoke`; override the target with `API_URL`.
- Express route order matters: `/api/lots/mine` is registered before
  `/api/lots/:id`.
- `backend/.env` is untracked; keep `.env.example` current.

## Previous note (T11)

T11 complete. Seeded lots show material-specific remote photos.

- Every demo lot in `prisma/seed.ts` uses a Wikimedia Commons image that matches
  its material (plastic bales/bottles, waste paper, cardboard, scrap metal,
  glass bottles, mixed waste). No image files are committed and user uploads
  still live in the `Photo` table.
- Re-seeding refreshes Commons/Picsum links (including on existing demo lots)
  but does not overwrite a real uploaded photo (`/api/uploads/<id>`).
- `photoPath` validation accepts either `/api/uploads/<id>` or an `https://`
  image URL (max 500 characters).
- Sources, authors, and licenses are listed in `docs/PHOTO_CREDITS.md`.
- `npm run db:seed` was run; the live marketplace shows the correct image on
  all 12 available demo cards.

Verify: run `npm run db:seed`, start the app, open `/marketplace`; each seeded
card shows an image matching its material badge. Upload a photo on `/lots/new`
and confirm it still renders from `/api/uploads/<id>`.

Gotchas:
- Demo images require internet access (Wikimedia Commons). User-uploaded
  photos do not — they are served from PostgreSQL.
- All 15 demo lots have photos, but 3 are `SOLD`/`RESERVED`, so the marketplace
  shows 12 cards.

## Previous note (T8 follow-up — production readiness)

Production readiness for Vercel + Neon complete.

- Photos are stored as `Photo` rows (`id`, `data` Bytes, `mimeType`,
  `createdAt`) instead of files in `uploads/`. `POST /api/classify` writes the
  row and returns `photoPath` `/api/uploads/<id>`. `GET /api/uploads/[id]`
  reads from the database with the stored Content-Type and
  `Cache-Control: public, max-age=31536000, immutable`. Max upload size is
  4 MB (validation + create-lot UI copy).
- Prisma datasource has `directUrl = env("DIRECT_URL")`. `.env.example`
  documents it. `package.json` has `"postinstall": "prisma generate"`.
- Session cookie `Secure` is production-only. Missing `AUTH_SECRET` or
  `JWT_SECRET` throws at module load in production.
- Seed does not reference disk files. Local `uploads/` is gone.

Verify: `npx tsc --noEmit`, `npm run lint`, `npm run build`, upload a photo
on `/lots/new` and confirm it displays, `npm run smoke`.

Gotchas:
- Neon: pooled URL → `DATABASE_URL`, direct URL → `DIRECT_URL`. Locally they
  can be the same.
- Vercel request bodies cap at 4.5 MB; keep uploads at 4 MB.
- Abandoned `Photo` rows are not garbage-collected.

## Previous note (T9)

T9 complete. Electron officer console added at `desktop/`.

`desktop/package.json` declares Electron ^45 as a dev dependency and exposes
one script: `npm start`. `desktop/main.js` is the entire app — 115 lines, no
duplication of Next.js code. It:

- Opens a 1280×820 `BrowserWindow` (min 800×600) titled
  "EcoWaste Officer Console". The title is frozen via `page-title-updated` so
  individual pages cannot overwrite it.
- Loads `${APP_URL}/officer/dashboard` on start, where `APP_URL` defaults to
  `http://localhost:3000` and can be overridden via the `APP_URL` environment
  variable.
- Shows a friendly inline HTML error page with a Retry button when the server
  is unreachable at launch, rather than a blank window.
- Builds a menu with three sections: **View** (Dashboard/Users/Lots shortcuts,
  reload, DevTools), **Window** (minimise/zoom/close), **Help** (open in browser,
  API health check). macOS gets a standard app menu prepended automatically.
- `desktop/node_modules` is git-ignored via the root `.gitignore`.
- README.md updated with setup + run instructions and `APP_URL` override docs.

Verify: `cd desktop && npm install && npm start` (with the Next.js server
running) opens the window at `/officer/dashboard`. Stopping the Next.js server
before launching shows the error page. `Cmd/Ctrl+1/2/3` navigates between the
three officer pages.

Gotchas:
- The desktop app has no authentication of its own; it relies entirely on the
  browser session cookie set by the Next.js login page.
- `nodeIntegration: false` and `contextIsolation: true` are kept as defaults —
  no Node APIs are exposed to the renderer.
- On Linux the window close button quits the app; on macOS the app stays in the
  dock until Cmd+Q (standard macOS behaviour).

## Next

- Production deployment: deploy `backend/` and `frontend/` separately. On the
  frontend host set `BACKEND_URL` before `npm run build`; on the API host set
  `FRONTEND_ORIGIN`, `NODE_ENV=production`, `JWT_SECRET`, `DATABASE_URL` and
  `DIRECT_URL`, then run `npx prisma migrate deploy`. Serve both over HTTPS so
  the `Secure` session cookie is stored.
- Optional polish only; no course backlog item is required.

## Known issues
- Abandoned `Photo` rows are not cleaned up automatically.
- `backend/uploads/` is ignored but unused: photo bytes are stored in
  PostgreSQL.
- `BACKEND_URL` is read when the frontend is built, because Next compiles
  rewrite destinations into the build output. Rebuild after changing it.
- The root `npm run dev` helper needs three installs: root, `backend/`, and
  `frontend/`. It is convenience only; running the apps in two terminals still
  works.

## Dependencies added
Root:
- `concurrently` 10.1.0 (dev) — run the API and frontend together from
  `npm run dev`; the apps do not depend on it.

Backend:
- `@prisma/client` 6.19.3 + `prisma` 6.19.3 — ORM and migrations
- `zod` 4.6.7 — request validation
- `jose` 6.3.1 — session JWT
- `bcryptjs` 3.0.3 — password hashing (types included in package)
- `tsx` 4.23.16 (dev) — run `backend/prisma/seed.ts` and `src/server.ts`
- `express` 5.3.0 — backend HTTP framework
- `cors` 2.8.6 — allow the Next.js origin with credentials
- `cookie-parser` 1.4.7 — read the session cookie in Express
- `multer` 2.5.0 — parse `multipart/form-data` uploads
- `@types/express` 5.0.6, `@types/cors` 2.8.19,
  `@types/cookie-parser` 1.4.10, `@types/multer` 2.3.0 (dev)

Frontend:
- No new dependency in S2/S3. Next.js, React, Tailwind, recharts, ESLint and
  TypeScript remain; `@prisma/client`, `prisma`, `bcryptjs`, `jose`, and `zod`
  were removed from the frontend package.
