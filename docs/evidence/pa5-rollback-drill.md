# Rollback drill on the production VM — 15 December 2026

We deployed the old `pa4` release on purpose, then went back with the rollback command. Times are
UTC, as the VM logs them; add 7 hours for Asia/Ho_Chi_Minh (the drill ran at 01:24–01:27 on
15 December, local time).

| Time (UTC, 14 Dec)  | Command                             | Result                                                                                     |
| ------------------- | ----------------------------------- | ------------------------------------------------------------------------------------------ |
| 18:22:33            | `sudo leetkob-deploy origin/main`   | `e2b6a40` is live                                                                          |
| 18:24:54 – 18:26:13 | `sudo leetkob-deploy pa4`           | `0c485e2` is live; database backed up first                                                |
| 18:26:34 – 18:27:53 | `sudo leetkob-rollback`             | chose `e2b6a40` by itself and redeployed it; 154 unit/contract and 13 sandbox tests passed |
| after 18:27:53      | `curl https://leetkob.site/version` | returned `e2b6a40d6c755973bb26867bbf0519bfecd8c744`                                        |

The rollback took 1 min 19 s from the command to the last log line. The site is down for part of
that time, because `release.sh` stops both services while it tests and builds.

## Log excerpt: the rollback

From `drill-2-rollback-20261214T182634Z.log`; `[...]` marks omitted install, test and build output.

```text
Rolling back from 0c485e281295d1985df22abd7dc2bf2884ae2f32 to e2b6a40d6c755973bb26867bbf0519bfecd8c744.
Deploying e2b6a40d6c755973bb26867bbf0519bfecd8c744 (e2b6a40d6c755973bb26867bbf0519bfecd8c744); currently running 0c485e281295d1985df22abd7dc2bf2884ae2f32.
Database backed up to /var/lib/leetkob/backups/20261214T182635Z-0c485e2.db
[...]
 Test Files  15 passed (15)
      Tests  154 passed (154)
   Start at  18:26:58
[...]
 Test Files  2 passed (2)
      Tests  13 passed (13)
   Start at  18:27:19
[...]
{"status":"ok"}
{"status":"ok"}
Release is serving locally. Verify https://leetkob.site and the TA/student flow next.
Deployed e2b6a40d6c755973bb26867bbf0519bfecd8c744 (e2b6a40d6c755973bb26867bbf0519bfecd8c744). Check: curl -fsS https://leetkob.site/version
```

## Release history after the drill

Output of `sudo leetkob-rollback --list`:

```text
2026-12-14T17:56:21Z 4602a313965c06b1f7dab955a47198d8c52ea22d pre-deploy.sh
2026-12-14T17:59:18Z 4602a313965c06b1f7dab955a47198d8c52ea22d origin/main
2026-12-14T18:06:59Z 4602a313965c06b1f7dab955a47198d8c52ea22d origin/main
2026-12-14T18:12:55Z 0c485e281295d1985df22abd7dc2bf2884ae2f32 pa4
2026-12-14T18:22:33Z e2b6a40d6c755973bb26867bbf0519bfecd8c744 origin/main
2026-12-14T18:26:13Z 0c485e281295d1985df22abd7dc2bf2884ae2f32 pa4
2026-12-14T18:27:53Z e2b6a40d6c755973bb26867bbf0519bfecd8c744 e2b6a40d6c755973bb26867bbf0519bfecd8c744
```

The first line does not name the release that was serving before it. We had checked out the new
commit by hand before the first deploy, so the script recorded the new commit instead of the old
one. [deploy/README.md](../../deploy/README.md) now says not to do that.

## The first attempt failed

At 18:14:54 and 18:15:12 the same drill stopped with:

```text
bash: /opt/leetkob/app/deploy/rollback.sh: No such file or directory
```

The deploy and rollback scripts lived only inside the checkout. Deploying `pa4`, which is older
than the scripts, removed them. [PR #17](https://github.com/thangquang2912/leetkob/pull/17)
installs them in `/usr/local/sbin`, outside the checkout, and the drill above is the repeat after
that fix.
