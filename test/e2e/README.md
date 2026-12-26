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
| `test/e2e/run.sh --changed master --head claude/x --list` | the selection for a committed branch, without checking it out (`--plain`: map.txt alone) |

**Landing rule.** Before landing on master, run a full `make e2e` and keep it green. While iterating, `make e2e-changed` is enough.

## Disposable remote run

Use `make verify-remote REMOTE=my-ssh-alias` to run TypeScript tests, Go vet, Go tests and the entire browser suite in sequence in one temporary workspace. It rejects a partial selection. On the wide slot the Go phase runs `./internal/server` (about 1100 tests, about 10 minutes as one serial package on a laptop) as 20 parallel test processes beside the other packages (`make test-go GO_SHARDS=20`, [test/goshard.sh](../goshard.sh)), and `go vet` runs beside the TypeScript and Go tests. The shard runner compiles the package once, lists its tests with `-test.list` and runs every listed test exactly once in its own process from the package directory; it fails when a test fails, when a listed test prints no PASS line of its own, or when the passed count differs from the listed count, and its last line names both counts. The browser phase still starts after the Go phase: the full run is load-sensitive (Q32), so the two phases do not overlap.

Run `make e2e-remote REMOTE=my-ssh-alias` on a clean committed branch for the full check. For a focused run append `ONLY=played,rehearse`. The output names the exact commit. No push or deployment is involved. Prefer the remote runner for browser work.

When only individual server or store tests failed before the browser phase, append e.g. `REMOTE_GO_TESTS=TestAdminPages,TestCapabilityQueueGates` to `make e2e-remote`. These exact Go test names run first in the same disposable workspace. Keep the prior result for unaffected checks. This option is separate from `verify-remote`.

Use only reviewed commits and a trusted Linux x86-64 test host with SSH permission to start system services via systemd-run. It needs systemd with DynamicUser, private tmpfs and cgroup v2, working unprivileged user and network namespaces, Bash, GNU tar and coreutils, Go with automatic toolchain support, Node 22.18+, Make, curl, unzip, sqlite3, FFmpeg, iproute2, procps (ps), util-linux (`flock`, `unshare`) and Chrome runtime libraries and fonts. The remote Go proxy and Chrome for Testing download need HTTPS access. The browser build is pinned by version and SHA-256 in `remote.sh`.

- Only the tracked HEAD archive travels over SSH. Untracked files, local config, optional catalogue downloads and Git history stay local. The remote service extracts the source as a temporary user.
- `REMOTE` is a pool: one host or a comma-separated list with optional slot counts (`hostA,hostB:8`; default `REMOTE_SLOTS`, 3). Each slot is a unit `akkoord-e2e-N` with its own network namespace, so runs in different slots never share ports. A run takes the first free slot in pool order and waits up to 40 minutes when all are busy. The claim is atomic on the host: one SSH command takes the slot's lock (`flock` on `/run/lock/akkoord-e2e-N.lock`, else `/tmp`), checks that `akkoord-e2e-N` is not loaded and starts it, so parallel runs from many checkouts get different slots or queue, never "Unit akkoord-e2e-N.service was already loaded". The lock lives exactly as long as the `systemd-run` that holds it (success, failure, `systemctl stop`, a kill or a lost connection all release it), so a lock file never goes stale; a unit that outlived its connection stays loaded and keeps its slot skipped until it ends. `go test ./test/e2e/` checks the claim against stand-ins for systemd (`remote_test.go`). Every host needs the tools listed in remote.sh (Go, Node, make, curl, unzip, sqlite3, ffmpeg, ip, unshare) and unprivileged user namespaces.
- The whole suite (no `ONLY`, `verify-remote` or `e2e-remote`) runs on one wide slot when `REMOTE_FULL`, or `E2E_REMOTE_FULL` in `deploy/deploy.env`, names a host: unit `akkoord-e2e-full`, 12 lanes (2.5 CPUs each; at 16 the quota stayed saturated), 32 CPUs, 32 GiB and a 16 GiB workspace, about 21 minutes for the browser phase (the two reach shards set the length; the other lanes are busy all the way). Selections run in two lanes on the small slots (3 CPUs, 6 GiB). Without a wide host the whole suite uses a small slot as before.
- **Integrators: `INTEGRATOR=1`.** An integrator's targeted rerun between full runs (`make e2e-remote ONLY=… INTEGRATOR=1`, also with `REMOTE_GO_TESTS`) tries the wide slot first and otherwise takes the first free small slot, so it never waits behind builders while the wide slot is idle; on the wide slot it gets 12 lanes and the wide caps. Builders leave it unset and keep to the small slots, so the wide slot stays free for the next full run. `REMOTE_WIDE=1` instead insists on the wide slot (and waits for it) to reproduce a timing-sensitive journey under the full run's limits.
- Per unit, a 4 GiB memory filesystem holds source, toolchain, dependencies, caches, browser profiles and results. The service has a 6 GiB total memory limit, no swap, three CPUs worth of quota, low priority and a 90-minute timeout. Full runs use two lanes and focused runs use one. The isolated network uses loopback plus a dummy interface with no external route so Chrome reports online until the offline tests disconnect it. Browser sandboxing stays enabled.
- The service disappears on exit, including failure. After a lost connection, check `systemctl status 'akkoord-e2e-*'` on the host. Stop your own run with `systemctl stop akkoord-e2e-N` (the slot printed at the start) if needed. No persistent remote workspace or image cache is created.
- By default only console output returns. Add `REMOTE_SHOTS=1` for screenshots from scripts supporting the shared player, agenda, history and catch-up screenshot flags. A successful run prints the path to a local compressed archive under ignored `bin/`. Keep only the images you need.

## Browser limits and cleanup

Before building, the runner uses `ps` to count the current user's existing headless Chromium, Chrome, Edge and Brave sessions, including sessions started outside the test suite. Renderer and GPU helpers do not count. The default `E2E_MAX_EXISTING=0` stops a second run from adding load when a browser is already running. A refusal lists names and PIDs. The check runs once before the lanes start. Set a higher non-negative limit only on a host with capacity for concurrent runs.

On macOS, a direct CDP script exits with status 2 before opening a browser. Use `make e2e-remote ONLY=band REMOTE=my-ssh-alias` for a focused run. For an intentional standalone launch, including a local gallery or mobile capture, set `AKKOORD_E2E_LOCAL=1` for that command only. The runner identifies its own scripts automatically.

A separate Node process owns each browser group and temporary profile. It watches a pipe held by the test script. Closing the script, crashing or sending even SIGKILL closes that pipe. The owner stops the group, escalates to SIGKILL after 1.2 seconds if necessary and removes the profile. It also checks for a vanished runner.

Use `make e2e-clean` after an interrupted run. It looks under the current user's temp directory for abandoned `akkoord-e2e-*` runs and standalone `prof-*` profiles. It checks owner PIDs, targets only the run's test scripts and servers and stops only orphaned headless browser roots with a matching disposable profile. Legacy profiles without an owner file require the old CDP and fake-media flags for identification. Live owners, normal browser windows, symlinks and unrecognized nonempty directories stay untouched.

Run `node --test --test-concurrency=1 test/e2e/browser.test.mjs` to exercise these safeguards with disposable stand-ins and a synthetic process list.

## How a run works

- **One server per script.** Each script gets a fresh akkoord server, data dir and bands and invites of its own (the `JOBS` table in `runner.mjs`). No script depends on another's state, and workspace ids count from 1. `recnoff` runs its server with `-ffmpeg none -ffprobe none`. `signin` runs at `localhost` with `-public-url`, because passkeys need a domain. `admin` starts with no admin yet. `datarights` runs its server with `-backup-stamp` (a file next to its database that the script ages). `offline` stops its server and starts one of its own on the same address.
- **Lanes.** `E2E_JOBS` lanes run in parallel. The default is `min(4, cpus/2)`; `E2E_JOBS=1` runs serially. Each lane takes the longest remaining script next. Durations come from `bin/e2e/times.json` after the first run, from the `est` column before that. Lane *k* uses server ports `PORT+16k…+9` (default `PORT=18100`) with a private machine listener three ports above the server when enabled, and browser debugging ports `CDP_PORT+16k…+9` (default `CDP_PORT=19100`). Port 9333 is never used. When allowing concurrent runs, give each run its own bases, for example `PORT=20000 CDP_PORT=11000`.
- **No stop at the first FAIL.** Everything selected runs. Each script writes its output to `bin/e2e/<time>/<script>.log`, and its server writes to `<script>.server.log`. `bin/e2e/last` points to the newest run. At the end comes a table of script, lane, ok/fail counts and seconds, also saved in `summary.txt`. The exit code is non-zero if anything failed. Flaky scripts count as failures too, unless `E2E_ALLOW_FLAKY=1`.
- **Waiting on a busy runner (Q32).** A full run's failures came from load, not from the app: a step read the page once while it was still drawing. The page helpers in `cdp.mjs` therefore wait on state. `click`, `text` and `type` wait up to 10 s for their selector (`present(sel)`), then act once; nothing there by then fails as before. `ev` rereads an expression that threw a TypeError on `null` or `undefined` (an element not drawn yet) for up to 10 s, but only when the expression had not yet clicked, dispatched, focused, set a value, fetched, written storage or history, opened a dialog or changed the DOM; anything else throws at once. `until` waits 12 s by default; a wait that holds returns at once, so only a step that would have failed takes longer. Write new steps as waits on what the page shows or what the server holds (`until`), never as a fixed sleep followed by one read. `finish(e)` names the script's own line beside an exception.
- **sqlite3 and the load line.** Scripts reach the `sqlite3` CLI through a shim on their PATH that adds `.timeout 15000`, so a write waits for the server's lock instead of failing with "database is locked". The runner samples its own cgroup (`cpu.stat`, `cpu.pressure`, `memory.pressure`) and the host (`/proc/loadavg`, `/proc/pressure/cpu`) every 2 s (`cpuload.mjs`) and prints the load beside each failed script and over the whole run, so a failure under contention can be told from one that is not. Each test server runs with `GOMAXPROCS=2` (`E2E_SERVER_PROCS`), and `settled(expr)` reads a measurement until two reads 250 ms apart agree.
- **Timeouts.** The runner stops a script after `E2E_TIMEOUT` seconds (default 600) and records a failure. Each server and script runs in its own process group. On completion, interruption or exit the runner stops these groups, checks for restarted test servers and removes its temporary data.

## Choosing by changes: map.txt

`map.txt` maps source globs to the scripts that cover them. The map was built from the pages each script visits and the `/api` routes it calls. Shared core files (`core.ts`, `main.ts`, `app.html`, `server.go`, `internal/db/**`, `cdp.mjs`, `run.sh`, `go.mod`, …) select ALL scripts. Docs and unit-test files select NONE, and an e2e script selects itself. If a changed file matches no line, ALL scripts run and a warning names the file: add a line for it. `go test ./test/e2e/` checks that every script appears in the map and that every name in the map is a script.

Unit tests (`*_test.go`, `*.test.ts`) select nothing, whatever broader line matches them.

**Narrowing shared files (select.mjs).** A few shared files stay `ALL` in the map, but the selection reads their diff and narrows it when the change is one of these. Anything else in those files still selects ALL.

- `runner.mjs`: only job lines of the `JOBS` table (and comments) changed: those scripts. A new script runs alone.
- `web/i18n/nl.json`: only added keys: `i18n` plus the scripts of the files that use a new key as a string, or complete one of its prefixes (`'rail.' + view`). A changed or removed key selects ALL.
- A new `internal/db/migrations/NNNN_*.sql`: the scripts of the Go files outside `internal/db` that name a table it creates, alters, indexes or writes. A table in a shared file (`store.go`), an edited migration, `db.go` or a statement it cannot read selects ALL. A placeholder of only `SELECT` statements selects nothing.
- `web/app.html`: each changed CSS rule maps to the rarest class or id in its selector, from the TS files that name it in quotes. An id in the markup, or a class only the markup carries, uses the element's position. Each changed markup line maps to the rarest id on or around it (by indentation). Inside a view (`<div class="view" id="vSongs">`) the view's own scripts count, not the shell that switches views. The head, inline scripts, the shell around the views, `:root`, `@font-face`, `@keyframes`, element-only selectors and classes found nowhere select ALL. Generic class names (`.song`, `.row`) often select ALL because shared files name them.
- `web/src/app/icons.ts`: only new icons: the scripts of the files that name one in quotes. A changed icon selects ALL.

`go test ./test/e2e/` runs `select.test.mjs` for these rules. The full `make e2e` before landing on master remains the safety net.

Example: after a change to `web/src/app/reclib.ts`, `make e2e-changed` prints

```
  web/src/app/reclib.ts -> recordings recedit recformats recordingdates recnoff photos played
Selected 8/27: band recordings recnoff recordingdates recformats recedit played photos
```

## Journey reach: reach.mjs

The full catalogue runs in two independent lanes, each with its own server,
fixture and browser. Each persona gets a fresh browser context with a
full navigation for each journey. The context closes after that persona. The merged report checks for missing or duplicate IDs and lists
each lane's peak RSS (Linux, sampled at 500 ms, including shared pages,
browser processes, the test script and the server). A broken path gets one
retry. The first attempt stays in the report, with its steps and pictures.
A pass on retry is labelled `FLAKY`.

- `make e2e-remote ONLY=reach:adm-no-band` runs one journey.
- `make e2e-remote ONLY=reach:beheerzonderband` runs one persona.
- `make e2e-remote ONLY=reach:changed` selects changed screens against
  `REACH_BASE` (default `master`) using the selector and the additional
  `# reach-screen` rules in `map.txt`. A shared or unknown screen keeps
  the full catalogue. Preview with `node test/e2e/runner.mjs --only reach:changed --list`.
- `node --test test/e2e/reach-plan.test.mjs` checks selection and coverage
  without launching a browser.

`reach.mjs` walks every journey of `reach-journeys.mjs` as its persona at 390 and 1440 and records the taps from `/` and from the natural trigger, the fold and what is on screen (`REMOTE_SHOTS=1` returns `reach.json` and a screenshot per width). `docs/UX.md` (the workflow map) lists each journey under its domain.

- **The goal is the answer.** A journey's `goal` is the element that answers the persona's question or completes the action: the names under *Nog geen antwoord*, a gear item, the row in *Wacht op jullie*, the link button. A heading, a tab or a section that is on screen whatever the answer would let a missing feature pass. The fixture gives the band what a running band has (a werklijst, a gear item, a fee in the Pot, a link, a waiting member) so the goal can be the answer.
- **Context.** Include `hands`, `eyes`, `noise` and `momentBudget` even for gaps (UX `4ae). The catalogue rejects missing context or a nonzero hand budget while playing. `overMoment` compares hand actions with that budget separately from the whole route.
- **The moment.** Every journey has `moment`: `hands-free` (while playing or singing), `one-hand` (standing, holding an instrument), `glance` (on stage or on the bus) or `desk` (at home with both hands). The catalogue refuses a journey without one. A `hands-free` journey that needs any tap or key press in the moment is a FAIL, whatever its budget. Steps marked `pre: true` happen before the moment (opening Podium before the first song) and do not count for it.
- **Gaps stay visible.** A persona of `docs/PERSONAS.md` or a workflow-map step with no path on master has a journey with `noPath: '<one-line reason>'` (and `who`: the persona ID, R1–R22 or M1–M4, when the fixture has no person for it). Reach prints each exclusion and its reason, plus the total in the combined report. The JSON also includes `none` as a compatibility alias. A measured journey must produce both widths for its start and any trigger. A missing fixture fails the measurement.
- **Known gaps are measured (O09).** A journey whose route exists but whose outcome is not built yet carries `gap: '<item>: what is missing'` next to its real steps and goal. Reach measures it without a retry, prints `GAP <id> … (open: <item>)` while it breaks, lists it in `reach.json` (`gaps`) and keeps the run green; once it passes it FAILs, so the build that closes it drops the field. `REACH_STRICT=1` makes every gap a FAIL. A journey with `noMediator: true` runs after the others with the mediator role switched off on that fixture (a server without a Bemiddelaar) and restored afterwards. The outer-ring journeys `crew-link`, `org-geen-bemiddelaar`, `fam-kijken` and `docent-binnen` start at the link as it arrives in a chat; `buiten.mjs` checks the same artefacts (§7).
- A journey that now fails because its goal became the real answer is the measurement working. Never loosen a goal back to a heading to make it pass.

## Outside the app: buiten.mjs

`buiten.mjs` checks what a person receives outside the app on the artefact itself: the link preview as the WhatsApp, Instagram, Telegram and Signal crawlers fetch it (their User-Agents, no cookies, no JavaScript), the line the share sheet or the clipboard receives, the `.ics` entry, the mail in the test sink, a brief or lesson link fetched signed out, and a public stream opened in an in-app browser. The helpers are in `buiten-lib.mjs` (unit tests in `buiten.test.mjs`, run by `go test ./test/e2e/`): `previewProblems` (og:title, og:description, an absolute PNG or JPEG of at least 600×315 under 600 KB, twitter:card), `leaks` (lyric markers and private names, rule 1), `icsLint` and `icsEntryProblems` (RFC 5545, TZID, LOCATION, URL), `mailHeaderProblems` (List-Unsubscribe, List-Unsubscribe-Post) next to `eml.mjs`, and `SHARE_CAPTURE` with `shareLineProblems` (the day in the reader's locale, time, place, a deep link).

A known gap is a `gap(check, ok, msg, owner)`: it prints `GAP … (open: <item>)` and keeps the run green while it fails, and FAILs once it passes, so the build that closes it turns it into `check()`. `BUITEN_STRICT=1` makes every open gap a FAIL. A build that names something a person receives outside the app adds its case to `buiten.mjs`.

## Other passes

The audit crawler (`auditcrawl`, `audit-crawl.mjs`) runs only when named in `ONLY`. `make e2e-remote` forwards its `AUDIT_*` settings (listed at the top of `audit-crawl.mjs`) to the job, so a remote crawl can be narrowed, for example `make e2e-remote ONLY=auditcrawl AUDIT_SURFACES='^(afscheid|overleg/.*)$'`; an empty value keeps the crawler's default.

`run-mobile.sh` (`mobile.mjs`, `mobile-gallery.mjs`) is an optional screenshot audit and is not part of `make e2e`. `menus.mjs` (used by `bands`) and `mobile-overlays.mjs` (used by `review`) are helpers.

## The README gallery

The `screenshots` job in `make e2e` visits the entire gallery and checks its selectors without capturing or writing images. Run just this check with `make e2e-remote ONLY=screenshots`. The image writer is `make screenshots`. It builds a disposable server from the embedded frontend, seeds a fresh SQLite database and writes 13 views in both themes for desktop and phone to `docs/img/`. The server and CDP ports default to 18727 and 19727. Use the SQLite CLI and install ImageMagick (`magick`) before committing the PNGs.

To offload the build, temporary server and browser to the [disposable runner](#disposable-remote-run), use a clean checkout and a trusted SSH host. Both commands below return files to your local checkout. The first captures the gallery, the second writes two phone previews to an ignored directory.

```sh
make screenshots-remote REMOTE=my-runner
make screenshots-remote REMOTE=my-runner SHOT_VIEWS=song,stage SHOT_DEVICE=phone SHOT_THEME=light SHOTS_OUT=bin/preview
```

The remote command shares the exclusive runner slot with browser tests. It captures the selected views only and never starts a test suite. It validates the selection before SSH, checks the returned file set and PNG dimensions in a temporary directory, and uses local ImageMagick when available to reduce the palette one image at a time. A failed capture leaves the tracked gallery untouched. When no runner answers over SSH, it stops at once with exit status 75 instead of waiting for a slot.

**Only changed images are installed.** [gallery.mjs](gallery.mjs) compares each new image with the one in `docs/img` using [pngdiff.mjs](pngdiff.mjs), a pixel diff on Node's own zlib with no npm packages. A pixel counts as changed when one of its channels moves by more than `SHOT_TOLERANCE` (default 24 of 255, which absorbs palette reduction and anti-aliasing). An image counts as changed when more than `SHOT_THRESHOLD` percent of its pixels changed (default 0.01, about 100 pixels; two runs on one commit differ by at most 0.001%). Only those images are written. The command prints one line per image, such as `planner-phone-dark: 3.2% changed`, and leaves every other file as it was. `SHOT_FORCE=1` writes them all. Review `git diff --stat -- docs/img` before committing.

**Two runs give the same pixels.** [screenshots.mjs](screenshots.mjs) starts the browser clock at 09:00 on every page, in the Europe/Amsterdam time zone, which is also the server's (`TZ` in run-screenshots.sh). It seeds `Math.random`, emulates reduced motion (which stops the app's and the mascot's animations), fixes the scat link's seed and moves every time stored while seeding to fixed slots just before 09:00, in the same order. The server keeps the members who left after seeding as presence dots for the whole run (`-presence-grace 2h`), and the app draws those dots in name order. The player keeps playing at 1/16 speed. The date stays real, because the server decides what is upcoming by its own clock. Images that show dates (planner, today, setlist and the like) therefore change from one day to the next. Images without dates stay byte-identical.

**`make release` refreshes the gallery.** After its tests pass, [deploy/release.sh](../../deploy/release.sh) runs the remote gallery command when anything the gallery shows changed since the last commit that touched `docs/img`: `web/` (including `app.html`), the gallery scripts and the test songs in `testdata/songs`, `testdata/align` and `testdata/scat`. Changed images go into the release commit. An unavailable runner (exit 75) and a failed capture both stop the release before tagging. A failed view prints its filename. To explicitly skip the refresh use `SKIP_SHOTS=1 make release`. The previous `RELEASE_SHOTS=0` spelling is still accepted. `deploy/release.sh --shots-plan` prints the decision without doing anything.

For a quick local preview, use a separate output directory and select the views you need.

```sh
AKKOORD_E2E_LOCAL=1 SHOT_DEVICE=phone SHOT_THEME=dark SHOT_VIEWS=stage,player SHOTS_OUT=/tmp/akkoord-preview make screenshots
```

**Data from before a migration.** A job's setup can call `c.legacy(upto, name)` before any other step: [olddb](olddb/main.go) writes the job's database at schema version `upto` and runs `test/e2e/<name>.sql` on it; the first CLI call (`c.direct`) then upgrades it with the binary under test, exactly as a server upgrades on start. [workupgrade.mjs](workupgrade.mjs) uses it for 0195 (own work or cover): a band's releases written at 0194 must show the right attribution on the song, Releases, the release page, its share sheet and the edit sheet. Seeds are original, fictional data.

[demo-band.mjs](demo-band.mjs) exports `seedDemo(page, base, invite, bin, db)` for a fresh local server with FFmpeg and ffprobe disabled. Use a new workspace invitation for **De Demoband**. The first page stays signed in as Sanne and the return value contains IDs for the song, setlist, rehearsal, channel and latest session. The fixture ages only this disposable band for Prikbord. Songs come from original and public-domain test material. Generated WAVs cover published takes from two earlier dates and one shared recording with four reviewable chapters.
