#!/usr/bin/env bash
# Run EcoWaste locally: database, backend API (:4000), then frontend (:3000).
#
# Usage:
#   ./run.sh              dev mode (hot reload)
#   ./run.sh --prod       production builds (npm run build && npm start)
#   ./run.sh --no-seed    skip seeding demo data
#   ./run.sh --no-docker  do not touch Docker; use the database in backend/.env
#   ./run.sh --desktop    open the Electron desktop app instead of a browser
#   ./run.sh --officer    desktop app, opened on the officer dashboard
#
# Works in Git Bash (Windows), macOS and Linux. Ctrl+C (or closing the
# desktop window) stops everything.

set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$ROOT"

MODE="dev"
SEED=1
USE_DOCKER=1
DESKTOP=0
OFFICER=0
DB_CONTAINER="ecowaste-db"
API_PORT=4000
WEB_PORT=3000

for arg in "$@"; do
  case "$arg" in
    --prod) MODE="prod" ;;
    --no-seed) SEED=0 ;;
    --no-docker) USE_DOCKER=0 ;;
    --desktop) DESKTOP=1 ;;
    --officer) DESKTOP=1; OFFICER=1 ;;
    -h|--help) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (see --help)" >&2; exit 1 ;;
  esac
done

info() { printf '\033[1;32m==>\033[0m %s\n' "$*"; }
warn() { printf '\033[1;33m!!\033[0m  %s\n' "$*" >&2; }
die()  { printf '\033[1;31mxx\033[0m  %s\n' "$*" >&2; exit 1; }

# --- 1. Prerequisites --------------------------------------------------------
command -v node >/dev/null || die "Node.js 22+ is required (https://nodejs.org)."
command -v npm  >/dev/null || die "npm is required."
command -v curl >/dev/null || die "curl is required."
NODE_MAJOR="$(node -p 'process.versions.node.split(".")[0]')"
[ "$NODE_MAJOR" -ge 22 ] || die "Node.js 22+ is required (found $(node --version))."

# --- 2. Environment files ----------------------------------------------------
for app in backend frontend; do
  if [ ! -f "$app/.env" ]; then
    cp "$app/.env.example" "$app/.env"
    info "Created $app/.env from $app/.env.example"
  fi
done

# --- 3. Database -------------------------------------------------------------
db_reachable() {
  # Parses DATABASE_URL from backend/.env and tries a TCP connection.
  (cd backend && node -e '
    process.loadEnvFile(".env");
    const u = new URL(process.env.DATABASE_URL);
    const s = require("net").connect(Number(u.port || 5432), u.hostname);
    s.setTimeout(2000);
    s.on("connect", () => { s.end(); process.exit(0); });
    s.on("error", () => process.exit(1));
    s.on("timeout", () => process.exit(1));
  ')
}

if [ "$USE_DOCKER" = 1 ] && command -v docker >/dev/null; then
  if docker ps --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
    info "PostgreSQL container '$DB_CONTAINER' is running"
  elif docker ps -a --format '{{.Names}}' | grep -qx "$DB_CONTAINER"; then
    info "Starting PostgreSQL container '$DB_CONTAINER'"
    docker start "$DB_CONTAINER" >/dev/null
  else
    info "Creating PostgreSQL container '$DB_CONTAINER' on port 5432"
    docker run --name "$DB_CONTAINER" \
      -e POSTGRES_USER=postgres \
      -e POSTGRES_PASSWORD=postgres \
      -e POSTGRES_DB=ecowaste \
      -p 5432:5432 -d postgres:16-alpine >/dev/null
  fi
  info "Waiting for PostgreSQL to accept connections"
  for _ in $(seq 1 30); do
    docker exec "$DB_CONTAINER" pg_isready -U postgres >/dev/null 2>&1 && break
    sleep 1
  done
  docker exec "$DB_CONTAINER" pg_isready -U postgres >/dev/null 2>&1 \
    || die "PostgreSQL in '$DB_CONTAINER' did not become ready."
else
  [ "$USE_DOCKER" = 1 ] && warn "Docker not found; using the database from backend/.env"
fi

db_reachable || die "Cannot reach the database in backend/.env (DATABASE_URL).
    Start PostgreSQL (or install Docker and re-run), or fix DATABASE_URL."

# --- 4. Dependencies ---------------------------------------------------------
for app in backend frontend; do
  if [ ! -d "$app/node_modules" ]; then
    info "Installing $app dependencies"
    npm --prefix "$app" install
  fi
done
if [ "$DESKTOP" = 1 ] && [ ! -d frontend/desktop/node_modules ]; then
  info "Installing desktop app dependencies (downloads Electron)"
  npm --prefix frontend/desktop install
fi

# --- 5. Migrations and seed --------------------------------------------------
info "Applying database migrations"
(cd backend && npx prisma migrate deploy)

if [ "$SEED" = 1 ]; then
  info "Seeding demo data (idempotent)"
  npm --prefix backend run db:seed
fi

# --- 6. Start the apps -------------------------------------------------------
PIDS=()

stop_all() {
  trap - INT TERM EXIT
  echo
  info "Stopping EcoWaste"
  for pid in "${PIDS[@]:-}"; do
    [ -n "$pid" ] || continue
    if [ -r "/proc/$pid/winpid" ] && command -v taskkill >/dev/null; then
      # Git Bash: kill the whole native Windows process tree (npm -> node).
      taskkill //F //T //PID "$(cat "/proc/$pid/winpid")" >/dev/null 2>&1 || true
    else
      pkill -TERM -P "$pid" 2>/dev/null || true
      kill "$pid" 2>/dev/null || true
    fi
  done
  wait 2>/dev/null || true
}
trap stop_all INT TERM EXIT

prefix() {
  local tag="$1" line
  while IFS= read -r line; do printf '%s %s\n' "$tag" "$line"; done
}

wait_for() {
  local url="$1" name="$2" tries="$3"
  for _ in $(seq 1 "$tries"); do
    curl -fsS -o /dev/null "$url" 2>/dev/null && return 0
    sleep 1
  done
  die "$name did not respond at $url"
}

if [ "$MODE" = "prod" ]; then
  info "Building backend and frontend (production)"
  npm --prefix backend run build
  npm --prefix frontend run build
  BACKEND_CMD="start"
  FRONTEND_CMD="start"
else
  BACKEND_CMD="dev"
  FRONTEND_CMD="dev"
fi

info "Starting backend on http://localhost:$API_PORT"
# Process substitution keeps $! pointing at npm itself, not the log prefixer.
npm --prefix backend run "$BACKEND_CMD" > >(prefix "[api]") 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$API_PORT/api/health" "Backend" 60

info "Starting frontend on http://localhost:$WEB_PORT"
npm --prefix frontend run "$FRONTEND_CMD" > >(prefix "[web]") 2>&1 &
PIDS+=($!)
wait_for "http://localhost:$WEB_PORT/api/health" "Frontend" 120

if [ "$DESKTOP" = 1 ]; then
  STOP_HINT="Close the desktop window (or press Ctrl+C) to stop."
else
  STOP_HINT="Press Ctrl+C to stop."
fi

cat <<EOF

  EcoWaste is running ($MODE)
    App:     http://localhost:$WEB_PORT
    API:     http://localhost:$API_PORT/api/health
    Officer: officer@ecowaste.test / Officer123!
    User:    user1@ecowaste.test   / User1234!

  $STOP_HINT

EOF

if [ "$DESKTOP" = 1 ]; then
  # The servers are already up, so the desktop app only opens the window.
  # When the window closes, npm returns and the EXIT trap stops both servers.
  DESKTOP_SCRIPT="start"
  [ "$OFFICER" = 1 ] && DESKTOP_SCRIPT="start:officer"
  info "Opening the EcoWaste desktop app"
  APP_URL="http://localhost:$WEB_PORT" AUTO_START=0 \
    npm --prefix frontend/desktop run "$DESKTOP_SCRIPT" > >(prefix "[app]") 2>&1 \
    || warn "The desktop app exited with an error."
else
  # Return as soon as either app exits; the EXIT trap then stops the other one.
  wait -n "${PIDS[@]}" || warn "An app exited with an error; stopping EcoWaste."
fi
