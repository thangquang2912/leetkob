#!/usr/bin/env bash
# Accounts for the load test, on the VM:
#   sudo bash /opt/leetkob/app/deploy/load-accounts.sh
# Creates load-ta and load-student-01 … load-student-80 in the class "PA5 Load Test", or sets new
# passwords if they exist. The passwords are printed once and stored only as hashes: copy them into
# the Load test section of ACCESS.md. The marking accounts are not touched.
set -euo pipefail

if [[ $(id -u) -ne 0 ]]; then
  echo 'Run this script with sudo on the VM.' >&2
  exit 1
fi
if (( $# > 0 )); then
  echo 'Usage: load-accounts.sh' >&2
  exit 1
fi
cd /opt/leetkob/app

# Either service may have created the SQLite files with owner-only write access.
bash /opt/leetkob/app/deploy/prepare-db.sh

SQLITE_DB_PATH=/var/lib/leetkob/leetkob.db \
  runuser -u leetkob-api -- /opt/leetkob/node/bin/node dist/cli/load-accounts.js
