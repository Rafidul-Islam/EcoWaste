# Architecture

EcoWaste is split into two deployable apps:

- `backend/` — standalone Express 5 + TypeScript REST API on port 4000. It owns
  Prisma, PostgreSQL, authentication, business rules, and uploaded photos.
- `frontend/` — the Next.js 16 app. It is UI only and calls the API through
  `frontend/src/lib/api-client.ts`; there are no Next.js route handlers. A
  rewrite in `frontend/next.config.ts` proxies `/api/:path*` to
  `${BACKEND_URL}/api/:path*` (default `http://localhost:4000`), so the browser
  stays same-origin and the httpOnly session cookie works without CORS.

The API contract (paths, request bodies, response shapes, status codes) is
unchanged from the previous single-app version.

```text
Browser (only ever talks to the frontend origin)
   │  page request                    │  /api/* request (fetch, <img>), session cookie
   ▼                                  ▼
frontend/  Next.js :3000
   server layouts: getSession()       next.config.ts rewrite
   → GET ${BACKEND_URL}/api/me        /api/:path* → ${BACKEND_URL}/api/:path*
     with the forwarded Cookie
   │                                  │
   └──────────────┬───────────────────┘
                  ▼
backend/  Express :4000
   cors → express.json → cookieParser
   → routes/<feature>.routes.ts (requireAuth / requireRole, zod parse)
   → features/<feature>/service.ts (business rules, $transaction + logEvent)
   → Prisma (lib/db.ts) → errorHandler on failure
                  ▼
PostgreSQL (all data, including Photo bytes)
```

## Folder map

```text
backend/
  prisma/schema.prisma        data model, single source of truth
  prisma/migrations/          committed SQL migrations
  prisma/seed.ts              demo accounts (officer + three users) and 15 lots
  scripts/smoke.mjs           API end-to-end check (API_URL, default :4000)
  uploads/                    ignored; photo bytes still live in PostgreSQL
  src/server.ts               express.json, cookieParser, CORS, routers, listen
  src/env.ts                  loads backend/.env (no dotenv dependency)
  src/routes/<feature>.routes.ts  thin Express routers mounted under /api
  src/features/<feature>/     service.ts, schema.ts, types.ts (business rules)
  src/lib/db.ts               Prisma client singleton
  src/lib/auth.ts             JWT signing/verification + Express middleware
  src/lib/http.ts             ApiError, asyncHandler, global error middleware
  src/lib/constants.ts        material/status labels used by services
frontend/
  next.config.ts              /api/:path* rewrite to ${BACKEND_URL}
  .env.example                BACKEND_URL (default http://localhost:4000)
  src/app/(auth)/             login, register (redirects signed-in users)
  src/app/(user)/             marketplace, lots/[id], lots/new, my-lots, my-orders, profile
  src/app/officer/            dashboard, users, lots (officer-only layout)
  src/features/<feature>/     components only
  src/components/ui/          shared primitives
  src/components/layout/      Navbar, OfficerSidebar
  src/lib/api-client.ts       browser fetch wrapper (credentials: include)
  src/lib/session.ts          server-side GET /api/me with the forwarded cookie
  src/lib/types.ts            string unions + API response types
  src/lib/constants.ts        labels and badge colours
  desktop/                    Electron desktop app (users + officers); loads
                              the frontend and can auto-start both servers
docs/                         architecture, API registry, progress, running guide
```

Features are: `auth`, `lots`, `orders`, `events`, `admin`, `classifier`.

## Layering

```text
Page / Component
      ↓
frontend/src/lib/api-client.ts
      ↓  same-origin /api request (Next rewrite) + session cookie
backend/src/routes/<feature>.routes.ts
      ↓
backend/src/features/<feature>/service.ts
      ↓
Prisma (backend/src/lib/db.ts) → PostgreSQL
```

Rules:

- The frontend never imports Prisma or server code; the backend never imports React or frontend code.
- Pages and components never import Prisma or feature services.
- Express routers stay thin: auth/role middleware, zod parse, one service call,
  JSON response.
- Business rules and all database access live in the backend feature service.
- Every lot state change runs in `prisma.$transaction` and calls
  `logEvent()` in the same transaction.
- Route protection is enforced by `requireAuth` / `requireRole` middleware in
  the API. Frontend server layouts call `getSession()` from
  `frontend/src/lib/session.ts`, which forwards the incoming cookie to
  `GET /api/me`, and redirect visitors before rendering.
- Errors are thrown as `ApiError(status, message)`. `asyncHandler` forwards
  failures to one global error middleware that returns `{ "error": "..." }`
  with the same status codes (zod → 400, ApiError as is, unexpected → 500).
  Successful responses are plain JSON.

## Proxy rewrite and cookie flow

The browser only ever talks to the frontend origin (`http://localhost:3000` in
development). `frontend/next.config.ts` rewrites `/api/:path*` to
`${BACKEND_URL}/api/:path*` (default `http://localhost:4000`). The rewrite is
the whole integration; there are no Next.js route handlers and the browser
never calls port 4000 directly.

Why the rewrite:

- The session cookie is `httpOnly` and `SameSite=Lax`. Keeping every API call
  same-origin avoids CORS preflights, third-party-cookie restrictions, and
  `Set-Cookie` domain problems.
- Relative URLs such as `/api/uploads/<id>` render in `<img>` tags without
  exposing the API host, and uploaded photos travel through the same proxy.
- The frontend can be deployed to a host that reaches the API privately
  server-side; the browser only needs the frontend hostname.

Cookie flow:

1. The browser posts to `/api/auth/login` on the frontend origin.
2. Next proxies the request to the API. The API responds with
   `Set-Cookie: ecowaste_session=<JWT>; HttpOnly; SameSite=Lax; Path=/`
   (`Secure` when `NODE_ENV=production`).
3. The browser stores the cookie for the frontend host, because the response
   came from that origin.
4. Every later `/api/*` request (and every image request) carries the cookie.
   Next forwards the `Cookie` header to the API, which verifies the JWT with
   `getSession(req)`.
5. Server components cannot read the browser cookie jar. `getSession()` in
   `frontend/src/lib/session.ts` takes the incoming `Cookie` header and calls
   `${BACKEND_URL}/api/me` directly; layouts redirect when it returns null.

Production notes: `BACKEND_URL` is read at build time and baked into the
rewrite, so set it before `npm run build` on the frontend host. It must be
reachable from that server, not from the visitor's browser. `FRONTEND_ORIGIN`
on the API is only for direct cross-origin calls with credentials (CORS); the
normal browser flow does not use CORS. Because production adds `Secure` to the
cookie, serve the frontend over HTTPS.

## Desktop app

`frontend/desktop/` is an Electron shell over the frontend, for users and
officers. It has no UI or business logic of its own: the window loads
`APP_URL` (default `http://localhost:3000`), so the desktop app talks to the
same proxy rewrite and the same session cookie as a browser.

- `main.js` — window, menus (Go, Officer, View, Help), navigation guard
  (other origins open in the system browser), single-instance lock.
  `--officer` opens `/officer/dashboard`.
- `servers.js` — when `APP_URL` is local and not answering, starts
  `npm run dev` in `backend/` (waits for `:4000/api/health`) and then in
  `frontend/` (waits for `:3000/api/health`). Output goes to the Electron
  `userData/logs` folder. On quit it stops only the process trees it started
  (`taskkill /T` on Windows, process group on macOS/Linux). `AUTO_START=0`
  disables this.
- `status.html` — local progress/error screen; its Retry button sets
  `#retry`, which `main.js` catches to boot again.
- The renderer runs sandboxed with `contextIsolation` and no Node.js.

## Data model

`backend/prisma/schema.prisma` is the source of truth.

- **User** — `id`, unique `email`, `passwordHash`, `role` (`USER` | `OFFICER`),
  `isActive`, `createdAt`. Users both sell and buy; officers come from the seed.
- **Lot** — seller, `material`, positive `quantity`, `unit` (default `kg`),
  `location`, optional `photoPath`, optional `aiLabel`/`aiConfidence`, `status`
  (`AVAILABLE` | `RESERVED` | `SOLD` | `REMOVED`), timestamps. Indexed by
  material and status.
- **Order** — one whole lot, buyer, status
  (`PENDING` | `COMPLETED` | `CANCELLED`), timestamps. Indexed by lot.
- **LotEvent** — append-only timeline entry for a lot: event type, actor, note,
  timestamp. Indexed by lot.
- **Photo** — uploaded image bytes (`data`), `mimeType`, and `createdAt`. Lots
  store `photoPath` as `/api/uploads/<id>` rather than a filesystem path.
  Seeded demo lots use material-specific Wikimedia Commons URLs instead of
  committed image files.

Enums live only in the Prisma schema and are imported from `@prisma/client` in
the backend. The frontend never imports Prisma: it mirrors the enums as string
unions and describes every API response in `frontend/src/lib/types.ts`.
The generated client is a singleton in `backend/src/lib/db.ts`.

## Auth and roles

The API implementation lives in `backend/src/lib/auth.ts` and
`backend/src/features/auth/`; the frontend guards layouts with the API-backed
`frontend/src/lib/session.ts` helper.

- Login verifies the bcrypt hash, rejects inactive accounts, and signs a 1-day
  HS256 JWT (`sub` = user id, `role`) with jose. The token lives only in the
  `ecowaste_session` httpOnly, SameSite=Lax cookie (`Secure` in production).
- `getSession(req)` verifies the JWT from `req.cookies` and returns
  `{ userId, role }` or `null`. `requireAuth` and `requireRole` are Express
  middleware: they attach `req.session`, throw 401 when signed out, and throw
  403 for the wrong role. Checked-in user data is re-read from the database by
  the service.
- Pages are guarded in server layouts: `(user)/layout.tsx` redirects
  signed-out visitors to `/login`; `officer/layout.tsx` also redirects
  non-officers to `/marketplace`. `(auth)/layout.tsx` sends signed-in users to
  their home area. Guarding uses `frontend/src/lib/session.ts`, which calls
  `${BACKEND_URL}/api/me` with the incoming `Cookie` header and returns the
  user or null. There is no Next.js middleware.
- Login redirects USER to `/marketplace` and OFFICER to `/officer/dashboard`.
  The Navbar is a server component: it calls `getSession()` and shows public,
  user, or officer links plus the logout button.
- Public registration always creates USER. Seed accounts:
  `officer@ecowaste.test / Officer123!`, `user1@ecowaste.test`,
  `user2@ecowaste.test`, and `user3@ecowaste.test` / `User1234!`.

## Lots and photos

Implemented in T3 with `backend/src/features/lots/`,
`backend/src/features/classifier/`, and their frontend components.

- `POST /api/classify` accepts `multipart/form-data` through multer (5 MB
  parser cap, JPG/PNG/WebP only). The service keeps the user-facing 4 MB
  validation, stores the bytes as a `Photo` row, then calls the classifier
  stub. The stub returns no label; the user always confirms the material. The
  lot stores `photoPath` (`/api/uploads/<id>`) plus optional `aiLabel` and
  `aiConfidence`.
- `GET /api/uploads/:file` reads the `Photo` row and returns the bytes with the
  stored content type. Ids are validated against a strict pattern, so
  traversal is impossible. Photos are public so marketplace cards can show
  them without an extra session check. Photo bytes deliberately stay in
  PostgreSQL (production readiness) so the API works on a read-only/serverless
  filesystem;
  `backend/uploads/` exists only as an ignored placeholder and no request
  writes there.
- Creating a lot and logging `LOT_CREATED` plus exactly one of
  `LABEL_SET_MANUALLY`, `LABEL_CONFIRMED`, `LABEL_CORRECTED` happen in one
  transaction.
- Editing (`quantity`, `location`) and removal are owner-only and only while
  the lot is `AVAILABLE`. The service uses a conditional `updateMany` and logs
  `LOT_UPDATED` / `LOT_REMOVED` in the same transaction. Removal sets status
  `REMOVED`; rows are never hard-deleted.
- `/lots/new` is a two-step client form (photo upload/preview, then label and
  details). `/my-lots` lists every status and offers inline edit/remove while
  available.

## Marketplace and lot detail

Implemented in T4 with `backend/src/features/lots/service.ts` and
`frontend/src/features/lots/components/`.

- `GET /api/lots` is the marketplace feed. `listLots()` builds a Prisma `where`
  from `material`, case-insensitive `location`/`q` contains filters (combined
  with `AND`), and `status` (default `AVAILABLE`). `sort=newest` orders by
  `createdAt`, `sort=quantity` orders by quantity descending then newest. The
  page is fetched with `skip`/`take` in one `$transaction` with `count()`, and
  `pages` is clamped to at least 1. The select projection includes only the
  seller's `name`, never email or seller id.
- `GET /api/lots/[id]` selects one lot with the same seller-safe projection plus
  `sellerId`, `aiLabel`, `aiConfidence` and `updatedAt`. The static
  `/api/lots/mine` route still wins over the dynamic `[id]` segment.
- `/marketplace` is a client component (`marketplace-browser`) that calls
  `apiClient` on mount and whenever applied filters or the page change. The
  form applies material/location/sort on submit, resets to page 1, and shows
  loading, error, empty, and no-photo placeholder states. Pagination is
  client-side Previous/Next over the API's `page`/`pages`.
- `/lots/[id]` (`lot-detail`) loads the detail endpoint and shows photo,
  material/status badges, quantity, location, seller, dates, the order panel
  and the lot history timeline.
- The seed adds 15 varied demo lots (11 `AVAILABLE`, 2 `RESERVED`, 2 `SOLD`)
  across both demo sellers. It is idempotent via `sellerId + material +
  location`, so re-running the seed does not duplicate lots.

## Orders and handover

Implemented in T5 with `backend/src/features/orders/`.

- `POST /api/orders` reserves a whole lot. Inside one transaction `placeOrder()`
  checks the lot and seller, conditionally updates the lot from `AVAILABLE` to
  `RESERVED` with `updateMany` (`count === 1`), creates a `PENDING` order and
  logs `ORDER_PLACED`. The conditional update is the only double-order guard:
  two concurrent buyers cannot both reserve the same lot, and the loser gets
  409.
- `PATCH /api/orders/[id]/confirm-handover` is seller-only. It conditionally
  updates the order from `PENDING` to `COMPLETED` with `completedAt`, moves the
  lot from `RESERVED` to `SOLD`, and logs `HANDOVER_CONFIRMED` in the same
  transaction.
- `PATCH /api/orders/[id]/cancel` accepts the buyer or the seller. It
  conditionally updates the order from `PENDING` to `CANCELLED`, restores the
  lot from `RESERVED` to `AVAILABLE`, and logs `ORDER_CANCELLED`.
- `GET /api/orders/mine?as=buyer|seller` uses `buyerId` or `lot.sellerId` as the
  filter, newest first. The projection includes a lot summary and only the
  other party's name, never an email.
- The lot detail order panel now places orders with a confirmation dialog. It
  shows explicit messages for the seller's own lot, a reserved lot, a sold lot
  and a removed listing, and refreshes the lot status on success.
- `/my-orders` has buyer and seller tabs. Pending buyer orders offer cancel;
  pending seller orders offer confirm handover and cancel. Actions use confirm
  dialogs, update the affected card in place and show success/error toasts.
- Order events use human-readable notes: `Order placed by <name>.`,
  `Handover confirmed by <name>.`, `Order cancelled by <name>.`

## Lot history and timeline

Implemented in T6 with `backend/src/features/events/`.

- `LotEvent` is append-only. `logEvent(tx, lotId, type, actorId, note)` is the
  only writer; there are no update or delete helpers, and no route mutates or
  removes events. Every lot state change logs inside the same transaction as
  the change it describes:
  - create → `LOT_CREATED` plus `LABEL_SET_MANUALLY`, `LABEL_CONFIRMED` or
    `LABEL_CORRECTED` depending on the AI suggestion,
  - edit → `LOT_UPDATED`,
  - removal → `LOT_REMOVED`,
  - order → `ORDER_PLACED`; handover → `HANDOVER_CONFIRMED`; cancel →
    `ORDER_CANCELLED`.
- Event notes are human-readable sentences naming the material/quantity or the
  actor, e.g. `Material set manually to Paper.` and
  `Handover confirmed by Alex Rivera.`
- `GET /api/lots/[id]/timeline` requires a session, validates the id, 404s for
  missing lots, and returns events oldest first (`createdAt asc, id asc`). Each
  event exposes `{ id, type, note, actorName, createdAt }`; actor emails and ids
  are never returned.
- `frontend/src/features/events/components/Timeline.tsx` renders a vertical timeline
  with an icon and colour style per `EventType`, the readable note, the actor's
  name, both a relative and an absolute timestamp, and loading/error/empty
  states. It lives in the `id="history"` section of the lot detail page and
  scrolls itself into view when the URL hash is `#history`, because the lot
  detail loads on the client and the anchor does not exist at navigation time.
- `/my-lots` rows and `/my-orders` cards link to `/lots/[id]#history` so a
  seller or buyer can jump straight to the history of the related lot.
- Seed creates `LOT_CREATED` + `LABEL_SET_MANUALLY` for new demo lots and the
  order events for the three demo orders. Re-seeding is idempotent and does not
  duplicate them.

## Officer area

Implemented in T7 with `backend/src/features/admin/`.

- All `/api/admin/*` routes enforce `requireRole(Role.OFFICER)` — 401 without
  cookie, 403 for USER.
- `GET /api/admin/stats` returns expanded platform data: total and active user
  counts, total and available lot counts, total and pending order counts, plus
  aggregated chart data: kg and lot count per material (`groupBy`), lot count
  per status, order count per status, and lots created per day for the last 14
  days (zero-filled to always return 14 entries).
- `GET /api/admin/users` lists all users with a lot count (`_count: { lots }`)
  and supports name/email search and pagination.
- `PATCH /api/admin/users/[id]` toggles `isActive`. An officer cannot change
  their own status (403) and cannot modify other officers (403).
- `GET /api/admin/lots` lists all lots across all statuses with optional
  `material`, `status`, and `q` (location substring) filters.
- `PATCH /api/admin/lots/[id]/remove` sets `REMOVED`, logs `LOT_REMOVED` with
  the officer as actor, and rejects `SOLD` and already-`REMOVED` lots (409).
- `frontend/src/components/layout/officer-sidebar.tsx` is a client component that uses
  `usePathname` for active-link highlighting. The officer layout wraps children
  in a flex container with the sidebar on the left.
- `/officer/dashboard` renders stat cards and three recharts charts (bar for kg
  by material, doughnut for lots by status, line for lots per day). Charts are
  isolated in `frontend/src/features/admin/components/admin-charts.tsx` (`"use client"`)
  so the page component itself can remain a server component.
- `/officer/users` has debounced search, paginated table, and
  activate/deactivate toggle with toast feedback.
- `/officer/lots` has material/status/location filters, paginated table, a
  Timeline link to `/lots/[id]#history`, and a two-step remove action.

## Feature map

Target routes/pages for the whole project. T1 implements `/api/health`; T2
implements auth, `/api/me`, and officer stats; T3 implements lots, uploads and
the classifier stub; T4 implements the marketplace feed and lot detail; T5
implements orders and handover; T6 implements the lot timeline; T7 implements
the officer admin area. Page paths in the table are under `frontend/src/app/`.

| Feature | FRs | Service file | Routes | Pages |
| --- | --- | --- | --- | --- |
| Auth | FR01, FR02 | `backend/src/features/auth/service.ts` | `/api/auth/register`, `/api/auth/login`, `/api/auth/logout`, `/api/me` | `(auth)/login`, `(auth)/register`, `(user)/profile` |
| Lots | FR03, FR04, FR09, FR10, FR11 | `backend/src/features/lots/service.ts` | `/api/lots`, `/api/lots/mine`, `/api/lots/[id]`, `/api/classify`, `/api/uploads/[id]` | `(user)/marketplace`, `(user)/lots/[id]`, `(user)/lots/new`, `(user)/my-lots` |
| Orders | FR12, FR13, FR14 | `backend/src/features/orders/service.ts` | `/api/orders`, `/api/orders/mine`, `/api/orders/[id]/confirm-handover`, `/api/orders/[id]/cancel` | `(user)/my-orders`, order actions on lot detail |
| Events | FR17, FR18, FR19 | `backend/src/features/events/service.ts` | `/api/lots/[id]/timeline` | Lot timeline on `(user)/lots/[id]`; history links from `my-lots` and `my-orders` |
| Admin | FR20 | `backend/src/features/admin/service.ts` | `/api/admin/stats`, `/api/admin/users`, `/api/admin/users/[id]`, `/api/admin/lots`, `/api/admin/lots/[id]/remove` | `officer/dashboard`, `officer/users`, `officer/lots` |
| Classifier | stub (no FR) | `backend/src/features/classifier/service.ts` | `/api/classify` (stub) | Suggestion panel on `(user)/lots/new` |

## Cross-cutting helpers

Backend:

- `backend/src/lib/http.ts` — `ApiError`, `asyncHandler`, and the global error
  middleware that emits `{ error }` (zod and upload errors → 400).
- `backend/src/lib/auth.ts` — JWT signing/verification with Express
  `req.cookies` / `res.cookie`, `requireAuth`, `requireRole`.
- `backend/src/lib/db.ts` — Prisma client singleton.
- `backend/src/lib/constants.ts` — labels used by service event notes.

Frontend:

- `frontend/src/lib/api-client.ts` — browser fetch wrapper; sends cookies,
  unwraps `{ error }`, redirects to `/login` on 401. Paths are relative
  (`/api/...`) and the Next rewrite proxies them to `BACKEND_URL`.
- `frontend/src/lib/session.ts` — server-only `getSession()` used by layouts
  and the Navbar; forwards the incoming cookie to `GET /api/me`.
- `frontend/src/lib/types.ts` — string unions and API response types; no
  Prisma import.
- `frontend/src/lib/constants.ts` — labels and badge colours.
