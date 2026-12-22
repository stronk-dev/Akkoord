# Akkoord — practice, collecties and grips as one model (design, Dec 2026)

Status (Dec 2026): **phase 2 built** — vormen, bronnen, the trainer with three
drills on any bron, personal collecties, *Bewaar als collectie*, the entry
points (§3–§7). The band leader's decisions are
in §8. *Gebruik in liedje* is not decided: §9 is the ideation for it. §1–§2 describe
the app as it was before this work.

The request: rethink the Wisseltrainer in Oefenen and the collecties in Grepen
together. A collectie is something you want to train, more than two chords.
The primitives and how the UX exposes them should feel joined up and useful.
Collecties of grips are a foundation, so songs should feed collecties and
collecties should feed songs.

## 1. What exists today

| Primitive | Data | Code | UX | Whose |
|---|---|---|---|---|
| **Grip** `{n,b,f,g,i}` (name, base fret, frets, fingers, instrument) | inside JSON bodies only; no identity of its own | `music/grips.ts` (generator), `song/resolve.ts`, `app/picker.ts` | Grepen → Bibliotheek, the chord inspector | – |
| **Song grepenset** (chord → grip, optionally per section, one pick per instrument) | `voicing_sheets` with `song_id` (0004) | `song/resolve.ts`, `app/songs.ts` (strip, matrix) | song strip, Tekst/Grepen/Blad matrix | band |
| **Collectie** (named, ordered grip list, ≤200) | `voicing_sheets` with `song_id IS NULL`; device copy in `localStorage['akkoordkaart.v1']`, "alleen hier" = device-only | `app/grepen.ts` (sync protocol from the original app) | Grepen → Collecties; share link/code/PNG | band (or one device) |
| **Song** text and **status** (Suggestie → Uitzoeken → Oefenen → Klaar) | `songs`, `revisions` | `song/parse.ts` | Liedjes | band |
| **Setlist** (songs + breaks, gig transpose/capo/note) | `setlists.body_json` | `app/setlists.ts`, `app/sethints.ts` | Setlijsten | band |
| **Agenda event** (optreden/repetitie + setlist) | `events` | `store/practice.go NextGig` | Agenda; "Volgende optreden" line in Oefenen | band |
| **Werklijst item** (song or section + note) | `work_items` (0014) | `music/practice.ts`, `app/practice.ts` | Oefenen → Werklijst, song bar, section menu | member |
| **Drill score** (song, section, change `"Am>F"`, bpm, count, seconds) | `practice_log kind='drill'` (0009) | `music/changes.ts` (ranking, cost, tempo step) | Oefenen → Wisseltrainer | member |
| **Played log** | `played` (0008) | `app/playlog.ts` | Gespeeld, Statistiek | band |
| **Repertoire chord stats** | derived | `app/stats.ts` | Statistiek → Akkoorden (chips) | band |

How they connect today: a song resolves each chord to a grip (section pick →
song pick → text grip table → library default). The Wisseltrainer walks one
song's chord sequence (or the songs on the werklijst) and ranks every distinct
directed change by a fretting-hand cost. A collectie connects to nothing: the
only bridge is the grip inspector's *Aan liedje* (one grip, song-wide).

## 2. Friction (walked through at 1400×900 and 390×844)

Screenshots: `/private/tmp/claude-501/s/271738675158/scratchpad/shots/`
(`desk-*.png`, `phone-*.png`, numbered as below).

1. **Collecties and Oefenen do not touch.** A collectie cannot be drilled; the
   trainer only takes one song or "Alles van mijn werklijst" (02, 03, 07).
2. **The trainer is a flat list of pairs.** Havenlicht (7 chords) gives 14+
   rows. `F > D` and `D > F` are separate rows although the drill itself says
   "Wissel heen en weer". There is no way to drill a progression as played
   (G Em C D, or the Brug Bm Em F D) — the "not just 2 chords" complaint (02).
3. **Progress is keyed to the song and the chord *name*** (`practice_log.change
   = "Em>F"` + `song_id`). The same two shapes in Nachtbus start from zero;
   choosing a different F grip in the song keeps the old score for a shape you
   no longer play; transposing loses the history.
4. **No song → set.** The chord strip has no "oefen deze grepen" and no "bewaar
   als collectie"; a section's context menu only offers the werklijst (08, 09).
5. **No setlist/gig → practice.** The next gig is a label in Oefenen. The
   setlist has no practice entry, and gig transpose/capo are ignored by the
   trainer (10).
6. **No collectie → songs.** Nothing answers "which songs can I play with these
   grips" or "what do I still miss for song X". *Aan liedje* applies one grip
   song-wide; "make song from set" was still open in the roadmap (06; built since, §9 C).
7. **Collectie ownership is muddled.** A collectie is band-wide (anyone edits)
   or *alleen hier* (one device, not the account). There is no personal
   collectie that follows the member. The sample "ii–V–I in C" appears on every
   fresh device as local clutter (07, earlier run).
8. **The werklijst holds only songs/sections.** A hard change becomes free text
   ("wissel Em → F") with no link back to the drill. *Op werklijst* shows on a
   change even when its section is already listed with another note (02).
9. **Mastery is invisible outside the trainer row.** No per-song readiness in
   Liedjes or the setlist, no mark on grips in Grepen, nothing on the gig line.
10. **Song status "Oefenen" and the Oefenen view are unrelated.** The trainer's
    song picker lists every song, unfiltered, in no useful order (02).
11. **Drill tempo ignores the song.** `pref` starts as `{bpm: 60, …}`, so in
    `last || pref.bpm || tempo` the song's `Tempo:` is never reached. *Fixed.*
12. **Phone drill:** the instruction text in the tap area overflows sideways
    and is clipped; the drill box pushes the list away and Start is not
    reachable without scrolling back (phone-04). *Fixed.*
13. **Bug, Grepen collectie cards:** `.cd svg{width:100%}` (`web/app.html:452`)
    also hits the icon SVGs in the ‹ › buttons, which render ~100px tall on
    desktop and phone (07). *Fixed* (`.cdb svg`).
14. **Bug, every view after Overleg is pushed off-screen:** `#vTalk{display:grid}`
    (`web/src/app/convcss.ts:43`) outranks `.view{display:none}`, so the hidden
    Overleg view still takes 850px above Agenda/Repetitie/Grepen/Band/Ik.
    Grepen looked empty (05, 07 first run); measured `#vGrepen` top = 900px.
    Fixed on merged-base3.

## 3. The model (built)

Three ideas carry everything:

```
Vorm (shape)    a grip's identity: instrument + frets. "guitar:1.3.3.2.1.1".
                The chord name is a label, not the identity (Am7 = C6 shape).
                Fingers are left out, so a refingered grip keeps its history.
Wissel          an UNORDERED pair of vormen {A,B}. Direction is display only.
Reeks           an ordered loop of chords as played (G Em C D).

Bron (source)   anything that yields vormen, wissels and reeksen, with counts:
  Collectie     stored: named, ordered grips. Its order is its one reeks; its
                wissels are that loop's neighbours (last back to first).
  Liedje        derived: its chords as resolved for MY instrument, per section,
                in play order (Order: repeats). Each section (once) is a reeks;
                every change in play order is a wissel occurrence.
  Sectie        derived: one section; its changes plus the loop back.
  Setlijst      derived: union of its songs, with the gig's transpose and capo.
  Optreden      derived: the setlist of the next gig, the same way.
  Werklijst     derived: union of the open items (songs or sections).
```

Code: `web/src/music/vorm.ts` (keys), `web/src/music/bron.ts` (`songBron`,
`collectieBron`, `mergeBronnen`, `gigSong`, `mixWalk`, `rememberedTempo`,
`oldShapes`), pure with Node tests (`bron.test.ts`). Derived
bronnen are computed in the browser from the parsed song and never written
back. A chord whose grip is unknown counts by name.

**One trainer, any bron** (Oefenen → *Trainer*, `app/practice.ts`). Three
drills over the same chords, one engine: the current grip big, the next one
beside it, a click (optional) and `N` beats per chord (1, 2, 4 or 8):

- **Wissels** — one row per unordered pair, merged across songs (Em ⇄ F in
  two songs is one row, "6× · Een Couplet, Twee Refrein"), hardest first by
  the existing fretting-hand cost (the harder direction counts).
- **Reeks** — the loop as played: a song's sections, a setlist's songs'
  sections (named "Song · Sectie"), or a collectie in its order.
- **Door elkaar** — a random walk over the bron's wissels: every change is one
  of them; harder and more frequent ones come more often.

**No scores, no levels.** A drill stores what was drilled, from which bron,
its vorm keys and its tempo. The trainer remembers **the tempo per vorm
key**: the next drill of the same wissel (or reeks, or door-elkaar set) starts
at the tempo you last used, in any song. Without one it starts at the song's
`Tempo:` (it used to start at a stored 60), else at the last tempo set by hand.
After a drill: *Nog een keer* at −4, the same or +4 BPM; for a wissel from a
song also *Op werklijst*. Old drill rows (song + "Am>F") get their vorm keys in
the browser by resolving the song as it is now (`oldShapes`).

**Directions both ways.**

- *Song → set*: every song, section, setlist and the next gig *is* a bron.
  *Bewaar als collectie* makes a personal snapshot ("Grepen uit Havenlicht",
  the grips in order of first use, provenance kept in `source_json`).
- *Set → song sheet*: the collection shows only its grips. *Waar zit deze
  reeks?* looks for a particular sequence on request (`9).

## 4. Who sees what

- **Collecties** are personal by default (`owner_id` = the member): only the
  owner lists, reads, edits, deletes, drills or share-links them; another
  member gets 404, so their existence does not leak (`Store.SheetFor`).
  *Deel met de band* clears `owner_id` (one way). Collecties from before
  stay the band's. Device-only collecties (signed out, or from before joining)
  offer *Bewaren in mijn account* or *Deel met de band*. A conflict copy
  ("(mijn versie)") keeps the original's owner. Active links (Band →
  Bandinstellingen) show another member's personal collectie links to nobody
  but the owner. Merging two accounts moves personal collecties along.
- **Drills and the werklijst** are the member's own, as before. Nothing is
  shown to the band.

## 5. UX entry points (built)

- **Song bar**: *Oefen deze grepen* (repeat icon) → `/oefenen?bron=song:N`.
- **Section context menu**: *Oefen de reeks van deze sectie* →
  `/oefenen?bron=song:N&sectie=Refrein&oefening=reeks`.
- **Setlist**: *Oefenen* → `/oefenen?bron=setlist:N`, with each song's gig
  transpose and capo ("Eén liedje getransponeerd of met capo, zoals op het
  optreden.").
- **Grepen → Collecties**: *Oefenen* → `/oefenen?bron=coll:<id>`.
  *Waar zit deze reeks?* and *Nieuw liedje*
  (§9 B and C); a line says whether it is yours or the band's.
- **Trainer on a collectie**: *Waar zit deze reeks?* (same panel as Grepen).
- **Section context menu**: *Grepen uit collectie…* (§9 B for one section).
- **Editor**: *+ Sectie* → *Uit collectie…* (§9 C).
- **Oefenen → Trainer**: one bron picker (Volgende optreden, Alles van mijn
  werklijst, Collecties, Setlijsten, Liedjes in Oefenen, Alle liedjes),
  *Bewaar als collectie* for derived bronnen, the three drills. Werklijst
  rows open the trainer on their song or section. Old links
  `?wissel=N|lijst` still work.
- Phone: the drill controls wrap, Start/Stop are large and sticky, nothing
  overflows sideways (e2e checks it).

## 6. Data (migration 0022, renumber at merge)

`internal/db/migrations/0022_practice_sets.sql`:

- `voicing_sheets.owner_id` (NULL = the band's) and `source_json` (`{kind:
  song|setlist|gig, id}`; never sent through share links).
- `practice_log` rebuilt: `song_id` nullable (`ON DELETE SET NULL`),
  `sheet_id`, `kind` (`drill` | `reeks` | `mix`), `shapes` (vorm keys: a pair
  sorted and joined by `|`, a loop joined by `>`; the server accepts only
  `[a-z0-9:.x|>-]`), `count` kept for old rows only. Rating rows (already
  unused) are not copied. A drill of a deleted song stays when it has shapes.
- API: `POST /api/sheets {…, personal, source}`, `PUT /api/sheets/{id} {…,
  personal: false}` shares; lists carry `personal`. `POST
  /api/practice/drills {song?, sheet?, section, kind, change, shapes, bpm,
  seconds}`; `GET /api/practice` drills carry `sheet`, `kind`, `shapes`.
- Offline: bronnen and tempo memory are computed from cached songs
  and the practice GET; drills queue offline as before.

## 7. Hard rules, checked

- **No lyrics leak.** Bronnen, collecties and drills carry chord
  names, shapes, section and song titles only. A snapshot stores grips; its
  share link sends name + grips as before.
- **Plain text stays the source of truth.** Derived sets are computed at
  read time and never written back; nothing in practice creates a revision.
- **No external services; share codes unchanged** (`ak2-`, `ak2z-`, `AK1:`).

## 8. Decisions (band leader, Dec 2026)

1. Collecties are personal by default, with *Deel met de band*. Built.
2. Song, setlist and gig sets are live derived sets, plus *Bewaar als collectie*. Built.
3. A collectie's order is one reeks, plus wissels and *Door elkaar*. Built.
4. **No mastery**: no levels, scores, readiness or spaced repetition, nothing
   shown to the band, as they add no value. Only the remembered tempo
   per wissel, keyed by vorm. Built; the tap counter and the "beste/record"
   lines are gone.
5. Setlist and gig practice use the gig's transpose and capo. Built.
6. *Gebruik in liedje*: **B + C**, not A, not D. Built (§9, "Built").
7. Collections, changes and a short practice session are covered in §10. Suggestions remain open.

## 9. Ideation: a collectie meets a song (B and C built)

A collectie is an **unanchored** list of vormen: no time, no lyrics, no
sections. A song's chords are **anchored**: each chord sits on a lyric
character (ANCHORING.md), inside a section, in an `Order:`. The song's
grepenset (section pick → song pick → text grip table → library) is the only
place where a vorm meets an anchored chord, and it is keyed by chord *name*
(+ section, + instrument). So whatever we build, a collectie can reach a song
in exactly two ways: by writing **picks** into the grepenset (anchors and text
untouched), or by writing **text** (a new section or song, a revision). The
options below differ in how they find the match.

### A. Voicing palette, matched by chord name
*"Speel dit liedje met deze grepen."* Each collectie grip carries a name (F,
Bm7…). For every chord in the song whose name (normalised: enharmonics,
`maj7` = `Δ`) is in the collectie, the collectie's vorm becomes the song-wide
pick for my instrument.
- **UX**: collectie → *Gebruik in liedje…* → choose a song → the Grepen matrix
  in preview mode: changed cells outlined, before/after diagram on hover,
  "3 akkoorden krijgen een andere greep, 2 secties houden hun eigen greep".
  Toggles: *ook sectiegrepen vervangen*, *alleen akkoorden zonder keuze*.
  *Toepassen* → one save; a toast with *Ongedaan maken*.
- **Data**: the song's `voicing_sheets` row (song-wide entries, `i` = my
  instrument), one rev-checked `PUT`; on 409 re-apply on the fresh sheet and
  show the preview again. Undo = save the previous body (rev-checked).
- **Transpose/capo**: names are matched against the text as written; a song
  in A and a collectie in G match nothing. Offer *transponeer de collectie
  mee* (movable shapes only, via `transposeSheet`). Capo songs: grips are
  shapes, so the match is against the shape names, as the strip shows them.
- **Risks**: it overwrites what a bandmate on the same instrument chose (the
  grepenset is the band's); slash chords and name variants miss. No song
  history covers sheet changes today, so undo is per session.

### B. Progression mapped onto a section
*"Deze reeks zit in het Refrein."* Treat the collectie's order as a
progression and look for it in each section's chord sequence: exactly,
**transposed** (compare intervals between roots + qualities, as Hooktheory's
roman numerals do), or **partly** (longest run in order, "3 van 4"). Same
matching powers a read-only view too: "deze progressie zit in 4 liedjes".
- **UX**: collectie → *Waar zit deze reeks?* → list of song sections with the
  match (exact / +2 / 3 van 4), highlighted on the sheet. On a match:
  *Gebruik deze grepen in Refrein* → the preview of A, limited to that section
  and the matched chords, written as **section picks** (`s` = the section);
  transposed matches shift movable shapes along, open shapes fall back to the
  library and are flagged.
- **Data**: pure matcher over `chordSequence` (`music/bron.ts`), chord roots
  from `song/chord.ts`; writes the same sheet as A, section-scoped.
- **Alignment / Uitlijnen**: untouched — only symbols and their order are used,
  never times or anchors. **Order:** repeats don't matter (sections once).
- **Risks**: I–V–vi–IV matches half the repertoire (fine as information, noisy
  as an action); a section that uses the progression twice with one chord
  changed is a partial match that must not write the odd chord.

### C. Seed a song or section from the progression (chords only)
*"Maak hier een liedje van."* The instrumental case and the roadmap's open
"make song from set": the collectie becomes text.
- **UX**: collectie → *Nieuw liedje van deze reeks* (title, bars per chord,
  how often) → `[Intro]` with a chord-only line (`| G . . . | Em . . . |` or
  spaced), the collectie's grips as that section's picks. Or, in an open
  song's editor: *Sectie invoegen uit collectie* at the cursor.
- **Data**: a new song is its first revision; inserting into an existing song
  goes through the editor buffer, so autosave, the base revision and the 409
  choice apply as for any edit. Picks are written like A/B (section-scoped).
- **Alignment**: chord-only lines have no lyric to anchor to; when words are
  typed under them later, the normal pairing and Uitlijnen take over. Scat:
  nothing to hide (no words); the share rules are unchanged.
- **Risks**: small. Bars per chord is a guess the band edits afterwards.

### D. A collectie as my own layer on a song
*"Mijn grepen voor dit liedje."* A personal (or per-instrument) collectie
attached to a song, resolved **before** the band's picks for me only: my
section pick → my song pick → band section → band song → text → library.
This makes DESIGN §3's "different members can use different sheets for the
same song" true per member, not only per instrument.
- **UX**: in the song's Grepen tab a switch *Band · Mijn laag*; picks made in
  *Mijn laag* go to the layer; the strip marks "jouw greep". The trainer,
  stage and print use my layer; shared views and scat links the band's.
- **Data**: `song_layers(member_id, song_id, sheet_id)` or a personal sheet
  with both `song_id` and `owner_id`; `resolve()` gains a layer; transposing
  the song text must carry the layers along like the band sheet.
- **Risks**: the most work and the most confusion in the room ("which F do we
  play?"), and two places to look for a pick.

### Recommendation
**B, with A as its "everywhere the name matches" case, plus C.** B answers the
band leader's actual question (a progression meets a section, transposed or
partly) and reads before it writes; A falls out of the same preview when the
order is ignored; C is small, safe and closes a roadmap item. Leave D until two
players of the same instrument really want different voicings. All of them
write picks or new text only through the existing rev-checked paths, so
revisions, 409s, anchors, transpose/capo and the share/scat rules keep
working as they do.

### Built: B and C

`web/src/music/match.ts` (pure, `match.test.ts`), `web/src/app/reeks.ts`.

- **Matching.** A section's chords in order, repeats collapsed. Chords
  compare by root pitch class, normalised quality (`min` = `m`, `M7` =
  `maj7`, `°` = `dim`) and bass, so `A#` = `Bb`. The collectie is a loop, so a
  section may start at any of its steps ("begint bij Em"). Kinds: **precies**;
  **verschoven** (the same order moved by an interval, any of the 12); **k
  van n** (at least `n − max(1, ⌊n/4⌋)`, never under 2: 3 of 4, 6 of 8),
  only in the collectie's own key, because with twelve keys and every start
  three of four line up by chance too often. Per section the best one: most
  hits, then own key, then own start, then the earliest place.
- **Writes.** Only chords that matched become section picks (`s` = the
  section, my instrument). A chord that differs is never written (unless it
  matched at another step of the same match). Transposed: barre/closed shapes
  move by the interval (`moveGrip`, shared with `transposeSheet`); open shapes
  can't and are left alone, flagged "open greep". The song text and its
  revision are never touched.
- **Rev check.** The write goes against the grepenset copy the preview was
  made from. On a 409 it goes onto the newer copy only if the entries it
  writes are as they were (`untouched`); otherwise nothing is written and the
  card says someone changed those grips (choose again to replace them on
  purpose). Before writing, the song text is fetched again: if the section no
  longer matches the same way, the card shows the new state instead.
- **Undo** on the card: each pick goes back to what it was, but only where it
  is still what the match wrote; a pick someone changed since stays
  ("Teruggezet, behalve C").
- **Seeding.** *Nieuw liedje*: title, section (default Couplet), bars per
  chord (1, 2, 4), beats per bar (2, 3, 4, 6), a live preview;
  `| G . . . | % | D . . . | % |`, four bars a line. Creates the song (its
  first revision) and its grepenset with the grips as that section's picks.
  *Uit collectie…* in the editor inserts the same block through the text
  buffer (one undoable edit, autosave, the base revision and the conflict
  banner as for typing), before the header the caret is on or after the
  caret's section, so no existing line changes section; the name is made
  free (`Couplet 2`). Its picks go through the open song's grepenset save.
- E2E: `test/e2e/reeks.mjs` (exact, transposed, 3 van 4, preview, undo,
  409 conflict, 409 merge, text changed, section menu, seed, editor insert,
  stale text base).

## 10. From a gig or assignment to a short practice session

The member decides what to practise. A band assignment lives on Leerlijst. A song's lineup lives on Bezetting. Werklijst only contains items deliberately added by this member, in their own order. A checkbox here never changes a song, role, assignment, or the band's played history.

- Pick a song or section in Oefenen, from the sheet, or from the Bezetting editor. A part can be left blank. A single part of your own is preselected. The member can choose any other part or practise without a part. Filter both the worklist and the learning list by instrument or part. The learning tick always applies to the whole song.
- A collection is a synced sheet id, accessible to the band or owned by this account. Its live name follows renames. Deletion or loss of access leaves the private note and completion accessible, without a link or old collection name. Device-only collections can still be played in Trainer. They need to be synced before they can be referenced by a work item.
- A single change stores its symbols and, when available, the unordered shape pair alongside the song and section or collection. It opens that pair directly. If an edit removed the pair, show the available practice material and explain the mismatch. Never silently substitute another pair.
- The identity of an open item includes its source, section, optional part key and optional change. Repeated adds return the open item. Existing notes and unscoped items survive. A private part label and instrument snapshot still explains the original goal after reassignment. Finished items retain their order and date in history.
- A session walks the visible open list first, then the next gig in set order with its capo and transposition. It keeps intentional repeats within a set. You can choose just one source. Use the existing trainer and its drill logging. Skip and pause leave every checkbox alone. A tab-local cursor stores only identifiers scoped to this membership. Resuming resolves the current material again. A missing source can be skipped.

### Practising a part at home

A song title on the worklist, including **Leren voor …**, opens Meespelen
ready to play. The player fetches the authorised reference and the current
timing again. It loops the named section, or the first performed section
for a whole song. A missing section needs a new choice. Without a reference,
the player offers its source picker, including the metronome. Opening the
worklist never starts a provider or a private recording automatically.

The work item's instrument takes priority over current assignments and
profile settings. Where stems exist, the matching part is muted. Guitars,
keyboards and other remaining instruments share a single stem. A message
explains when the listener gets that combined mute or the whole take.
The click follows the set tempo and the playback clock. Playback starts
at 80% unless the member has already chosen a speed. The worklist never
overwrites the normal mix or speed. Singers with lyrics get Meezingen in
their personal key. The set's transpose and capo belong to performance.
The separate change trainer stays available for chord drills.

### Reconnecting after practice

Migration 0069 preserves existing task IDs, notes and completion times. The offline library includes the signed-in member's last practice snapshot under the same access checks as the song library. Worklist actions are stored in a queue per band and member. The client posts each intent to `/api/practice/work/sync` in order. The server verifies the owner header and current permissions. A successful write and its per-member receipt commit together. Retrying after a lost response returns the current item. Later actions against temporary local IDs are remapped after the add succeeds.

Editing a note compares its previous text. Completion checks only completion state. Reordering checks the previous list of open IDs and accepts a permutation of that list. A conflict preserves the pending change and offers retry or discarding that one local edit; discarding an add also drops the later edits on its temporary item. A song or sheet that left the band while an add waited (deleted, or added from another band's page) answers 404 without `band: false`: that add can never succeed, so the client drops it with the edits on its temporary item, replays the rest in order and says once that the song (or the shapes) is no longer in the band. Signing out or losing membership clears the corresponding device queue. Drill logging continues to use its own append-only route.

## 11. Still open

- A (grips by chord name everywhere) and D (a personal layer), by decision.
- Suggestions for songs to learn next.
