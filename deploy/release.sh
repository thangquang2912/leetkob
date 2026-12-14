#!/usr/bin/env bash
set -euo pipefail

app_dir=/opt/leetkob/app
node_bin=/opt/leetkob/node/bin/node

if [[ $(id -u) -ne 0 ]]; then
  echo 'Run this script with sudo.' >&2
  exit 1
fi
cd "$app_dir"
if [[ ! -x "$node_bin" || ! -f /etc/leetkob/api.env || ! -f /etc/leetkob/worker.env ]]; then
  echo 'Run deploy/provision-ubuntu.sh before releasing.' >&2
  exit 1
fi
if ! git diff --quiet || ! git diff --cached --quiet; then
  echo 'Commit or discard tracked source changes before deploying.' >&2
  exit 1
fi

# Check the two service environments without printing any secret value.
"$node_bin" --env-file=/etc/leetkob/api.env -e '
  if (process.env.HOST !== "127.0.0.1" || process.env.PORT !== "3000" ||
      process.env.SQLITE_DB_PATH !== "/var/lib/leetkob/leetkob.db") {
    throw new Error("api.env must bind only to loopback and use the persistent database");
  }
'
"$node_bin" --env-file=/etc/leetkob/worker.env -e '
  if (process.env.SQLITE_DB_PATH !== "/var/lib/leetkob/leetkob.db" ||
      process.env.SANDBOX_IMAGE !== "leetkob-sandbox:pa3" ||
      !["0", "1"].includes(process.env.MODEL_OFF)) {
    throw new Error("worker.env has an invalid database, sandbox image, or MODEL_OFF value");
  }
  if (process.env.MODEL_OFF === "0" && !process.env.GEMINI_API_KEY) {
    throw new Error("worker.env needs GEMINI_API_KEY when MODEL_OFF=0");
  }
'

# The running processes use these files, so stop them before replacing node_modules/dist.
systemctl stop leetkob-worker.service leetkob-api.service 2>/dev/null || true
export PATH="/opt/leetkob/node/bin:$PATH"
npm ci
npm run lint
npm run format:check
npm run typecheck
npm test
npm run build
docker build -f sandbox/Dockerfile -t leetkob-sandbox:pa3 .
npm run test:sandbox
docker build -f Dockerfile.checker -t leetkob-checker:pa3 .

systemctl enable leetkob-api.service leetkob-worker.service
systemctl start leetkob-api.service
api_ready=0
for ((attempt = 1; attempt <= 30; attempt++)); do
  if curl -fsS http://127.0.0.1:3000/health >/dev/null 2>&1; then
    api_ready=1
    break
  fi
  sleep 1
done
if (( api_ready == 0 )); then
  systemctl status leetkob-api.service --no-pager >&2 || true
  echo 'API did not become healthy within 30 seconds.' >&2
  exit 1
fi
systemctl start leetkob-worker.service
systemctl is-active --quiet leetkob-api.service
systemctl is-active --quiet leetkob-worker.service
curl -fsS http://127.0.0.1:3000/health
printf '\n'
# Through Nginx: HTTPS when the certificate is installed, otherwise the HTTP bootstrap site.
if [[ -f /etc/letsencrypt/live/leetkob.japaneast.cloudapp.azure.com/fullchain.pem ]]; then
  curl -fsS --resolve leetkob.site:443:127.0.0.1 https://leetkob.site/health
else
  curl -fsS http://127.0.0.1/health
fi
printf '\n'
echo 'Release is serving locally. Verify https://leetkob.site and the TA/student flow next.'
