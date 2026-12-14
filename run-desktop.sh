#!/usr/bin/env bash
# Run the EcoWaste desktop app (Electron) with everything it needs:
# database, migrations, demo seed, backend API (:4000), frontend (:3000),
# then the desktop window. Closing the window stops the servers.
#
# Usage:
#   ./run-desktop.sh              open the desktop app
#   ./run-desktop.sh --officer    open it on the officer dashboard
#   ./run-desktop.sh --prod       use production builds of both apps
#   ./run-desktop.sh --no-seed    skip seeding demo data
#   ./run-desktop.sh --no-docker  use the database in backend/.env, not Docker
#
# Works in Git Bash (Windows), macOS and Linux. It is a thin wrapper around
# ./run.sh --desktop, so both scripts share the same setup steps.

set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

for arg in "$@"; do
  if [ "$arg" = "-h" ] || [ "$arg" = "--help" ]; then
    sed -n '2,14p' "$0" | sed 's/^# \{0,1\}//'
    exit 0
  fi
done

exec ./run.sh --desktop "$@"
