#!/bin/sh
# Production entrypoint: apply migrations once, run the job worker (restarted if it exits), then the API.
set -e
python -m app.db.migrate
(
  while true; do
    python -m app.worker || true
    echo "worker exited; restarting in 3s" >&2
    sleep 3
  done
) &
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips="*"
