#!/usr/bin/env bash
# Go back to the release before the one that is running:
#
#   sudo bash /opt/leetkob/app/deploy/rollback.sh            # the previous release in the log
#   sudo bash /opt/leetkob/app/deploy/rollback.sh --list     # show the release history
#
# It reads /var/lib/leetkob/releases.log (written by deploy.sh), picks the newest release whose
# commit differs from the running one, and deploys that commit with deploy.sh. Database
# migrations are additive only, so older code runs on the current database; deploy.sh still
# backs the database up first. A copy of deploy.sh is run from /tmp because the checkout replaces
# the files in /opt/leetkob/app.
set -euo pipefail

main() {
  local app_dir=/opt/leetkob/app
  local releases_log=/var/lib/leetkob/releases.log

  if [[ $(id -u) -ne 0 ]]; then
    echo 'Run this script with sudo.' >&2
    exit 1
  fi
  if [[ ! -s "$releases_log" ]]; then
    echo "No release history in ${releases_log}. Deploy a known ref instead: deploy.sh <ref>" >&2
    exit 1
  fi
  if [[ "${1:-}" == '--list' ]]; then
    cat "$releases_log"
    exit 0
  fi

  local current previous
  current=$(git -C "$app_dir" rev-parse HEAD)
  previous=$(awk -v cur="$current" '$2 != cur { sha = $2 } END { print sha }' "$releases_log")
  if [[ -z "$previous" ]]; then
    echo "Every release in ${releases_log} is the running commit ${current}; nothing to go back to." >&2
    exit 1
  fi

  echo "Rolling back from ${current} to ${previous}."
  local runner
  runner=$(mktemp /tmp/leetkob-deploy.XXXXXX.sh)
  cp "$app_dir/deploy/deploy.sh" "$runner"
  bash "$runner" "$previous"
  rm -f -- "$runner"
}

main "$@"
exit
