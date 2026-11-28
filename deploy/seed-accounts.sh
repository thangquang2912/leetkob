#!/usr/bin/env bash
set -euo pipefail

if [[ $(id -u) -ne 0 ]]; then
  echo 'Run this script with sudo on the VM.' >&2
  exit 1
fi
cd /opt/leetkob/app
read -r -s -p 'Choose a demo account password (at least 12 characters): ' seed_password
printf '\n'
if (( ${#seed_password} < 12 )) || [[ "$seed_password" == leetkob-demo-2026 ]]; then
  echo 'Choose a longer password that differs from the repository default.' >&2
  exit 1
fi

# Either service may have created the SQLite files with owner-only write access.
bash /opt/leetkob/app/deploy/prepare-db.sh

# Only the seed process receives this value. No password file is written to the repository.
SEED_PASSWORD="$seed_password" SQLITE_DB_PATH=/var/lib/leetkob/leetkob.db \
  runuser -u leetkob-api -- /opt/leetkob/node/bin/node dist/cli/seed-accounts.js
unset seed_password
