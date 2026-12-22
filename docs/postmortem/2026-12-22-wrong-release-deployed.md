# Post-mortem: a PA#4 build served leetkob.site for nearly 9 minutes

**A real incident on the production deployment, on 22 December 2026, during development and before marking. No user was affected.** Times are Asia/Ho_Chi_Minh (UTC+7). The VM logs in UTC, so the evidence shows seven hours less.

## Summary

At 22:23 we deployed the merged load-test change with `sudo leetkob-deploy main`. On the VM, `main` was not GitHub's `main`. It was a local branch of the VM's checkout, last moved by hand on 2 December and 30 commits behind. The script deployed it.

From 22:25:35 to 22:34:11, leetkob.site ran the PA#4 build `9b6eef6`. That build has no appeals, no `/version`, no load-test endpoints and no logs, traces or metrics. `/health` still answered 200, so nothing automatic noticed. A person noticed when the new load-test script was missing. We redeployed `origin/main` at 22:34, and `1dca075` was serving at 22:36:22.

`leetkob-deploy` now refuses a branch of the VM's own checkout, and refuses a release older than the running one unless going back is meant.

## Impact

- **Degraded for 12 min 56 s**, from 22:23:26 to 22:36:22.
  - The site was down (502) for 4 min 20 s in total, while each of the two deploys stopped the services to test and build (22:23:26–22:25:35 and 22:34:11–22:36:22).
  - For the 8 min 36 s between those deploys, the old build answered requests. Appeals, `GET /version`, `Idempotency-Key` and `GET /labs/{labId}/stats` did not exist (`/version` answered `404 Route GET:/version not found`).
- **Observability went dark.** The PA#4 build writes no structured logs and exports no traces or metrics. The journal, which Alloy ships to Loki, has no API log lines between the 22:23:26 stop and the 22:36:23 "Server listening" line, and the dashboards had nothing to show.
- **No data or marks were affected.** The database had no new submission, no judging and no login between 22:23 and 22:37. The last submission before the incident was at 21:41:48. Old code ran safely on the newer database, because schema changes only add tables. Both deploys backed the database up first.
- No student, TA or marker used the site in that window. It was late evening, before the marking week.

## Timeline

| Time (UTC+7)    | Event                                                                                                                                                  | Evidence                                                                                                                                           |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| 22 Dec 22:21:05 | PR #22 (load-test client) is merged into `main`.                                                                                                       | [PR #22](https://github.com/thangquang2912/leetkob/pull/22), `merged_at 2026-12-22T15:21:05Z`                                                      |
| 22:23:26        | `sudo leetkob-deploy main` stops both services and backs up the database.                                                                              | journal: `Stopping leetkob-api.service`; backup `20261222T152326Z-274a7a7.db` ([evidence](../evidence/2026-12-22-wrong-release.md#journal))        |
| 22:25:35        | The API starts on `9b6eef6`, the PA#4 merge of 2 December. `releases.log` records `9b6eef6 main`.                                                      | `releases.log` line `2026-12-22T15:25:36Z 9b6eef6… main`                                                                                           |
| shortly after   | The operator runs `sudo bash /opt/leetkob/app/deploy/load-accounts.sh` and gets `No such file or directory`.                                           | [screenshot](img/2026-12-22-load-accounts-missing.png)                                                                                             |
| about 22:30     | A check from outside: `/health` is 200, `/version` is `404 Route GET:/version not found`. The API is running, but older than PA#5.                     | not in server logs (the PA#4 build logs no requests); transcript of the check in [evidence](../evidence/2026-12-22-wrong-release.md#outside-check) |
| 22:33:37        | On the VM, `releases.log` shows the last deploy as `9b6eef6 main`: the ref was the VM's own `main`. Cause found.                                       | [evidence](../evidence/2026-12-22-wrong-release.md#releases)                                                                                       |
| 22:34:11        | `sudo leetkob-deploy origin/main` stops the services and backs up the database.                                                                        | journal; backup `20261222T153411Z-9b6eef6.db`                                                                                                      |
| 22:36:22        | `1dca075` serves. The first JSON log lines are "Server listening" (22:36:23.176) and "worker started" (22:36:23.998).                                  | journal; `releases.log` line `2026-12-22T15:36:23Z 1dca075… origin/main`                                                                           |
| 22:39:38        | `GET /version` answers 200 with `1dca075`, `ref: origin/main`.                                                                                         | journal ([evidence](../evidence/2026-12-22-wrong-release.md#journal))                                                                              |
| about 22:45     | `git branch -vv` on the VM confirms the local `main` is still at `9b6eef6`, 30 commits behind `origin/main`.                                           | [evidence](../evidence/2026-12-22-wrong-release.md#cause)                                                                                          |
| 22:58:27        | The guard in `leetkob-deploy` is committed.                                                                                                            | commit [`185f92b`](https://github.com/thangquang2912/leetkob/commit/185f92b)                                                                       |
| 23 Dec 00:37:05 | `sudo leetkob-deploy origin/main` deploys `3bf7788` ([PR #23](https://github.com/thangquang2912/leetkob/pull/23)), which installs the guard on the VM. | `sudo` journal; `releases.log` line `2026-12-22T17:39:19Z 3bf7788… origin/main`                                                                    |
| 23 Dec 00:57:17 | `sudo leetkob-deploy main` is refused: "'main' is a branch of the VM's own checkout, which fetch never updates."                                       | `sudo` journal; [screenshot](img/2026-12-23-deploy-guard-check.png)                                                                                |
| 23 Dec 00:57:28 | The stale local `main` (`9b6eef6`) is deleted. The same command at 00:57:39 is refused again as an unknown ref.                                        | `sudo` journal; [screenshot](img/2026-12-23-deploy-guard-check.png)                                                                                |

## Detection

A person found it, about 5 minutes after the old build started, because a file they expected was missing. No automatic check fired, and none of the checks we had could have fired:

- `leetkob-deploy` ends by checking `/health` on the VM. The PA#4 build answers `/health` with 200.
- The script prints `Deploying main (9b6eef6…); currently running 274a7a7…`, but nothing compares the two or says that the target is older.
- The alerts watch submission latency and queue age. With no submissions they had no data. A build that exports no metrics looks the same as a quiet evening. Nothing alerts on missing telemetry.

If the operator had not run a new command straight after the deploy, the old build could have kept serving until someone used appeals.

**Since 23 December**, the rule "Telemetry: no metrics from leetkob for 5m" (follow-up 3) alerts when `sum(count_over_time(queue_depth[5m]))` falls below 1. The API sends `queue_depth` every export interval even with no traffic, and the rule treats no data as alerting. We checked it by stopping Alloy on the VM, which stops all telemetry the way the PA#4 build did:

| Time (UTC+7, 23 Dec) | Event                                                                                                                |
| -------------------- | -------------------------------------------------------------------------------------------------------------------- |
| 01:58:36             | `sudo systemctl stop alloy` ([terminal](img/2026-12-23-telemetry-drill-terminal.png))                                |
| 02:04:30             | Rule pending                                                                                                         |
| 02:05:30             | Rule firing ([rule](img/2026-12-23-telemetry-rule-firing.png), [history](img/2026-12-23-telemetry-rule-history.png)) |
| 02:06                | Email to the team ([email](img/2026-12-23-telemetry-email-firing.png))                                               |
| 02:06:34             | `sudo systemctl start alloy`                                                                                         |
| 02:07:30             | Rule back to normal                                                                                                  |

The email arrived about 7.5 minutes after telemetry stopped. On 22 December the old build served for 8 min 36 s before the redeploy, so this alert would have fired during the incident without anyone running a command.

## Root cause

1. **Why did an old build go live?** `leetkob-deploy main` asks git for `main`. The VM's checkout has a local branch with that name, so git used it rather than `origin/main`.
2. **Why was that branch 30 commits old?** It came from setting up the VM by hand in PA#3 and PA#4, before the deploy script existed. Since then every deploy has fetched and checked out a detached commit. `git fetch` moves `origin/main` but never a local branch, so `main` stayed at 2 December.
3. **Why did the script accept it?** It deployed anything git could resolve, and never compared the target with the running release. The one-line hint printed the two hashes, but a 40-character hash means nothing to the person running the command.
4. **Why was `main` typed at all?** The step was written in chat by our AI assistant as `sudo leetkob-deploy main`. Our own `deploy/README.md` and every earlier deploy used `origin/main`, but nothing enforced that, so a short-looking command did the wrong thing without an error.
5. **Why did nothing notice?** The only post-deploy check is liveness (`/health`), not "is this the release we asked for". Our alerts cannot tell "no traffic" from "no telemetry".

## Fix

- 22:34:11: redeployed `origin/main`. `1dca075` served from 22:36:22, and `/version` confirmed it at 22:39:38.
- Commit [`185f92b`](https://github.com/thangquang2912/leetkob/commit/185f92b), merged in [PR #23](https://github.com/thangquang2912/leetkob/pull/23):
  - `leetkob-deploy` refuses a ref that is a branch of the VM's own checkout, and says to use `origin/<branch>`, a tag or a commit.
  - It refuses a commit that is an ancestor of the running one, unless `LEETKOB_ALLOW_OLDER=1`. `leetkob-rollback` sets that flag, because going back is its job.
  - `deploy/README.md` says both.
  - Both checks were tried in a throwaway repository: a local branch is refused, an older commit is refused, the same commit with `LEETKOB_ALLOW_OLDER=1` is allowed, and the current commit is allowed.
- Checked on the VM after [PR #23](https://github.com/thangquang2912/leetkob/pull/23) was deployed: at 00:57:17 on 23 December, `sudo leetkob-deploy main` stopped with the new message before it touched the services or the database ([screenshot](img/2026-12-23-deploy-guard-check.png)). `/version` kept serving `3bf7788`.

## Follow-up

| #   | Action                                                                                                                                                                                            | Owner                  | Status                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `leetkob-deploy` refuses VM-local branches and older releases. It catches the mistake when the command is typed instead of after the site misbehaves.                                             | Nguyễn Anh Tuấn        | **Done**, [`185f92b`](https://github.com/thangquang2912/leetkob/commit/185f92b), checked on the VM                                                  |
| 2   | Delete the stale local `main` branch on the VM, so no other ref can resolve to it.                                                                                                                | Nguyễn Anh Tuấn        | **Done**, 23 Dec 00:57:28 ([screenshot](img/2026-12-23-deploy-guard-check.png))                                                                     |
| 3   | Alert when Grafana receives no metrics from `leetkob-api` for 5 minutes, so a build without telemetry, a dead exporter or a dead VM is noticed even with no traffic.                              | Nguyễn Anh Tuấn        | **Done**, rule "Telemetry: no metrics from leetkob for 5m" ([config](img/2026-12-23-telemetry-rule.png)); fired in a drill on 23 Dec, see Detection |
| 4   | After the `pa5` deploy, check that `/version` shows `"tag":"pa5"` before recording the walkthrough, and keep that output with the hand-in.                                                        | Trà Nguyễn Quang Thắng | Open                                                                                                                                                |
| 5   | Commands for the VM are copied from `deploy/README.md`, not from chat. AI suggestions for production commands are checked against it first. The AI-LOG entry for this change records the mistake. | whole team             | Open                                                                                                                                                |
