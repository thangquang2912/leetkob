#!/usr/bin/env bash
# Accounts for marking, on the VM:
#   sudo bash /opt/leetkob/app/deploy/marking-accounts.sh               create them, or set new passwords
#   sudo bash /opt/leetkob/app/deploy/marking-accounts.sh --lock-demo   lock the old demo accounts
# The passwords are printed once and stored only as hashes. Copy them into ACCESS.md.
set -euo pipefail

if [[ $(id -u) -ne 0 ]]; then
  echo 'Run this script with sudo on the VM.' >&2
  exit 1
fi
if (( $# > 1 )) || [[ "${1:---lock-demo}" != --lock-demo ]]; then
  echo 'Usage: marking-accounts.sh [--lock-demo]' >&2
  exit 1
fi
cd /opt/leetkob/app

# Either service may have created the SQLite files with owner-only write access.
bash /opt/leetkob/app/deploy/prepare-db.sh

SQLITE_DB_PATH=/var/lib/leetkob/leetkob.db \
  runuser -u leetkob-api -- /opt/leetkob/node/bin/node dist/cli/marking-accounts.js "$@"
