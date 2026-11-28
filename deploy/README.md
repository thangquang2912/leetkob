# LeeTKOB on the Azure Ubuntu VM

These files target the team's Ubuntu Server 24.04 **x64** VM. The API serves the React bundle on
loopback port 3000; Nginx exposes it on port 80. A separate worker owns Docker access and runs
untrusted C++ only through `src/sandbox/runner.ts`. Both processes share SQLite WAL data under
`/var/lib/leetkob` on the VM's persistent OS disk.

## 1. Azure and SSH

- Keep the VM running while the PA#3/PA#4 deployment is being assessed.
- In the VM's Network Security Group, allow TCP **22 only from your current public IP** and TCP
  **80 from the Internet**. Do not expose 3000 or Docker's daemon ports. Open 443 after adding TLS.
- Sign in using the downloaded private SSH key:
  `ssh -i /path/to/private-key.pem azureuser@YOUR_PUBLIC_IP`.
  Do not copy the private key to the VM or repository.

## 2. Provision the host

Do this **after** the sandbox/integration PR is merged to `main` and the CI checks pass. Clone the
committed tree to the fixed service path; the scripts deliberately refuse another path:

```bash
sudo install -d -m 0755 /opt/leetkob
sudo git clone https://github.com/thangquang2912/leetkob.git /opt/leetkob/app
sudo bash /opt/leetkob/app/deploy/provision-ubuntu.sh
```

The provisioner installs Docker Engine from Docker's apt repository, a pinned and SHA-256-checked
Node.js 24 binary, and Nginx. It creates `leetkob-api` and `leetkob-worker`, the shared data
directory, two systemd units, and `/etc/leetkob/{api,worker}.env` from examples. Re-running it
preserves those environment files and the database. It does **not** start the app until release.

Edit `/etc/leetkob/worker.env` with `sudoedit`. `MODEL_OFF=1` is suitable for the first offline
smoke test. For the scored deployment, set `MODEL_OFF=0`, add the real `GEMINI_API_KEY`, and select
the desired `GEMINI_MODEL`. The key stays outside Git and is available only to the worker process.
The sandbox runner deliberately passes a restricted environment to Docker and does not mount the
Docker socket or host files into the submitted program's container. `/etc/leetkob/api.env` must
keep `HOST=127.0.0.1`, `PORT=3000`, and the persistent SQLite path.

Only `leetkob-worker` belongs to the host `docker` group. Docker documents that membership as
root-level access; never add the API service user or a student account to that group. See
<https://docs.docker.com/engine/install/linux-postinstall/>.

## 3. Build, verify, and start

```bash
sudo bash /opt/leetkob/app/deploy/release.sh
sudo bash /opt/leetkob/app/deploy/seed-accounts.sh
```

`release.sh` stops the two app services if they are running, executes `npm ci`, the four quality
gates, `npm run build`, both Docker image builds, and all sandbox attack tests. It starts the API
and worker only after those checks succeed, waiting for the API health check before the worker
starts. The service pre-start helper repairs group write access to the shared SQLite database and
WAL files, including after a VM reboot. The release also verifies `/health` through both loopback
API and Nginx. The seed script prompts for one demo password and creates one admin, two TAs in
different classes, and two students in the first TA's class. It does not seed any lab. Use demo
identities only, and record the test credentials in the team's private handoff before putting
appropriate test access instructions in `PA3.md`.

Check the running deployment:

```bash
sudo systemctl status leetkob-api leetkob-worker --no-pager
curl -fsS http://127.0.0.1/health
curl -fsS http://YOUR_PUBLIC_IP/health
sudo journalctl -u leetkob-api -u leetkob-worker -n 80 --no-pager
```

If public HTTP fails but the loopback checks pass, check the Azure NSG's TCP 80 rule. The Nginx
file currently serves **HTTP only**; add a domain and TLS before using real user data. The PA#3
test accounts should contain only synthetic data.

## 4. Manual deployment acceptance

1. Log in as TA of class A, create a lab with TA tests and a ban-list constraint. Submit a valid
   C++ program from a student account. It must move from `queued` to `judged`, return `AC`, and
   show constraint verdict/evidence to the TA.
2. Submit invalid C++ and confirm `CE` with no constraint verdict. Confirm the student cannot see
   unpublished constraint verdicts.
3. Stop only the worker (`sudo systemctl stop leetkob-worker`), submit another program, and confirm
   it stays `queued`. Restart the worker, wait for `judged`, and verify exactly one verdict per
   constraint. Confirm the other class's TA receives `404` for the class A lab.
4. Re-run `npm run test:sandbox` on the Ubuntu VM. Its Linux tests create fake host and secret
   sentinels, then verify all nine attacks are contained. Check
   `sudo docker ps -a --filter label=leetkob.sandbox=1` for leftover containers.
5. Record the public URL, CI run for the final `pa3` tag, demonstration video, and deployment
   evidence in the repository-root `PA3.md`. Keep the VM and demo accounts available until PA#4
   marking is complete.

## 5. Updates and troubleshooting

After a new PR is merged to `main`:

```bash
sudo git -C /opt/leetkob/app pull --ff-only origin main
sudo bash /opt/leetkob/app/deploy/provision-ubuntu.sh  # if service/Nginx config changed
sudo bash /opt/leetkob/app/deploy/release.sh
```

Use `sudo systemctl restart leetkob-worker` after changing only `/etc/leetkob/worker.env`.
Use `sudo journalctl -u leetkob-worker -f` to inspect worker failures without sharing secrets.
The database and environment files are outside the checkout and are not removed by these scripts.
If an update fails before the restart step, the app services remain stopped; fix the failure and
rerun `release.sh`. To limit Azure credit use, review the VM's Cost Management budget and stop
the VM only after the required online period.
