# LeeTKOB on the Azure Ubuntu VM

Public URL: **<https://leetkob.site>** (also `https://www.leetkob.site` and the Azure DNS label
`https://leetkob.japaneast.cloudapp.azure.com`). The running release is at
<https://leetkob.site/version> and in the page footer.

These files target the team's Ubuntu Server 24.04 **x64** VM (Japan East, 2 vCPU / 4 GiB). Nginx
terminates TLS on port 443 and proxies to the API on loopback port 3000, which also serves the
React bundle. A separate worker owns Docker access and runs untrusted C++ only through
`src/sandbox/runner.ts`. Both processes share SQLite WAL data under `/var/lib/leetkob` on the VM's
persistent OS disk.

## Where each environment's configuration lives

| Environment       | Configuration                                                               | In Git?                          |
| ----------------- | --------------------------------------------------------------------------- | -------------------------------- |
| Production API    | `/etc/leetkob/api.env` (template: `deploy/api.env.example`)                 | template only                    |
| Production worker | `/etc/leetkob/worker.env` (template: `deploy/worker.env.example`)           | template only                    |
| Production Nginx  | `deploy/nginx.conf` → `/etc/nginx/sites-available/leetkob.conf`             | yes                              |
| TLS certificate   | `/etc/letsencrypt/live/leetkob.japaneast.cloudapp.azure.com/` (certbot)     | no                               |
| Services          | `deploy/leetkob-{api,worker}.service` → `/etc/systemd/system/`              | yes                              |
| Running release   | `/opt/leetkob/app/version.json`, history in `/var/lib/leetkob/releases.log` | no (written by `leetkob-deploy`) |
| Database backups  | `/var/lib/leetkob/backups/` (last 10, one per deploy)                       | no                               |
| Local development | `.env` (template: `.env.example`)                                           | template only                    |
| CI                | `.github/workflows/ci.yml`; `GEMINI_API_KEY` as a repository secret         | workflow only                    |

Secrets (`GEMINI_API_KEY`, demo passwords) live only in `/etc/leetkob/*.env` (mode 0600) and the
CI secret store, never in Git.

## 1. Azure, DNS and SSH

- Keep the VM running, and the Public IP **Static**, while the deployment is being assessed.
- In the VM's Network Security Group, allow TCP **22 only from your current public IP**, and TCP
  **80** and **443** from the Internet. Do not expose 3000 or Docker's daemon ports.
- DNS: the Public IP has the Azure DNS name label `leetkob`
  (`leetkob.japaneast.cloudapp.azure.com`). At the `leetkob.site` registrar (tenten.vn) there are
  two records: `A @ → 20.89.60.83` and `A www → 20.89.60.83`.
- Sign in with the downloaded private key:
  `ssh -i /path/to/private-key.pem azureuser@leetkob.site`. Do not copy the private key to the
  VM or the repository.

## 2. Provision the host

Clone the committed tree to the fixed service path; the scripts deliberately refuse another path:

```bash
sudo install -d -m 0755 /opt/leetkob
sudo git clone https://github.com/thangquang2912/leetkob.git /opt/leetkob/app
sudo bash /opt/leetkob/app/deploy/provision-ubuntu.sh
```

The provisioner installs Docker Engine from Docker's apt repository, a pinned and SHA-256-checked
Node.js 24 binary, Nginx and certbot. It creates `leetkob-api` and `leetkob-worker`, the shared
data directory, two systemd units, and `/etc/leetkob/{api,worker}.env` from examples. Re-running
it preserves those environment files and the database. It does **not** start the app.

Nginx gets `deploy/nginx.conf` (HTTPS) when the certificate exists, and otherwise
`deploy/nginx-bootstrap.conf` (HTTP only), so a new VM can obtain the certificate first.

Edit `/etc/leetkob/worker.env` with `sudoedit`. `MODEL_OFF=1` is suitable for the first offline
smoke test. For the scored deployment, set `MODEL_OFF=0`, add the real `GEMINI_API_KEY`, and select
the desired `GEMINI_MODEL`. The key stays outside Git and is available only to the worker process.
The sandbox runner passes a restricted environment to Docker and does not mount the Docker socket
or host files into the submitted program's container. `/etc/leetkob/api.env` must keep
`HOST=127.0.0.1`, `PORT=3000`, and the persistent SQLite path.

Only `leetkob-worker` belongs to the host `docker` group. Docker documents that membership as
root-level access; never add the API service user or a student account to that group. See
<https://docs.docker.com/engine/install/linux-postinstall/>.

## 3. TLS certificate (once per VM)

When the DNS names above resolve to the VM and the bootstrap site answers on port 80:

```bash
sudo certbot --nginx \
  -d leetkob.japaneast.cloudapp.azure.com -d leetkob.site -d www.leetkob.site \
  --agree-tos -m <team-email> --no-eff-email
sudo bash /opt/leetkob/app/deploy/provision-ubuntu.sh   # switch Nginx to deploy/nginx.conf
sudo certbot renew --dry-run                            # the certbot timer renews automatically
curl -I https://leetkob.site/health
```

The first `-d` name becomes the certificate name, which `deploy/nginx.conf` refers to. The
certificate issued on 14 December 2026 covers all three names and expires on 14 March 2027.

## 4. Deploy a release (one command)

```bash
sudo leetkob-deploy pa5                              # a tag
sudo leetkob-deploy origin/main                      # or the tip of main
sudo bash /opt/leetkob/app/deploy/seed-accounts.sh   # first deploy only
```

`leetkob-deploy` and `leetkob-rollback` are `deploy/deploy.sh` and `deploy/rollback.sh` installed
in `/usr/local/sbin` by `provision-ubuntu.sh`. They live outside the checkout because a deploy
replaces the files in `/opt/leetkob/app`, and an older release (such as `pa4`) does not contain
them. Each deploy of a ref that contains them refreshes the installed copies.

`leetkob-deploy <ref>`:

1. fetches tags and branches, and refuses to run if `/opt/leetkob/app` has tracked changes, if the
   ref is a branch of the VM's own checkout (fetch never updates those: write `origin/main`, not
   `main`), or if the ref is older than the running release, unless `LEETKOB_ALLOW_OLDER=1` says
   that going back is meant;
2. backs up the live database with `VACUUM INTO` to `/var/lib/leetkob/backups/`;
3. checks out the ref (detached HEAD);
4. runs that ref's `deploy/release.sh`: stops the services, `npm ci`, the four quality gates,
   `npm run build`, both Docker image builds, all sandbox attack tests, then starts the API, waits
   for `/health`, starts the worker, and checks `/health` through Nginx over HTTPS;
5. writes `/opt/leetkob/app/version.json` (commit, tag, ref, time), served at `GET /version`;
6. appends the release to `/var/lib/leetkob/releases.log` and refreshes the two tools.

Run it while `/opt/leetkob/app` is still at the release that is serving: on first use it records
that commit as the release to roll back to. Do not check out the new ref by hand beforehand.

If any step fails, the app services stay stopped. Fix the cause and deploy again, or roll back.
The seed script prompts for one demo password and creates one admin, two TAs in different
classes, and two students in the first TA's class. Use synthetic identities only.

### Accounts for marking

```bash
sudo bash /opt/leetkob/app/deploy/marking-accounts.sh               # create, or set new passwords
sudo bash /opt/leetkob/app/deploy/marking-accounts.sh --lock-demo   # lock admin, ta1, ta2, student1, student2
```

The first command creates `marker-admin`, `marker-ta`, `marker-student1` and `marker-student2` in
the class `PA5 Marking`. It prints their random passwords once, as a table for `ACCESS.md`, which is
git-ignored and goes only into the submission zip. Running it again replaces the passwords and signs
those users out, so do not run it after the zip is handed in. The second command is needed because
`PA3.md` published the demo accounts' default password; their labs and marks stay.

Check the running deployment:

```bash
curl -fsS https://leetkob.site/version
sudo systemctl status leetkob-api leetkob-worker --no-pager
sudo journalctl -u leetkob-api -u leetkob-worker -n 80 --no-pager
```

Use `sudo systemctl restart leetkob-worker` after changing only `/etc/leetkob/worker.env`.

## 5. Go back to the previous release

```bash
sudo leetkob-rollback --list   # release history
sudo leetkob-rollback          # redeploy the previous release
```

`leetkob-rollback` takes the newest commit in `releases.log` that differs from the running one and
deploys it through `leetkob-deploy`, so it gets the same backup, gates and `/version` update. To
return to any other older release, run `sudo LEETKOB_ALLOW_OLDER=1 leetkob-deploy <tag-or-commit>`. Database migrations are additive only
(new tables or columns), so older code runs on the current database. If a release damaged data,
stop both services and copy the matching file from `/var/lib/leetkob/backups/` over
`/var/lib/leetkob/leetkob.db` (and remove its `-wal` and `-shm` files) before starting them again.

## 6. Manual deployment acceptance

1. Log in as TA of class A, create a lab with TA tests and a ban-list constraint. Submit a valid
   C++ program from a student account. It must move from `queued` to `judged`, return `AC`, and
   show constraint verdict/evidence to the TA.
2. Submit invalid C++ and confirm `CE` with no constraint verdict. Confirm the student cannot see
   unpublished constraint verdicts.
3. Stop only the worker (`sudo systemctl stop leetkob-worker`), submit another program, and confirm
   it stays `queued`. Restart the worker, wait for `judged`, and verify exactly one verdict per
   constraint. Confirm the other class's TA receives `404` for the class A lab.
4. Re-run `npm run test:sandbox` on the VM. Its Linux tests create fake host and secret sentinels,
   then verify all nine attacks are contained. Check
   `sudo docker ps -a --filter label=leetkob.sandbox=1` for leftover containers.
5. Confirm `https://leetkob.site/version` and the page footer show the commit you deployed.

To limit Azure credit use, review the VM's Cost Management budget, and stop the VM only after the
marking window closes.
