# Loose recordings and song tracks (Sporen): contract (16 Dec 2026)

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

## Timing and tuning

Open [Timing](PERFORMANCE.md) on the linked chapter or active source. A source
choice resolves to a specific recording and chapter before following its clock.
Generated Partijen use the same mapping. Personal practice pitch and shared
fine tuning are [separate choices](PITCH.md) and leave these seconds unchanged.
