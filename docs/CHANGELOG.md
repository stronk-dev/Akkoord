# Changelog

Developer- and admin-facing changes: flags, migrations, routes, tooling. Newest first, one section per day. New work collects under *Onuitgebracht*; `make release` dates it and tags the release `vYYYY.MM.DD` (calendar versions). Between releases the version is the commit date plus hash. Read [SELFHOST.md](../SELFHOST.md#upgrades-and-migrations) before upgrading. Migrations are forward only: back up first.

What bands see in the app is not listed here.

## Onuitgebracht

- Bronnen card (P21 S6, S8). Liedacties → Bronnen (and the song menu) opens one slot per source: YouTube, Spotify, Deezer, MusicBrainz (MBID + ISRC), Hoes, Akkoorden uit catalogus, each Gekoppeld, Voorstel (from `POST /api/song-lookup {ids}` on open and after each confirmed link) or Niet gekoppeld. A slot searches only its own service (`{service}`); YouTube only on its own button, which shows `youtube_remaining`. Overnemen, Koppelen, Wijzigen (same position) and Ontkoppelen each save one `text` revision that changes only source lines, labelled `Bronnen: <Dienst> gekoppeld · via …`; who linked comes from those labels. A stale base reloads the song and overwrites nothing. `Bronnen: geen` shows *Eigen nummer, niet opzoeken* and stops lookups. Liedje zoeken now runs one recording search (`service: musicbrainz`, local index first) next to LRCLIB, then an id lookup of the pick; the preview shows the same slots, ticked only when `zeker`. The mixed provider list and the `selected` enrichment call are no longer used by the app. Pure logic in `web/src/song/slots.ts`. No migration.
- Song sources (P21 S4–S5). Song text keys `ISRC:`, `MusicBrainz:` (alias `MBID:`) and `Bronnen:` (`geen` = never look up), Deezer track links as `Link:` (outbound chip, canonical `https://www.deezer.com/track/<id>`), and an optional ` · label` after a link (`Link: https://… · live`; `meta.link` keeps the URL, `linkLabels` the label). Scat, print and alignment ignore them. `POST /api/song-lookup` gains `service` (`youtube`, `spotify`, `deezer`, `musicbrainz`: one provider, by artist and title; MusicBrainz asks the local index first) and `ids` (`isrc`, `spotify`, `deezer`, `mbid`, `youtube`: id-only suggestions with `via` and `match`, plus Chordonomicon `charts` by Spotify id; never a title or YouTube search). Results add `mbid`. YouTube is searched only with `service: "youtube"`, which spends the daily budget and returns `youtube_remaining`; the pick path (`selected`) no longer searches YouTube. `GET /api/song-lookup` tells members which services are on and the budget left. No migration.
- Plan notices: a new notice kind `plan` tells a band's lids when the operator approves or rejects a plan request (`approved:<request>`, `rejected:<request>`) and once, seven days before `plan_until`, that the period ends (`ending:<plan_until>`, from the plan expiry tick). A unique index keeps each to one notice per lid, also across restarts; a reminder for an end date that changed since is hidden. Push kind `requests`, path `/band/instellingen#plan`, never the plan's description or the operator's note. Migration `0089_plan_notices.sql` rebuilds `notices` for the new kind.
- The processing worker can make the waveform and listening copy: `akkoord-stems -kinds parts,peaks,proxy` with `-slots audio=N`, `-ffmpeg` and `-ffprobe` (default `-kinds parts` changes nothing). Placement per job kind in Beheer → Verwerking (`GET /api/admin/job-placement`, `PUT /api/admin/job-placement/{kind}`, audit `job_placement`): this server, the worker with fallback after a delay, or only the worker. Additive worker protocol `akkoord-jobs-v1` (`-worker-protocols` prints `jobs=`): capabilities in `/status`, claims naming kinds, several leases, `Range` on `/source`, `PUT /output/{name}`, a checked manifest on `/complete`, reason codes on `/fail`, 410 for deleted subjects. Admin job rows add `runner`, `ran_ms` and `reason`. The ffmpeg recipes moved to `internal/mediaproc`. Migration `0090_job_placement.sql`.
- The catalogue index can live on the storage worker (DESIGN §9, *Catalogue on the worker*). Storage protocol v2 is additive: a `caps` field in the status frame, a `catalogue` lane (configure, status, refresh, drop) and two `query` lanes (records, charts) with JSON bodies of at most 64 KiB; v1 workers stay objects-only. `akkoord-storage` links `internal/catalogue` and serves it only with `catalogue_dir` (and optional `catalogue_budget_mib`, default 50 GiB) in its config, set by `make storage ACTION=catalogue-setup`. New admin routes `POST /api/admin/catalogue/location`, `/check` and `/remove-local`; `GET /api/admin/catalogue` adds `location`. `POST /api/catalogue/search` returns `catalogue: "unreachable"` with a warning when the worker does not answer within 800 ms. Revoking the worker switches a worker-served catalogue off (`location.where: "off"`, search `catalogue: "off"`) until an admin chooses a location; nothing rebuilds by itself. Test flag `-fake-catalogue-worker` (with a test-only `POST /api/admin/catalogue/fake-revoke`). No migration (setting `catalogue_location`).
- Beheer → Overzicht opens with **Server inrichten**: per journey what is on, what is missing and what it needs, each with one action to the existing control, derived from live settings. Optional extras (Spotify, YouTube search, catalogue datasets, Web Push, the public agenda, a storage worker) are listed with what they add and never make a journey partial; a dataset that does not fit links to the disk status (the manual review ticks are gone). Deezer lookups are on for servers that never saved a song lookup setting; saved choices are kept. `GET /api/admin/catalogue` adds `available`, `free` and a per-dataset `need` (the refresh disk check) so a download can be proposed without starting it. No migration.
- Presence has three states: a visible page, a hidden page that stays connected (`/api/live?away=<ms>`, listed without where or doing) and a member whose last page dropped (`state: "left"`, "net nog hier"). New flags `-presence-grace` (default 10m) and `-presence-away` (default 1h). Hidden tabs now keep their stream for up to the away limit, which counts toward the 400-stream cap.
- Plans: a band-facing description and an *offered* switch per plan, a default plan for new bands and grace days (Beheer → Plannen, `PUT /api/admin/plan-defaults`), an optional plan end per band (`plan_until`; Beheer, `admin band -until`), and plan requests from bands (`GET /api/band/plan`, `POST`/`DELETE /api/band/plan/request`, `GET`/`POST /api/admin/plan-requests`). After the end date and the grace days a band falls back to `basis`; nothing is deleted or locked. New Partijen jobs wait while a band is at its storage limit. The plan's `live` flag is enforced against the server instead of forced off. Migration `0088_plan_controls.sql`.
- The catalogue index and song lookup are free in every plan. The non-commercial declaration is removed from Beheer, the catalogue API (`noncommercial`) and `admin refresh-index` (`-noncommercial`; passing it is now an error). Chordonomicon and configured Deezer and Spotify lookups no longer depend on it. Saved settings load unchanged; no migration.
- Bezetting proposals apply on the final unanimous vote or at the existing no-objection deadline. Full members can explicitly apply or reject early. `POST /api/threads/{id}/decision` accepts `apply`, `reject`, `volunteer` and `retract` with the latest `review` number. A concurrent response requires reviewing the change again. Resolution metadata, volunteers and a per-part revision check live in the existing decision JSON. New proposals survive unrelated lineup edits. Earlier pending proposals still require the exact original revision. No migration or deployment setting is required.

- Beheer brings compute and storage diagnostics together, with registration, trust, work queues and recovery actions. Older workers can omit version or model information.
- Preview a managed deployment with `make deploy-plan`. App, compute and storage now report separate results. A failed role returns a nonzero status even after another role succeeds. See [retry and compatibility](../deploy/ROLES.md#deploy-and-retry).
- Storage maintenance checks the app pin against the worker certificate and reports the last successful explicit renewal check. [Scheduling](../deploy/storage/README.md) remains an operator task.
- `admin check-recordings -details` traces local discrepancies to the registry and related work. An optional `-keys` directory enables read-only cache counts. The web inventory still reports totals only.
- Browser tests now supervise disposable profiles through abrupt exits, check for existing headless sessions and guard direct launches on macOS. See [browser tests](../test/e2e/README.md).

- Updated public contribution guidelines for fictional examples, private project context and human-only commit credits. Tool disclosure stays in the pull request.

- Migration 0087 reserves recording numbers across deletes and retains local cleanup work through crashes and band purges. An idle sweep expires abandoned uploads after a week. First renders use the same durable file reservation as replacement audio. Browser-rendered takes publish atomically and reject stale edits. Downloads follow the current edit revision, and replacing take audio invalidates its condensed version in the same commit.
- `akkoord admin check-recordings -data PATH -recordings DIR` checks restored local originals and Partijen against available SHA-256 digests without migrating the database. See [Backups](../SELFHOST.md#backups).

- Migration 0086 adds band equipment, dated loans and revision history. Only full members may read or update `/api/gear`. Dates use the server's local calendar. The band zip includes inventory and loans, and the account zip includes the member’s own entries. No configuration or worker required.

## v2026.12.18.2 (2026-12-18)

- Migration 0085 adds deadline decisions to internal conversations and per-member muting to read state. A bounded server task checks due proposals on startup and every five seconds. No external scheduler or worker configuration is required.
- Members propose a part through `POST /api/threads/part`, use the existing vote endpoint to respond and `POST /api/threads/{id}/decision` to withdraw, undo or change mute state. Repertoire vote semantics are unchanged.

- Migration 0084 adds optional notes, energy and transitions to played songs. Back up the database before upgrading. Existing performances start without details. Clients editing annotated history need the current revision.
- Setlist song items accept an optional integer `bpm` from 30 to 300. Omitting it follows the chosen chart. Breaks cannot carry tempo.

## v2026.12.18 (2026-12-18)

- Migrations 0081–0083 preserve existing notices, add manual reminder preferences and daily claims, and store event tasks, applications and selected media. Back up the database before upgrading.
- Signed-in `/api/crew` and `/api/crew/preview` handle event grants. The sound plan and selected media use authenticated reads under `/api/crew/{id}/`. No public routes or new membership tiers.
- `/api/reminders` manages band preferences and manual sends. The new `reminders` push category requires explicit opt-in on each device. Proposal totals now count eligible full members.

- `make screenshots-remote REMOTE=my-runner` runs the manual README gallery
  capture on the disposable browser runner. The same view, device, theme
  and local output filters apply. The release command is unchanged.

- Signed-in song discovery can query MusicBrainz and iTunes on explicit
  request. Optional keys and local indexes are managed in Beheer. No
  dataset downloads by default. See [Catalogue](CATALOGUE.md) for storage,
  refresh, non-commercial use and the catalogue CLI. Treat database backups
  as secrets when configuring provider credentials.

## v2026.12.17.9 (2026-12-17)

- Migration 0080 adds a member-scoped registration receipt for browser
  recordings, the reported input channel count and an optional link to a
  previous recording. Replaying a request after deletion cannot recreate it.
  Browser capture can start offline. Keep the same browser profile until
  private upload is confirmed. No new service or configuration is required.

- Group unambiguous separately uploaded band rounds with the session behind
  Gespeeld. Prevent duplicate automatic plays for competing appointments in
  the same day part. Keep recording, album, archive and review keys unchanged.
  The desktop editor toggle now displays its label.

## v2026.12.17.8 (2026-12-17)

- Migration 0079 keeps every existing member role as usual. Profile saves
  can set a smaller `usual` subset of `roles`. Use `base_roles` and `base_usual`
  from the previous read to detect stale edits. Planner members report the
  usual list in `roles` and the complete list in `all_roles`.

- Migration 0078 adds `night_links` for old session bookmarks. The authenticated
  `/api/sessions` index, `/resolve` and `/link` handlers share existing recording
  and media visibility rules. Existing rehearsal URLs still open the live agenda.
  The recording batch API `/api/sessies` is unchanged.

## v2026.12.17.7 (2026-12-17)

- Beheer distinguishes media storage, video processing and worker availability.
  Basis keeps its full set of permissions by default. Existing exceptions and
  automatic processing rules stay in place. No migration is needed.
- Admin log filters accept `bandName` and `accountName` alongside exact IDs.
  Member links filter accounts by ID. The overview groups disk warnings by filesystem.
- Catch-up omits members' own actions while retaining other members' updates
  to the same recording. Stored pitch steps and revision history are unchanged.

- Live song destinations accept `podium` and carry reader position across sheet and stage. Reload participating tabs together for consistent reader behavior.
- `POST /api/songs` accepts optional `if_new` for explicit live imports. A matching band chart returns 409 with `existing`. No migration.

## v2026.12.17.6 (2026-12-17)

- The band shell uses `/api/live/sessions` for leading and following across pages. No migration or worker configuration is required. Reload existing tabs together when upgrading from the set-only protocol.
- A late recording reply no longer replaces a newer comment draft.

- Recording storage (0076–0077). Cleanup retains the original band through deletion. Any unowned entries from a 0076 preview require manual review. Republished takes use durable local generation switches and a cleanup queue. Back up the database and full recording directory together. Local storage for replacement takes needs hard links and directory sync. Beheer reports TLS trust, original and Partijen coverage and local file discrepancies. Managed mirrors prefer local audio. Worker transfers batch writes and read-back. The deploy machine can run `make storage ACTION=renew` independently or opt out of following storage with `STORAGE_FOLLOW=no`.

- All pages keep their height during playback. Nu speelt and Meespelen share floating controls, audio speed, waveform rendering and A–B looping. The recording workspace shares the transport and speed selector. A practice chapter reads authorized peaks using its original offsets and skips.
- The "Alleen op tijd" comment filter resets per recording and only appears when a recording has both timed and general comments.
- Storage placement now follows the server or band for all recordings and Partijen. Sharing changes playback access only. Akkoord encrypts new managed destinations by default. Remove the old storage flags and [review any legacy exclusion](../deploy/storage/README.md#upgrading-an-existing-installation) before upgrading.

## v2026.12.17.5 (2026-12-17)

- Beheer groups operational tasks in eight destinations. Migration 0075 adds capability controls and history. See [Beheer](BEHEER.md) and the [API and CLI](BEHEER-API.md).
- Song links support `?bronnen=1` with an optional pinned version. Opening the panel makes no provider request. Set listening resolves the library and reference list once per queue.
- Storage plan and initial setup now probe the app's private bind address before installing worker software. An occupied port stops pairing before either service changes.

- SQLite write transactions reserve the writer before reading their base. This avoids a failed lock upgrade when background audio jobs run during a rating, song edit or rehearsal correction. Explicit read snapshots remain concurrent in WAL mode.

- Migrations 0071–0074 add [performance timing](ALIGNMENT.md), [recording tuning](PITCH.md) and local mix and vocal timing proposals. The existing encoder handles available audio. No new provider or credentials. Back up the database before upgrading.
- Song alignment and recording tuning endpoints require current source access and a revision base. Timing history remains member-scoped. The service worker retains only confirmed band timings with offline text.
- The web build now includes a content-hashed AudioWorklet. Playback falls back to original pitch when unavailable.

- A late read of an uploading recording can no longer roll a completed upload back on screen and leave its analysis unsaved.

- Meespelen resolves its initial source from the latest access check when a live refresh overtakes the opening request. A manual selection still wins.

- Resolve practice assignments before enabling worklist saves in the song toolbar. A late read can no longer overwrite the completion message.

- Undo and redo from a focused sheet handle stay on the sheet when the previous change was already undone in the editor. Tested with native shortcuts in Linux Chromium.

- New `GET /api/live/sets` (full members): the band's live set-lead sessions (set, revision, leader, seq; no positions), for the lead bar after a reload or reconnect.
- `make e2e-remote REMOTE=my-ssh-alias` runs the browser tests in a bounded temporary Linux service with a private network. Use `make verify-remote` with the same host for unit tests and vet first. See the [runner requirements](../test/e2e/README.md#disposable-remote-run).

- A pause event can redraw the waveform between taps. Keep the pending tap on the same chapter across redraws. The phone journey in `player.mjs` now forces this ordering.

- Migration 0070 adds per-membership catch-up cursors, change sequences and rehearsal checks to moment cards. GET/POST on `/api/catchup` and `/api/momenten/checks/{id}` read and acknowledge visible changes and checks. No historical notifications are sent.
- `GET /api/songs/{id}/tracks?practice=1` adds permitted chapters for members and substitutes. The old response remains available without the parameter. Member-specific source choices replace shared device preferences.
- `GET/POST /api/played/rehearsal/{id}/review` compares a confirmed rehearsal with Gespeeld and appends selected performances after rechecking the snapshot. A stale correction returns 409. Correcting a night switches it to manual history.

## v2026.12.17.4 (2026-12-17)

- Gig transposition is shown in tones (−½, −1, +1½) everywhere it was shown as a semitone count, matching the −½/+½ buttons; `fmtSteps` in `web/src/song/chord.ts`.
- Migration 0068 stores revisioned part assignments separately from song text. Band-scoped `GET /api/songroles` and `GET/PUT /api/songroles/{id}` resolve song, version, set and event overrides. Stale writes return the current plan for review.
- Migration 0069 preserves existing work item IDs and adds collection, part and change targets. `POST /api/practice/work/sync` commits each personal edit with its retry receipt. Departure downloads include exercises without a song. Back up before upgrading.
- The web player now hands off between recording playback, sheet follow, previews, video and practice click. Cross-band previews keep the URLs and lifetime of the originating view. No new public audio endpoint.
- Optional private recording storage. `make storage` reports status and `make storage-setup` pairs one operator-managed disk worker over mutual TLS. Pairing requires explicit choices for private rounds and stored-object encryption. Normal deployment leaves unpaired installations local or on their configured S3 backend. [Operations and key recovery](../deploy/storage/README.md).
- Beheer shows worker capacity, cache use, last contact and inventory problems in the existing storage panel. Worker policy changes carry the current session. A fresh admin can use `POST /api/admin/storage/revoke` to disconnect and persist a block across restarts. No schema migration.
- Migration 0067 adds versioned Partijen selection per server and band. GET, POST and PUT on `/api/admin/parts-policy` read, preview and apply it. Automatic processing still defaults to all eligible originals. The worker plan uses the same eligibility rules.
- A separate transfer runner resumes interrupted copies and verifies dual Partijen sets locally first. `/api/admin/storage` reports pending transfers, failure categories and upload commitments. Set `-recording-reserve-mib` or `AKKOORD_RECORDING_RESERVE_MIB` to change the 256 MiB floor.

- Partijen activation now permits the private listener on hosts with a systemd proxy allowlist, including when enabling an already installed worker. Retry enable without reinstalling.

## v2026.12.17.3 (2026-12-17)

- Added `make stems-setup` and [worker management](../deploy/stems/README.md) for capacity planning, CPU or CUDA provisioning, registration, updates on deploy, rollback, pause, rotation, cleanup and removal. Scope defaults to every band for setup. Optional `-stems-workspace` pins a single band. Managed workers verify their scope over authenticated loopback before claiming jobs.
- Admin grants and planner responses reserve the SQLite writer before reading the current value, avoiding a race with background recording jobs.
- A missing S3 original discovered on a remote-first read with local fallback or during an S3-only move now triggers a verified repair from the local file. Network failures preserve the recorded copy state.

## v2026.12.17.2 (2026-12-17)

- The mini player and the Meespelen dock no longer hide on the playing recording or behind an open inspector: they move beside it on wide screens and stay over the sheet's bottom on phones.

## v2026.12.17 (2026-12-17)

- Added an optional [CPU or CUDA Partijen runner](../deploy/stems/README.md), dedicated authenticated loopback listener, checkpoint resume, live device scheduling and admin diagnostics. The first activation backfills prior originals, including private rounds. Allow about 460 MB of additional storage per audio hour plus scratch space.
- Added an optional [single-file Partijen trial](../tools/stems/README.md) for operators. A separate install step verifies two pinned exports. Offline inference produces nine aligned WAVs and a timing and memory report. No server or database change.
- Rebuilding a played log now waits for a concurrent recording writer before reading song revisions. The full-screen analyser waits for decoded audio and renews an ended capture after a source switch.
- Migration 0066 queues Partijen work for completed recordings, including private ones. Versioned bundles follow the source storage policy. A dedicated consumer can yield its lease. The status and retry route is `/api/recordings/{id}/parts`. Authenticated part streams support ranges and individual downloads. Normal servers have no model worker yet. Keep `-fake-parts` confined to disposable WAV fixtures.

- `make screenshots` seeds four fictional musicians and synthesizes local rehearsal audio in a fresh test database. It now generates 13 views on desktop and phone in both themes. The gallery runner needs the SQLite CLI. Set `SHOT_VIEWS`, `SHOT_DEVICE`, `SHOT_THEME` and `SHOTS_OUT` for focused previews.

## v2026.12.16.4 (2026-12-16)

- The full-screen recording player runs a temporary local analyser on a copy of the playing stream. Without browser support, the waveform stays available. It reuses existing recording and conversation permissions. No new server settings, routes or migrations.
- Migration 0065 adds revisioned take ratings, per-member rehearsal progress, nightly judge invitations and chapter-specific references. Band exports include current visible ratings. Personal exports include the member’s own rating history.

- Browser capture now commits owner-scoped IndexedDB pieces and requires continuous coverage and a confirmed final length before completion. Local space must cover the recording until confirmation. Old unowned chunks remain isolated.
- Chapter assignment follows live recording refreshes and refuses changed chapter mappings.

## v2026.12.16.3 (2026-12-16)

- Statistiek: Meest gespeeld counts every run-through (a rehearsal filled from the recording lists each tagged take) and says on how many nights.
- The expanded recording player and the Meespelen dock never scroll sideways (overflow-x hidden, stable scrollbar gutter); reported as an empty horizontal scrollbar with always-visible scrollbars.
- Setlist editor on a desktop: song rows sit on one line in aligned columns (CSS subgrid: key, transpose, capo, note, buttons line up; title keeps priority over artist); the list may grow to 1200 px; one explanation line replaces "voor dit optreden" on every row. Narrower screens wrap cleanly.
- Setlist editor: the add-song search lists every matching song (scrolls, no cap of 10), matches title, artist, key and status in any word order, ignores accents.
- Podium leadership is a band-scoped, in-memory lease with a 60-second timeout. Stage cues contain numeric positions only. No migration.
- Browser-only bulk import accepts BandHelper CSV/TSV, readable files in OnSong .backup archives and ordered setlists. Existing rows remain unchanged. No database or server changes. See UX §4s and `import.mjs`.
- Local cells (TOPOLOGY §6). Migration `0063_cells.sql` assigns existing and new bands to `local`. Authenticated band routing checks this assignment. The planner, personal agenda, bell, practice, directory and live delivery use local interfaces. `TestTableScopes` checks every application table and its band key. No new flags, servers or network requests.
- Open jam repertoire (DESIGN §10.12). `GET /api/scene/events/{id}` can include the viewer's private `pool_knows` fraction when the host opts in. Migration `0062_jam_comparisons.sql` limits comparisons to one approved pool per account and jam per hour. Personal exports include the jam ID and start time. Account deletion clears the limit.
- Recording review (DESIGN §9). Migration `0061_recording_revisions.sql` retains edit snapshots and a review cursor per member and recording. `GET /api/recordings/{id}/changes` provides visible revisions of the current audio. `POST …/changes/seen {rev}` advances the cursor only at the current revision. Single-change restores use the existing revision-checked PUT. The band export includes `recording_revisions` for shared edits of currently shared recordings.
- Optional recording placement (DESIGN §9). Migration `0064_recording_storage.sql` adds per-band rules and verified copy records. `GET/PUT /api/admin/storage` manages defaults and overrides. Set `-s3-endpoint`, `-s3-bucket` and `-s3-region` plus environment credentials to enable a private S3-compatible target. The local queue copies and verifies originals. Default installations stay local.
- Local processing queue (T0, DESIGN §9). Migration `0060_jobs.sql` adds durable per-band jobs with one local slot, fenced leases, restart recovery and bounded retries. Fresh admins can inspect `GET /api/admin/jobs` and retry a failed operation via `POST /api/admin/jobs/{id}/retry`. No new flags or remote workers.
- All eligible bands now keep the complete text library on each device. The authenticated `GET /api/offline?from=YYYY-MM-DD` index drives revision-based refresh and eviction. Agenda copies exclude discussion notes. The former per-band download preference is ignored. No migration. See DESIGN §9d, UX §4ab and the `offlinenext` browser test.
- Samen spelen exposes the name of the caller’s band at that event in `my_band`, so a musician with more than one profile can check the audience before sending.
- The Invallerlijst switch label inherits its text colour, including the instrument name.
- The recording editor can select an existing version per linked chapter. Relinking clears the previous version, and chapter links open the tagged sheet directly. Uses the existing chapter version field.
- Node identity (F0, DESIGN §7.0a). Migration 0059_node_identity.sql creates fed_keys. Protect database backups as signing credentials. GET /.well-known/akkoord publishes public keys, version, protocol and the existing public operator details. Signing and verification are local. Federation stays off. No new flags or outbound requests. Tested by identity.mjs.
- Public band poster and sharing controls. The server renders the record sleeve without JavaScript, reuses the filtered public view for previews and links to the public agenda only when enabled. No new routes, requests for admission or schema changes.
- Fix: the "… is uit de band" moment card no longer fires for a removed second profile of someone still in the band (same name) or a membership that lasted under a day (a declined join).

## v2026.12.16.2 (2026-12-16)

- Search finds pages and settings (web/src/app/places.ts): "pedaal" leads to Ik → Instellingen → Pedaal, scrolled to and outlined; every Instellingen field registers itself. Local, works offline.
- Fix: Mijn agenda stayed on "laden" (a constant lost in the Vandaag merge).

- [Journeys](JOURNEYS.md) adds `/vandaag`, `/overleg/inbox` and direct loading of `/ik/wiebetaaldwat`. The app manifest starts at `/liedjes?start=1` so members can opt into Vandaag per band and device. The service worker keeps the app shell separate from public calendar pages. Search, notifications and push links retain the target event, message or expense. No schema migration or new server settings.
- Planner links use `GET /api/planner/events/{id}` to resolve moved events within the current workspace for members with full access. `DELETE /api/planner/events/{id}?rev=…` rejects a stale revision with HTTP 409. Scene host edits check `rev` and `scene_rev` together in one transaction. Personal agendas include confirmed Scene attendance and selected substitute jobs.
- `POST /api/leerlijsten` accepts `{member, song}` to add one song idempotently while preserving existing progress. The original list creation flow remains available. The `journeys.mjs` browser test covers rehearsal preparation, practice, recording handoff, sharing and navigation.
- Scene regional maps and the Prikbord board reuse the viewer's permitted results. The bundled Netherlands map uses Natural Earth outlines and 37 approximate regional anchors. No map provider, API key, location permission or external requests are needed.
- Mobile installation (web/src/app/install.ts): the song list and settings offer installation on iOS and Android. The action uses the browser prompt when available and otherwise explains the menu steps. Dismissal stays in this browser. Installation does not change offline or notification settings.
- Wide screens: the planner is centred and Grepen grows to 1500px, centred (its grip rows no longer scroll next to empty space). New e2e `widescreen.mjs` measures every main page at 1366, 1536 and 1920.
- Offline by default (DESIGN §9d, UX §4ab): members' devices keep the next 2 gigs and 2 rehearsals (setlists, songs, own views, ink, rehearsal agendas, planner months) and prune them after the event; badges on setlists and planner events; Ik → Instellingen → *Wat er komt offline* (device, default on) and *Ook alle liedjes offline* (the old opt-in). `web/sw.js` allowlist gains `songs/{id}/myview`, `songs/{id}/versions`, `myviews`, `ink/{id}`, `agenda/{id}` and `planner?from&to` (keyed without `seen=1`). No migration, no new routes. Unit `offlineplan.test.ts`; e2e `offlinenext.mjs`; `cdp.mjs` exports `sessionSend`.
- Oefenen: each werklijst entry is one card (tick, text, buttons inside) with 8px between entries; the add form is a panel; the page is centred (max 920px) on wide screens; on a phone the buttons sit in a row at the bottom of the card (an old 42px indent made them overflow).
- Repertoire answers (DESIGN §10.12, UX §4y): migration `0057_repertoire.sql` (`workspaces.repertoire`, `workspaces.repertoire_at`; tables `repertoire_band`, `tunebook`, `tunebook_snap`, `tunebook_snap_at`, `repertoire_lists`). Routes `GET /api/band/repertoire`, `PUT /api/band/repertoire {on}` (lid only), `GET/POST /api/me/repertoire` (`{songs: [{title, artist}]}`), `DELETE /api/me/repertoire[/{id}]` (403 `minor` under 16). Invaller answers, prikbord reactions and samen spelen people gain `knows: {known, of}`, only for an opted-in band, a list of at least 8 songs and an overlap of at least 3. Lists are compared as snapshots retaken at most once a day; a band is answered for at most 5 different lists per day. Export adds `nummers-die-ik-ken.json`. e2e `repertoire.mjs`.
- Moment cards (DESIGN §10.13, UX §4z): migration `0058_moments.sql` (`moment_cards`, `moment_mutes`, `moment_off`). Routes `GET /api/momenten` `{on, card}` (lid/invaller), `POST /api/momenten/done` `{kind, subject, how}`, `GET`/`PUT /api/me/momenten` `{on}`. In-app only: no notices, no push. Invaller request rows are now kept 60 days (was 30). Account export gains `tips.json`. App links: `/scene/prikbord/nieuw?inst=…&vorm=…` prefills the form; `/planner/YYYY-MM?dag=…&inval=…&inst=…` opens the day with Invaller zoeken. e2e `moments.mjs`.
- Overleg → "Nieuwe ruimte met een andere band" is its own page (`/overleg/ruimte/nieuw`): pick the band from the bandgids (a connection request), or make a space with an invite link; no inline form inside the open chat. The band picker was lost when the directory moved to Scene.
- Fixed: your own band in the bandgids said "bestaat niet"; it now shows your card as other bands see it (state `own`, no contact or report).
- Invaller zoeken, the invallerlijst and the jam-oproep (DESIGN §10.11, UX §4x): migration `0056_invaller.sql` (`invaller_optin`, `invaller_instruments`, `invaller_requests`, `invaller_asks`; rebuilds `scene_notices` with kind `inval` and `request_id`). Routes `GET/PUT /api/me/invaller`, `GET /api/invaller/vragen`, `POST /api/invaller/vragen/{id}` `{answer}`, `GET/POST /api/planner/events/{id}/invaller`, `POST /api/invaller/verzoeken/{id}/pick` `{ask, text, mode}` and `…/close`, `POST /api/scene/events/{id}/oproep` `{instrument}`; the scene event page gains `calls`, `call_instruments`, `call_can`, `call_limits` for the acting host. Limits: 8 asked per instrument, 3 dates per band per rolling week (409 `dates`), Invallerlijn within 48 h once a week (409 `last_minute`). Push kind `requests`. Export adds `invallen.json`. e2e `invaller.mjs`.
- Listening volume: 0–100 % uses the element's own volume wherever it works (`elVolumeWorks()`); Web Audio only for a boost, stems, levels, or turning down on iOS. So lowering the volume no longer stops background or lock-screen playback outside iOS.
- Gesprekken, 1-on-1s across bands (DESIGN §10.10, UX §4w): migration `0055_gesprekken.sql` (`direct_pairs`, one per account pair with each side's hat member and label; `conv_id` on `contact_requests`, `prikbord_reactions`, `prikbord_interest`, `samen_matches`). New conversation scope `direct` (stored as a bandless space, like pleinen). `store.openPairSpace` became `openPair(from, to, body, mode)`: `POST /api/contact/{id}` (accept), `POST /api/prikbord/{id}/reactions/{rid}` (accept), `POST /api/prikbord/{id}/interest/{iid}` and `POST …/samen/{member}/contact` take `mode` (`pair`, the default, or `bands`) and answer `{mode, conv, space}`. New routes `GET /api/gesprekken`, `POST /api/gesprekken/{id}/bands`; `counts.directs`; conv/message routes act as the person's hat member in a 1-on-1. No cards in a 1-on-1 (400); posting to someone who blocked you 403 `reach: blocked`; to a deleted account 409. Export adds `gesprekken.json`. API clients that relied on accept always opening a space must now send `mode: "bands"`.
- Scene is a rail item (UX §4n, DESIGN §7.0.2): app routes `/scene`, `/scene/{id}`, `/scene/prikbord…`, `/scene/muzikanten`, `/scene/bands`, `/scene/bands/{id}` (`web/src/app/sceneview.ts`); the old `/overleg/scene…`, `/overleg/prikbord…`, `/overleg/banden` and `/overleg/band/{id}` redirect client-side. Push paths, bell notices and the uitagenda's *Aanmelden* link use the new routes. No migration.
- "Nog eens samen spelen?" after a jam (DESIGN §7.0.3): private ticks between people who shared a line-up, revealed only when mutual, for 14 days from the day after; a mutual pair gets in touch without a request step (`openPairSpace` opens a space) and sees "Speelde al met je" (`played_with` on scene RSVPs/people and `/api/muzikanten`). Routes `PUT /api/scene/events/{id}/samen/{member}` `{tick, hidden}`, `POST …/samen/{member}/contact`; the event page gains `samen`. Migration `0053_samen_spelen.sql` (tables `samen_rounds`, `samen_pairs`, `samen_ticks`, `samen_matches`; rebuilds `scene_notices` keeping 0052's kind `prikbord` and `post_id`, adding kind `samen` and `about_account`). A jam co-player counts as known for person blocks. Account export gains `samen-spelen.json`. e2e `samenspelen.mjs`.
- Prikbord and saved searches (DESIGN §10.9): migration `0052_prikbord.sql` (`prikbord_posts` with recorded `visibility`/`federable`, `prikbord_reactions`, `prikbord_interest`, `prikbord_searches`; `scene_notices` gains kind `prikbord` and `post_id`). Routes `/api/prikbord…` and `/api/prikbord-searches…` (lid/invaller; band posts need a lid of a band ≥ 14 days, person posts the Muzikantkaart). Report kinds `prikbord`, `prikbord-reactie`. Push kind `requests` for reactions and Interesse; saved-search matches are bell + digest only. `DecideContact`'s space opening moved into `store.openPairSpace`, shared by the prikbord.
- Public agenda (DESIGN §7.0.3): migration `0054_public_agenda` (`social_events.public`, *Openbaar* in Organiseren; `PUT /api/scene/events/{id}` takes `public`, the host page gets `public_agenda` and `page_gig`). New public routes `/uitagenda[?regio=]`, `/uitagenda.ics[?regio=|?id=]`, `/uitagenda.rss[?regio=]` under the public pages' rate limiter; gigs Openbaar on a public band page are listed too. `/overleg/scene/{id}` is now an app route without the band prefix. Switch: `akkoord admin set public_agenda on|off`, `PUT /api/admin/public-agenda {on}` (Beheer), `Config.public_agenda`; also off with `-public-pages=false`. The privacy template gains *Wat openbaar is*.
- Listening volume (`web/src/app/listen.ts`, `web/src/music/volume.ts`; DESIGN §9, UX §4b/§4d): one per device (`localStorage` `akkoord.listen`), 0–200 % with a limiter above 100 %, in every player of band audio. Playback goes through one shared `AudioContext` and a master gain when the volume is not 100 % (and for stems, whose mute/solo/sliders are now `GainNode`s and so work on iOS); the recording player's levels chain ends at that master gain instead of its own context. YouTube gets `setVolume`/`mute` (capped at 100 %); Spotify shows the control disabled. Client only: no routes, no migration.
- Fixed: a recording started in the browser tonight attached to the plain day night (`n…_0`) instead of tonight's planner event, and so did its photos. `POST /api/recordings` takes an optional `started` (the browser's local wall-clock `YYYY-MM-DDTHH:MM`): a session without an event of its own then joins the session day's optie or bevestigd event nearest by start (`store.PickEvent`; the session day runs until 04:00, as `sessionDay` in `mediapure.ts`), else the session day. An event picked by hand and uploaded files are unchanged. No migration.
- Approval is a band setting (DESIGN §10.2 "Who decides"): `workspaces.second_lid`, default 0 for every band (one lid decides: invaller/lid invites admit after the number check, raises apply at once). `PATCH /api/band {second_lid}`: on is immediate; off answers 202 `{pending}` and makes a `tier_requests` row of kind `one_lid` that another lid decides through `POST /api/approvals/{id}` (a one-lid band switches alone); approving it approves the band's open requests. `GET /api/band` and approvals carry `second_lid` / `kind`; approval notices carry `one_lid`. Migration `0051_second_lid.sql` (open requests stay as they were). Admin CLI and setup links unchanged.

## v2026.12.16 (2026-12-16)

- Fixed: reading a notice (one, or the bell's Alles gelezen) now also marks its conversation read (`conversation_reads`), so Overleg's dots clear. New `POST /api/convs/seen` marks every conversation of the band and its spaces read (Overleg's *Alles gelezen*). Counts gain `topics` (unread conversations Onderwerpen lists); the Onderwerpen and rail dots use it instead of `unread`, which also counted channels and private recording threads. Space channels are in `channels` now.
- Ik is a rail item (bottom of the rail, under *Meer* on a phone); the avatar menu is shortened to Instellingen, Probleem melden, Wat is nieuw (with an unseen dot from `/api/status` `news` vs the device's `akkoord.nieuw`) and Uitloggen. Beheer is only the header lock; Over Akkoord moved to the Ik page footer. Routes unchanged, no migration.
- Song versions (DESIGN §4b): one song, several named versions with their own text, grips and history; one Bandversie (`songs.band_row`, mirrored on the song row) read through the song id by setlists, Podium, Meespelen, share links and scat. Fork (`POST /api/songs/{id}/versions`, revision kind `fork`), `PUT /api/songs/{id}/band`, `PATCH`/`DELETE /api/songs/{id}/versions/{vid}` (delete is lid only), merge preview and merge (`GET`/`POST /api/songs/{id}/merge`) with an exact undo (`POST /api/merges/{id}/undo`, `song_merges`). Optional version tags on recordings, takes, references, Gespeeld, threads, share links, chapters and setlist items (`"version"`). Revision kinds `fork`, `version`, `merge` (server only). Migration `0049_song_versions.sql`. e2e `versions.mjs`.
- Camera: *Foto maken* for the member picture and band logo (capture input on touch devices, a `getUserMedia` webcam window elsewhere; `web/src/app/camera.ts`) and a *Foto/video* quick action during a session (tonight's planner event, the browser recorder, the night's header) that uploads into the night's album through the existing media protocol. Client only: no routes, no migration. e2e `band.mjs` and `photos.mjs` cover them (`band.mjs` uses Chromium's fake camera).
- Browser notifications (DESIGN §10.8): opt-in per device (Ik → Instellingen), local notifications from the live channel while a tab is open (a hidden page with notifications on keeps its stream as `bg=1`, left out of presence), Web Push when closed: RFC 8291 aes128gcm and RFC 8292 VAPID with stdlib crypto only (`internal/webpush`), VAPID key made on first start (`server_settings.vapid_key`), endpoints limited to the known push services, outgoing HTTPS to them (SELFHOST). Routes `GET/PUT/DELETE /api/push`, `GET /api/push/devices`, `DELETE /api/push/devices/{id}`, `PUT /api/admin/push`; `GET /api/notices` items carry `alert`. `akkoord admin set push on|off` (admin words and flags may now mix); `status` shows push. New notice kinds `dm` and `event`. Migration `0050_push.sql` (tables `push_subscriptions`, `push_marks`; rebuilds `notices` with `event_id`, `day`, `what`). Account export gains `push_subscriptions`. AGENTS.md rule 5 names the exception. e2e `notify.mjs`.
- Jam backing tracks: a jam host shares a `backing` or `karaoke` track of a pool song with the jam's players (`PUT /api/scene/events/{id}/pool/{pid}/tracks`, `GET …/pool/{pid}/tracks/{rid}/audio`), for the jam's day plus 24 hours, rides on `event_takes` (no migration). One band export: `GET /api/export` is now an alias of `GET /api/band/export` (that format; it gains `bandafspraken.txt`, `agreement` and `resting` in `index.json`) and is lid only (was lid and invaller). One region list: `GET /api/regions` (no sign-in) serves `internal/server/regions.go`; pleinen (`regions` is now `[{id, name}]`, stored as ids; older city names map on read) and scene events (region from the list, an older free text kept until changed; `region_name` on events and agenda items, agenda `regions` as `[{id, name}]`) use it. e2e `photos.mjs` runs with `-media-max-file 8` and `-media-url`.
- Wie betaalde wat (DESIGN §10.7): expenses on an event paid by one person for attendees from any band, split by weights (halves) or exact amounts, running pairwise balances, Betalingen with klopt / klopt niet, a per-band red flag (`workspaces.wbw_red`, default 3000 cents) with fewest-payments suggestions, notices (`scene_notices` kind `wbw`). Routes under `/api/wbw` (aanhang only at events they went to; `PUT /api/wbw/threshold` lid). Migration `0048_wbw.sql` (tables `wbw_expenses`, `wbw_parts`, `wbw_payments`, `wbw_log`; rebuilds `scene_notices`).
- Docker Hub page: `deploy/docker/DOCKERHUB.md` (tags, quick start, links to README and SELFHOST) is published as the repository description on each tag; images carry OCI title, description, url and documentation labels.
- Fixed: the privacy, huisregels, cookies and licenties links opened the app when used from a band (`/b/{slug}/privacy`); they now stay on the server page, and the band-prefixed form redirects there.
- Privacy template: where the server stands (at home or rented), an optional proxy line, and where backups are, as choices for the operator.
- Docker images: `.github/workflows/image.yml` publishes `ghcr.io/stronk-dev/akkoord` (and a Docker Hub mirror when the `DOCKERHUB_USERNAME`/`DOCKERHUB_TOKEN` secrets are set) for linux/amd64 and arm64 on every pushed `v*` tag: `latest`/`vX` with ffmpeg, `slim`/`vX-slim` distroless. A plain `docker build` now gives the ffmpeg image (the distroless stage is `--target slim`, was `app`); `--build-arg VERSION=` sets the version. New `akkoord healthcheck [-addr 127.0.0.1:8080] [-timeout 3s]` (exit 0/1 from `/healthz`), the images' `HEALTHCHECK`. compose.yaml pulls the image and carries optional Caddy (`deploy/docker/Caddyfile`) and Litestream (`deploy/docker/litestream.yml`) services.
- Rights feature removed (credits and splits per song, Buma/Stemra registration, ISRC/Sena per take, the Buma setlist XLSX/CSV and its notices): the `/api/rights*`, `/api/songs/{id}/credits`, `/api/songs/{id}/rights`, `/api/played/{id}/buma` routes and `/band/rechten` are gone. Migration `0044_drop_rights.sql` drops the tables of `0037_rights.sql` (which stays, as it may have run).
- Song list: the four add buttons are now one *+ Liedje* button (`#sAdd`) with a menu (Opzoeken, Leeg liedblad, Plakken of bestand, Hele map of zip); `#sLookup`/`#sNew`/`#sImport`/`#sBulk` stay as hidden buttons the menu runs.
- Band tabs: five instead of eight. `/band/podium` is the stage plot tab (server route added); `/band/kroniek`, `/band/afspraken`, `/band/leerlijst` and `/band/podiumplan` still serve the app and are rewritten client-side to `/band#kroniek`, `/band/leden#afspraken`, `/band/leden#leerlijst` and `/band/podium`. A `.tabs` bar that does not fit scrolls sideways with an edge fade (`fitTabs` in core.ts).
- Sample songs (migration `0045_samples.sql`): `POST /api/songs/samples` (lid only, idempotent) adds the public-domain songs embedded from `internal/samples`, each with a generated backing track (a `backing` Spoor) and a *Voorbeeld-sessie* recording; `DELETE /api/songs/samples` soft-deletes the songs and deletes the recordings and their files. Songs, recordings and library rows carry `sample`. `make samples` regenerates the audio (Node + local ffmpeg). Meezingen prefers imported LRCLIB line times only while the original plays (`lineTimeline` option `cues`).
- Editing social things: `PUT /api/pleinen/{id} {title?, about?}` for a lid of the plein's owner band (and admins), and for a pending proposal its band's lids (all fields); `PUT /api/admin/pleinen/{id}` now also takes `kind` and `region`, can clear `about`, and validates like creating. Each change is one `plein_log` line ("titel gewijzigd van X naar Y"). `PUT /api/scene/events/{id}` takes `day`, `part` and `start` (moves the planner event; attendees get the "moved" notice).
- Presence detail: `POST /api/live` takes `doing` (`edit`, `play`, `record`, `listen`; anything else is a 400) beside `where`, which must now start with `/` and be at most 120 bytes (else dropped, no longer cut). Presence events carry `where` and `doing` to lid and invaller only; aanhang get names only. Migration `0043_show_where.sql` adds `accounts.show_where` (default 1); `PUT /api/me/privacy {show_where}` and `GET /api/me` (`hide_where`) expose it, and off strips both on the server, open streams included.
- *Steun Akkoord* and FUNDING.yml link to Liberapay (`liberapay.com/stronk`).
- Band page takes: `GET /api/band/page` lists only the takes on the page; `GET /api/band/page/takes?q=&limit=` (lid only) searches the band's published takes for the picker; a take's recording view carries `band_page` (`bands` or `public`).
- Admins: a Beheer button in the header with a count of open band requests, reports and held invites (from `GET /api/admin`).
- Fonts ship in the binary (Archivo, Inter; OFL texts in `web/fonts/`); no request goes to Google Fonts. AGENTS rule 5 lost that exception.
- Signed out: a landing page at `/`; band routes show skeletons under a non-dismissable sign-in dialog; full pages stay `/i/`, `/d/`, `/s/`, `/p/`, `/ruimte/`, `/koppel/`, `/aanvragen`, `/grepen`, `/ik/account`, `/ik/instellingen`, `/over`, `/afspraken`, `/nieuw`.
- Version in the binary (`deploy/version.sh`, `-ldflags -X`): `akkoord -version`, `/healthz`, `/api/status`. Third-party notices: `make notices` → `/licenties`. Over Akkoord, Onze afspraken, Wat is nieuw (`web/changelog.json`), the broadcast bar (`akkoord admin notice`), and the reload bar.
- Social (migrations `0032`–`0035`): the trust layer (contact requests, person blocks, Melden with a moderation queue in /beheer, the invite chain, 14-day probation, the minor mark; `akkoord admin reports|modlog|trust|invites`), the band page plus public `/p/{slug}` (`-public-pages`, plan setting `may_public`), the Muzikantkaart, scene events and open jams, pleinen.
- `make release` (this file plus a local tag).
- Pictures in social places (migration `0036`): plein messages carry `pic` and `GET /api/pleinen/{id}/messages/{msg}/avatar` serves the author's band-member picture or the band logo (als band) to the plein's audience, not for blocked authors; the Muzikantkaart gets *Foto tonen* (`show_photo`, off by default) and `GET /api/muzikanten/{id}/photo`. Both cached `private, max-age=300`.
- Band tools and tracks (migrations `0037`–`0042`):
  - `0037_rights.sql`: credits and splits per song, take rights, the Buma setlist per played gig. Removed again before release; see the first line.
  - `0038_pot.sql`: the band pot (a ledger, no payments), shared costs between bands, rehearsal rooms with join codes (`/api/pot`, `/api/shared-costs`, `/api/rooms`). Joining a room is refused during the 14-day probation.
  - `0039_band_transitions.sql`: departures (Overdracht, tier oud-lid, `/afscheid`), Leerlijst, resting and waking (band state reason `rustend`), Bandafspraken, Kroniek. `GET /api/export` (lid or invaller) zips the band.
  - `0040_recording_kinds.sql`: loose recordings and song tracks (`kind` home/original/backing/karaoke/stem, `song`, `stem_group`, `stem_label`, `own_work` on `POST /api/recordings`; `PUT /api/recordings/{id}/track`; `GET /api/songs/{id}/tracks`). Other artists' tracks never leave the band.
  - `0041_datarights.sql`: download my data (`GET /api/account/export`), delete my account (content stays, sign-in goes), the band export for lids (`GET /api/band/export`), policy pages `/privacy`, `/huisregels`, `/cookies` (edited in /beheer → Beleid), Probleem melden (`POST /api/problems`, under /beheer → Meldingen), server health (`GET /api/admin/health`, under /beheer → Mededeling en server). New flag `-backup-stamp FILE`: a file your backup job touches after each run; /beheer warns when it is older than 36 hours.
  - `0042_gig.sql`: event details for the draaiboek (`events.details`), song files from a bulk import (`song_files`, stored in the database), the stage plot and input list with a public read-only link (`/api/stageplot`, `GET /podiumplan/{token}`).
- Editing (migrations `0046`–`0047`):
  - `0046_revision_kinds.sql`: revisions get `kind` (text, transpose, grips, status, restore, import), `label` and `sheet_json` (the grips of that revision; NULL for older ones). `PUT /api/songs/{id}` takes `sheet`, `kind` and `label` and saves text and grips in one transaction; the sheet API writes a grips revision too. `GET /api/songs/{id}/revisions/{rid}` returns the grips, kind and label; `POST /api/songs/{id}/revisions/{rid}/restore` restores a revision (text and, when known, grips).
  - `0047_song_views.sql`: a member's own view of a song (semis, capo), never part of the band's song: `GET/PUT /api/songs/{id}/myview`, `GET /api/myviews`.

## 2026-12-16

- Repo front door: README with generated screenshots (`make screenshots`), CONTRIBUTING (public-domain dedication, `Signed-off-by`), SECURITY, SELFHOST, code of conduct, issue and PR templates, `FUNDING.yml`, an optional `make test` workflow, Dockerfile and compose.yaml for local builds (no published image).
- `GET /.well-known/security.txt` (RFC 9116): the GitHub private advisory form as contact; Expires is one year after the binary's commit time.
- Admin tooling: no open sign-up, *Band aanvragen* (`/aanvragen`, proof of work), `/beheer`, band state and badges, `akkoord admin …` (migration `0031_admin.sql`).
- Sign-in without a device: passkeys (`-public-url` / `AKKOORD_PUBLIC_URL` required), username and password (argon2id), band reclaim (migration `0029_credentials.sql`).
- Session photos and videos: `-media`, `-media-max-file`, `-media-band-quota`, `-media-url` (migration `0030_media.sql`). Back up `media/` with rsync.
- Membership tiers, availability across bands, the Opnames library v2, Gespeeld, embedded YouTube and Spotify players.
- e2e runner: parallel lanes, `make e2e-changed` from `test/e2e/map.txt`, `make e2e-clean`.

## 2026-12-15

- First public code: the Go server with embedded web app, SQLite migrations, invites, sessions, songs with revisions, voicing sheets, setlists, share links and scat, the planner, practice, Overleg, session recordings (`-recordings`, `-max-recording-mb`, optional `-ffmpeg`/`-ffprobe`), several bands per account (`/b/{slug}/…`), `deploy/deploy.sh` with `-check-migrations`.
