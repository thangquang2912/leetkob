# Evidence: PA#4 build deployed by mistake — 22 December 2026

Collected read-only on the VM at 22:33 and about 22:45 (UTC+7) for
[the post-mortem](../postmortem/2026-12-22-wrong-release-deployed.md). The VM logs in UTC: add 7 hours.

## Releases

`/var/lib/leetkob/releases.log`, last three lines:

```text
2026-12-21T06:56:20Z 274a7a73765e56d77a7c2b2c28f60cefd097d068 origin/main
2026-12-22T15:25:36Z 9b6eef60fd8fddaccc307c16bcda257ff7c47237 main
2026-12-22T15:36:23Z 1dca075b521178ba7a075300a05f86318450fe30 origin/main
```

`9b6eef6` is `Merge pull request #14 from thangquang2912/feat/pa4-human-gate`, 2026-12-02 12:28 +0700.

Database backups made by the two deploys, in `/var/lib/leetkob/backups/`:

```text
20261222T152326Z-274a7a7.db
20261222T153411Z-9b6eef6.db
```

## Journal

`journalctl -u leetkob-api -u leetkob-worker --since "2026-12-22 15:15" --until "2026-12-22 15:45" -o short-iso`,
service and first log lines only. The host name, unit descriptions and some JSON fields (`reqId`,
`durationMs`, `traceId`) are left out:

```text
2026-12-22T15:23:26+00:00 systemd: Stopping leetkob-worker.service
2026-12-22T15:23:26+00:00 systemd: Stopping leetkob-api.service
2026-12-22T15:25:35+00:00 systemd: Started leetkob-api.service
2026-12-22T15:25:36+00:00 systemd: Started leetkob-worker.service
2026-12-22T15:34:11+00:00 systemd: Stopping leetkob-worker.service
2026-12-22T15:34:11+00:00 systemd: Stopping leetkob-api.service
2026-12-22T15:36:22+00:00 systemd: Started leetkob-api.service
2026-12-22T15:36:23+00:00 {"level":"info","time":"2026-12-22T15:36:23.176Z","service":"leetkob-api","msg":"Server listening at http://127.0.0.1:3000"}
2026-12-22T15:36:23+00:00 systemd: Started leetkob-worker.service
2026-12-22T15:36:23+00:00 {"level":"info","time":"2026-12-22T15:36:23.998Z","service":"leetkob-worker","pollIntervalMs":250,"modelOff":false,"otelEnabled":true,"msg":"worker started"}
2026-12-22T15:39:38+00:00 {"level":"info","time":"2026-12-22T15:39:38.627Z","service":"leetkob-api","method":"GET","route":"/version","statusCode":200,"msg":"request completed"}
```

Between 15:25:35 and 15:34:11 the API wrote no JSON lines: the PA#4 build has logging off.

## Outside check

From a laptop, about 22:30 (UTC+7), while the PA#4 build served:

```text
$ curl -s -o /dev/null -w "%{http_code}" https://leetkob.site/health
200
$ curl -s https://leetkob.site/version
{"message":"Route GET:/version not found","error":"Not Found","statusCode":404}
```

## Cause

At 22:33:37 `git` refused to run in `/opt/leetkob/app` as `azureuser` (`detected dubious ownership`),
so the cause was read from `releases.log` above. About 22:45, after the redeploy, `git -c
safe.directory=/opt/leetkob/app branch -vv` showed the local branch still there:

```text
* (HEAD detached at 1dca075) 1dca075 Merge pull request #22 from thangquang2912/feat/pa5-load-test
  main  9b6eef6 [origin/main: behind 30] Merge pull request #14 from thangquang2912/feat/pa4-human-gate
```

## Data during the window

Read-only query of `/var/lib/leetkob/leetkob.db`, 22:23–22:37 (UTC+7):

```text
submissions submitted: 0
submissions judged:    0
sessions created:      0
last submission before: 2026-12-22T14:41:48.783Z
```
