#!/usr/bin/env bash
# Starts the full local backend for lockin development: the Garmin sidecar AND
# the coach proxy, always together. Debug builds of the iOS app talk to
# http://127.0.0.1:8787 by default, which is what this script serves.
#
# Usage: ./scripts/dev.sh   (Ctrl-C stops both)
set -euo pipefail
unset OPENAI_API_KEY
PROXY_PORT="${PORT:-8787}"
if ! [[ "$PROXY_PORT" =~ ^[1-9][0-9]{0,4}$ ]] || (( PROXY_PORT > 65535 || PROXY_PORT == 8788 )); then
  echo "Choose a proxy PORT from 1 through 65535. Port 8788 is reserved for Garmin." >&2
  exit 1
fi
PROXY_URL="http://127.0.0.1:$PROXY_PORT"

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
GARMIN_DIR="$ROOT/GarminService"
PROXY_DIR="$ROOT/Proxy"

if [ ! -x "$GARMIN_DIR/.venv/bin/python" ]; then
  echo "GarminService venv missing — creating it once..."
  python3 -m venv "$GARMIN_DIR/.venv"
  "$GARMIN_DIR/.venv/bin/pip" install -q -r "$GARMIN_DIR/requirements.txt"
fi

if [ ! -d "$PROXY_DIR/node_modules" ]; then
  echo "Proxy node_modules missing — installing once..."
  (cd "$PROXY_DIR" && npm install)
fi

# The proxy reaches the sidecar on this URL (its default, set explicitly here).
export GARMIN_SERVICE_URL="http://127.0.0.1:8788"

# Already running (e.g. in another terminal)? Say so instead of crashing.
if HEALTH=$(curl --noproxy 127.0.0.1 -s -m 2 "$PROXY_URL/health"); then
  if ! grep -Eq '"coachMode"[[:space:]]*:[[:space:]]*"mock"' <<<"$HEALTH"; then
    echo "Port $PROXY_PORT is in use and did not confirm mock coaching. Choose a free PORT and set COACH_PROXY_ENDPOINT in Xcode." >&2
    exit 1
  fi
  echo "The local proxy is already running."
  echo "Proxy:  $HEALTH"
  echo "Garmin: $(curl --noproxy 127.0.0.1 -s -m 2 "$PROXY_URL/garmin/status")"
  if ! curl -s -m 2 http://127.0.0.1:8788/status > /dev/null 2>&1; then
    echo "Garmin sidecar is not reachable on :8788."
    echo "Starting Garmin sidecar only; keep this process running while the existing proxy is active."
    cd "$GARMIN_DIR" && exec .venv/bin/python -m uvicorn main:app --port 8788
  fi
  exit 0
fi

echo "Starting Garmin sidecar on :8788..."
(cd "$GARMIN_DIR" && exec .venv/bin/python -m uvicorn main:app --port 8788) &
GARMIN_PID=$!
trap 'kill "$GARMIN_PID" 2>/dev/null || true' EXIT INT TERM

# Give it a beat, then report whether the Garmin account is connected.
sleep 2
STATUS=$(curl -s http://127.0.0.1:8788/status || echo '{}')
case "$STATUS" in
  *'"loggedIn": true'*|*'"loggedIn":true'*)
    echo "Garmin: connected (tokens found)." ;;
  *)
    echo "Garmin: NOT logged in. One-time fix:"
    echo "  cd GarminService && .venv/bin/python main.py login"
    echo "  (asks email/password/MFA once; tokens persist in GarminService/tokens/)"
    ;;
esac

echo "Starting offline coach proxy at $PROXY_URL (Ctrl-C stops both)..."
cd "$PROXY_DIR" && PORT="$PROXY_PORT" exec npm run dev
