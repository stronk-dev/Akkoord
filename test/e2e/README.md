# Browser tests (e2e)

Each `test/e2e/<name>.mjs` drives headless Chromium (or Chrome/Brave, `CHROME=…`) over CDP (`cdp.mjs`, no npm deps) and prints one `ok` or `FAIL` line per check. `runner.mjs` (via `run.sh` and `make`) runs them.

| Command | What it runs |
|---|---|
| `make e2e` | every script, in parallel lanes |
| `make e2e-changed [BASE=master]` | only the scripts `map.txt` picks for the changes since BASE, plus the `band` smoke script |
| `make e2e ARGS='--only songs,align'` | just these scripts (`test/e2e/run.sh --only songs,align`) |
| `make e2e ARGS=--rerun-failed` | afterwards, rerun the failed scripts once alone; a pass then is reported as FLAKY |
| `make e2e-clean` | kill headless browsers and servers left behind by e2e runs that are gone |
| `test/e2e/run.sh --changed master --list` | print the selection without running it |

**Landing rule.** Before landing on master, run a full `make e2e` and keep it green. While iterating, `make e2e-changed` is enough.

## Disposable remote run

Use `make verify-remote REMOTE=my-ssh-alias` to run TypeScript tests, Go vet, Go tests and the entire browser suite in sequence in one temporary workspace. It rejects a partial selection.

Run `make e2e-remote REMOTE=my-ssh-alias` on a clean committed branch for the full check. For a focused run append `ONLY=played,rehearse`. The output names the exact commit. No push or deployment is involved. The local browser runner is unchanged.

When only individual server or store tests failed before the browser phase, append e.g. `REMOTE_GO_TESTS=TestAdminPages,TestCapabilityQueueGates` to `make e2e-remote`. These exact Go test names run first in the same disposable workspace. Keep the prior result for unaffected checks. This option is separate from `verify-remote`.

Use only reviewed commits and a trusted Linux x86-64 test host with SSH permission to start system services via systemd-run. It needs systemd with DynamicUser, private tmpfs and cgroup v2, working unprivileged user and network namespaces, Bash, GNU tar and coreutils, Go with automatic toolchain support, Node 22.18+, Make, curl, unzip, sqlite3, FFmpeg, iproute2, util-linux and Chrome runtime libraries and fonts. The remote Go proxy and Chrome for Testing download need HTTPS access. The browser build is pinned by version and SHA-256 in `remote.sh`.

- Only the tracked HEAD archive travels over SSH. Untracked files, local config, optional catalogue downloads and Git history stay local. The remote service extracts the source as a temporary user.
- One `akkoord-e2e` unit runs per host. A 4 GiB memory filesystem holds source, toolchain, dependencies, caches, browser profiles and results. The service has a 6 GiB total memory limit, no swap, three CPUs worth of quota, low priority and a 90-minute timeout. Full runs use two lanes and focused runs use one. The isolated network uses loopback plus a dummy interface with no external route so Chrome reports online until the offline tests disconnect it. Browser sandboxing stays enabled.
- The service disappears on exit, including failure. After a lost connection, check `systemctl status akkoord-e2e` on the host. Stop your own run with `systemctl stop akkoord-e2e` if needed. No persistent remote workspace or image cache is created.
- By default only console output returns. Add `REMOTE_SHOTS=1` for screenshots from scripts supporting the shared player, agenda, history and catch-up screenshot flags. A successful run prints the path to a local compressed archive under ignored `bin/`. Keep only the images you need.

## How a run works

- **One server per script.** Each script gets a fresh akkoord server, data dir and bands and invites of its own (the `JOBS` table in `runner.mjs`). No script depends on another's state, and workspace ids count from 1. `recnoff` runs its server with `-ffmpeg none -ffprobe none`. `signin` runs at `localhost` with `-public-url`, because passkeys need a domain. `admin` starts with no admin yet. `datarights` runs its server with `-backup-stamp` (a file next to its database that the script ages). `offline` stops its server and starts one of its own on the same address.
- **Lanes.** `E2E_JOBS` lanes run in parallel. The default is `min(4, cpus/2)`; `E2E_JOBS=1` runs serially. Each lane takes the longest remaining script next. Durations come from `bin/e2e/times.json` after the first run, from the `est` column before that. Lane *k* uses server ports `PORT+10k…+9` (default `PORT=18100`) and browser debugging ports `CDP_PORT+10k…+9` (default `CDP_PORT=19100`). Port 9333 is never used. To run next to another run on the same machine, give each run its own bases, for example `PORT=20000 CDP_PORT=11000`.
- **No stop at the first FAIL.** Everything selected runs. Each script writes its output to `bin/e2e/<time>/<script>.log`, and its server writes to `<script>.server.log`. `bin/e2e/last` points to the newest run. At the end comes a table of script, lane, ok/fail counts and seconds, also saved in `summary.txt`. The exit code is non-zero if anything failed. Flaky scripts count as failures too, unless `E2E_ALLOW_FLAKY=1`.
- **Watchdog and cleanup.** A script that runs longer than `E2E_TIMEOUT` seconds (default 600) is killed and recorded as failed. Each server and script runs in its own process group. After a script, on exit and on Ctrl-C, the runner kills those groups by pid, then kills any process whose command line names the run's temp dir (`$TMPDIR/akkoord-e2e-*`, which holds the browser profiles and data). Then it deletes that dir. `make e2e-clean` covers runs that were killed outright. Each temp dir holds its runner's pid. For dirs whose runner is gone, it kills the processes that name the dir and removes the dir. It never matches processes by name alone, and it leaves running runs alone.

## Choosing by changes: map.txt

`map.txt` maps source globs to the scripts that cover them. The map was built from the pages each script visits and the `/api` routes it calls. Shared core files (`core.ts`, `main.ts`, `app.html`, `server.go`, `internal/db/**`, `cdp.mjs`, `run.sh`, `go.mod`, …) select ALL scripts. Docs and unit-test files select NONE, and an e2e script selects itself. If a changed file matches no line, ALL scripts run and a warning names the file: add a line for it. `go test ./test/e2e/` checks that every script appears in the map and that every name in the map is a script.

Example: after a change to `web/src/app/reclib.ts`, `make e2e-changed` prints

```
  web/src/app/reclib.ts -> recordings recedit recformats recordingdates recnoff photos played
Selected 8/27: band recordings recnoff recordingdates recformats recedit played photos
```

## Other passes

`run-mobile.sh` (`mobile.mjs`, `mobile-gallery.mjs`) is an optional screenshot audit and is not part of `make e2e`. `menus.mjs` (used by `bands`) and `mobile-overlays.mjs` (used by `review`) are helpers.

## The README gallery

`make screenshots` runs separately from `make e2e`. It builds a disposable server from the embedded frontend, seeds a fresh SQLite database and writes 13 views in both themes for desktop and phone to `docs/img/`. The server and CDP ports default to 18727 and 19727. Use the SQLite CLI and install ImageMagick (`magick`) before committing the PNGs.

To offload the build, temporary server and browser to the [disposable runner](#disposable-remote-run), use a clean checkout and a trusted SSH host. Both commands below return files to your local checkout. The first captures the gallery, the second writes two phone previews to an ignored directory.

```sh
make screenshots-remote REMOTE=my-runner
make screenshots-remote REMOTE=my-runner SHOT_VIEWS=song,stage SHOT_DEVICE=phone SHOT_THEME=light SHOTS_OUT=bin/preview
```

The remote command shares the exclusive runner slot with browser tests. It captures the selected views only and never starts a test suite. It validates the selection before SSH, checks the returned file set and PNG dimensions in a temporary directory, and uses local ImageMagick when available to reduce the palette one image at a time. Review `git diff --stat -- docs/img` and the images before committing. A failed capture leaves the tracked gallery untouched. No release, automatic freshness check or Git commit is involved.

For a quick local preview, use a separate output directory and select the views you need.

```sh
SHOT_DEVICE=phone SHOT_THEME=dark SHOT_VIEWS=stage,player SHOTS_OUT=/tmp/akkoord-preview make screenshots
```

[demo-band.mjs](demo-band.mjs) exports `seedDemo(page, base, invite, bin, db)` for a fresh local server with FFmpeg and ffprobe disabled. Use a new workspace invitation for **De Demoband**. The first page stays signed in as Sanne and the return value contains IDs for the song, setlist, rehearsal, channel and latest session. The fixture ages only this disposable band for Prikbord. Songs come from original and public-domain test material. Generated WAVs cover published takes from two earlier dates and one shared recording with four reviewable chapters.
