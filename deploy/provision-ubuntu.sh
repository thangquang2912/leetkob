#!/usr/bin/env bash
set -euo pipefail

app_dir=/opt/leetkob/app
node_version=24.22.3
node_dir="/opt/node-v${node_version}"

if [[ $(id -u) -ne 0 ]]; then
  echo 'Run this script with sudo.' >&2
  exit 1
fi

repo_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd -P)
if [[ "$repo_dir" != "$app_dir" ]]; then
  echo "Clone the repository to ${app_dir} before provisioning." >&2
  exit 1
fi

# Azure VM image used by this project: Ubuntu 24.04 LTS, x64.
source /etc/os-release
if [[ "$ID" != ubuntu || "$VERSION_ID" != 24.04 || $(dpkg --print-architecture) != amd64 ]]; then
  echo 'This provisioner requires Ubuntu 24.04 amd64.' >&2
  exit 1
fi

apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y ca-certificates certbot curl git nginx python3-certbot-nginx \
  python3-minimal xz-utils

# Docker's official apt repository; do not use the get.docker.com convenience script.
if ! command -v docker >/dev/null 2>&1; then
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
  chmod a+r /etc/apt/keyrings/docker.asc
  cat > /etc/apt/sources.list.d/docker.sources <<EOF
Types: deb
URIs: https://download.docker.com/linux/ubuntu
Suites: ${UBUNTU_CODENAME:-$VERSION_CODENAME}
Components: stable
Architectures: amd64
Signed-By: /etc/apt/keyrings/docker.asc
EOF
  apt-get update
  DEBIAN_FRONTEND=noninteractive apt-get install -y \
    docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
fi
systemctl enable --now docker
docker info >/dev/null
getent group docker >/dev/null || groupadd --system docker

# Install a pinned Node 24 binary and verify its SHA-256 against Node's release manifest.
if [[ ! -x "$node_dir/bin/node" ]]; then
  download_dir=$(mktemp -d)
  trap 'rm -rf -- "$download_dir"' EXIT
  node_archive="node-v${node_version}-linux-x64.tar.xz"
  release_url="https://nodejs.org/download/release/v${node_version}"
  curl -fsSL "${release_url}/${node_archive}" -o "${download_dir}/${node_archive}"
  curl -fsSL "${release_url}/SHASUMS256.txt" -o "${download_dir}/SHASUMS256.txt"
  awk -v file="$node_archive" '$2 == file { print; found=1 } END { if (!found) exit 1 }' \
    "${download_dir}/SHASUMS256.txt" > "${download_dir}/node.sha256"
  (cd "$download_dir" && sha256sum --check node.sha256)
  install -d -m 0755 "$node_dir"
  tar -xJf "${download_dir}/${node_archive}" -C "$node_dir" --strip-components=1
fi
ln -sfn "$node_dir" /opt/leetkob/node
ln -sfn /opt/leetkob/node/bin/node /usr/local/bin/node
ln -sfn /opt/leetkob/node/bin/npm /usr/local/bin/npm
ln -sfn /opt/leetkob/node/bin/npx /usr/local/bin/npx
/opt/leetkob/node/bin/node --version

getent group leetkob >/dev/null || groupadd --system leetkob
if ! id -u leetkob-api >/dev/null 2>&1; then
  useradd --system --gid leetkob --home-dir /nonexistent --shell /usr/sbin/nologin leetkob-api
fi
if ! id -u leetkob-worker >/dev/null 2>&1; then
  useradd --system --gid leetkob --groups docker --home-dir /nonexistent \
    --shell /usr/sbin/nologin leetkob-worker
else
  usermod -aG docker leetkob-worker
fi
install -d -m 2770 -o leetkob-api -g leetkob /var/lib/leetkob
install -d -m 0700 -o root -g root /etc/leetkob

# Existing secret files are never overwritten on repeat runs.
if [[ ! -e /etc/leetkob/api.env ]]; then
  install -m 0600 -o root -g root "$app_dir/deploy/api.env.example" /etc/leetkob/api.env
fi
if [[ ! -e /etc/leetkob/worker.env ]]; then
  install -m 0600 -o root -g root "$app_dir/deploy/worker.env.example" /etc/leetkob/worker.env
fi

# Deploy tools outside the checkout, so they survive deploying a ref that predates them.
for tool in deploy rollback; do
  install -m 0755 -o root -g root "$app_dir/deploy/${tool}.sh" "/usr/local/sbin/leetkob-${tool}.new"
  mv -f "/usr/local/sbin/leetkob-${tool}.new" "/usr/local/sbin/leetkob-${tool}"
done
install -m 0644 "$app_dir/deploy/leetkob-api.service" /etc/systemd/system/leetkob-api.service
install -m 0644 "$app_dir/deploy/leetkob-worker.service" /etc/systemd/system/leetkob-worker.service
# HTTPS once the Let's Encrypt certificate exists (deploy/README.md, section 3); until then the
# HTTP-only bootstrap site, so certbot can answer its challenge on port 80.
cert_dir=/etc/letsencrypt/live/leetkob.japaneast.cloudapp.azure.com
if [[ -f "$cert_dir/fullchain.pem" && -f /etc/letsencrypt/options-ssl-nginx.conf ]]; then
  install -m 0644 "$app_dir/deploy/nginx.conf" /etc/nginx/sites-available/leetkob.conf
  nginx_mode=https
else
  install -m 0644 "$app_dir/deploy/nginx-bootstrap.conf" /etc/nginx/sites-available/leetkob.conf
  nginx_mode=bootstrap
fi
ln -sfn /etc/nginx/sites-available/leetkob.conf /etc/nginx/sites-enabled/leetkob.conf
if [[ -L /etc/nginx/sites-enabled/default ]]; then
  unlink /etc/nginx/sites-enabled/default
fi
systemctl daemon-reload
nginx -t
systemctl enable --now nginx
systemctl reload nginx

if [[ "$nginx_mode" == bootstrap ]]; then
  echo 'Nginx serves HTTP only: issue the certificate (deploy/README.md, section 3), then re-run this script.'
fi
echo 'Provisioned host packages and services. Edit /etc/leetkob/*.env, then run: sudo leetkob-deploy <ref>.'
