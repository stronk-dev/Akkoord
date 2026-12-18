# Akkoord roadmap

**18 December 2026 · through band equipment loans.** The [changelog](CHANGELOG.md) covers release details and migrations. An open proposal needs a reason to start. A missing test calls for checking the existing path first.

## Delivery order

Keep the music work independent of the storage destination. A field check can wait for the next rehearsal without blocking local work.

| Order | Journey | Stop when |
|---|---|---|
| Implemented | Staff one confirmed gig | Post a task, invite an outside musician privately, confirm or replace one helper, and end access automatically. The opt-in trade directory stays separate. |
| Implemented | Collect a missing answer | Send one manual reminder per day for a live planner slot or undecided proposal. Recheck eligibility at delivery and link to the answer. |
| Implemented | Start or supplement a song | Compare recordings, review missing links, try [optional catalogue](CATALOGUE.md) progressions and preserve existing revisions. Verify large-index costs and correction effort separately before expanding automation. |
| Implemented | Read a repeating verse on stage | Scherm and Podium can share an opening column between a short intro and half a verse without separating chords from words. |
| Implemented | Control recording growth | The [worker](../deploy/stems/README.md) processes current and historical recordings. An admin can narrow automatic selection, preview savings and retain existing sets. A musician can request one deferred session. Dual copies recover independently of the encoder. See [DESIGN §9](DESIGN.md#9-session-recordings-opnames). |
| Implemented | Listen and play along | Meespelen, the recording player, preview controls and video hand off between sources. Mini, stage and full screen follow the active clock. Physical lock-screen playback is a separate check below. |
| Implemented | Prepare for rehearsal | Bezetting inherits band roles through song, arrangement, set and rehearsal. The [private worklist](PRACTICE.md) supports parts, changes, collections, sessions and offline edits. |
| Implemented | Try a new band member | Take a permanent-member match through an explicit Invaller link to promotion. Show the pending joins and promotions before switching off second approval. |
| Implemented | Practise a particular performance | Meespelen offers a reference, latest shared take, personal favourite and specific permitted chapters. Boundaries, skips, rate and loops carry across available Partijen. |
| Implemented | Play a set at the intended tempo | Slot tempo follows the selected chart by default. Podium, day sheet, printed set and offline reader use the saved value. Personal taps need explicit review to become a song revision. |
| Implemented | Describe how the set went | Gespeeld preserves notes, energy and transitions for each actual occurrence. |
| Field check | Play to a recording with a click | Exercise the local audio click on phone speakers, wired output and Bluetooth. Recheck alignment after a route change. |
| Implemented | Follow one rehearsal through Gespeeld | Preview the next set and private work, order agenda occurrences and compare completed songs with the actual log. Append selected additions only. [Design and identities](DESIGN.md#rehearsal-plan-and-played-history). |
| Implemented | Catch up before playing | Rehearsal checks open the source of each issue. Vandaag keeps relevant changes until explicitly marked read. |
| Implemented | Practise with a linked video | [Nu speelt](PLAYER-SURFACES.md) uses the rates the YouTube iframe advertises. Spotify keeps its own rate. Blocked embeds retain a manual clock. |
| Implemented | Follow the right performance | [Timing](PERFORMANCE.md) stores per-source section and line cues, repetitions and instrumental gaps. Review local mix and vocal estimates before saving. |
| Implemented | Tune a recording or practise in the set key | [Pitch](PITCH.md) combines a shared correction with a personal transpose on supported devices. |
| Field check | Check automatic timing and pitch | Compare estimated entrances against permitted real takes and measure latency, battery and stability on phones. |
| Implemented | Find a source for a song | [Bronnen](UX.md) brings together reference, takes, tracks and links. Set listening labels the queue and opens other sources on request. |
| Implemented | Lead and follow across the band | [Samen](UX.md#samen-destinations) starts without a set. Shared pages follow automatically. Local work pauses following. A leader can return to the saved slot. Reader state follows across layouts. Tussendoor prepares, imports or calls a song and resumes the same or next planned slot. PA hardware still needs a field check. |
| Implemented | Move between sheet, stage and rehearsal | [Shared bottom controls](BOTTOM.md), scalable chord placement, song tools by job and explicit import of a linked set into an empty rehearsal. |
| Implemented | Borrow equipment inside the band | [Spullen](DESIGN.md#equipment-loans) connects room dates and Vandaag to reservation, handover and confirmed return. No partner or public inventory. |
| Implemented | Run the server | [Beheer](BEHEER.md) covers incident response, search, plan capabilities, moderation and history. [Server contract](BEHEER-API.md). |
| Research | Personal streaming accounts | Verify provider terms, account and playback limits before deciding whether to extend rule 5. |
| Implemented | Decide a part together | [Overleg](DESIGN.md#part-proposals) takes a proposed Bezetting change through a deadline, objections, withdrawal and guarded undo. The first decision type is a part assignment. |
| Research before building | Capture, charts and portability | Check browser input limits, measure where a real chart needs correction and inventory exported tables and files. Use the results to choose the smallest capture, editor and transfer work. |
| Implemented and tested locally | Mirror recordings to a private filesystem | The [storage worker](../deploy/storage/README.md) pairs over mutual TLS. The app applies placement independently of playback access and encrypts new installations by default. The admin can monitor and revoke the connection. Automated recovery checks use synthetic data. |
| Field check with operator approval | Validate the actual pool | Use a disposable directory. Interrupt transfers, check the backing disks and restart order, measure seeks and copy throughput in both modes and independently restore the matching database, files and keys. Keep the existing placement during the drill. |
| Check | Prove recovery for one storage worker | Verify completed original and Partijen copies, playback, privacy, loss of a host and return to local storage. Measure the same synthetic payload with each transport version. Keep durable copies while measuring. |
| Check | Finish the recording file lifecycle audit | Exercise power loss during initial publication, browser completion and bundle replacement. Check orphan handling after interrupted deletes and ID reuse. Add safe investigation for unexplained files before any destructive cleanup. |
| Design | Distinguish storage from playback cache | Keep one worker. Define a worker-only migration preview and recovery path with bounded local cache and processing space. Defer multiple workers and eviction until needed. |

## Recording and hosting journeys

**Cleanup ownership.** Migration 0077 preserves band ownership on new receipts. Recovery checks cover stale reservations, reused IDs and failed removal. An independent database and disk restore, a future cell move and the wider recording lifecycle still need separate drills.

### Musician acceptance checks

| Intent | Path | Recovery to demonstrate |
|---|---|---|
| Edit a private rehearsal | Opnames → upload → resume → edit chapters | Interrupt finalization. Recover the right file without revealing the source through processing or storage events. |
| Publish just the chosen songs | Selectie publiceren → change a title → change an edge → republish | Preserve take identity, reference and conversation. Verify the actual audio, derived files and timed comments after retry. Distinguish omission from withdrawal. |
| Practise while work is pending | Take → Partijen → preset or mixer | Explain deferred, busy or failed processing. Keep authorized original playback usable and reject output for an obsolete revision. |
| Play during an outage | Recording, Meespelen, listening queue or export → seek | Exercise loss of compute and storage separately. Verify local fallback and permission checks. Explain when no accessible copy exists. |
| Free space without losing a take | Inspect dependencies → withdraw or delete → recheck references | Verify independent takes survive as intended, stale cleanup cannot delete new audio and unknown files remain available for investigation. |

### Self-hosting acceptance checks

See the [role map and recovery steps](../deploy/ROLES.md). Preserve the app-only installation. The existing [Partijen service](../deploy/stems/README.md) shares the app host and authenticates on loopback. A [filesystem worker](../deploy/storage/README.md) opens a private mutual TLS connection to the app. The management machine uses SSH for deployment. The app supplies leased inputs and checks results. A compute worker needs temporary plaintext, while the storage role receives opaque objects. Neither needs credentials for the other role.

1. **Start and diagnose.** Map each role from installation through registration, workload, pause and shutdown. Design one path from an admin alert to the responsible role and queue. Show the effective policy, capability, last successful contact, version and reason for waiting. Keep compute eligibility, storage placement and playback permissions separate.
2. **Update and recover.** Report each role as updated, unchanged, failed or skipped. Exercise a compute failure after the app changes but before storage maintenance, and an unavailable disk host. Retry only the affected step. Verify safe rollback with the current schema, provider, scope and pause state.
3. **Check trust.** Distinguish a local token from a pinned certificate. Exercise expiry, missed scheduled renewal, interrupted rotation, persistent revocation and intentional re-enrolment. Keep management credentials outside the application.
4. **Account for data.** Preview permanent replica bytes, cache, working space and reclaimable data separately. Trace a failed job from source generation to staging, installation and retirement. Test partial files, missing mounts, late receipts and independent restoration of database, files and keys before any eviction.
5. **Separate hosts later.** After the [topology decisions](TOPOLOGY.md) and explicit remote compute approval, rehearse moving only the app while retaining the GPU and disk hosts. Use disposable data, one writable origin, role-scoped credentials and a tested route back. Keep the loopback token listener private. Member machines and multiple storage destinations remain separate decisions.

## Existing recording and rehearsal features

Brief 12 is implemented. From a session or the bell, compare repeated takes, rate and annotate them, and choose the reference heard in the setlist. [Takes](TAKES.md) describes the distinction from reviewing edits.

Brief 13 is implemented. *Vergroten* in [Nu speelt](UX.md) opens a full-screen timeline, queue, four local visualisations and the same take ratings. The waveform remains available without live analysis. When a set is ready, Partijen is available on the recording, in Nu speelt and in the full-screen player.

Brief 15 is complete. The [README gallery](../README.md#from-rehearsal-to-gig) follows four fictional musicians from planning to playback across 13 views. Run `make screenshots` to recreate both themes on desktop and phone.

The demo also powers `walkthrough.mjs`. It checks Band and Ik initials, the session menu, chat mentions and the route from the planner through a rehearsal and private practice to Podium. See [UX section 4d](UX.md) for the action choices. Reopen the guarded player scrollbar issue with a reproduction.

## Verify the existing app first

| Journey | Next evidence |
|---|---|
| Listen with a locked iPhone | On physical hardware, play plain audio at 100%, lock while the full-screen player is open and again after closing it. Verify continuous sound, position and controls on unlock. Record device and OS. Browser visibility tests alone cannot establish this. |
| Read a sheet on stage | Try sparse, wide and long charts in a narrow pane and after rotation. Check Auto mode, page fill, preview toolbar wrapping and the last line above the controls. Capture a reproduction before changing the fit algorithm. |
| Recover an original after storage failure | `TestStoragePlacement` verifies confirmed 404 repair, checksum protection and replacement keys. `TestStorageOutage` verifies local playback and restart after five interruptions using a disposable HTTP target. `TestVaultProcesses` restarts each side of the private connection and recovers a lost receipt. `TestPrivateStorageWorker` exercises both originals and Partijen through the app. A real destination still needs an independently restored backup and its own outage drill. |
| Explain account recovery | Document why recovery uses explicit sign-in methods instead of device fingerprinting in [DESIGN §6](DESIGN.md). |

## Decided work and remaining product choices

- **Rehearsal and practice.** A musician can assign a song or section, practise it and carry open agenda items forward. Proposal reminders and chat mentions are separate actions. See [Practice §10](PRACTICE.md) and [Journeys](JOURNEYS.md).
- **Portability and runners.** The next step in [TOPOLOGY §11](TOPOLOGY.md) is a verified band import and relocation rehearsal with rollback. Existing export and local routing do not move a live band. Decide the rule 5 boundary before T2 remote server runners. T3 adds band and personal workers. Keep the self-hosted application complete and local by default.

## Parked until there is a specific need

- [Discovery items 8–10](DISCOVERY.md) cover the introductory *Kennismakingsjam* and blind jam, crew discovery via a *Vakkaart*, and federated discovery. A normal open jam and its private mutual follow-up already work. [Federation](FEDERATION.md) F1 registration and F2 cross-server spaces wait until after T3 and a fresh decision.
- Event helpers and loans inside a band are implemented. The [local Scene pilot](SOCIAL.md) is deferred until two bands volunteer. Existing pleinen and shared rooms do not grant stewardship. Anonymous public channels and public requests to join a band remain out. Rights and split sheets were removed.
- Music ideas include more instrument-specific fingerings, bass lines, mandolin or banjo, fret-range controls, ear training and next-song suggestions. Establish demand first for simplified reading modes, separate solo-note controls, setlist scat sharing or simultaneous text editing. Public views must never receive lyrics.
- Measure real-device input, stereo channels and interruption behaviour before choosing a mobile client. Keep Safari seek issues, faster Opus export, a bilingual pilot and a permanent-address change separate. See [Import](IMPORT.md) for current chart and alignment limits.

## Shipped by release

These local Git tags describe shipped code. The [push test](https://github.com/stronk-dev/Akkoord/actions/runs/49894136392) and [tag image build](https://github.com/stronk-dev/Akkoord/actions/runs/49894137859) passed. This review did not verify deployment.

| Release | What a band can do | Evidence |
|---|---|---|
| v2026.12.16 · `ad3e5ce` | Sign in and recover access, manage roles, edit versioned songs and grips, plan and play sets, practise, record, edit chapters and publish selected takes. Discuss work, use rooms and expenses, share scat, manage events and albums, export data and use the gig pack. | [Design](DESIGN.md), [Editing](EDITING.md), [Session photos](SESSION_PHOTOS.md), [Tracks](TRACKS.md), [Bands](BANDS.md). |
| v2026.12.16.2 · `7b31313` | Use Vandaag and direct links, Scene and the public calendar, Prikbord with mutual interest and saved searches, post-jam contact, cross-band conversations, substitute search, private repertoire counts and moment cards. Installation and upcoming-event offline text became easier. | [Journeys](JOURNEYS.md), [Discovery](DISCOVERY.md), [UX](UX.md). |
| v2026.12.16.3 · `dc87949` | Keep all eligible band text offline, follow a live setlist, import readable BandHelper and OnSong material, review recording edits, compare the jam pool and count every performance per night. The server has local jobs, F0 identity, one local cell and optional verified recording placement. | [Changelog](CHANGELOG.md), [Import](IMPORT.md), [Topology](TOPOLOGY.md), [browser checks](../test/e2e). |
