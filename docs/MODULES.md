# Implementation index

Where each responsibility lives in the code. Architecture and contracts are in
[DESIGN.md](DESIGN.md), screens in [UX.md](UX.md). Browser suites are
mapped to areas in `test/e2e/map.txt`. Unit tests sit next to their module as
`*_test.go` or `*.test.ts`.

## Binaries

| Path | Responsibility |
|---|---|
| `cmd/akkoord` | The server, the admin CLI (`akkoord admin …`), `akkoord machine` (a linked machine, the operator's own or lent, DESIGN §9 *Machines*), flags, health check. Partijen run on a machine with the duty `job:parts`, which drives the Python engine in `tools/stems` ([STEMS](STEMS.md)). |
| `internal/procworker` | Processing on a linked machine (Partijen, waveform, listening copy, renders) over the jobs lane (DESIGN §9). |
| `cmd/webbuild` | Bundles the frontend into `web/dist` with esbuild's Go API. |
| `cmd/notices` | Writes the licence texts served at `/licenties` and the contributors list. |

## Go packages

| Package | Responsibility |
|---|---|
| `internal/server` | HTTP handlers, middleware, live events, jobs, media and recording processing. One file per area (below). |
| `internal/store` | All SQL behind the API and the admin CLI. Mirrors the server's areas (`songs.go`, `recordings.go`, `conversations.go`, `messages.go`, `jobs.go`, `media.go`, `tiers.go`, …). |
| `internal/db` | Opens SQLite (`modernc.org/sqlite`) and applies `migrations/NNNN_*.sql` in order. |
| `internal/scat` | Server-side scat rendering of a song (rules 1 and 2). |
| `internal/webauthn` | Passkey registration and sign-in verification. |
| `internal/webpush` | Web Push payload encryption (RFC 8291) and VAPID. |
| `internal/recstore` | Storage of complete recording originals (local, S3-compatible). |
| `internal/machine` | The link between the app and its enrolled machines: join codes, mutual TLS on the private listener, duties. |
| `internal/procworker` | A machine's processing lane: Partijen, waveform, listening copy, renders, alignment (DESIGN §9). |
| `internal/mediaproc` | The ffmpeg recipes for derived files, shared by the app and machines. |
| `internal/vaultlink`, `vaultdisk`, `vaultcodec`, `vaulttest` | The objects and catalogue lanes of the machine link, the immutable object store on a machine, the authenticated seekable format; test credentials. |
| `internal/dbbackup`, `sealed`, `sqlitetmp` | Sealed backups (database snapshots and files) for a folder or a machine; secrets encrypted at rest; SQLite temp files on the data disk. |
| `internal/mail`, `netcheck` | The one SMTP relay (DESIGN §10.15); plain-words reasons for failed outbound requests. |
| `internal/stemload` | Load sampling and weekly profile that decide when a Partijen machine may run. |
| `internal/catalogue`, `catalog` | The catalogue index of public recording identifiers and chord sequences ([CATALOGUE](CATALOGUE.md)); the optional index of separately licensed LMD chord data (chord search). |
| `internal/fed` | Node identity and HTTP message signatures (no transport). |
| `internal/pot` | Pure money logic of the band pot. |
| `internal/invite` | Pronounceable invite codes from a public Dutch word list. |
| `internal/samples` | Sample songs a new band can add. |
| `internal/version` | Build version. |
| `internal/webbuild` | Frontend bundling used by `cmd/webbuild` and the staleness test. |

### internal/server by area

| Area | Files |
|---|---|
| Wiring, shell, assets | `server.go`, `assets.go`, `sw.go` (service worker), `offline.go` (offline index), `about.go`, `policy.go`, `securitytxt.go`, `capabilities.go`, `diskfree_*.go`, `prio_*.go` |
| Accounts and sign-in | `account.go`, `credentials.go`, `sessions.go`, `reclaim.go`, `datarights.go`, `export.go` |
| Bands, members, tiers | `bands.go`, `members.go`, `tiers.go`, `lineup.go`, `links.go`, `bandprofile.go`, `bandpage.go`, `bandrequests.go`, `bandsession.go`, `stagelead.go` |
| Songs and sheets | `songs.go`, `versions.go`, `sheets.go`, `ink.go`, `tuning.go`, `songroles.go`, `chordsearch.go`, `alignment.go`, `alignment_jobs.go`, `samples.go`, `scat.go` |
| Sets, planner, gigs | `setlists.go`, `planner.go`, `played.go`, `gig.go`, `practice.go`, `judge.go`, `publicagenda.go`, `publicpage.go`, `publicposter.go` |
| Recordings | `recordings.go`, `recjobs.go`, `jobrunner.go`, `ffmpeg.go`, `takes.go`, `takefiles.go`, `tracks.go`, `recextra.go`, `recchanges.go`, `recprivacy.go`, `recording_space.go`, `library.go` |
| Partijen | `parts.go`, `parts_policy.go`, `partstorage.go`, `stems.go`, `stemoutput.go`, `fakeparts.go` (tests only) |
| Machines, storage and processing | `machines.go`, `machinelanes.go`, `machinesview.go`, `vault.go`, `placement.go`, `storageaudit.go`, `backup.go`, `procview.go`, `recfiles.go` |
| Song lookup and catalogue | `songlookup*.go`, `catalogue.go`, `cataloguework.go`, `spotify*.go` |
| Photos and videos | `media.go`, `mediaimg.go`, `mediavideo.go`, `mediastore.go` ([SESSION_PHOTOS](SESSION_PHOTOS.md)) |
| Conversations and notices | `talk.go`, `overleg.go`, `gesprekken.go`, `cards.go`, `spaces.go`, `live.go`, `push.go`, `search.go` |
| Publishing and following | `releases.go`, `publicrelease.go`, `posts.go`, `following.go`, `publicnotice.go` |
| Mediated evening | `mediation.go` |
| Social and scene | `social.go`, `trust.go`, `reportkinds.go`, `pleinen.go`, `prikbord.go`, `moments.go`, `repertoire.go`, `invaller.go`, `samen.go`, `regions.go` |
| Money | `pot.go`, `wbw.go` |
| Operator | `admin.go`, `admin_pages.go` (Beheer), `shutdown.go`, `mail*.go` |

## Frontend

One app shell (`web/app.html`, `web/src/app/main.ts`), service worker
`web/sw.js`, brand assets in `web/brand/`. Pure logic without DOM lives in
`web/src/song/` and `web/src/music/` and is unit-tested; `web/src/app/` holds
the views.

### Song logic (`web/src/song/`)

| Module | Responsibility |
|---|---|
| `parse`, `chord`, `tabs`, `display`, `edit`, `bars` | Source text to structure; chord parse, spelling, transpose; tab transposition; display-only notation; text-preserving edits. |
| `chordpro`, `import`, `bulk`, `library`, `lyricsfile`, `media` | ChordPro conversion, file and clipboard import, bulk import, exports from other apps, timed-lyrics files, external music link parsing. |
| `anchor`, `syllable`, `place`, `spread`, `respace`, `realign`, `draft`, `review` | Chord anchoring to syllables, placement on import (timed, and chord lists spread as one song), spacing repair, alignment edits, import preview edits, post-layout review. |
| `alignment`, `recording`, `wordtimes`, `linetime`, `schemes`, `aligneval` | Timing alignment against audio and timed lyrics; suggestions; evaluation tooling. |
| `layout`, `stage`, `render`, `strip`, `resolve` | Fit to pages or stage, HTML rendering, grip strip, which grip a chord uses. |
| `timeline`, `performance`, `diff` | Position in the song over time, performance clock, history compare. |

### Music logic (`web/src/music/`)

| Module | Responsibility |
|---|---|
| `theory`, `grips`, `find`, `embellish`, `diagram`, `share` | Ported from the original single-file app and pinned by golden tests. `share` keeps old share codes importable (rule 6). |
| `instrument`, `tuning`, `vorm` | Instruments, tunings, grip identity. |
| `practice`, `bron`, `changes`, `beat`, `match`, `practicetake`, `workedits`, `workplan` | Practice work list, sources, chord-change trainer, metronome timing, chord-order matching, offline work edits. |
| `timeline`, `recedit`, `recmarks`, `viewport`, `levels`, `segment`, `export`, `edition`, `containers`, `recchanges`, `takename` | Recording editor model, undo, markers and loops, zoom, gain, music/talk segmentation, condensed export, published selections, audio cutting, change review, take names. |
| `estimate`, `progressions`, `pulse` | Rough chord guide, recurring progressions, beat grids. |
| `stems`, `parts`, `playline`, `volume`, `pitch`, `pitchshift` | Synced stem playback, Partijen presets, now-playing timeline, listening volume, tuner pitch detection, pitch shift. |

### App views (`web/src/app/`)

| Area | Modules |
|---|---|
| Shell and plumbing | `main`, `core`, `icons`, `live`, `bottom`, `destinations`, `sessionroute`, `batch`, `choose`, `skeleton`, `search`, `places`, `badges`, `install`, `qr`, `zip` |
| Offline | `offline`, `offlineplan`, `workqueue` |
| Account and identity | `login`, `passkey`, `security`, `account`, `reclaim`, `profile`, `avatar`, `camera`, `ik`, `prefs`, `prefsync`, `privacy`, `datarights`, `notify` |
| Bands and members | `band`, `bands`, `bandpage`, `bandsession`, `links`, `tiers`, `lineup`, `trialinvite`, `aanvraag`, `pow`, `plot`, `songroles` |
| Songs | `songs`, `editor`, `versions`, `histdiff`, `dupes`, `chordpro`, `import`, `importreview`, `importsheet`, `lookup`, `bulkimport`, `arrange`, `uitlijnen`, `sheetdrag`, `ink`, `scat`, `sources`, `sourcepanel` |
| Grips and practice | `grepen`, `picker`, `reeks`, `practice`, `metronome`, `tuner`, `pitch`, `pitch-worklet`, `stagepack` |
| Playback | `player`, `playback`, `playercontrols`, `playerfull`, `nowplaying`, `follow`, `sing`, `trackplay`, `speed`, `listen`, `preview`, `performance` |
| Sets, planner, rehearsal | `setlists`, `sethints`, `settimes`, `planner`, `quorum`, `draaiboek`, `today`, `repetitie`, `agenda`, `agendatools`, `prepare`, `rehearsallog`, `played`, `playlog`, `stats` |
| Recordings | `recordings`, `reclib`, `recrecord`, `capture`, `capturestore`, `recupload`, `recdecode`, `recpeaks`, `recvisual`, `recstudio`, `recplayer`, `recexport`, `edition`, `recchanges`, `reccomments`, `takepills`, `tracks`, `judge` |
| Partijen | `recparts`, `partpolicy`, `stemload`, `workparts` |
| Photos and videos | `media`, `mediapure` |
| Conversations | `conv`, `convcards`, `convcss`, `convpop`, `convtext`, `emoji`, `emojidata`, `overleg`, `talkview`, `talkcss`, `threads`, `gesprek`, `spaceshare`, `presencepure` |
| Scene and social | `sceneview`, `scene`, `pleinen`, `pleinregions`, `prikbord`, `moments`, `repertoire`, `reppure`, `invaller`, `samen`, `muzikant`, `report`, `regions`, `regionmap`, `regionpoints`, `netherlands` |
| Money | `pot`, `potmoney`, `potrooms`, `wbw`, `wbwmoney` |
| Operator and about | `beheer`, `admindashboard`, `adminlists`, `about`, `landing` |
