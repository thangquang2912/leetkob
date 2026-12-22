#!/usr/bin/env bash
# One-command deployment of a git ref (tag, branch or commit) on the VM:
#
#   sudo leetkob-deploy pa5
#   sudo leetkob-deploy origin/main
#
# leetkob-deploy and leetkob-rollback are copies of this script and rollback.sh in
# /usr/local/sbin, outside the checkout, so they still exist after deploying an older ref that
# predates them (for example pa4). provision-ubuntu.sh installs them, and every deploy of a ref
# that contains them refreshes them; deploying an older ref leaves them as they are.
#
# Steps: fetch, back up the SQLite database, check out the ref (detached), run that ref's own
# deploy/release.sh (quality gates, build, sandbox tests, restart), write version.json for
# GET /version, and append the release to /var/lib/leetkob/releases.log for deploy/rollback.sh.
#
# The whole script is one function that bash parses before running it, because the checkout below
# replaces this very file on disk.
set -euo pipefail

main() {
  local app_dir=/opt/leetkob/app
  local node_bin=/opt/leetkob/node/bin/node
  local data_dir=/var/lib/leetkob
  local db_path="$data_dir/leetkob.db"
  local backup_dir="$data_dir/backups"
  local releases_log="$data_dir/releases.log"
  local keep_backups=10

  if [[ $(id -u) -ne 0 ]]; then
    echo 'Run this script with sudo.' >&2
    exit 1
  fi
  if [[ $# -ne 1 || -z "$1" ]]; then
    echo 'Usage: sudo leetkob-deploy <tag|branch|commit>   e.g. pa5 or origin/main' >&2
    exit 1
  fi
  local ref=$1

  cd "$app_dir"
  if ! git diff --quiet || ! git diff --cached --quiet; then
    echo 'Commit or discard tracked source changes in /opt/leetkob/app before deploying.' >&2
    exit 1
  fi

  git fetch --tags --force origin
  # A branch of this checkout is never updated by fetch, so it is whatever it was when someone last
  # pulled by hand. On 22 Dec 2026 `main` was 30 commits behind and put a PA#4 build live.
  if git show-ref --verify --quiet "refs/heads/${ref}"; then
    echo "'${ref}' is a branch of the VM's own checkout, which fetch never updates." >&2
    echo "Use origin/${ref}, a tag or a commit." >&2
    exit 1
  fi
  local target
  if ! target=$(git rev-parse --verify --quiet "${ref}^{commit}"); then
    echo "Unknown ref '${ref}'. Push it first, or use a tag, origin/<branch> or a commit." >&2
    exit 1
  fi
  local previous
  previous=$(git rev-parse HEAD)
  # Going back is only done on purpose: leetkob-rollback, or a drill, sets LEETKOB_ALLOW_OLDER=1.
  if [[ "$target" != "$previous" && "${LEETKOB_ALLOW_OLDER:-0}" != 1 ]] &&
    git merge-base --is-ancestor "$target" "$previous"; then
    echo "${ref} (${target:0:7}) is older than the running release (${previous:0:7})." >&2
    echo "To go back on purpose: sudo leetkob-rollback, or sudo LEETKOB_ALLOW_OLDER=1 leetkob-deploy ${ref}" >&2
    exit 1
  fi
  echo "Deploying ${ref} (${target}); currently running ${previous}."

  # Consistent snapshot of the live WAL database; old code keeps working on it (migrations are
  # additive), and this copy is the way back if a release ever damages data.
  install -d -m 0700 -o root -g root "$backup_dir"
  if [[ -f "$db_path" ]]; then
    local stamp backup
    stamp=$(date -u +%Y%m%dT%H%M%SZ)
    backup="$backup_dir/${stamp}-${previous:0:7}.db"
    # The backup path is built here from a timestamp and a hex SHA, so it needs no SQL escaping.
    "$node_bin" -e '
      const { DatabaseSync } = require("node:sqlite");
      const [, src, dest] = process.argv;
      const db = new DatabaseSync(src, { readOnly: true });
      db.exec("VACUUM INTO \x27" + dest + "\x27");
      db.close();
    ' "$db_path" "$backup"
    chmod 0600 "$backup"
    echo "Database backed up to ${backup}"
    ls -1t "$backup_dir"/*.db 2>/dev/null | tail -n +$((keep_backups + 1)) | xargs -r rm -f --
  fi

  # First use: record the release that is running now, so rollback.sh has somewhere to go back to.
  if [[ ! -s "$releases_log" ]]; then
    printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$previous" 'pre-deploy.sh' >> "$releases_log"
  fi

  git checkout --quiet --detach "$target"

  # The target's own release steps. On failure the app services stay stopped (see release.sh);
  # run leetkob-rollback to return to the last good release.
  bash "$app_dir/deploy/release.sh"

  # version.json sits at the repository root (git-ignored); the API reads it on every request.
  local tag
  tag=$(git tag --points-at "$target" --sort=-creatordate | head -n 1)
  "$node_bin" -e '
    const [, file, commit, tag, ref] = process.argv;
    const info = { commit, tag: tag || null, ref, builtAt: new Date().toISOString() };
    require("node:fs").writeFileSync(file, JSON.stringify(info, null, 2) + "\n");
  ' "$app_dir/version.json" "$target" "$tag" "$ref"
  chmod 0644 "$app_dir/version.json"

  printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$target" "$ref" >> "$releases_log"

  # Replace by rename, not in place: this script may itself be running as leetkob-deploy.
  if [[ -f "$app_dir/deploy/deploy.sh" && -f "$app_dir/deploy/rollback.sh" ]]; then
    local tool
    for tool in deploy rollback; do
      install -m 0755 -o root -g root "$app_dir/deploy/${tool}.sh" "/usr/local/sbin/leetkob-${tool}.new"
      mv -f "/usr/local/sbin/leetkob-${tool}.new" "/usr/local/sbin/leetkob-${tool}"
    done
  else
    echo "${ref} has no deploy tools; keeping /usr/local/sbin/leetkob-{deploy,rollback} as they are."
  fi
  echo "Deployed ${ref} (${target}). Check: curl -fsS https://leetkob.site/version"
}

main "$@"
exit
