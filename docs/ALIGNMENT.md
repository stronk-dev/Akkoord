# Timing and revision history

A musician who plays a verse twice or takes an extra solo can save the timing for that particular performance. Other takes keep their own clocks. The written arrangement and its revision history remain independent. [DESIGN sections 4 and 9](DESIGN.md) describe songs and recordings.

## Read and save

`GET /api/songs/{id}/alignments` takes a song root or concrete version row. On a root, `?version=<row>` pins a version. Omitting it selects the current Bandversie. A version must belong to this song in the current workspace. A tagged source follows that version. An untagged source follows the Bandversie.

The result contains `writable` and `items`. Every available source gets an item, even before its first edit. The effective write flag is on the item. The first read of an unaligned source has `rev=0` and `blocks=[]`. `song_rev` and `signature` are the **current** sheet and audio base tokens. `original` identifies an uploaded Origineel. `private` identifies a private recording. `author` names the last person to save in this scope.

`PUT` on the same path accepts `source`, `rev`, `song_rev`, `signature` and `blocks`. The server takes SQLite's writer lock and rechecks membership, source visibility, edit permission and all three tokens in one transaction. A successful response is the newly saved item. Every explicit save appends a full snapshot with its predecessor, including an explicit reset to `[]`. The public revision number counts saves only in this source, version and audience.

- A stale base returns 409 and `{error:"stale",current:…}`. Keep the local edit for comparison. Review it against the returned source before submitting with the current tokens.
- An inaccessible source or song returns 404. Drop inaccessible material from memory and offline pins. A missing connection is distinct from a denial.
- Invalid numeric data returns 400. A visible, read-only source rejects a write with 403.
- `GET /api/songs/{id}/alignments/history?source=<encoded key>` reads up to 25 snapshots newest first in `items`. `before=<rev>` is an exclusive cursor. The same permission checks apply. History carries the **saved** tokens. Restoring a snapshot requires another explicit save against the current head.

## Which clock?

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

## Revalidation and access

The binding includes the concrete recording, stable chapter, audio generation, bounds, effective cuts and visibility generation. Unrelated marker edits leave the clock alone. Withdrawal and re-sharing rotate the visibility generation, even within the same second. An unavailable source has no entry. If a sheet revision or clock changed, a saved nonempty snapshot remains available for review with `stale=true`. Playback must fall back to estimates until reviewed. The overlay stores numeric positions and an observed sheet revision token. Coalescing an intermediate text edit cannot delete the timing history.

On first version creation the old history moves to the original row. Forks start empty. Merge and undo move the history with the corresponding sheet. Changing the Bandversie cannot transplant a confirmed edit. Legacy header stamps and imported lyric cues remain in their original text revisions. Treat them as reviewable starting points for the original or the first eligible link. Never apply them to every provider or rehearsal take by default.

Only active lids and invallers can access these endpoints. A private round requires current uploader or helper access. An explicit private save belongs only to that member. Sharing the audio never promotes a private draft. A published take is independent of its parent. Its uploader and the helpers of its source may edit, matching recording permissions. A full member who can see another shared recording may edit its timing. No timing data goes to public links, notifications, presence or anonymous visitors.

Use membership-scoped pins for offline playback. Pair a saved mapping with its own cached sheet revision and playable source. Recheck access after reconnect. Clear revoked material on withdrawal and isolate pins on sign-out or band switch. Keep edits pending locally until the member explicitly confirms a save.

## Local proposal scheduling

Migration 0074 records at most one pending refresh per recording in the transaction that changes a chapter, track, sheet or Partijen generation. The encoder wakes after the write. On restart it resumes outstanding work and existing eligible sources. A read of the song, an anonymous visitor and a provider URL never enqueue analysis.

The existing serial encoder consumes the pending IDs and reconciles two kinds of jobs. `align` uses the mix. `align-vocal` enters the queue only when a vocal bundle of this recording exists. It waits for the mix to complete or exhaust its retries. Each kind has one reusable row per recording and chapter, including the empty chapter key for a whole uploaded track. A changed clock or sheet replaces the job and fences any old lease. A renamed chapter preserves the current attempt and failure budget. Unlinking removes the corresponding jobs. These are local derivations. There is no new Partijen request or external service.

- The mix uses local peak pairs when available. The fallback decoder reads the installed original through the recording storage policy. A vocal refinement reads only the vocals range of the corresponding bundle. A published take uses its own audio.
- On a configured Partijen worker the encoder yields a new decode while CPU capacity is unavailable. The decoder uses one low-priority thread and a bounded private pipe. The existing recording duration limit applies. A two-minute timeout bounds each attempt. The encoder holds at most one decoded amplitude envelope between jobs, dropping it at idle. No audio or lyric data enters the queue.
- The envelope represents 50 ms bins of playable audio. Each bin stores a normalized peak from 0 to 1. A selected chapter's bounds and effective skip intersections are applied before proposal generation. A fresh clock and sheet check precedes installation.
- Job lists attached to recordings omit these internal stages. After successful processing the existing recording audience receives a completion signal for that recording. The signal has no lyric, source-parent identifier, chapter or timing data. Re-read the current source to display any proposal. The musician decides whether to save it.
