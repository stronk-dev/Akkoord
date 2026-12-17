# AGENTS.md — Akkoord

Akkoord is a private collaboration tool for a band: chord grips, voicing sheets, songs (lyrics + chords + sections), setlists and share links. Self-hosted as a single Go binary at `akkoord.stronk.rocks`.

Read `docs/DESIGN.md` before changing anything structural. `docs/RESEARCH.md` explains *why* the rules below exist. `docs/ROADMAP.md` is the work queue.

## Hard rules
1. **Lyrics are never public.** Song text lives only inside a band workspace. Public/share-without-login views of a song may only ever receive the *scat* rendering (see DESIGN.md §6), generated server-side. Never ship real lyrics to an unauthenticated client and hide them with CSS/JS.
2. **Scat must be irreversible.** It may depend only on syllable counts, line/section structure, repetition, chord anchors and a random seed — never on letters, word lengths + initials, or any reversible transform of the text.
3. **Song source of truth is plain text** in the chords-over-lyrics `[Section]` format (see DESIGN.md §4). Parsed structures are derived and may be cached, never edited directly.
4. **Every save is a revision** (full snapshot + base revision id). Saving on a stale base must not silently overwrite.
5. **Core functionality must work without external services.** No external runtime requests except explicit, signed-in browser lookups on LRCLIB from the song importer, and the embedded YouTube and Spotify players. LRCLIB: send only the entered artist/title for search and the selected record ID for retrieval. Embeds (band leader's decision, 16 Dec 2026: "always embed when we can"): iframe players only (youtube-nocookie.com with the YouTube IFrame API, the Spotify iFrame API), only for signed-in members, only for a song that has such a link and only once it is played along (chip or Meespelen), unless switched off in Instellingen ("Spelers van YouTube/Spotify insluiten"). Send nothing but the video or track id (plus the page origin the players require); no server proxy. Offline, blocked or failing, the link opens in a new tab with the manual clock. No background lookups, server proxy, credentials, audio uploads to providers or provider response caches. Preview before saving to the band. Web Push (band leader's decision, 16 Dec 2026): the one server-side exception, browser notifications through the browser maker's push service (Google, Mozilla, Apple, Microsoft; known hosts only). Opt-in per device and off by default (Ik → Instellingen → "Meldingen op dit apparaat", per kind); payloads are encrypted (RFC 8291, VAPID RFC 8292, stdlib crypto) and carry a short Dutch title, line and in-app path, never lyrics or chat text; only notices the person may see (the bell's own list); the admin can switch it off server-wide (`akkoord admin set push off`). While a tab is open, notifications are local and involve no external service (DESIGN §10.8).
   Operator storage (TOPOLOGY §11, decision 7, DESIGN §9) is optional infrastructure like Litestream. The server may use one explicitly configured private S3-compatible backend or accept a connection from a paired, operator-owned filesystem worker on a separate private listener. The worker initiates mutual TLS and handles only opaque recording originals and Partijen objects, their checksums, ranges, inventory and capacity. Private rounds require operator opt-in on this worker. No public receiver, browser access, song data or general remote jobs. Object encryption at rest is optional. Local storage remains the default. Never include storage credentials in responses, exports or logs.
6. Keep the share-code format (`ak2-` / `ak2z-` / `AK1:`, `web/src/music/share.ts`) importable forever.

## Stack
- Go (stdlib `net/http`), `modernc.org/sqlite` (pure Go, `CGO_ENABLED=0`), frontend embedded with `embed`.
- Fonts (Archivo, Inter) are self-hosted from `web/fonts/` (SIL OFL 1.1, subset woff2, see its README), served content-hashed like the bundles. Never load fonts or other assets from a CDN.
- Frontend: TypeScript, no framework. Bundled by esbuild's Go API (`make web` → `web/dist`, committed; a Go test fails if stale). Tests run on Node's built-in TS stripping (`make test-web`). No npm dependencies. The music logic came verbatim from the original single-file app (`git show 94a2388:web/akkoordkaart.html`) into `web/src/music/`; golden tests pin it — refactor only with them green.
- One app shell (`web/app.html` + `web/src/app/`), see `docs/UX.md`. Brand (logo, favicons, mascot web component) lives in `web/brand/`; the mascot reacts via `mascot()`/`toast(…, mood)` in `core.ts`.
- Backups: Litestream (ops concern, not in the binary). It does not cover session recordings (audio files in `recordings/` next to the database): back those up with rsync (DESIGN §9). The same goes for session photos and videos in `media/` (`-media`, DESIGN §9b).
- Optional server ffmpeg/ffprobe (PATH or `-ffmpeg`/`-ffprobe`, `none` disables) for recording proxies, peaks and renders; everything must keep working without it (DESIGN §9). Recordings are private to their uploader until shared: enforce visibility on the server for every endpoint and live event.
- Sign-in (DESIGN §6.3): passkeys are verified by our own `internal/webauthn` and need `-public-url` (deploy: `AKKOORD_URL`); passwords are argon2id (`golang.org/x/crypto`, the one non-SQLite dependency). Credential changes need a fresh session; band reclaim moves one member, never an account.
- Deploy: `make deploy` / `deploy/deploy.sh [user@]host [dir]`. Never commit hostnames; local defaults go in the gitignored `deploy/deploy.env`. Reverse proxy and TLS are not managed by this repo.
- License: Unlicense (public domain).

## Conventions
- UI language: Dutch. Code, comments, commits, docs: English.
- Music logic (voicing generation, fingering, embellishments, parsing, transpose, scat) lives in pure, framework-free TS modules with unit tests and golden files under `testdata/`.
- Test songs in `testdata/` must be original or public domain. Never commit copyrighted lyrics. For real band files use `make corpus DIR=…` (prints structure only).
- Behind Cloudflare: bundles are served content-hashed + immutable; HTML is `no-cache, no-transform`; `/api` is `no-store`.
- Small PRs, one roadmap item each.
- Mutating API calls need the `X-Akkoord: 1` header (CSRF guard).

## Test scope and handoff

- **Reuse passing results across turns, compaction, worktrees and commits.** First read the last verification record (in the main checkout's private `notes/queue/verification.md` when present). Check for a running job before starting one. Compare the tested revision with the current tree, including uncommitted changes. A different commit hash alone is no reason to repeat tests.
- During development run only the smallest checks affected by the diff. Use `test/e2e/map.txt` as a guide. Group related checks and avoid overlapping runs. Pure documentation, queue and agent instruction changes need no app suite. For a browser test change, exercise that script. A browser test change alone does not invalidate Go, vet or TypeScript results.
- Keep browser suites and heavy builds off the operator's laptop. Use the disposable remote runner in [test/e2e/README.md](test/e2e/README.md) with `ONLY=...` for selected scripts. Check the private runbook for local settings. Never silently fall back to a heavy local run.
- Integrate first. Reserve one exclusive full `make e2e` for landing executable changes on master and get it green. Use `make verify-remote` only when the unit, vet and browser phases all need running. Use `make e2e-remote` without `ONLY` for the browser phase alone. Avoid repeating a full pass for each branch or agent.
- Diagnose a failure from the logs, fix it and target the affected check. Preserve all unaffected evidence. If a full phase must be repeated, state what invalidated it first. Record the tested SHA, scope, result, log or live run, changes since and remaining checks before handing off. Resume any running job instead of launching a duplicate.

## Prior art in this repo's orbit
- `~/repos/chordTabsToPrintables` (github.com/stronk-dev/Guitar-Sheet-Parser): Python. Port its line classifier (`isTablatureData`), section/metadata splitting and the fit-to-page layout algorithm (`sectionsToPages`, `canFillWhitespace`, `increaseToMinPages`). Its `transpose.py` and `chordFinder.py` are unimplemented TODOs — Akkoord implements both.
