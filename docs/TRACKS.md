# Song tracks, performance timing and pitch

Loose recordings and song tracks (*Sporen*, contract of 16 Dec 2026), and
the two things a musician adjusts when playing along with any source: the
timing of a particular performance and its pitch, tuning and speed.

## The need
A band member wants to upload a take made at home, the original track of a song, or a karaoke or instrumental track. That needs a proper place in Opnames to import, edit and find loose recordings, and tracks (*sporen*) per song.

## Decisions (dialog, 16 Dec 2026)
- **Both:**
  - Opnames gets a proper home for **loose recordings** (not from a session or night): import, edit, find.
  - Every song gets **Sporen**, its tracks.
- **What the tracks are for:** all four:
  1. **Meespelen** with an uploaded track as its player;
  2. **chord anchors** timed to the original;
  3. **sing-along/karaoke**, with scrolling lyrics for members;
  4. **practising a part**, with mute/solo of stems.
- **Rights:** tracks of other artists (Origineel, Instrumentaal, Karaoke) stay **inside the band**, like lyrics. One exception: a jam host may share a backing or karaoke track with that jam's players, from the pool, for the jam's day plus 24 hours (see Rights below). They never go to spaces, the public profile or exports to others. Anything that can leave the band needs the "eigen werk" tick.

## Data contract (owned by agent L, used by agent S)
`recordings` gains:
- `kind TEXT NOT NULL DEFAULT 'session'`. Its values:
  - `session`: today's uploads;
  - `home`: a take of ours, made at home;
  - `original`: the source track;
  - `backing`: instrumental;
  - `karaoke`;
  - `stem`: one part.
- `song_id INTEGER` (nullable): the song the track belongs to. For `session` recordings it stays as today (chapters link songs).
- `stem_group TEXT` (nullable): stems that belong together share a group key; `stem_label` names the part ("Bas", "Drums").
- `own_work INTEGER NOT NULL DEFAULT 0`: the "eigen werk" tick.

API:
- `GET /api/recordings` and `/api/recordings/{id}` return `kind`, `song`, `stem_group`, `stem_label`, `own_work`.
- `GET /api/songs/{id}/tracks` lists a song's tracks (all kinds the viewer may see), newest first, grouped by kind.

Everything else (upload, chunking, proxies, peaks, privacy: private until shared with the band) reuses the recordings pipeline.

The migration is **0040**.

## Built (agent L, 16 Dec 2026)
Migration `0040_recording_kinds.sql` adds the columns above (`kind` has a CHECK on the six values; `stem_label TEXT NOT NULL DEFAULT ''`; an index on `(workspace_id, song_id)`).

**API**
- `POST /api/recordings` takes `kind`, `song`, `stem_group`, `stem_label`, `own_work` next to the usual fields.
  - Absent `kind` means `session`.
  - The song must be a band song (400 otherwise).
  - `stem_group` must be 8-16 `[a-z0-9]`; the client makes one per multi-file drop of stems.
  - A loose recording has no part, event or setlist (they are dropped).
  - `own_work` is kept only for `home` and `stem`; for other artists' tracks it is always false.
- Every recording carries `kind`, `stem_group`, `stem_label` and `own_work`. A loose recording's `song` and `song_title` come from `song_id`, while the song exists.
- `PUT /api/recordings/{id}/track {name?, kind, song, stem_group, stem_label, own_work}` changes what a recording is.
  - Only the uploader and helpers may (403 for others). A take or a condensed version is refused (400). A session that takes were published from cannot become loose (409).
  - It bumps `rev`.
- `GET /api/songs/{id}/tracks` answers `{home: [...], original: [...], backing: [...], karaoke: [...], stem: [...]}`.
  - Every key is present, empty when there is nothing; `session` is never a key.
  - Each list is newest first and holds recordings (the same shape as `GET /api/recordings`) that the viewer may see: private until shared, with uploads in progress only for their uploader.
  - Group stems by `stem_group`.
  - 404 for a song of another band.
- `GET /api/recordings/library` takes `rkind=session|home|original|backing|karaoke|stem|loose|track` (`track` = original, backing and karaoke).
  - In `group=sessie`, loose recordings are one group with key `l` (Losse opnames, `title`), after the nights.
  - The band's default list includes the viewer's own private loose recordings: they have no night to sit in.
  - Rows carry `kind`, `stem_group`, `stem_label` and `own_work`.

**Chapters**
- A home take gets one chapter over its whole length, linked to its song, so favourites, the song's reference, the song's Opnames panel and Meespelen work on it as on a take.
- A track's chapters never link a song: tracks are listed in Sporen, not among the song's versions.
- The server keeps this on every edit (`keepTrack`) and on a kind or song change (`store.SetTrack`).
- A loose recording is no night's: it is left out of the played log of a night, the night archive and the planner's day.

**Rights**
- The server's `mayShareTrack(rec, target)` (`internal/server/tracks.go`) is the one rule. Targets: band, space, profile, band copy and jam.
- `original`, `backing` and `karaoke` never leave the band.
- `home` and `stem` leave it only with `own_work`.
- Session recordings keep their own rules (only a published take crosses into a space).
- Cards into a space (`shareableRec`) and their audio (`sharedRecording`) apply it. A track whose kind or tick changes stops streaming in the space at once.
- `SetSongRef` refuses a track.
- *Kopie naar band* copies only the song's text.
- The public band page and the band card (agent P) and the hub (pleinen, agent C) carry only published takes (`Take`), which are session recordings, so no track can reach them.
- **Band-private + jam participants** (the one exception, built 16 Dec): `mayShareTrack(rec, shareJam)` allows a `backing` or `karaoke` track (never an `original`). The host band (a lid or invaller acting in it) ticks it per pool song in the jam's song pool (`PUT /api/scene/events/{id}/pool/{pid}/tracks {recording, on}`; it must be that song's track, shared with the band; it rides on `event_takes`, no migration). `mayHearJamTrack` decides who hears it: the host band always; a player (signed up as *meespelen*, accepted) only from the jam's day until 24 hours after that day (`store.JamTrackWindow`); publiek, the waitlist and outsiders never. It is only visible in the pool song's sheet (`GET …/pool/{pid}` → `tracks`), read-only (`GET …/pool/{pid}/tracks/{rid}/audio`, `private, no-store`), and the sheet stays scat (rule 1). It never shows among the night's takes.

Tests: Go `TestTrackKindsSongAndStems`, `TestTrackRightsStayInTheBand`, `TestJamBackingTracks`; e2e `test/e2e/tracks.mjs`, `test/e2e/jam.mjs` (the backing track for the night's players).

## Chapter selection in Meespelen

For a lid or invaller, `GET /api/songs/{id}/tracks?practice=1` returns `{tracks, takes}`. The original response lives under `tracks`. Each playable take names only its accessible recording and chapter with clipped skips, bounds, date, audio revision, Partijen availability and personal choice flags. The normal archive exceptions apply. Private choices require uploader or explicit helper access. A published take uses its own audio and never reveals its private parent or that parent's Partijen. The player checks access again when a recording changes. See `TestPracticeTakes` and `partijen.mjs`.

## Playing stems (16 Dec 2026)
A stem group plays as one source in Meespelen (`web/src/app/player.ts` `stemsSource`, UX §4b): one `<audio>` per stem, kept in sync (`music/stems.ts`). Each element goes through its own `MediaElementSource` and `GainNode` into the listening volume's master gain (`web/src/app/listen.ts`, DESIGN §9): mute, solo and the per-stem slider set that gain (`stemGains`), so they work on iOS, which ignores an element's `volume`. Without Web Audio the elements' `volume` and `muted` are used, as before. e2e: `test/e2e/tracksplay.mjs` ("stems: every part plays through its own GainNode…").

## Sample tracks (16 Dec 2026, DESIGN §4c)
The sample songs ("Voorbeeldliedjes") come with a generated backing track each: a recording of kind `backing`, shared with the band, marked `sample` (migration 0045) and removed with the samples. The audio is ours (generated by `internal/samples/samplegen.ts`), but it stays a `backing` track and follows the same rights as any other (`mayShareTrack`): it never leaves the band.

## Timing a performance

Open Timing on the linked chapter or active source. A source choice resolves
to a specific recording and chapter before following its clock. Generated
Partijen use the same mapping. Personal practice pitch and shared fine
tuning (below) are separate choices and leave these seconds unchanged.

### The timing editor

A band member chooses a recording in Opnames or the song's Meespelen source list. The timing summary beside that source opens Timing. The playback controls keep ownership of the same media element. A separate editor accepts taps during playback and supports scrubbing, audition, copying, adjustment and preview. No write happens when opening the editor or accepting a proposal into the working copy.

#### Screen plan

| Viewport | Persistent controls | Working area |
|---|---|---|
| 390 | Full-height dialog with safe insets, title and close above the scrubber, play and tap above the bottom inset | Single scrolling column. Select a passage to reveal its time, repeat, gap, removal and line controls. Preview replaces the list. |
| 1024 | Centred dialog, transport directly below the waveform | Horizontal timeline with draggable starts. Time inputs remain available to keyboard and touch. Rows wrap and the preview uses the same clock. |
| 1440 | Bounded dialog over the song or take with visible context | Same reading order. Constrain line length. Show the selected performance and copy offset before replacing the draft. |

An iframe has a time bar only. Local recordings can use permitted peaks, mapped through chapter bounds and cuts. There is no request for a provider's audio. A blocked link still has the manual clock. Stop or change of source invalidates the editor. Closing a dirty draft requires a deliberate choice. A failed or conflicting save leaves the draft open.

#### One clock per performance

The band, song version and concrete recording with its chapter (or saved provider ID) identify a mapping. A reference, a personal favourite and the latest take resolve before lookup. Partijen share the underlying recording clock. The signature guards replacement, recutting and relinking. Every save carries a base revision, signature and song revision. Keep old revisions. Eerdere versies loads earlier snapshots on demand. Restore to a draft, preview and save as a new revision. Review stale maps explicitly. Drafts on private audio stay scoped to the author. Recheck access on read and write. An accessible published chapter never authorizes a request for its parent.

Blocks use increasing playable seconds at normal rate, independent of playback speed. An occurrence points to an arranged section index, or −1 for an instrumental passage outside the sheet. Two passes may target the same written section. Use the occurrence for looping and the section index for highlighting and stage turns. Clear the lyric and hold the page in a gap. Before the first block there is no active line. Each block has optional ordered starts and ends of sung lines. The editor keeps numbers and references separate from the song text.

Use confirmed timings first. Keep legacy stamps readable as an initial mapping for the original or first saved link, labelled for review. Line cues from lyric import belong to the original. Do not bind a take to another performance by default. Keep the written sheet and its previous revisions intact. Begin vanaf copies an eligible source and shifts the copy only. A proposal remains optional and cannot supersede a confirmed mapping.

#### Acceptance

Use a synthetic recording with an eight-second lead-in, verse at eight seconds, chorus at 24, solo at 40, extra chorus at 64 and ending at 80. The second chorus loops at 64–80, the unused bridge never lights and no words appear in the solo. Check a second member, different take, 75% speed, seeks, switches to Partijen, stale saves, offline reads and revoked access. Exclude timing from public responses. Keep background suggestions and changing the sounding pitch independent of the chosen arrangement.

### Timing contract and revision history

A musician who plays a verse twice or takes an extra solo can save the timing for that particular performance. Other takes keep their own clocks. The written arrangement and its revision history remain independent. [DESIGN sections 4 and 9](DESIGN.md) describe songs and recordings.

#### Read and save

`GET /api/songs/{id}/alignments` takes a song root or concrete version row. On a root, `?version=<row>` pins a version. Omitting it selects the current Bandversie. A version must belong to this song in the current workspace. A tagged source follows that version. An untagged source follows the Bandversie.

The result contains `writable` and `items`. Every available source gets an item, even before its first edit. The effective write flag is on the item. The first read of an unaligned source has `rev=0` and `blocks=[]`. `song_rev` and `signature` are the **current** sheet and audio base tokens. `original` identifies an uploaded Origineel. `private` identifies a private recording. `author` names the last person to save in this scope.

`PUT` on the same path accepts `source`, `rev`, `song_rev`, `signature` and `blocks`. The server takes SQLite's writer lock and rechecks membership, source visibility, edit permission and all three tokens in one transaction. A successful response is the newly saved item. Every explicit save appends a full snapshot with its predecessor, including an explicit reset to `[]`. The public revision number counts saves only in this source, version and audience.

- A stale base returns 409 and `{error:"stale",current:…}`. Keep the local edit for comparison. Review it against the returned source before submitting with the current tokens.
- An inaccessible source or song returns 404. Drop inaccessible material from memory and offline pins. A missing connection is distinct from a denial.
- Invalid numeric data returns 400. A visible, read-only source rejects a write with 403.
- `GET /api/songs/{id}/alignments/history?source=<encoded key>` reads up to 25 snapshots newest first in `items`. `before=<rev>` is an exclusive cursor. The same permission checks apply. History carries the **saved** tokens. Restoring a snapshot requires another explicit save against the current head.

#### Which clock?

| Key | Binding |
| --- | --- |
| `take:<recording>:<chapter>` | The linked chapter's stable ID on a visible session, published take or home recording. Resolve reference, newest and favourite selections before opening. |
| `t<id>` | A whole uploaded track. A stem mixer uses its first track. Generated Partijen and minus-one playback reuse the selected track or take. |
| `youtube:<id>` or `spotify:<id>` | A supported media link in the saved metadata of the chosen sheet. Parsing the ID entails no provider request. |

All times are seconds of playable audio. For a chapter, intersect each skip with its bounds and subtract those intersections once. With a 60–120 s chapter and a 75–80 s skip the playable duration is 55 s. A file position of 90 s means 25 s. A published take already contains its kept spans, so its own 25 s remains 25 s. Playback rate and vocal selection do not alter this coordinate system.

A block has a strictly increasing `start`, plus `seq` indexing the written arrangement from zero. Repeating an index is legal. Omitting an index skips the section. `-1` denotes an instrumental gap with no sung lines. Each performance occurrence owns its own optional `lines` and `ends` arrays. Entries are absolute playable seconds. `-1` leaves a cue unset. A known end must follow the entrance and fit before or at the next entrance or block boundary. Known starts are strictly increasing inside the block. The server checks section indices and line capacity using the same classification rules used to identify sung lines in the Go parser. A link has no trusted server duration. Its editor checks player bounds and the server caps unverifiable times at one day.

For example, the sheet order is verse, chorus, bridge, ending. The unmarked first eight seconds are a count-in. The second chorus has independent timing.

```json
[
  {"seq":0,"start":8},
  {"seq":1,"start":24,"lines":[25,31],"ends":[28,38]},
  {"seq":-1,"start":40},
  {"seq":1,"start":64,"lines":[66,73]},
  {"seq":3,"start":80}
]
```

#### Revalidation and access

The binding includes the concrete recording, stable chapter, audio generation, bounds, effective cuts and visibility generation. Unrelated marker edits leave the clock alone. Withdrawal and re-sharing rotate the visibility generation, even within the same second. An unavailable source has no entry. If a sheet revision or clock changed, a saved nonempty snapshot remains available for review with `stale=true`. Playback must fall back to estimates until reviewed. The overlay stores numeric positions and an observed sheet revision token. Coalescing an intermediate text edit cannot delete the timing history.

On first version creation the old history moves to the original row. Forks start empty. Merge and undo move the history with the corresponding sheet. Changing the Bandversie cannot transplant a confirmed edit. Legacy header stamps and imported lyric cues remain in their original text revisions. Treat them as reviewable starting points for the original or the first eligible link. Never apply them to every provider or rehearsal take by default.

Only active lids and invallers can access these endpoints. A private round requires current uploader or helper access. An explicit private save belongs only to that member. Sharing the audio never promotes a private draft. A published take is independent of its parent. Its uploader and the helpers of its source may edit, matching recording permissions. A full member who can see another shared recording may edit its timing. No timing data goes to public links, notifications, presence or anonymous visitors.

Use membership-scoped pins for offline playback. Pair a saved mapping with its own cached sheet revision and playable source. Recheck access after reconnect. Clear revoked material on withdrawal and isolate pins on sign-out or band switch. Keep edits pending locally until the member explicitly confirms a save.

#### Local proposal scheduling

Migration 0074 records at most one pending refresh per recording in the transaction that changes a chapter, track, sheet or Partijen generation. The encoder wakes after the write. On restart it resumes outstanding work and existing eligible sources. A read of the song, an anonymous visitor and a provider URL never enqueue analysis.

The existing serial encoder consumes the pending IDs and reconciles two kinds of jobs. `align` uses the mix. `align-vocal` enters the queue only when a vocal bundle of this recording exists. It waits for the mix to complete or exhaust its retries. Each kind has one reusable row per recording and chapter, including the empty chapter key for a whole uploaded track. A changed clock or sheet replaces the job and fences any old lease. A renamed chapter preserves the current attempt and failure budget. Unlinking removes the corresponding jobs. These are local derivations. There is no new Partijen request or external service.

- The mix uses local peak pairs when available. The fallback decoder reads the installed original through the recording storage policy. A vocal refinement reads only the vocals range of the corresponding bundle. A published take uses its own audio.
- On a configured Partijen worker the encoder yields a new decode while CPU capacity is unavailable. The decoder uses one low-priority thread and a bounded private pipe. The existing recording duration limit applies. A two-minute timeout bounds each attempt. The encoder holds at most one decoded amplitude envelope between jobs, dropping it at idle. No audio or lyric data enters the queue.
- The envelope represents 50 ms bins of playable audio. Each bin stores a normalized peak from 0 to 1. A selected chapter's bounds and effective skip intersections are applied before proposal generation. A fresh clock and sheet check precedes installation.
- Job lists attached to recordings omit these internal stages. After successful processing the existing recording audience receives a completion signal for that recording. The signal has no lyric, source-parent identifier, chapter or timing data. Re-read the current source to display any proposal. The musician decides whether to save it.

## Pitch, tuning and speed

A band can correct a recording that sounds slightly flat. An individual musician can rehearse in a different key or at a different speed. All three are independent. Changing any of them leaves the file, score, cue points, chapters and downloads intact.

### Playback choices

- **Stemming van de opname** corrects this exact recording for everyone who can hear it in the band player: a semitone part (±12) plus a fine part of at most ±50 cents, with −/+ buttons of 1 cent, stored as one total of −1200 to +1200 cents (migration 0129; it was ±100). A take recorded a semitone and 30 cents low is +½ and +30, kept as +130. A flat A at 432 Hz needs about +32 cents to reach 440 Hz, using `1200 × log₂(440 / 432)`. The uploader or a current helper can preview a correction and explicitly save it for the band. Closing discards a pending preview. Saving zero clears a correction.
- **Alleen voor mij** (U98b): a member who may not save for the band auditions the same controls and keeps the value on this device for this recording (`akkoord.tune.<member>.<recording>`). It replaces the band's value for that member only, the chip says "(alleen jij)", and *Mijn correctie wissen* returns to the band's.
- **One rule** (`web/src/music/playsettings.ts`, `resolvePlay`; UX §4ak) works out the key and the audio shift from four layers: recording correction, moment (setlist gig key + stage ±), member (own key, mix, speed) and device (A reference). Target key = moment if there is one, else the member's key; the stage ± adds to it. Shift = correction + 100 × target key + reference. Stacked layers beyond ±7 semitones play an octave closer in the same key unless the member picked that exact shift. Embeds return no shift and a plain note. Both players register their current source and song or entry with `web/src/app/playstate.ts`.
- **Voor mij** shifts by up to one octave each way in half steps. A song uses the personal key in Bekijken, including a standalone take with a known song. A temporary override on a recording lasts only for this playback context. Changing it never changes the chart or other listeners' settings.
- **Set runs** use the Meespelen clock. For Luisteren the list is a snapshot
  of band references and published takes. Recheck each selected recording
  and chapter on entry. A withdrawn source opens the picker. Podium also
  accepts a musician's local source choice, such as a backing track. Moving
  between entries never opens an external player. A pinned version supplies
  the sheet, the slot supplies the performance tempo and key, and the song
  supplies the member's mix. Each occurrence starts at normal speed.
- **Luisteren** carries the setlist transpose on each queue item, including repeated songs. Meespelen on stage uses the set and stage transpose. A performance key replaces the normal practice offset. The personal chart view and capo never add another shift. The correction still applies in the gig key. This assumes the recorded performance matches the base chart key.
- **Toon en mix** (`web/src/app/toonmix.ts`) renders one sheet for both players. It binds to the active source’s key, correction preview, available parts and mixer, tempo choices and click. The tuning endpoint returns the revision author’s display name and save time in milliseconds to authorised listeners. A superseded or unsaved correction keeps its original revision for conflict detection.
- **Origineel** bypasses both shifts immediately. Reset returns to the sheet or performance key with the applicable recording correction. The speed control still works.
- Local media keeps pitch at the selected playback speed. An [embedded YouTube player](https://developers.google.com/youtube/iframe_api_reference#Playback_rate) controls its own sound. Ask only for speeds offered by that video, show the confirmed speed and retain the user's local practice speed independently. [Spotify's embed controller](https://developer.spotify.com/personal/documentation/embeds/references/iframe-api) exposes no rate control. Explain this in the player. Keep the manual clock for external links and the usual blocked or disabled embed fallback. No iframe audio passes through Akkoord.

### Why process in the browser

| Approach | Benefit | Cost or limitation |
| --- | --- | --- |
| FFmpeg render | [rubberband](https://ffmpeg.org/ffmpeg-filters.html#rubberband) can shift while preserving tempo when compiled with librubberband. Alternatively use asetrate by the pitch ratio, resample, then atempo by its reciprocal. | FFmpeg is optional. Every new key and cents preview requires work, delayed playback and another private derivative or stream. All stems would need matched rendering. |
| Partijen worker | Provides compute for costly separation and could render fixed variants. | Requires an installed worker, queueing and transferring private material. Does not cover local files or offline key changes. |
| [AudioWorklet](https://developer.mozilla.org/en-US/docs/Web/API/AudioWorklet) on the listening bus | Immediate adjustment with the same code on servers with or without FFmpeg. One stereo effect after the stem mixer covers solo, mute and the whole mix. | Uses the listener's CPU. Requires a secure context and Web Audio. Background playback can be suspended on phones. |

Use the browser path. The app self-hosts and precaches the hashed worklet with its shell. A local file can be shifted offline. This adds no recording cache or persisted copy of protected band tuning. Loading band media and fetching or saving its correction still require access to the server. Audio may begin at original pitch until the module and correction are available. If unavailable, keep playback and explain the limitation. At zero offset the worklet is disconnected. An element already routed through Web Audio remains routed for its lifetime, even after bypass.

#### Processing budget

The ratio is `2 ** ((100 × steps + correction) / 1200)`. One output frame per input frame keeps transport speed, loops and chapter boundaries on the source clock. Two overlapping grains read the recent stereo signal at that ratio. A waveform similarity search on the stronger channel selects a common splice for both channels. A raised cosine crossfade smooths the join. Seeking clears the delay line. The stereo ring is 64 KiB. A 512-frame hop at 48 kHz gives about 94 searches per second, each comparing roughly 350 candidates of 64 samples. Nominal algorithmic delay is 2,304 frames (48 ms at 48 kHz), plus splice variation and device latency. These are design estimates, not phone benchmarks. Large shifts of dense chords and percussion can smear attacks or introduce modulation. Use the original for precise editing and comparison.

#### Access and verification

The protected recording endpoint `GET/PUT /api/recordings/{id}/tuning` checks current membership and recording visibility. PUT requires edit rights, the exact audio revision and previous tuning revision. Each save appends a snapshot independent of the chapter document. Replaced audio starts at zero. A stale base returns 409 and the current value for explicit review. Private rounds keep their existing audience.

The pure signal checks use both directions, cents, octaves, stereo and seek reset. The browser journeys `pitch` and `pitchnofx` measure the speaker path with a synthesized 440 Hz recording, including personal and shared changes, bypass and a transposed set. The latter explicitly disables FFmpeg and ffprobe. Use a standard server with both present for the former to cover both configurations. The embed test uses provider stubs.
