#!/usr/bin/env bash
set -euo pipefail

if [[ $(id -u) -ne 0 ]]; then
  echo 'Run this script as root.' >&2
  exit 1
fi

# The API and worker have separate Unix identities but share SQLite WAL files.
# Wait for the API to create its files before starting the worker, then make
# each file writable by their common leetkob group. SQLite creates some files
# with mode 0644 regardless of the service umask.
if [[ ${1:-} == wait-api ]]; then
  ready=0
  for ((attempt = 1; attempt <= 30; attempt++)); do
    if curl -fsS http://127.0.0.1:3000/health >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 1
  done
  if (( ready == 0 )); then
    echo 'API did not become healthy before worker startup.' >&2
    exit 1
  fi
elif (( $# != 0 )); then
  echo 'Usage: prepare-db.sh [wait-api]' >&2
  exit 1
fi

install -d -m 2770 -o leetkob-api -g leetkob /var/lib/leetkob
db_group=$(getent group leetkob | cut -d: -f3)
python3 - "$db_group" <<'PY'
import errno
import os
import stat
import sys

gid = int(sys.argv[1])
for suffix in ('', '-wal', '-shm'):
    path = '/var/lib/leetkob/leetkob.db' + suffix
    try:
        fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_CLOEXEC)
    except FileNotFoundError:
        continue
    except OSError as error:
        if error.errno == errno.ELOOP:
            raise SystemExit(f'Refusing symlink at {path}')
        raise
    try:
        metadata = os.fstat(fd)
        if not stat.S_ISREG(metadata.st_mode):
            raise RuntimeError(f'Not a regular SQLite file: {path}')
        os.fchown(fd, -1, gid)
        os.fchmod(fd, 0o660)
    finally:
        os.close(fd)
PY
