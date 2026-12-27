# Akkoord — design

To open a screen, append its path to your Akkoord server address. For example, `/beheer` opens the admin dashboard.

## 1. What it is
A private web app for one band (possibly a few) to work on songs together:
- pick and refine **grips** (chord voicings) for each chord,
- bundle them into **voicing sheets** (how *we* play Abmaj7 in this song),
- write **songs** as text (lyrics + chords + sections),
- arrange **setlists**, and play from a **stage view** that fits one screen/page,
- share anything by link, without accounts for the viewer.

Name: *akkoord* = "chord" and "agreed" in Dutch. The tool is where the band agrees on how a song goes.

## 2. Origins
- `web/akkoordkaart.html` — current single-file app (originally by a bandmate, reworked): library-first grip browser (root → quality → grip), 31 chord qualities, generated drop-2 / drop-3 / shell / triad inversions + open/CAGED barre shapes, auto-fingering, editor (drag dots, thumb, mark root), embellishments (hammer-on/pull-off notes reachable with a free finger, named: sus2/sus4/add9/6…), sets, PNG export, share codes, shared library via artifact DB, left-handed view.
- Guitar-Sheet-Parser (`~/repos/chordTabsToPrintables`) — Python: parses chords-over-lyrics `.txt` with `[Section]` headers, renders fit-to-page PNGs.

## 3. Domain model (layers)
```
Grip           one way to play a chord: frets[N], fingers[N] (0 none, 1-4, 5 thumb), baseFret, name, instrument (absent = 6-string guitar)
VoicingSheet   palette: chord symbol → Grip   (a song's grepenset, or a loose "collectie": personal or the band's)
Song           metadata + source text (sections, lyrics, chords) + arrangement + voicing_sheet_id
  Part         a section defined once (Verse, Chorus…) — parsed from source text
  Arrangement  play order of parts: Intro, V1, C, V2, C, Bridge, C×2 (V1/V2 may share chords, differ in lyrics)
Setlist        ordered songs (+ breaks, notes)
Workspace      the band: members, all of the above
ShareLink      token → (object, rights: view | edit | public-scat)
```
Key idea: **songs store chord symbols; voicing sheets decide how they are played.** Swap the sheet and the same song goes from open campfire chords to drop-2 jazz. Different members can use different sheets for the same song.

Practice (docs/PRACTICE.md): a grip's identity for practice is its **vorm** (instrument + frets, `music/vorm.ts`). Songs, sections, setlists (with gig transpose/capo), the next gig, the werklijst and collecties are all **bronnen** of wissels (unordered vorm pairs) and reeksen (loops as played), derived live (`music/bron.ts`), never written back into a song. Collecties are personal by default (`voicing_sheets.owner_id`, migration 0022) and can be shared with the band. Drills store only kind, vorm keys and tempo. A collectie reaches a song only two ways (PRACTICE.md §9): as **section picks** where its order matches a section's chords (exactly, transposed or partly; never for a chord that differs; rev-checked against the grepenset the preview came from, `music/match.ts`), or as **new text** (chord-only lines: a new song as its first revision, or a section inserted through the editor buffer). Lyrics and anchors are never touched.

"Set → song" flow: *Make song from this set* creates a draft song whose first part uses the set's chords; or attach a set to an existing song as its voicing sheet.

### 3.1 Instruments
The instrument belongs to the **player**, not the song: a personal setting that follows the account (Ik → Instellingen → Grepen en akkoorden (`/ik/instellingen#muziek`), in the tab *Ik als muzikant*; `web/src/music/instrument.ts`): guitar, 7-string guitar, bass, 5-string bass, ukulele (re-entrant G C E A), baritone ukulele. Everyone reads the same song; the library, diagrams, fret editor and sheet show grips for their own instrument.
- **Grips record their instrument** in `i` inside the grip JSON (collections, song grepensets, share codes). Untagged = 6-string guitar, so everything made before stays valid and no migration was needed; the server checks the string count against the instrument. A song's grepenset holds one pick per chord *per instrument*; `resolve()` only sees the player's instrument, and the song's text grip table (`C#m x46654`) counts for guitar only. A collection may mix instruments: a grip from another instrument is drawn in its own tuning and labelled.
- **Guitar** keeps its generator byte-for-byte (goldens). 7-string puts the hand-made shapes on the top six strings and adds low-B triads/drop voicings/open-B basses. A song's `Tuning:` applies to guitar only.
- **Ukulele and other small chord instruments**: every string rings; a search per position over shapes that hold the chord (4-note chords may drop the fifth), the standard chart shapes first (`UKE` in `grips.ts`). On a re-entrant tuning the bass note is the lowest *pitch*, not the first string.
- **Bass**: no full chords. Families *Grondtoon* (the root on each string, lowest first; notes below low E after the usual ones), *Grondtoon + kwint*, *Grondtoon + octaaf*, *Grondtoon, kwint, octaaf*. On bass a slash chord (`E/G#`) shows its bass note. No embellishments.
- Share codes: `ak2` packs an optional 5th field per chord (instrument); old codes have none and decode exactly as before.

## 4. Song source format
Plain text, compatible with Guitar-Sheet-Parser input and with what people paste from chord sites:
```
Title: Example
Key: Am
Capo: 0
Tempo: 92

[Verse 1]
Am7          D7
la la la la la la
Gmaj7        Cmaj7
la la la la la

[Chorus]
...
```
- After saving an edited chart without a key, the editor can suggest one from the parsed chord symbols. Only an explicit acceptance on the unchanged document inserts `Key:`, through the ordinary undoable metadata edit and revision path. Setlist rows use the saved key.
- Lines before the first `[Section]` are metadata (`Key: value`). Known fields, with Dutch and English names (`FIELDS` in `web/src/song/parse.ts`): Title/Titel, Artist/Artiest, Key/Toonsoort, Capo, Tuning/Stemming, Tempo/BPM, Time/Maat, Duration/Duur (m:ss), Order/Volgorde, Notes/Notities (several lines are collected), Credits, Link (several lines; a bare URL also counts; YouTube, Spotify, Deezer or any page; an optional short label after ` · `, e.g. `Link: https://… · live`), Status (kept in step with the song's funnel status; derived statuses, §4d, leave the line as written), Cover/Hoes, Chord source. Source keys identify the recording for id-only lookups (DESIGN §7.0b, AGENTS rule 5): `ISRC:`, `MusicBrainz:` (recording id) and `Bronnen: geen` (never look this song up at a music service). Links, source keys and labels are band-only: never on paper, never in scat. `Opmaak:` / `Layout:` is the song's own sheet layout (P33, P49, `web/src/song/sheetlayout.ts`): `Opmaak: 1 pagina · tekst 110% · akkoorden 70% · 2 kolommen`, every part optional. Without it the sheet fits itself (largest text for the fewest pages); a page count fills up to that many pages on paper (not on a screen, where a page is a screenful), text scales the fitted size range (the chord names above the lyrics are text and follow it), *akkoorden* sizes the grip diagrams (50–200%, or `akkoorden uit` for none on this sheet), columns fix the count. The diagrams' real size counts in the fit (the strip under the title, or above each section), so smaller diagrams can bring a song onto fewer pages. A line written before P49 with `akkoorden NN%` (then: chord names relative to the text) now sizes the diagrams; the names follow the text. A member's own *Geen grepen* (Blad → Scherm) still wins. It is band-shared like the rest of the text, saved from the Liedje tab of the sheet's Blad panel (UX §4b4) as a revision labelled "Opmaak", used by setlist print per song, and dropped from scat. A member's text size and stage size (Blad → Papier and Blad → Scherm) stay a zoom on top; paper, margins, binder holes and double-sided printing are the member's own (Blad → Papier, `web/src/song/paper.ts`). Unknown fields are kept but produce an editor warning; nothing disappears without a word.
- Timed sections: a header may end in start times in a recording, `[Refrein @1:02]` (also `@62s`, `@1:02.5`; one per play when `Order:` repeats it: `[Refrein @1:02 @2:30]`). The section's name stays `Refrein` (for `Order:`, per-section grips and the sheet); the times are `section.at`/`section.reps`, shown as a screen-only badge and used by play-along (UX §4b).
- Performance notes (what a band pencils in: "allemaal stil", "phaser aan"): a line `> text` anywhere in a section, or ChordPro `{c: text}`. They are rendered as pencil notes on the sheet and never pair with a chord line. Like lyrics they are band-only: the scat view must drop them. A note addressed to a vocal or keys part (`> Zang: 2e stem`, `> Toetsen: orgel`) is a part cue, below; scat keeps it as band text, with singers numbered on an open view.
- Header comments: text after a header's closing bracket, `[Refrein] fuzz aan`, is a short comment on that section (`Section.remark`), drawn after the name in quieter type (also on paper and the stage). The section's name stays `Refrein` (for `Order:`, per-section grips, Aanvullen and every match by name); start times still go inside the bracket (`[Refrein @1:02] fuzz aan`). It is a header only when the bracket is not a chord and the rest is not a chord line, so ChordPro's `[Am] words` and a chord site's `[Intro] Am G` read as before (`headerLine` in `parse.ts`, `headerMatcher` in `internal/scat`). Band-only: the scat and the chord chart keep `[Refrein]` and drop the comment; ChordPro exports it as a `{comment: …}` right after the section start (read back as a `>` note).
- Kanttekeningen (margin notes beside a passage: "fuzz aan", "rustig opbouwen", "stop op 4"): a brace in the margin spans exactly the lines a note covers and the note stands beside it, like a pencil note on a score. Three forms, all plain text:
  - `>> text` directly under a section header: the whole section (`Section.kant`, its row in `kantRowOf`).
  - `>> text` directly under any other line: that line (written under the lyric of a chord/lyric pair and under the last string of a tab staff). Several `>>` lines in a row join with ` · `. Songs written before runs existed read unchanged.
  - `>> text {` before the first line of a run and `>> }` after its last: the lines in between (ChordPro: `{c: >> text {}` … `{c: >> }}`). A run stays inside its section: a missing `>> }` ends it at the next header. Runs may nest; an inner one closes first.
  The markers are their own lines, so chord moves, bar edits, transposition, Uitlijnen and reflow never touch them, and typing a line inside a run widens it. The parser maps every covered line to its note (`kantsOn`, `Kant {text, from, to, row, end, run}`), so a section split over two columns or pages still draws its brace in both parts (open at the break) and writes the note in the first. The sheet reserves a margin on the right of every column only when the song has one (`Frame.kant`, in characters; the fit narrows the text column by it): 15 characters on paper, the stage and screens of 640 px and wider, 10 on a pane of 400–640 px (a sheet next to the Opmaak panel, a small window), where the note is still written out; below 400 px a marker strip with the brace, a section note as a chip on its header row and a tinted pencil marker for the others, which a tap opens. Notes stack so they never overlap and the block grows when they need more room; overlapping braces take separate lanes. Adding and editing happen on the sheet (`web/src/song/kant.ts`, `web/src/app/kantbar.ts`, UX §4ai): *+ Kanttekening* in the margin beside the line or header under the mouse (a header takes its section; dragging it down takes more lines; on touch it shows after a tap on a line), or *Kanttekening* first in a section header's or line's menu, or Liedacties → Voorbereiden → *Kanttekening…* (asks for the section). A bar opens with the lines lit; a tap on another line takes the lines up to it, a drag on the first or last line moves that end, Enter saves. Tapping a note opens the same bar to change its text or its lines, or *Weghalen*. Each is one undoable text edit (`addKant`, `editKant`, `respanKant`, `removeKant`). It writes the band's text in a transposed, capo or notation view too (a note never touches chords or lyrics, and those views keep the rows); an old version, a gig sheet or a key try-out is read-only and says why. Band-only, like `>` notes: the scat and the chord chart drop them.
- Grip table and versieringen (UX §4am): before the first section, `C#m  x46654` (also `C#m = x 4 6 6 5 4`) is a guitar grip for that chord (`resolve()` step 3, after the song's grepenset). A *versiering* is an optional extra note played with a free finger as a hammer-on or pull-off while the chord is held: the chord is written once, and its diagram says "this is the chord, and you can play with it this way". It never changes the chord's name or grip. It is written after a `+` as string and fret, strings named low to high `E A D G B e` as in a tab: `Am  x02210  + B3` (a grip with a versiering), or without frets `Am  + B3 G0` (versieringen on whatever grip the band uses for Am; several notes are separated by spaces or commas). A chord carries at most two (`ORN_MAX`): the parser keeps the first two in `Song.orn` and ignores the rest (`web/src/song/versiering.ts`). Each is drawn as a hollow blue note marked `h` (hammer-on, a higher fret than the chord's note on that string) or `p` (pull-off, lower or open) on that chord's diagram in the app's strip, the editor's chord popover, the chord panel, the sheet, Podium and on paper, with one legend line "Blauw = versiering, het akkoord blijft: h hammer-on, p pull-off"; the letter keeps it readable in black and white. Under each diagram in the sheet's grip strip (sheet, Podium, paper) the letter is repeated with string and fret (`h B2`), at no less than 12 CSS px (9 pt on paper), so it reads at a glance on Podium at the default diagram size. It shows only while it still fits the grip shown (`embell()` offers it); one that no longer fits (another shape was picked) is listed in the chord panel to remove and still counts toward the two. In the chord panel the list is always open beside the diagram; a tick writes or removes the note in the text, as one undoable edit and a revision like any text edit; with two on, the others are disabled. Whoever may edit the band's text may tick; others see them read-only. Nothing in that list replaces the grip: another grip is the panel's Bibliotheek or *Zelf aanpassen*, another chord is a text edit. In Grepen (learning, not a song) a tick only previews on the diagram and *Openen als eigen greep* opens the shape as a grip of its own. Guitar only, like the grip table. The scat keeps grip lines and drops the `+` part.
- Inside sections each line is classified chord-line vs lyric-line (port `isTablatureData`, then improve with a real chord-token parser) and paired.
- Bar marks on a chord line (`| Am7 | Dmaj7 |`, also `||`, `|:`, `:|`, and `x2` after the last one) divide its chords into measures (`web/src/song/gridline.ts`). Inside a measure `%` repeats the measure before (a held chord: `| G | % |`) and a dot is a beat without a change (`| Am . . F |`: F on beat 4 of 4/4). A chord before the first mark of a line that ends in one is a pickup (`E7 | Am7 |`), not a bar. Section lengths count measures (`timeline.ts` `sectionBars`); `internal/scat` classifies these lines as chord lines too. Aanvullen writes bars only on chord-only rows and tab staves, never on sung lines ([AANVULLEN.md](AANVULLEN.md) §4).
- Shared rhythm directions belong between bar marks. `| HIT . . STOP |`
  calls a strike on beat one and a stop on beat four. A chord or a
  direction counts one beat, each dot another. `PUSH` anticipates its
  beat by a subdivision (an eighth against a quarter-note click by
  default). `N.C.` means no chord, `TACET` means lay out, `FERMATE`
  means hold for a cue, and `VAMP` means repeat the bars until the cue
  (an open repeat: "chorus until the singer stops"). The click continues through stops and holds.
  A marked grid stays visible even after another player's staff or in
  the lyrics view. Outside written bars only `N.C.` is unambiguous.
  A bare sung “stop” stays private. Scat and chord charts keep only
  recognised directions, in capitals. Client and server share
  `testdata/rhythm.json`.
- Anchors (`docs/ANCHORING.md`, `web/src/song/anchor.ts`): a chord belongs to the lyric character under its first column. Transposition, ChordPro import, moving chords and lyric edits keep chords on their characters by widening the lyric at a word boundary; the sheet draws each chord over its character and spreads the lyric where a displayed name is longer.
- Tab staves (`e|--3--0--|`, kept verbatim) transpose with the chords (`web/src/song/tabs.ts`, used by `transposeSource`, so editor, selection, stage, setlist and capo views share it). String pitches come from the line names (`e B G D A E`, `D|` for drop D, 4/5-string bass, 7-string), or from `Tuning:` when the names are just the standard ones. A note keeps its string when the new fret fits (0..22); otherwise it moves to another string with the same pitch, chosen per bar for a compact hand position and playable chord columns (no two notes on a string, small span), and if needed the whole bar is re-placed. A bar that cannot be played is shifted an octave, with a warning ("Tab buiten bereik: een octaaf verschoven in maat N"). When "9" becomes "10" every string of the staff is re-padded in that column, so verticals and bar lines stay aligned; with no relocation, +n then −n gives the original back. The sheet draws a staff (`web/src/song/staff.ts`, the one tab model, shared by every sheet view and print): string lines, frets centred on them, bars across the staff, slurs, bends, slides, mutes and vibrato in `ch` units, so columns keep their timing and a chord line directly above stays over its note. Besides named lines (`e|`, `e |`, `e||`, em or en dashes), a run of four or more nameless (`|---3---|`) or spaced (`e  --3--`) lines counts as a staff; a lone line never does. A long staff wraps at a bar shared by every string, repeating the names. A block that does not read cleanly shows as monospace text; the original lines are the staff's text alternative.
- Solos (K81): no syntax of their own, only what bands already write. A section is a solo when its name says so (`[Solo]`, `[Solo 2]`, `[Gitaarsolo]`, `[Guitar solo]`, `[Solo outro]`; ChordPro `{start_of_tab: Solo}` imports as `[Solo]`) or its whole header comment does (`[Brug] gitaarsolo`). Inside any section a line that only names a solo (`Solo`, `Solo:`, `(Gitaarsolo)`, `Guitar solo x2`, a pencil note `> solo` or `{c: Solo}`) starts one; it runs to the next label, sung line or a note that names another part (`> riff`). Its *solo notes* are the tab staves it covers: a member's own *Solonoten: Verbergen* (Opmaak → Dit scherm, next to *Tabs*, on this device) leaves them off their sheet, Podium and paper, and the header says *solonoten verborgen*. The header, the label, chord lines, bar lines and notes stay, so a singer and a rhythm player still see the solo coming, its chords and its length; a riff staff outside a solo stays (`web/src/song/solo.ts`). Display only: the text, scat and share are untouched.
- Title-based chord suggestions use an optional, separately licensed CC BY-SA 4.0 dataset compiled into the binary. The member-only search route reads it locally. This bundled catalogue needs no external requests. For optional recording discovery, see the separate path below. See [IMPORT.md](IMPORT.md) for matching, alignment and the build step.
- Recording discovery starts on an explicit signed-in action. `POST /api/song-lookup` resolves normalized provider IDs or searches by title and artist. Exact local MusicBrainz hits come first. The server bounds requests per account and host and returns suggestions without saving them. No chart body, private recording, session credentials or identifying band information goes to a provider. LRCLIB stays in the browser. `POST /api/catalogue/search` is answered by the Akkoord host, from its own index or, when chosen, from the storage worker's (§9, *Catalogue on the worker*); the browser never talks to the worker. A separately enabled [index refresh](CATALOGUE.md) builds replaceable sidecar databases independently of user searches. Untimed progressions are credited in the plain-text draft and kept separate from timed vocal alignment. The member checks any links or cover URL to include. Art previews are transient. Source-only song revisions retain the existing arrangement and grips.
- A musician adding a cover chooses a recording once. The existing importer combines the matched vocal record, catalogue charts and source checkboxes in one local preview. Filtering Liedjes remains private. An explicit search after an unmatched `Artist – Title` pair opens that same importer. The local-only button never requests online chart expansion. A confirmed match may refine the local chart using a track ID. A wordless preview regenerates the chart from metadata without vocal times. Only a save creates the band song. Bronnen and Aanvullen then operate on the saved song using its own metadata.
- Song import accepts pasted text or local text, ChordPro, LRC and recording JSON files. Signed-in users can explicitly search LRCLIB from the browser. Search sends only title and artist to its metadata endpoint. A second action fetches the selected ID for a vocal track. Instrumental results use the metadata already returned and can be paired with local audio. A typed title can also start a sheet without a lookup. No provider cache, account data, app cookies, referrer, private chart content or audio is sent with requests. Raw results are discarded on close. Local analysis estimates chords, key and steady or changing beat grids on the device. Stable passages can supply their own beat phase and tempo. Audio-only drafts use neutral, numbered section names for recurring progressions, preserving every change. It uses line or word starts to align changes to timed imports. Files, paste and local analysis remain usable without the provider. The preview stays outside autosave until confirmation. For chord-only songs, expand repeated vocal sections in play order, keep instrumental sections, and estimate bar and word positions. The text stores section stamps, optional private Line times (per sung line in play order) and Vocal parts (custom vocal section selection). Reflow ignores line times after a count mismatch. Word times stores relative offsets in milliseconds, non-space character positions excluding punctuation, and a per-line edit checksum. Changed lines ignore stale word marks. Tempo map records inferred start times and BPM for sustained passages. Both fields stay out of public scat. See [timing and review](IMPORT.md). Stamped boundaries take priority unless re-estimating or manually adjusted. Numbered repeats can inherit a base section's chord grip when both chord sequences match. An explicit pick takes precedence. Save a band merge as a new revision with the original base and a checkpoint so the pre-import state stays available. An existing vocal defaults to a separate song on import. Explicit reflow replaces only selected vocal lines. See [import checklist](IMPORT.md).
- Export/import ChordPro (`web/src/song/chordpro.ts`) for interoperability. Mapping: `{title}`/`{artist}` (`{subtitle}` too)/`{key}`/`{capo}`/`{tempo}`/`{time}`/`{duration}` (seconds become m:ss) ↔ header fields, `{composer}`/`{lyricist}` → Credits; fields without a directive (Notes, Order, Tuning, Link, Status) travel as `{meta: name value}`. `{start_of_verse|chorus|bridge|tab: label}` ↔ `[label]` (no label: Couplet N, Refrein, Brug, Tab); export picks the environment from the section name. `{chorus}` ↔ an empty `[Refrein]` repeat header. Inline `[Am]` ↔ chord line over the lyric, at the column of the lyric character it precedes (a name too long for the next chord widens the lyric before the next word; only chords inside one word slide right, see ANCHORING.md); chord-only lines with bar marks keep their columns. `{c:}`/`{ci:}` ↔ `> note`; tab blocks stay verbatim; `{define: … base-fret … frets …}` ↔ the grip table; other directives are dropped. Outside environments, a blank line ends a stanza and `{c: Chorus}`-style comments start a section. Round trip keeps sections, chord columns and lyrics (tested on `testdata/songs`).
- Completing a sheet (words, chords, bar lines on chord rows and tab staves, timing, a tab staff) as one reviewed proposal for the whole song, plus on-sheet tools for one spot, including bar lines computed from a beat grid: [AANVULLEN.md](AANVULLEN.md) (P30, designed 18 Dec 2026, not built).
- Arrangement: an `Order:` metadata line (`Order: Intro, V1, C, V2, C, Bridge, C, C`) or UI drag-and-drop that writes it back.
- **LRCLIB timings (karaoke, 16 Dec 2026).** The per-line cue times of a timed lyric import (LRCLIB `syncedLyrics`, an LRC file) are stored in the text itself as the `Line times:` metadata field (one time per sung line of the vocal sections, in play order; `Word times:` for word marks). This is the cleanest option consistent with rule 3: the text stays the one source of truth, every save of it is a revision, nothing needs a schema or a side field, and the field is a derived cache that the parser drops (`lineTimes`) as soon as the sung lines no longer match its count, instead of shifting every later line. It is band-only like the lyrics and never reaches scat. For saved sources these imported cues belong to the Origineel or first link. [Performance timing](TRACKS.md#timing-a-performance) supplies a separate revision history per version and recording, chapter or link. Reading legacy stamps does not edit the text.

### Named parts within one song

A part belongs to its section. The stored form is ordinary song text.
A known instrument, a label in the line-up or `Zang N` introduces a part
when followed by notation. Existing aliases such as `Bass riff` and
`Horns` still work. Metadata above the first section stays metadata.
A song without headings may begin with a labelled staff.

```text
[Intro]
C        G
Bas (4): Riff A
G|-----|-----|
D|-----|-----|
A|-3---|-----|
E|-----|-3---|
[Couplet]
C       G
De boot vaart uit
Bas: Riff A x2
```

- A label is `Part (spec): remark`. Both the parenthesised spec and the
  text after the colon are optional. A spec gives the string count, a
  low-to-high tuning such as `BEADG`, `D A D G B E` or `drop D`, or both.
  Complete string names on the staff win. Otherwise use the spec, the
  song tuning for guitar, then the instrument defaults. The written staff
  starts with the high string. The parser reports a contradictory count.
- One system contains named strings (`e|`, `F#|`), bare or spaced strings
  in a run of at least four or the specified count, drum rows (`HH`,
  `SD`, `BD` and related rows) or a barred chord grid. Staff annotations
  include palm mute, let ring and timing tokens such as `Q E E Q`.
  Repeat bars and tails such as `x4` remain in the source.
- One blank between systems continues a part. Another label, a heading,
  a note, a margin note, a lyric or chords over a lyric end it. Chord
  names directly above a staff may belong to the notation. A sung line
  after a staff needs no separating blank. A colon in a lyric does not
  by itself create a part. Keep unrecognised text available verbatim.
- Immediately after a chord line or chord-and-lyric pair the part is
  anchored to the chord row. Consecutive parts share that anchor and
  stack in written order. A blank before a label detaches the part.
  Source rows start at zero and the end of a range is exclusive.
  The sheet lays the anchor and visible parts on one measure grid.
  A wrap repeats the string names and part labels together. A page
  may turn between systems. Display copies never add time to a song.
- A body with the remark `Riff A` defines that name for the part on
  first use. A later label for the same part with no body can refer to
  it with an optional repeat count. Unresolved names stay in the shared
  text with a warning. References point to the original source row.
- ChordPro exports a labelled tab or grid at its original position,
  closing and reopening the surrounding environment as needed. Import
  rejoins the section. References export with their notation. Scat
  retains the recognised label and tuning, discards private remarks
  and references, and renders the subsequent sung lines as syllables.
  The TS and Go parsers share the boundary cases and examples under
  `testdata/lanes/`. Changes need no migration or share-code conversion.

Folding is a display choice. Clipboard, transforms, drafts, exports and
revisions use the source. When a save is stale, compare the section name
and occurrence, part and its zero-based index within that section.
Retry independent changes once against the current revision. Preserve
the position of an inserted part relative to shared lines. If edits
make the identity or position ambiguous, use the whole-song conflict
dialog. A competing edit to one part keeps unrelated edits on both
sides of the choice. Never save a partial source.

### Part cues: who sings which line, and the keys sound (W79, W80; band leader 24 Dec 2026)

A performance note addressed to a vocal or keys part is a **part cue**. It is
the same `>` line (or ChordPro `{c: …}`) as any Aanwijzing, with a part label
in front, so the source stays one plain-text format and a reader that does not
know cues shows a pencil note.

```text
[Couplet]
> Zang: lead
G              D
De trein vertrekt om half acht
> Zang: Mila
Em             C
ik heb mijn jas nog aan

[Refrein]
> Toetsen: orgel
> Zang: samen
G       D        Em
Rijden door de nacht
> Zang: lead + 2e stem
C       D        G
tot de ochtend wacht
```

- **The label** is a part word the lanes already know (`lanePart`): any vocal
  part (`Zang`, `Zang 2`, `Vocals`, `Tweede stem`) or keys part (`Toetsen`,
  `Keys`, `Piano`, `Orgel`, `Synth`). Any other label (`> Bas: …`, `> Mila: …`)
  stays a plain note.
- **Who sings** (W79). The text after the colon is one or more voices joined by
  `+`, `,`, `&`, `/`, `en` or `and`: `lead` (also `leadzang`, `1e stem`),
  `2e stem` (`tweede`, `harmonie`, `2`), `3e stem`, `samen` (`allen`,
  `iedereen`, `all`), or a singer's name of one or two capitalised words
  (`Mila`, `Anne-Fleur`). An empty text takes the label's voice (`> Zang 2:`).
  Text with any other word (`> Zang: zachter`) stays a pencil note. A vocal cue
  marks every sung line after it in its section (`Line.voice`), up to the next
  vocal cue; a new section starts unmarked. A cue above each line marks line by
  line. Alleen tekst keeps the cues and the voices.
- **Whose line it is.** A member sings `lead` with a Bezetting part `Zang` or
  `Zang 1`, the n-th voice with `Zang n` or `Tweede stem`/`Backing` (n = 2),
  `samen` with any vocal part, and a name that is their own (whole or first
  name). A vocal part marked *Backing (zingt mee)* in the Bezetting sings the
  2e stem and samen, whatever its label (band leader 25 Dec 2026, R2-13).
  Without a part in the song the marks follow the member's roles in the band
  (vaste rollen and the other roles), never the account's instrument alone, so
  a singer is never read as the old default guitar (M46). On their sheet, Podium and paper their lyric rows are bold on a light
  marker and their own cue chips take the chord colour (`myVoices`, `sings`).
  A print for a bandmate (Voor wie) marks the bandmate's lines.
- **The keys sound** (W80). `> Toetsen: orgel` is the band's word for the sound
  from that line on, normally right under the header so it covers the section.
  Everyone sees it as a chip with the keys mark; for a keys player (a keys part
  in the Bezetting, else their instrument) it is their own. Their **own sound**,
  the patch number or name on their keyboard (`A12 Hammond`), is personal like
  the private pen and Bekijken: `own_sounds` (member, song, the band's word in
  lower case, at most 40 characters each; migration 0274), `GET /api/mysounds`,
  `PUT /api/songs/{id}/mysound` (`{cue, patch}`, an empty patch removes it),
  only ever the member's own. It stands beside the band's word on their sheet,
  Podium and own paper; *+ Jouw klank* on the sheet adds or changes it. It is
  never in the song text, its revisions, the band export, a share or a print for
  someone else; the personal export lists it (`eigen-aantekeningen.json`,
  `klanken`) and account deletion removes it. A seat merge (an account link joins two
  seats of one band) keeps the remaining member's own. When the band renames its word the old patch no longer shows
  (it follows the word, never a guess) and the player adds it again.
- **One sound per word, every instrument (M68; band leader 25 Dec 2026, R2-14
  "Per woord, elk instrument").** A short `>` cue for any instrument part is
  its sound (`> Gitaar: clean`, `> Bas: zacht`, `> Drums: brushes`): at most
  two words with the part's name (band leader 25 Dec 2026, "Hooguit twee
  woorden"), so one word after it; `> Bas: alleen grondtonen` stays a note.
  The keys keep W80's rule (up to 40 characters, `> Keys: warm pad`). It is the player of that part's (`meets`: a bassist owns
  `> Bas:`, not `> Gitaar:`), from their Bezetting parts, else their
  instrument. The own sound is kept once per word for all the member's songs
  of the band (`own_sound_words`, migration 0283: member, word, patch), and a
  song's own value (`own_sounds`) overrides it there; the existing per-song
  sounds stayed as overrides. `GET /api/mysounds` lists the word's sounds with
  `song: 0`; `PUT /api/songs/{id}/mysound` takes `all: true` for the word (and
  drops that song's own value), else sets the song's. The dialog asks *Al je
  liedjes* (the default) or *Alleen dit liedje*. Same privacy as above;
  exported as `klanken_per_woord`. An entry phrase (`valt in`) and a cue above
  a staff or grid stay what they were (a pencil note, a lane label).
- **Lanes.** A vocal or keys cue is never a lane label: `> Toetsen: piano`
  directly above an instrumental grid leaves the grid shared (TS `laneRanges`
  via `laneCue`, Go `laneLabel`). Any other part's `>` label above notation
  (`> Gitaar: riff A`) stays that part's lane, as before M68.
- **Scat (rules 1 and 2; W85, band leader 24 Dec 2026; M31, 25 Dec 2026).** A
  part cue is band text, not lyrics, and the scat sheet keeps it: a vocal cue
  in the fixed role words (`lead`, `2e stem`, `samen`) and the keys sound
  (`> Toetsen: orgel`, at most 40 characters). A singer's name becomes a
  numbered singer on every open view (`> Zang: zanger 1 + 2e stem`; the same
  name the same number within one song, by first appearance): the song's share
  link `/s/`, the Lesbrief, the Pleinen, Ruimtes and jams, and a set's group
  link. Only a personal link, made for one named person (the personal brief,
  `scat.SheetNamed`), keeps the names as typed, as the band's own views do; a
  forwarded open link never names a member or a pupil. It never depends on the
  sung lines, except that a cue which carries one of the song's sung lines as
  written (two words or more) is dropped, so a cue is no way around the scat
  (W98). The chord chart has no sung lines and drops vocal cues; it keeps the
  keys sound. Any other note stays band-only. Both parsers read `zanger N` back
  as a singer.
- **ChordPro** round-trips cues as `{comment: Zang: 2e stem}` (no standard
  directive exists). **Revisions and merge**: a cue is an ordinary shared line;
  a stale save that adds a cue merges with another member's part edit, and two
  edits of the shared text go to the whole-song dialog as before.
- **Writing them (M46).** *Aanwijzing* asks whom the note is for (the band;
  Zang → lead, 2e stem, samen or a singer of the song's Bezetting by first name;
  Toetsen) and writes the cue in the writer's language (`Zang`/`Toetsen`,
  `Vocals`/`Keys`, `Gesang`/`Keyboards`, `Chant`/`Claviers`). The editor points
  out a line that would be a cue but has no `>` (it is read as a sung line;
  one tap adds the `>`), and a name in a cue that is no member of the band;
  *Vervang in alle liedjes* names someone else or a role word in every cue of
  the band's songs, one revision per song (`POST /api/songs/cuename`). The
  writing guide shows cues.
- **Inzet (band leader 25 Dec 2026, R2-12 "Inzet schrijft aanwijzing").** When
  a part comes in is written once, in the text: the Bezetting's Inzet is a
  picker over the song's sections that writes `> Bas: valt in` at the start of
  the chosen section, and the Bezetting reads it back from the text. An entry
  phrase (`valt in`, `inzet`, `komt erbij`, `enters`, …) keeps the line a
  pencil note for every part, never a voice or sound. The older free-text
  Inzet shows only as *Eerder genoteerd* until a section is chosen.
- **When nobody maintains it.** Without cues nothing is marked and nothing is
  guessed; a cue covers only its own section, so a stale one never runs into
  the next. A patch whose word left the song simply no longer shows.
- Shared examples: `testdata/cues/cases.json` (both parsers, scat form),
  `testdata/songs/samenzang.txt` (parse, ChordPro and scat goldens).

### 4b. Song versions: Bandversie, Nieuwe versie, Samenvoegen als versies (built 16 Dec 2026)
One song can have several named versions (an acoustic and an electric arrangement, the band's old and new take on it). Each version has its own text, grips and revision history. Title, artist and status belong to the song. Exactly one version is the **Bandversie**: the default for setlists, Podium, Meespelen/Meezingen, share links and scat. Migration `0049_song_versions.sql`.
- **Model.** A version is a `songs` row with `version_of` set to the song (the *root*). The root stays the song's identity: every link (recordings, chapters and takes, favourites, the reference take, Gespeeld, Sporen, Overleg threads, setlist items, share links) points at the root, so readers that take a song id need no change. The first time a song gets a second version, its own revisions and grip sheet move into a new row named "Origineel" (`ensureVersions`). `songs.band_row` points at the Bandversie; the root mirrors that row's head revision, grip sheet, title, artist, key, capo and `updated_at` (`syncBand`, inside the same transaction as every save, restore and grip change). `GET /api/songs/{id}` and `PUT /api/songs/{id}` on the root read and save the Bandversie (rule 4 holds per version: stale base → 409); a version is read and saved by its own id. The Liedjes list, search, Overleg pickers and exports show roots only; a version's own URL redirects to `/liedjes/{song}?versie={id}`.
- **Version tags.** Links carry an optional version: `version_id` on `recordings` (Sporen), `recording_takes`, `song_refs`, `played_songs`, `conversations` and `share_links`; `"version"` in a recording's chapters and in setlist items; `"v"` in a take's source spec. A newly linked chapter, take, track or thread defaults to the Bandversie of that moment (the server fills it in); the tag can be changed and is shown subtly. No tag means "the song" (old data keeps working).
- **Nieuwe versie** (fork, `POST /api/songs/{id}/versions {from, base, name}`): copies the text and grips of the version on screen into a new named version. Its first revision has kind `fork` and records the source version and revision (`fork_row`, `fork_rev`). The Bandversie is untouched.
- **Maak dit de bandversie** (`PUT /api/songs/{id}/band {version, base, retire}`; base = the current Bandversie, 409 if someone chose another meanwhile): the old Bandversie moves under **Oude versies** (`version_old`), readable, restorable (*Terughalen*) and deletable by a lid (`DELETE /api/songs/{id}/versions/{vid}`, soft delete, its tags cleared). Both rows get a `version` mark revision (same body, a label), so the history says what happened. Undo is the same call back. Renaming and Oude versies: `PATCH /api/songs/{id}/versions/{vid} {name?, old?}`.
- **Samenvoegen als versies** (`GET /api/songs/{id}/merge?with=` preview, `POST /api/songs/{id}/merge {with, into_name, from_name}`): the other song (which must have no versions of its own) becomes a version of this one, and every link moves and is tagged with it. Conflicting favourites and references (one per member, one per song) keep the target's and are recorded. The preview runs the same transaction and rolls it back, so its counts are exact. A `song_merges` row stores the ids of every moved link; `POST /api/merges/{id}/undo` moves exactly those back, restores dropped rows, makes the song its own again (and, if only "Origineel" is left, turns the target back into a plain song). Undo is refused while the merged version is the Bandversie. The client suggests merges for likely duplicates (same normalized title and artist, or title only, `web/src/app/dupes.ts`), dismissable per band.
- **Setlists** read the Bandversie through the song id; an item may pin a version (`"version"`, validated on save). Gespeeld freezes the pinned version's head revision.
- **Scat and share links** come from the Bandversie unless the link pins a version (`share_links.version_id`); a link to a song that became a version keeps working and shows that version. Tiers are unchanged: aanhang sees what it saw before (the Bandversie through the song).

### 4c. Sample songs ("Voorbeeldliedjes", 16 Dec 2026)
A new band's empty Liedjes list offers *Voorbeeldliedjes toevoegen* (lid only). One click (`POST /api/songs/samples`) adds the curated public-domain songs in `internal/samples` (Amazing Grace, Altijd is Kortjakje ziek, Oh! Susanna, Auld Lang Syne; sources and reasons in its README), embedded in the binary:
- Each is a normal song with its first revision (rule 4), marked by its sample key (`songs.sample`, migration 0045) and shown with a *Voorbeeld* pill.
- Each gets its backing track as a Spoor of kind `backing` (*Instrumentaal*, docs/TRACKS.md), shared with the band at once. The audio (WebM/Opus, mono, about 60 kbps, 330–500 KB) is generated at dev time by `internal/samples/samplegen.ts` (`make samples`, the local ffmpeg) from the song's own chords, sections, tempo and time signature, and is ours (public domain). The generator writes matching section stamps into the song text, so Meespelen and Meezingen follow the track exactly.
- One recording in Opnames, the *Voorbeeldopname*: two of the songs with a pause, a chapter tagged to each song.
- Recordings are stored like finished uploads (the file next to the others, `recordings.sample`), with their duration and overview peaks precomputed, so nothing needs the server's ffmpeg; with ffmpeg the usual proxies and fine peaks are derived. Without a recordings directory only the songs are added.
- Adding is idempotent (keys the band has are skipped; a song re-added after its deletion gets a fresh track). *Voorbeelden verwijderen* (`DELETE /api/songs/samples`, lid only, confirm) soft-deletes every sample song, as song deletion does, and deletes every sample recording with its files. Invaller and aanhang are refused (`lidOnly`).

### 4c-bis. Tour examples (I20, band leader 22 Dec 2026)
While a tour chapter runs, an empty place in the band shows **examples marked *Voorbeeld***, so the chapter can point at a filled screen. This is not a demo band and not the sample songs of §4c: nothing is stored or sent.
- **Where they live.** A fixed set in the web bundle (`web/src/app/tourmockdata.ts`; the song texts come from `testdata/songs/zomerregen.txt`, `testdata/scat/nachtbus.txt`, `testdata/align/{fietsen,lantaarn}.txt`, original, and `internal/samples/songs/{2-kortjakje,3-oh-susanna}.txt`, public domain; the bundler keeps only their sections, never a test file's metadata). The layer (`tourmock.ts`) builds them in one in-memory `Map` when a chapter starts and clears it at the end. No table, no API, no demo band.
- **Real first.** The layer reads the real answer first and fills only an empty list, whole. When a step needs what a non-empty list lacks (a *Suggestie* in a band without one), the example sits in a frame of its own above the real list; an example row never stands between real rows. A list that becomes real during the step (a member adds a song) drops its example and the strip says why.
- **Marked.** Every example has `example: true`, a `vb-` key and a numeric id from a range the server never hands out (`EX_BASE`, just under `Number.MAX_SAFE_INTEGER`, because the screens route by number). Each row carries a *Voorbeeld* chip (dotted border, grey letters) and a 4 % hatch; a strip on top says "Rondleiding · Wat met Voorbeeld gemarkeerd is, is niet echt en verdwijnt als je stopt." People are named by role, "Drummer (voorbeeld)"; the only real name is *Jij*. Dates count from today.
- **Never saved or sent.** During a chapter every POST, PUT, PATCH and DELETE is refused in the page before the network (the card and the strip say *Niet in de rondleiding*); the only exception is the tour's own progress (`/api/me/tour`). A read about an example id is answered in the page. Storage writes go to a shadow dropped at the end; IndexedDB and the Cache API refuse writes; the service worker only ever sees real responses. Presence says nothing while examples are on. Exports, notices, public pages and the database never contain an example because the server never sees one (browser test `rondleidingvoorbeeld`).
- **Rules 1–5.** Example text is original or public domain and belongs to no band; it is shown only inside the signed-in app while a chapter runs; the tour makes no scat. The sheet comes from the ordinary parser (a golden test, `testdata/tour/voorbeeld.golden.json`). Editing an example is a look-only step: no revision. No outside request, player, microphone or notification.
- **When nobody maintains it** (builder rule 7). The examples are fixed and say nothing about the band; their dates are recomputed from today, so they never go stale. A chapter whose anchor is gone skips the step; it never rings nothing.

### 4d. Own margin notes and the private pen (P61, band leader 22 Dec 2026)

Three writers on one sheet: the band's agreement (a `>>` kanttekening or a
regelnotitie in the text, every reader), a member's own reminder (*Alleen
ik*), and pen ink. A new kanttekening starts as **Alleen ik**; **Band** is one
tap and writes the text as before. The pen starts on the **Alleen ik** layer;
*Mijn laag* (the band reads along, kept as a part when someone leaves) and
the **Band** layer stay one tap away. Existing notes and layers keep their
readers.

- **On a PDF reading view (M30).** The pages of a PDF read on Podium (§13)
  take the same pen, only on the private layer (the pen bar shows *Alleen ik*
  alone there; *Aanwijzen* draws). A stroke is anchored to section
  `pdf:<file id>`, occurrence = page index, line key `p<page count>`, with
  points in rows of 1/40 of the page width (`ink.ts rowOf`), so it scales
  with any screen and never shows on the band's text (whose *Losse krabbels*
  never count it). *Vervangen* with the same page count keeps the strokes;
  another count leaves them unplaced and one line on the page says how many
  are set aside (`pdfInk.aside`), which the pen bar's *Losse krabbels wissen*
  clears. Removing the attachment strips its strokes from every member's
  private layer (`store.DeleteSongFile`).
- **Storage.** `margin_notes` and `ink_private` (migration 0214),
  apart from the song text, its revisions and the shared `ink` table, so
  nothing that reads those can carry them. A note is `rev_id` plus the source
  rows of its first and last sheet line (`from_row`, `to_row`, `whole` for a
  section); the version row is the revision's own. No line text: a line can
  hold lyrics.
- **Who receives them.** Only the author: `GET /api/margin/{song}` and the
  private layer in `GET /api/ink/{song}` (`layer: -1, private: true`) answer
  with the caller's own rows; another member's id is not found; changes go
  to the author's pages only (`liveAudience`, and `margin` is a self-only
  topic). A private stroke is never relayed as a live preview; the pointer
  stays a band gesture. Not in the band export, the Overdracht's choices,
  scat or share pages, or a print for someone else. The offline index stamps
  them (`p:`, `m:`) in the author's index only. The personal export has them
  (`eigen-aantekeningen.json`). A seat merge (account link) moves them.
- **Paper (leader, 22 Dec 2026).** With Meeprinten (*Pen* in Papier and the
  set print dialog) on, my own paper carries my private strokes and my own
  kanttekeningen, written out beside their lines (in the band's margin when
  it is free, else past the words of the lines it covers; when the line runs
  to the edge, right below it or in the nearest free space below, above only
  when the page has none below; never over chords or words, and left off a
  sheet with no room at all; `ownPrint` and `paperSpot` in
  `web/src/app/ownmargin.ts`), honouring *Eigen kanttekeningen tonen*. A
  print for someone else (Voor wie, E33) never carries either: `ink.ts`
  `layerFor(l, member)` passes only the band layer and that bandmate's own
  *Mijn laag*, never the private layer (`-1`), and `ownPrint` draws nothing
  while `core.ts` `standIn()` renders for a bandmate.
- **When a membership ends (leader, 22 Dec 2026).** The person keeps their
  own words: their notes are handed to them first, then removed from the
  band (`store.leaveOwnNotesTx`). Overdracht (also an invaller's end date
  and account deletion's farewell): into the leaver's takeaway
  (`eigen_inkt`, `kanttekeningen`, with title and section name, never a
  line; the Vertrek panel says so) and `own_notes_left`. A removal by a lid
  and In memoriam: into `own_notes_left`, which the person's own export
  lists under `na_vertrek`; an In memoriam undo puts them back. Account
  deletion leaves nothing (own rows, `own_notes_left` and the takeaway's
  copy). The invaller sweep hands over any left by another path
  (`SweepOwnNotes`).
- **After access ends (E93, leader 22 Dec 2026, C21).** Every way out of
  reading a band's charts hands the notes over: also an invaller's end date
  *daarna aanhang*, a lid setting someone to aanhang (`SetTier`; the sweep
  covers any tier but lid and invaller) and a band wipe (`WipeBand`, every
  member first). The person reads them under
  Ik → Mijn notities (`/ik/aantekeningen`, `GET /api/me/aantekeningen`, the account's own, in
  every tier and in no band; M54: the same page first lists this band's own
  words, `GET /api/me/notities`, the own sheet notes by song and the own
  kladblok lines by evening, only ever to their author), under *Uit eerdere bands*: by band and date, per song title the section,
  which time it comes (`nth`) and the note; private ink as a stroke count
  (the export keeps the strokes). Never a line of the song. They delete one
  item (`DELETE …/{id}?kind=note|ink&i=&at=`, 409 when it changed) or a whole
  band, save one band as plain text (made in the browser), and, while a
  membership of theirs in that band reads charts again, put them back as
  their own private notes (`POST …/{id}/terug`; strokes are added to private
  strokes already there; what belongs to a song that is gone stays kept).
  Nothing is sent or announced to the band. A seat merge (account link) carries them; a
  wiped band's entries keep the band's name and lose the way back.
- **Revisions (rule 4).** A band save never touches a note. The author's page
  places it on the new text when that is certain (`song/ownmargin.ts`: the
  bounds found unchanged by a line match in which a chord line counts by its
  lyric, so a transpose keeps the place; the same appearance of the section;
  a unique section that moved comes along) and saves the new `rev_id` with a
  base check. A rewritten bound, a gone section or a repeat added or removed
  is never guessed: the note waits under *Nog te plaatsen* in *Mijn
  kanttekeningen* with its former section and *Plek kiezen*.
- **When nobody maintains it.** The place is derived on every render; a note
  whose place is no longer certain is never drawn at a guessed spot.
- **Drawing.** An overlay after each render (`ownmargin.ts`), never a layout
  input, so page breaks and Samen's strips are the same for everyone: text in
  the band's margin when there is room beside its lines, else a lock marker
  beside its first line. *Eigen kanttekeningen tonen op dit scherm* hides
  them on this device.
### 4d-bis. The band ink layer's history (S59, band leader 23 Dec 2026)

The band layer (`ink` layer 0) is one whole-layer save without revisions, so a
mark gummed by mistake was gone after a reload and missing from every print
after it (J11 decision 3).

- **Drawers.** Each band stroke carries `a`, the member who drew it. The store
  stamps it on every save (`store/inkerased.go` `stampBandInk`): kept from the
  stored stroke, else from the history when the stroke comes back, else the
  saver; a client's own `a` is dropped (`server/ink.go` `readStrokes`). A
  stroke from before has none and counts as someone else's. A member's own and
  private layers carry none. A leaver's part given to the band layer is stamped
  with them; a seat merge (account link) moves `a` and the history to the remaining seat;
  the band bundle writes drawers as person keys and an import reads them back
  as its own seats (`MapInkAuthors`).
- **Kept.** A save that removes strokes of others puts each into `ink_erased`
  (migration 0258: song, stroke id and JSON, drawer, who gummed, when in ms;
  band-scoped through the song) and answers with `erased: [{author, name, n,
  ids, at}]`, one entry per drawer. Your own strokes go as before.
- **Back.** The toast's *Ongedaan maken* and Geschiedenis's *Terugzetten* both
  call `POST /api/ink/{song}/erased/restore {ids}`: the strokes go back on the
  band layer with their drawer (skipped when already there or no longer kept),
  leave the history, and the layer's rev moves, so open pages reload it on the
  `ink` live topic. Re-adding a kept stroke through a save (the pen's own undo)
  does the same. `GET /api/ink/{song}/erased` lists the last 30 days, newest
  first, one entry per drawer and run of saves by the same eraser (within two
  minutes, `InkEraseRun`: gumming three marks is three saves). The toast
  likewise adds up the saves of one gesture while it is up, and its *Ongedaan
  maken* restores them all.
- **Forgotten.** The minute sweep (`PurgeInkErased`, with the other purges in
  `runInvallerSweep`) deletes rows older than 30 days (`store.InkErasedKeep`).
  Deleting the song deletes them.

### 4e. Derived song status (22 Dec 2026, migration 0231)
A band need not keep Akkoord up to date to play. A song's status in the loop works itself out from what the band did (`store/songstatus.go`):
- **Klaar** once the band played it at a gig: an *optreden* entry in the Gespeeld log (§9, *Played log*), or a confirmed gig in the past whose setlist holds the song and that has no log entry (an entry, when there is one, says what was played); a song skipped at that gig on Podium (`set_skips`, S55) does not count. Or once the band played it at enough rehearsals (M24; band leader 25 Dec 2026, A2 R1-5 "Programma telt mee"): the evenings of a Gespeeld entry of kind *repetitie* and of a rehearsal programme whose item for the song was ticked, one evening counted once, up to today. The number is the band's (`workspaces.klaar_after`, migration 0286; 3 by default, 0: only a gig counts) and is visible where the status is explained: the status menu's rule line says it (*Klaar zodra jullie hem op een optreden of op 3 repetities speelden*), and a lid changes it there (*Klaar na 3 repetities* → 2 to 5, or *Alleen na een optreden*; `PUT /api/band/klaar-na {n}`, with undo), for the whole band at once.
- **Instuderen** (code `oefenen`) while it is among the songs of a date (below) and not played at a gig: a date to come that is not cancelled, or a rehearsal or studio day that took place.
- **Uitzoeken** otherwise.
- **Suggestie** (an open proposal, §10) and **Niet meer** (the band stopped) are decisions: never derived, and derivation never touches them. Versions count for their song.

A member's choice on the status chip (`PATCH /api/songs/{id} {status}` through `ChangeSongStatus`) overrides that and is stored as manual: `songs.status_manual` (unix ms) and `status_manual_by`. Every other status write (a decided proposal, Niet meer and back through a change decision) clears it. **What the band sees when nobody maintains it:** a manual status shows as manual (a small pen on the row and the chip, and *Met de hand gezet door {naam}, {dag}* in the status menu, never as a fact), and it ends by itself when the facts agree with it or when the band plays the song at a gig after the choice (that gig is newer than the hand). *Weer vanzelf laten gaan* in the status menu (`{status: "auto"}`) hands it back at once; the menu says what it would become and why. A derived status says its fact in the menu (*Vanzelf: gespeeld op za 10 okt*, *op de set van wo 30 dec*, *op het programma van wo 30 dec*).

**The songs of a date** (M23; band leader 25 Dec 2026, A2 R1-5 "Programma telt mee"). One reading answers "what do we play on that date" everywhere: the date's own set (one set per gig, M18), or, when it has none, the songs of its rehearsal programme (Overleg's agenda of that date) in programme order, each item with its section; a topic is no song, and a set always wins over a programme beside it. `store.DateSongs` reads one date (`GET /api/planner/events/{id}/songs`, lid and invaller: `{source: "set"|"programma"|"", set, songs: [{song, version, section, done}]}`); `dateSongsSQL` is the same reading for queries over many dates. Its readers: the derived status above (`status_from.kind` `programma`), *Sinds je laatste keer* (a date someone said *kan* to counts as playing its songs), the personal brief (the programme's songs, each once, in the band's version), Oefenen (the date view `voor=programma&event=N` opens the programme with each row's section, and the next-date line leads to a date whose programme holds songs), the date page (*Geen set: het programma van de repetitie telt* with Oefenen) and, through the status, the Podium swaps. **When nobody maintains it:** a rehearsal with no set and no song on its programme has no songs; nothing is guessed in their place.

There is no background job: `SyncSongStatus` runs on read (`GET /api/songs`, `GET /api/songs/{id}`, a status change, Band → Overzicht (`/band`) and `GET /api/band/klaar`), like the Gespeeld log, and writes only songs whose status changed; the date is the server's. Song lists carry `status_from` (`kind` gig, rehearsals, set, programma, none or manual; `count` the rehearsal evenings, `need` the band's number; `day`, `event`; for manual `by`, `at`, `auto`, `from`, `from_day`). It reads without the writer and takes it only to apply a change, guarded on the status it read. A derived change writes no revision, notifies no one and leaves `status_epoch` (migration 0162) alone, so a pending change decision about the song stays valid; the song text's `Status:` line is moved by the editor only when that line itself was edited, so an older line never sets the status back by hand. The migration keeps what bands chose before: songs on Oefenen or Klaar start as manual (the date of the migration) and follow the rule above; Uitzoeken (the default) is derived at once.

### 4e. Labels and filters (E87, 22 Dec 2026)

A coverband keeps 80 to 300 songs, so the list needs filters on what a song already knows and on the band's own words.

- **Labels** are the band's words for a song ("vloervuller", "rustig", "jaren 80"). They are band data beside the song, like its status, never in the song text (rule 3): setting one makes no revision (rule 4 untouched) and never conflicts with an edit. Table `song_tags(song_id, fold, tag, created_at)` (migration `song_tags`): `fold` is lower case with single spaces and unique per song, `tag` keeps the band's spelling; a label typed in another case joins the band's spelling. At most 30 characters, 12 per song. Lid and invaller set them (rule *muziek*); aanhang reaches no song route. Labels follow a merge (*Samenvoegen*: the old song's labels join the song it now belongs to), stay out of a copy to another band, scat, share codes, public pages, repertoire answers and paper, and are in the band's export (`songs.labels`). A label exists only on songs: when nobody uses it any more it is gone, there is no list to keep up.
- **Derived facts.** `songs.tempo` (whole bpm) and `songs.duration` (seconds) are cached from the head text like `key` and `capo` (`internal/songfacts`, mirroring `parseTempo` and `parseClock`), 0 when the text has none; the migration fills them for existing songs. `GET /api/songs` returns `tempo`, `duration` and `tags`.
- **Filters** (`web/src/app/songfilter.ts`, pure; UI `songfilterui.ts`): key (normalised, E and Em apart), tempo (slow < 90, medium 90–119, fast ≥ 120, or a bpm range), length (short < 3:00, medium, long ≥ 5:00) and labels; OR inside a group, AND between groups and with the status chip, *Lang niet gespeeld* and *Zonder bronnen*. A song without a fact never matches a filter on it, and the panel says how many fall outside (rule 7). The filters are the person's, kept on the device per band (`akkoord.songs.filters.<band>`).
- **Routes.** `PUT /api/songs/{id}/tags {tags}` → `{tags}`; `POST /api/songs/tags {tag, add, remove}` (many songs at once) → 204; `POST /api/songs/tags/rename {from, to}` (`to` empty: off every song) → `{songs}`. All publish the `songs` live topic.

### 4e-bis. Achter de hand: the band's reserve list (W74, band leader 24 Dec 2026)

Casual bands and coverbands keep three layers of repertoire: the set, the songs they *can* play when the evening asks (the set runs short, a request from the room, a warm-up, a song a member would rather not play every night) and Niet meer. *Achter de hand* is the middle layer.

- **One list per band** (`band_reserve(song_id, member_id, created_at)`, migration `band_reserve`): band data beside the song, like its labels, never in the song text, so putting a song there makes no revision (rules 3 and 4 untouched). It is not a status: *Klaar* says the band can play it; *Achter de hand* says it is not on the fixed set. Lid and invaller put a song there or take it off (rule *muziek*); aanhang reaches no setlist route. Each song shows who put it there and when (*door Sanne op 12 dec*), as a manual status does: there is no silent "liever niet" vote, and someone who would rather not play a song every night moves it off the set onto this list with their name. The list follows a merge, travels with a band move and stays out of public pages, share codes and scat.
- **Under every set, adjustable per evening.** Every set shows the band's list under its running order, minus the songs on that set, plus the set's own adds and minus its leave-outs for that evening, sorted by title, never counted in the set's length (E89). The evening's changes live in the set body (`"reserve": {"add": [...], "skip": [...]}`) and so follow the set's revisions (rule 4): *Alleen deze avond* adds a song under this set only, *Niet vanavond* leaves a band song out of this evening only, *Terug* undoes that. A save that does not name `reserve` keeps the set's.
- **Akkoord suggests, never moves.** Under the list Akkoord offers at most three Klaar songs that are not on the set or the list and were never played or not for three months (`STALE_MONTHS`), each one tap to put on the list; *Vul aan tot* takes the Klaar songs not played for the longest time and leaves the evening's reserve alone, since the reserve is for the evening itself (band leader 25 Dec 2026, A2 R2-11 "Langst niet gespeeld"); on Podium the swap suggestions put it first. Nothing goes on or off the list, or on or off a set, without a member's tap.
- **Where it shows.** The set page (the block *Achter de hand*; on a phone in read mode it reads and *Aanpassen* opens the controls, S43); a set row's *Achter de hand* (off the set, onto the list); the date page (one line under the set, linking to it); Podium's swap section (*Achter de hand · erbij vóór {next}*: one tap puts a song in before the next one, a revision of the set; at the last song the section stays, *erbij na het laatste nummer*).
- **Beyond the set panel** (M44, A2 BC-9). The mark is on the song: a Liedjes row says *Achter de hand*, the filter chip *Achter de hand* (shown once the band keeps a list) lists those songs, and the song's menus (the row's ⋯ and Liedacties) toggle it with undo. Setlijsten shows the band's list under the sets, open while it is empty and folded to its count once it holds songs, with an add field and a way off the list, so a band without a set keeps one too. Gespeeld (inspector and Afronden) offers the evening's reserve songs not logged yet as one tap each: a song played from paper reaches the log, so *lang niet gespeeld*, *roestig* and the derived status read it. On Podium a follower in Samen reads the evening's reserve (no controls; the leader adds a song). On a sub night the leader's reserve rows name an invaller who does not have the song on their werklijst (*niet op werklijst van Vera*): `GET /api/setlists/{id}/reserve-subs` (a lid) reads the invallers on the line-up of the set's gig, as it stands on the night (a part taken over counts that player), with every song of their werklijst; a substitute found outside the band has none and is left out, and a night without an invaller marks nothing. *Naar Spotify* of a set takes the evening's reserve after the set's songs, by title, marked `reserve` in the preview (*waarvan 2 achter de hand, achteraan*).
- **On paper and on the personal brief** (W84, I15 R4 who plays from paper, R5 the invaller). The printed set ends its running order with the evening's reserve, by title, with key, tempo and length, not numbered and not counted (*telt niet mee in de speelduur*); a long cover reads smaller so it stays one page. The set print dialog has the row *Achter de hand* (*Uit*, *Lijst*, *Met bladen*) only when the evening has reserve songs; *Met bladen* prints the reserve songs' sheets after the set's songs (in the band's version and key, with the reader's own view) and the cover says so. The choice is a print setting of the account (`setReserve`, default *Lijst*, in `store.PrintSettingKeys`), so printing for a bandmate (Voor wie) follows theirs. A personal brief (one named person) lists the reserve after the set (a line under the set links there: *Achter de hand: 3 nummers, onderaan*), each song with key and tempo and its sheet as scat, or the band's own text when a lid ticked *Met echte tekst* for that link (rule 1's one exception); their part follows the song's Bezetting when it names them, else their part that night; reference takes stay the set's. The venue's brief, the crew link and a date without a set show no reserve: the evening's reserve is band data for whoever plays.
- **When nobody maintains it:** an empty list is empty (the block says what it is for; nothing is derived in its place); a song taken off the band's songs, archived or on Niet meer drops out of every evening by itself; a reserve song played at a gig is a set song that night and stays on the list.
- **Routes.** `GET /api/setlists/reserve` → `{songs: [{song, by, at}]}`; `PUT` and `DELETE /api/setlists/reserve/{id}` → 204. They publish the `setlists` live topic.

### 4f. Opmerkingen: one layer per song (G25, band leader 23 Dec 2026)

A remark about a song is talk at a place: a word, a point, bars of a tab, a stretch of a take or of the reference, or a section. The band leader chose one layer per song, linked on every surface (G25 Q1), drawn as a pen mark at the words (Q2). It is built as a read union, not a new store; no data moves.

- **The layer** (`store/songremarks.go`, `GET /api/songs/{id}/comments`) is the union of the song's own conversations (Overleg topics on the song; not proposals or agenda notes), its section threads, and the conversations of its takes the viewer may see (a published take by its chapter, a loose recording by its song, a session only for the times inside the song's chapters). Visibility stays per conversation (`CanSeeConversation`, `RecordingVisible`): a private take's remarks reach only who may hear the take. Lid and invaller only; aanhang reaches no song route. Each top-level message comes with its anchor, `state` (`open` with a `place`; `noplace` for a time without alignment or *Plek kwijt* with `lost`; `done`; `talk` for no anchor), sorted in sheet order. Replies stay in their conversation.
- **The anchor** (`messages.anchor_json`, migration `0262_message_anchor`): `text` (`rev`, `row`/`col` to `row2`/`col2`, a point when equal), `bars` (`rev`, the staff row, `bar`/`bar2`), `ref` (`link` as `yt:`/`sp:` id, `at`, `end`) or `section` (`rev`, its header row). A take's time stays in `at`/`at_end`. Times are seconds in the source; columns count code points of the raw source line. Plus `role` (a Bezetting part's label, empty for *Hele band*), `second_json` (an anchor of another kind, *Ook op het blad?*) and Klaar (`done_at`, `done_by`). No anchor carries line text.
- **Placing and moving** (`web/src/song/remarkanchor.ts`, its Go twin `internal/remark`, shared golden cases in `testdata/remarkanchor`): `reanchor` moves a text, bars or section anchor to a newer revision by a line diff (a chord line counts by its lyric, so a transpose keeps the place; a changed line only inside an equal-length changed run) and a column diff inside the line (chords token by token; otherwise characters, only between alike lines); bars keep their numbers only while the staff's bar count is unchanged. When the place is not certain the result is *Plek kwijt*, never a guess. `placeOf` gives the mark's shape and spans: a ring for one word or chord, a wavy underline for several, a caret for a point, a bracket for bars, a section underline for a header or a reference time mapped by the headers' `@` times, a dotted underline for a time mapped through sung-line times. The server moves stored anchors on read and stores them when certain; a save inside the coalesce window that replaces the head moves the anchors on it in the same transaction, or keeps the head as its own revision when one cannot move, so a lost remark can still quote its own words.
- **Sections** have no identity in the text. A section thread keeps a derived reference to its header (`conversations.section_rev`, `section_row`), set on first read when its name is unique and moved like an anchor; a rename in place keeps the thread and its `section` takes the new name. A name used twice, or gone, is *Plek kwijt*. Work items, practice log and lesbrief rows still go by name.
- **Klaar** (`POST /api/comments/{id}/done {done}`) settles a top-level remark, `{done: false}` is its undo. *Op het blad zetten* is the existing `POST /api/messages/{id}/promoted` with the revision that wrote the `>>` kanttekening (`kantRows` + `addKant`); it now also works for a take's remark and closes it.
- **Outside the layer, on purpose:** kanttekeningen (the band's agreement, in the text), own notes (`margin_notes`, private) and pen ink (drawings). Opmerkingen never reach a share page, scat, an export of the song text or paper.
- **On the render** (G25 B5; `web/src/app/remarkmarks.ts`, `remarkpop.ts`; UX §4bc): the song page and Podium draw every open remark with a place as a pen mark from `placeOf`, in an overlay per page (`.ak-rmk`, never printed), in the red pen for *Hele band* and a fixed pen colour per part, with the ink's dark counterparts (`inkPaint`). Source columns are mapped to the rendered text per row (a lyric skips the spread fill, a chord by its token, a header by its name, a drawn staff by proportion), so a mark follows transposes, spreading and wrapping. The written line (the writer's initial in a circle, the first words, `· n` replies) sits past the line's words up to the next thing written on that row or the page edge, at about 0.8 of a row and at most 18 screen px, else only the initial; it never covers words, chords, kanttekeningen or own notes. While the page holds unsaved typing, places move onto the typed text through `reanchor`, and a place that is not certain is not drawn. Selecting words in the render (double click, drag, a phone's long press) offers *Opmerking* and *Kanttekening*; a text anchor is made on the saved revision, widened to whole words, drawn dashed until posted. A tap on a written line opens the thread in a popover (Reageer, *Speel hier* for a take's stretch, looping a range, Klaar with undo, *Op het blad zetten*, which saves the kanttekening as one revision and then calls `promoted`); posting moves nothing. The song head's *Opmerkingen n ▾* lists open (sheet order), without a place (a take's time, *Plek kwijt*) and Klaar. Shown are *Hele band* and my own parts (Bezetting, roles, instrument), every part with *Andere partijen* on. Podium is read only and shows open remarks only. A named version, an old revision and a gig's sheet show no marks.
- **On the original** (G25 B7; `web/src/app/reflane.ts`, `lanes.ts`; UX §4bc): while the play-along dock plays the song's YouTube video or Spotify track on the original's own clock (a working embed, or a whole Spotify song; never the manual clock or a 30 s preview), the band's open `ref` remarks for that link sit on a lane under the player, drawn from the data, so YouTube's remarks show only on YouTube: a moment as an avatar, a stretch as a bar that repeats until stopped. The remark the playhead is in (or the one tapped) reads under the lane and opens its thread. The composer under it posts `{kind: 'ref', link, at, end?}` to `POST /api/songs/{id}/comments` (a click is a moment; a drag or Van/Tot a stretch). The popover's *Speel hier* on a `ref` remark plays that link in the dock and repeats the stretch. AGENTS rule 5: nothing new goes to YouTube or Spotify; the embed that already plays is only sought, played and paused, as the dock's own loop does.
- **Mapping through alignment** (G25 B8; `store/remarkalign.go`): a `take` or `ref` remark said at a time lands on the sheet at the lines sung then once the band aligned that source with the sheet (`song_alignment_revisions`, the latest shared row for the source whose signature still matches; a member's private alignment and an unconfirmed proposal never count). The blocks' line times go to sheet rows by `scat.AlignmentRows` (the `Order`'s sections in turn), a session chapter's clock is shifted to its start with the edit's cuts taken out, and the rows move to the head like a whole-line text anchor. The place is `dotted` (`▸ 0:03 · …` on the written line), so it reads as heard, not written. Only stored timings are read: no audio, song text or request leaves the server for it (AGENTS rule 5). Without an alignment a take time stays *zonder plek* and the original's time sits at its section by the `@` times.
- **Role lanes** (G25 B8, leader Q3 "Blad + Podium, eigen rol, tot klaar"; `web/src/app/rolelanes.ts`, `lanes.ts` `roleLanes`, `remarkroles.ts`): on a take (recording page and the play-along dock) and on the original's lane, remarks named for a part get a lane of their own under *Hele band*'s, in the part's pen colour, named at its left; my own parts first, then the Bezetting's order. At a desk every lane is open; on a phone only my own part's and the one being written, the others fold to 12 px strips with their initial and marks, and *+ n rollen* opens them (*Alleen mijn partij* folds them again). A click or drag in a part's lane starts a remark for that part; the composer's part chip (*Hele band* and the song's Bezetting parts, from `GET /api/songroles/{id}`) sends `role` with the post (`POST /api/messages` on a take's conversation, top-level only, at most 40 characters; `POST /api/songs/{id}/comments` for the sheet and the original). The sheet's draft has the same chip, preset to the part whose lane holds the selection. The sheet and Podium draw *Hele band* and my parts only (`forMe`), Podium read only and open remarks only, so a remark leaves the stand at Klaar.
- **From a notice or Overleg** (G25 B10, J6): a mention in or reply to a remark, and a comment on a take of the song, land on `/liedjes/{song}?opmerking={remark}` in the bell, push and mail (`store.NoticePath`, the stored path); the song opens with that remark's popover at its mark, and a take's remark loads the take in the dock at its moment, paused, its stretch on repeat. Talk without a place stays in Overleg; a take without a song opens the take. In Overleg's song thread each remark carries a chip with its place (*Refrein · regel 2*, *Opname · 0:48–1:04*, *Plek kwijt*, *Afgerond*) that opens the song there.

## 5. Features by surface
- **Grips** — current app, ported. Voicing sheets replace sets.
- **Song editor** — text left, live preview right. Tap a chord in preview → grip from the song's voicing sheet (+ embellishments). Transpose and capo that keep each chord on its syllable (anchors; a grown name widens the lyric instead of pushing the next chord off). Chords can be moved by dragging (editor and sheet) or Alt+arrow, with a tick on each chord's character; with *Volgen* on, editing a lyric moves the chords above it along. Chord diagram strip of all chords used.
- **Stage / print** — A4 or Letter print uses one or two columns, balanced per page (the columns end at about the same height; P36). Keep sections together, split at stanza blanks only as a last resort and aim for ≥10pt within the chosen page limit. Stage uses one to three balanced columns at a target of 20px, with continuations for sections taller than the available screen, or a continuous scrolling column. Both can wrap long lines between words while preserving chord anchors and can size a wide tab staff independently. All layout changes are derived at display time.
- **Setlists** — ordered songs, swipe through on stage, one share link for the whole set.
  - **One set per gig** (band leader's decision, 25 Dec 2026, A2 R1-1; M18, migration 0280). A set is the order of one evening: at most one appointment links a set (`events_one_set`, a unique index on `events.setlist_id`, cancelled appointments included). Linking a set another appointment holds links a copy instead (`store.ownSet`, in the planner's create and update and in a bundle import): the same name, order, breaks, medleys, keys, tempos, notes and targets, without the evening's own reserve changes (*Alleen vanavond*, *Niet vanavond*); the save's answer carries `set_copied` (the set it copied) and the app says so in one line. A weekly series links the set to its first date only. So everything meant for tonight (keys, *Alleen vanavond*, swaps, *Later* and insert on Podium) is a revision of that gig's own set, and Gespeeld of an earlier night reads that night's set. A set without an appointment may still be played on many nights; *Overslaan* stays per night for it. The migration split the sets that several appointments shared: the earliest keeps the original, each later one a copy as it stood, with its Gespeeld entries, takes, conversations, share intents, skips of its day and part substitutions (the set's own substitutions copied, as old news); share links and lesbrieven stay with the original; the gig's *Gewijzigd* stamp is left alone. `set_splits` holds one row per copy and Sinds je laatste keer reads them once as one quiet line (`setsplit`, with `count`).
  - **Copy and finding sets** (M19). `POST /api/setlists/{id}/copy {name}` makes *Kopie als nieuwe set* (as above, a new name); *Begin met de vorige set* in the set picker links the set of the latest earlier date with songs (of the same kind when there is one), which makes the copy. Setlijsten groups the sets by the date they are for (*Komend*, nearest first; *Geweest*, latest first; *Zonder datum*) with a search field over name and place.
- **Revisions** — every save stores a full snapshot; history view; restore. A stale save opens a line comparison. Keep mine, take theirs with a device copy of mine, or choose each changed line. A new save still uses the displayed server revision as its base. Independent part edits retain their automatic merge. Autosaves by the same member within 10 minutes coalesce into one revision (never the first), so history stays readable (and only while the kind stays the same and neither has a label).
  - **Grips in revisions** (docs/UX.md §4b3 (edit model), decision 3, migration 0046). A revision snapshots the song's grepenset (`revisions.sheet_json`, `{"chords":[…]}`) with the text, in one transaction. `PUT /api/songs/{id}` takes `{body, base, sheet?: {id, rev, chords}, kind?, label?}`: the text and the grips are saved together (sheet id 0 creates the song's grepenset); a stale base **or** a stale sheet rev answers 409 and writes nothing. A grips-only change (same text) is a revision too. The old `PUT /api/sheets/{id}` and `POST /api/songs/{id}/sheet` stay, but on a song's grepenset they also write a `grips` revision in the same transaction and answer `song_base`/`song_rev`, so no grip change escapes history. Revisions from before 0046 have `sheet_json` NULL: "unknown".
  - **Kinds and labels.** `revisions.kind` is one of `text`, `transpose`, `grips`, `status`, `restore`, `import`, and the server-only `fork`, `version`, `merge` of song versions (§4b) (derived when the client sends none: `import` for a checkpoint, `grips` for the same text, else `text`); `label` is an optional summary ("Getransponeerd −2", "Teruggezet naar …"). The 10-minute merge stops when the kind changes or either side has a label.
  - **Restore.** `POST /api/songs/{id}/revisions/{rid}/restore {base, label}` saves the old text **and its grips** as a new `restore` revision (409 on a stale base). For a revision with unknown grips the current grips stay and the answer says `grips_known: false`. `GET /api/songs/{id}/revisions` lists `kind`, `label` and `grips` (known); `GET …/revisions/{rid}` returns `body`, `chords` (null: unknown), `kind`, `label`. Undo of a restore is a new revision with the state from before, on the restored one (never a delete of history).

## 6. Privacy and scat view

A part name can pass only as a canonical instrument vocabulary entry or a
numbered voice above notation. Free-form Bezetting labels, remarks after
the colon and prose inside the block are never copied. Staff rows and
chord grids still pass the server's notation classifiers.
- Everything is private to the workspace by default. Members join via invite link → long-lived session cookie. Once signed in, a person may add passkeys and a username with a password to sign in elsewhere (§6.3).
- Share links are unguessable tokens with rights `view`, `edit` or `public-scat`.
- **Scat view** (for anything leaving the band): each lyric syllable is replaced by a scat syllable (da, ba, doo, dap, bee, la…) chosen by a per-link random seed. `internal/scat`, rules:
  - syllables are counted per word with a Dutch + English vowel-group heuristic (diphthongs ij/ei/ui/oe/ou/au/eu/ie/aa/ee/oo/uu stay one group, diaeresis and hiatus like pi-a-no split, English silent -e/-es/-ed when the song's function words look English). Plausible is enough; no hyphenation dictionaries,
  - syllables of one word are joined with `-`, words keep their order; a line with nothing sung becomes `~`, a line of bar marks (`N.C.`) stays,
  - line-final syllable → long vowel (`daa`, `ooh`) so phrase ends are felt,
  - identical source lines map to identical scat lines (repetition stays visible): lines are numbered by first appearance and only that number, never the text, is mixed into the seed,
  - chords anchor to **syllable index**, not character column; the chord line is re-spaced over the scat line, and the scat line is padded where chord names are wider than the syllables under them,
  - output is the same plain-text format, so the normal parser and renderer draw it (a Node test checks the goldens in `testdata/scat` parse into the same structure),
  - generated **on the server** at request time from the current head (it follows edits); the real text never reaches the client,
  - performance notes (`> …`, `{c: …}`), kanttekeningen (`>> …`) and the metadata `Notes`, `Credits`, `Link`, `Status`, `Opmaak` and unknown fields are dropped, like lyrics; remarks like `(stil)` on chord lines too. A part cue (§4 *Part cues*: who sings which line, the keys sound) is band text and goes along (W85, band leader 24 Dec 2026), with singers numbered (`zanger 1`) on every open view and named only on a personal link (M31, band leader 25 Dec 2026); the chord chart keeps the keys sound. Title, artist, key, capo, tuning, tempo, time, duration, order and grip lines stay,
  - the seed is derived from the link's random `ref`, which link holders never see, so nobody can test guessed lyrics against the scat,
  - section names keep only their known type plus a number (`internal/scat/sections.go`): Intro, Couplet, Refrein, Pre-refrein, Brug, Solo, Outro, Tussenspel, Instrumentaal and the English words (Verse, Chorus, Bridge, Pre-chorus, Interlude, Break, Coda, Riff, Ending…), and short codes like `V1` or `C`. Any other name becomes *Deel n*, numbered by first appearance. Free text never passes, so `[Refrein: zing de nacht]` reads `[Refrein]`; start times are dropped. Two different names never share one public name (a second one gets a number), and `Order:` is rewritten through the same names, so the structure stays.
- **Song scat links**: in a band song's ⋯ panel, *Delen zonder tekst* makes a `share_links` row (`kind='song'`, `rights='public-scat'`, optional expiry 7/30 days) via `POST /api/songs/{id}/share`. `GET /api/s/{token}` then returns only `{kind:'scat', title, artist, key, capo, body: <scat>, chords: <song grips>}`; `/s/<token>` shows it read-only with the banner "Gedeelde versie zonder songtekst". Revocable in Band → Leden → Links (`/band/leden#links`) ("Zonder tekst"); deleting the song removes its links.
- **Set group links** (M21, band leader 25 Dec 2026: "Groepslink zoals datum"; UX §4bb). A set's *Delen* hands the group chat `/setlijst/{token}` instead of the app page: `POST /api/setlists/{id}/link` makes one `share_links` row per set (`kind='setlist'`, `rights='public-scat'`) on first use, whose token is derived from the row's random `ref` with the server's link secret, so every member who shares the set hands out the same link (`internal/store/setlink.go`). Without sign-in it shows the band, the set's name, day and place, the order with each song's key (as transposed for the set) and length (`Duration:`, `scat.Length`), the breaks, the size (*n nummers · m min*) and per song its scat sheet seeded by that `ref` with singers numbered (M31): never lyrics, member names, the set's item notes or the band's section names. A signed-in member of the band (lid or invaller) who opens it is sent to the set in the app (303); someone else's session reads the page like anyone. A link preview, crawler, HEAD or prefetch gets only the generic card *Een setlijst van je band*. The page is script-free, `noindex`, `no-store`, `no-referrer`, rate limited like the brief. A lid revokes it in Band → Leden → Links (`/band/leden#links`, *Setlijst zonder tekst*); deleting the set removes it; the next *Delen* makes a new link. Real text and a person's own part stay on a personal link (the date's personal brief below).
- Original songs owned by the band follow the same rule: their real text leaves the band only on a personal link (AGENTS.md rule 1).
- **Real text on a personal link** (W85; AGENTS.md rule 1's one exception, band leader 24 Dec 2026). A link made for one named person may show the band's own sheet (`scat.Text`: the source without its metadata block, real section names, lyrics and part cues; notes as written) when a lid ticks *Met echte tekst* while making it. Today that is the personal brief (§13: an invaller's or a quiet member's gig or rehearsal briefing, `event_brief_links.lyrics`, migration 0275); there is no other link made for one named person. Off by default; stored per link, so a new link for the same person starts from the dialog's choice and replaces the old one; revoked, replaced, expired (the day after the date) or swept, it shows nothing. The page stays `noindex`, `no-store` and `no-referrer`, and says the text is there for that person only. Never on a link without a person (crew, the room's gig link, a group link: a date's or a set's), a public page, a release, the Scene, an open share link (`/s/`, `ak2-` codes), a Lesbrief or a link preview: those keep scat. **Never in a link preview** (W91): a chat app's server fetches a sent link for its preview card and keeps what it got, so a ticked page opens with scat and one button, *Songtekst tonen*, a plain form POST (`/optreden/{token}/tekst`) that no preview fetcher makes; it sets a cookie for that link's path alone (an HMAC of the token, HttpOnly, SameSite=Lax) and only then does that device get the sheet, until the link ends. Whatever the cookie, a known preview or crawler User-Agent, an empty one, a HEAD and a browser's prefetch or preview fetch get scat (`server/brieftext.go`). The page stays script-free.
- Chord progressions, section structure, titles and voicing sheets are fine to share publicly.

**Link previews of app pages (E11).** A member pastes an app link (a date, a set, a werklijst, a take) in a group chat; the chat app's crawler fetches it without a session. Every app page's head carries OpenGraph and Twitter tags naming only the kind of page and one generic image (`/og/akkoord.jpg`), in the crawler's Accept-Language (Dutch fallback): never the band, a title, a day, a place, a member name or lyrics. The line the member shares (UX §4ax) carries the details, typed into their own chat by the OS share sheet or the clipboard, both local.

### 6.1 Invitations, pairing and collection links

The vocabulary in `internal/invite/words_nl.txt` is public. Each word is picked independently from 2,048 entries with Go's `crypto/rand`. Each number is two independent decimal digits, including leading zeroes. A band slug helps people spot the right band and forms part of the lookup key. It adds no assumed entropy. Slugs are visible in URLs.

| Example path | Lifetime | Access |
| --- | --- | --- |
| `/i/de-band/kroket-42-disco-87` | 14 days by default | A current member approves each applicant after comparing the check number |
| `/i/de-band/kroket-42-disco-87`, made for one named person (*Persoonlijke uitnodiging*) | 7 days, single use | Admits on use, no approval step; the band's lids get a notice and may refuse (*Toch weigeren*) for 24 hours |
| `/d/K7QM3XPA` (typed as `K7QM-3XPA`) | 5 minutes, single use | The owner signs in a new device (all their bands); no approval step |
| `/koppel/K7QM3XPA` (shown on the new device) | 10 minutes, single use | A signed-in device of the person approves it |
| `/s/kaas-38-funk-91-sok` | Until revoked or deleted | Read the current collection and import a copy |
| `/s/vos-12-jazz-77-pan` (song) | Until revoked, expiry or song deleted | Read the song's current scat version (no lyrics) |

Signed out, every page shows an **Inloggen** card with one Code field that accepts a device code, an invitation code or a pasted link (docs/BANDS.md §15). Device codes use eight symbols from a 29-symbol alphabet without lookalikes (≈38.9 bits), any case, dashes and spaces ignored. Band → Instellingen (`/band/instellingen`) (or the signed-out Band page) also accepts a link or a code with spaces. Members approve join requests under Band → Leden (`/band/leden`); a member approves a device that shows a pairing code under Ik → Instellingen → Apparaten (`/ik/instellingen#apparaten`). Before approving, compare the four digits shown on both devices with the person requesting access. The applicant's browser retains a separate 256-bit ticket in local storage, never in a URL; a signed-in request is also bound to the account that asked, so the ticket is useless on any other device or account. **A join request made with a band invite stays until a lid approves or declines it or the requester withdraws it** (band leader's decision, 20 Dec 2026; migration `0135_join_waits`: `join_requests.expires_at` 0, `asked_at`, `reminded_at`): it outlives a day and the link's own end date (the request paths check the invite without its expiry: not held, uses left), and revoking the link (*Intrekken*) still ends its requests. Reopening Akkoord shows *Je aanvraag bij {band} wacht* with the check number, *Gevraagd op …* and *Verzoek intrekken* (signed in to another band: a strip above the page; signed out on any other band link, such as a set or song a bandmate posted: the same strip above the Inloggen dialog, which is then not modal, so *Verzoek intrekken* works there). The band's lids get a notice of kind `aanvraag` the moment the request is made (bell, and push and mail kind `requests` where a lid opted in, path Band → Leden (`/band/leden`); `store.TellJoinRequest`, A2 FT-1), and the wait screen says the lids now see it. After a day the same notice comes back once as the reminder with the day it was asked (*wacht sinds …*), replacing the first row (`store.RemindJoinWaits` in the minute sweep); both are re-checked against the request when listed. A link that no longer opens (expired, used or withdrawn) says so, tells the person to ask whoever sent it for a new one and offers *Log in* (signed in: *Naar je band*); it names no band (A2 FT-9). In a chat an invite link previews as *Uitnodiging voor {band} · Akkoord*, the one app card that names the band, because the invite page shows that band to whoever holds the link; never the inviter, the name a personal link was made for or the tier (A2 FT-3). A device pairing request still expires after 15 minutes. The server checks approval again when exchanging the ticket for a session. Pending requests, expired links and rejected requests grant no access. Existing session cookies still use 128 random bits.

**A personal invite admits at once** (band leader's decision, 22 Dec 2026; migration `0206_personal_invites`: `invites.personal_for`, `members.personal_for`, `refuse_until`, `refused_by`, `refused_at`). In Band → Leden (`/band/leden`) a lid may type the name of the one person a link is for (*Voor wie?*, at most 40 characters); the invaller invite for a named musician from Invaller zoeken does the same. Such a link is single use and works for 7 days (band leader's decision, 22 Dec 2026; the message shows *geldig tot …*); otherwise it keeps everything of a band invite: the tier, an invaller's end date or date, invite review (`held`), *Intrekken*, and it dies when its maker leaves the band. Band → Leden → Links (`/band/leden#links`) lists it as *Persoonlijke uitnodiging · {name}*. Opening it shows *Persoonlijke uitnodiging voor {name}* with the name prefilled and editable; using it admits the person at once, without a request or check number (signed out: a new account after *Ik ben 16 jaar of ouder*; signed in: the band is added to that account). The admin's *Aansluiten met een uitnodiging* pause, a paused or full band and the allowlist hold it as they hold an approval invite. The band's four-eyes setting still applies (§10.2 *Who decides*): with *Een tweede lid keurt goed* on, an invaller or lid from a personal invite is `wacht` until a lid other than its maker approves, and there is no refusal window. Otherwise every lid except the newcomer gets one notice (kind `aanvraag`, bell, push and mail kind `requests`, path Band → Leden (`/band/leden`), *Wacht op jullie*): who came in, as what, the name on the link and who made it. For 24 hours any lid may tap *Toch weigeren* under *Net binnen* (`POST /api/personal-joins/{id}/refuse`): it removes the member and keeps the member row with who refused and when; the notice then says who refused. The refused person stays signed in (in no band when it was their only one, and without the home that join gave them unless the server let them in some other way) and is told once, in one line: *{band} heeft je toch niet toegelaten. Klopt dat niet? Vraag wie je de link stuurde.* (`/api/me` `refused` for 7 days). After 24 hours the window closes by itself, nothing needs doing, the notice stays and says so, and the member leaves only by the ordinary removal. A forwarded personal invite works once, for whoever uses it first within its life; the notice and *Toch weigeren* are the safeguard. Links for several people keep the request and the number comparison above, except in the founding week.

**The founding week** (band leader's decision, 25 Dec 2026, "Eerste week meteen binnen"; migration `0276_founding_link`: `members.group_join`). For the first 7 days of a band founded in the app (*Band aanvragen* or *Band beginnen*: `workspaces.created_by_account`; for a band that waited as a draft, from its approval, §6.4), a link for several people admits at once, at the tier it carries, like a personal invite: no request, no check number (`InviteInfo.founding`, the invite card says *Meedoen* and *je bent meteen binnen*, A2 M47). The same guards hold (the admin's pauses, a paused or full band, the allowlist, invite review, the four-eyes setting), every lid but the newcomer gets the notice (*{naam} is binnen als … · via de groepslink in jullie eerste week*), *Net binnen* lists them with *Toch weigeren* for 24 hours, and a refused newcomer is told as above. A band an admin made on the command line has no founding week. After the week the same link asks again and a lid compares the number; nothing needs doing. Begin hier's *Nodig je band uit* and the new link's line in Band → Leden (`/band/leden`) say which applies (*Tot {datum} is iedereen met de link meteen binnen*, or *Wie hem opent, vraagt erbij te komen en een lid laat hem binnen*).

Opening a band invitation while signed out offers sign-in before creating a
new account. Sign-in reloads the same invitation for explicit confirmation.
For band joins `POST /api/join` accepts `expected_account` (zero for signed
out). A changed session yields 409 `session_changed` before spending the
token or creating a request. Older clients may omit the field. *Accounts
koppelen* handles accidental duplicates even when both accounts share a band.

In Band → Leden → Links (`/band/leden#links`), use the reference shown when creating a link to revoke it. Members can revoke band invitations, collection links and song scat links. Only the owner sees and revokes their device links. Revocation cancels associated pending requests and leaves existing sessions and imported copies intact. Old random links retain their original semantics and can be revoked here. Old band invitations marked “Directe toegang” still admit people directly. Offline share codes embed the collection itself and cannot be revoked.

The CLI command `make invite` normally creates the same band invite as the app. An empty band has no approver, so the first invite is a single-use setup link with eight words and seven number pairs. For administrative recovery when all members have lost access, `make invite ARGS='-workspace-id 1 -direct'` deliberately creates a direct link for a new member. Replace the ID with the intended workspace. Keep this link private.

SQLite stores SHA-256 digests of the link codes, session tokens and claim tickets. The shorter codes still require online safeguards. Limit public lookups, joins and claims to 15 failed requests per client per minute in the single running process, with a budget per family of routes (sign-in, recovery, invites and joins, briefs and lesbriefs, the helper's camera, the rest), so a flood on one family never closes another. IPv6 clients are grouped by /64, and one /48 has 60 failures a minute, so a network cannot pose as thousands of clients. There is no shared ceiling a handful of addresses could fill for everyone; the number of clients a family's minute keeps (20000) only bounds memory (W98). When using a reverse proxy, set the service environment variable `AKKOORD_TRUSTED_PROXY` to the proxy peer IP and have it overwrite `X-Real-IP`. Other peers cannot supply this address. Behind Cloudflare the proxy takes the visitor from `CF-Connecting-IP`, and only from Cloudflare's ranges (the shipped Caddyfile: `trusted_proxies` and `client_ip_headers`), or everyone behind one Cloudflare edge would share one client. Keep request paths containing codes out of proxy logs.

### 6.2 Personal account recovery

While signed in, create a recovery phrase under Ik → Instellingen → Account (`/ik/instellingen#account`). The server samples 12 independent words from the public 2,048-word list. The resulting 132-bit secret is shown once and can be copied, downloaded or printed. Protect saved copies like a password. The app keeps the preview out of URLs, browser storage, offline API caches and live notifications. The database holds only domain-separated SHA-256 digests.

A preview belongs to the issuing session for 15 minutes. Confirming that it was saved activates it, replacing the previous phrase and clearing all outstanding previews for this member. Leaving without confirmation preserves the active phrase. A signed-out user submits the words under Ik → Instellingen → Account (`/ik/instellingen#account`) → Account herstellen (the menu behind the header picture, also linked from the signed-out Band page). Spaces, hyphens and differences in letter case are accepted. Failed attempts use the public lookup limits. A transaction consumes the active phrase, invalidates the member's old sessions, pairing links and outstanding approvals, and creates a session on the same member ID. Make a fresh phrase after recovery. Using the phrase also removes the account's passkeys, username and password (whatever a thief added with a stolen device goes with the old sessions). Without a phrase, a device, a passkey or a password, a band can reclaim the person's place in that band (§6.3); a new invitation still creates a separate identity, which *Ik had al een account* folds into the earlier one once the person proves it (§6.3, *Getting the account back*). The phrase also signs in an account that is in no band any more, as long as it was ever let in (it lands on the bandless home).

Ingelogd op shows only the member's own sessions with coarse browser and platform labels. A separate random reference supports remote logout. Closing a session disconnects live streams for that member so clients have to authenticate again. Offline copies can remain on a disconnected device. The client clears its band cache when it detects sign-out.

Merging requires control of both accounts. The duplicate issues a random five-minute transfer code scoped to its session and the chosen surviving member. That member redeems it while signed in. The transaction moves contributions, roles and availability and deletes the duplicate, including its sessions, pairing grants and recovery credentials. The surviving member keeps their own credentials.

### 6.3 Passkeys, passwords and band reclaim (Dec 2026)

Before this, a lockout without the phrase or a signed-in device was final. The band leader asked for passkeys, a username and password, and a way for a band to help. A password is never reset by mail; the optional e-mail module (§10.15) can send a sign-in link to a confirmed address, which changes no credential. Migration `0029_credentials` (0027–0029 are empty placeholders for pending branches; the migrator wants contiguous versions).

**No sign-in by device fingerprint** (decided Dec 2026). An idea was to sign a member back in automatically when their session had expired, by recognising the device (browser and hardware traits). Akkoord does not do this. A fingerprint is not a secret: anyone who can copy the traits (another person on the same model of phone, a script that reads the same values) would get the account, and the owner could neither see nor revoke it. Collecting such traits is also tracking that needs consent and that the *Onze afspraken* promise rules out. The need it served is met by explicit means: the session cookie slides (400 days, renewed on use, so an active member is never signed out), a passkey or password signs in again in one step, a device code from a signed-in device (BANDS §15) or the recovery phrase (§6.2) brings a new device in, and *Lid terugkoppelen* below covers a person who lost every way in. Every one of these is visible in *Ingelogd op* and can be revoked.

**Passkeys (WebAuthn).** Ik → Instellingen → Account (`/ik/instellingen#account`) → *Passkey toevoegen* (list with name, added, last used; *Verwijderen*). Signed out, *Inloggen met passkey* on the Inloggen card, and the username field offers passkeys in its autofill (conditional mediation) where the browser can. A passkey signs in the **account** (all bands). Verified on the server by `internal/webauthn` (hand-written: a CBOR decoder of definite lengths with depth and size limits, COSE keys, §7.1/§7.2 checks; no library): ES256, EdDSA (Ed25519) and RS256 (≥2048 bit); attestation `none` (statements not checked); clientDataJSON type, origin (exact, `crossOrigin` refused) and challenge; the RP ID hash; user presence; user verification *preferred* (recorded, not required); the sign counter must go up whenever either side is non-zero (a clone is refused; synced passkeys that always say 0 pass). Challenges are 32 random bytes, stored hashed (`webauthn_challenges`), single use (consumed before verifying), 5 minutes; registration and re-auth challenges are bound to the asking session. Discoverable credentials (`residentKey: required`); `user.id` is a random per-account handle (never the account id), checked against the handle the passkey was made for. The RP ID and origin come from `-public-url` (or `AKKOORD_PUBLIC_URL`, which the deploy fills too; the old name `AKKOORD_URL` is still read, with a warning in the log); without it passkeys are off and the UI hides them. At most 20 passkeys per account. Tests: `internal/webauthn` against a registration and two sign-ins recorded from Chromium's CTAP2 virtual authenticator (`testdata/chrome_es256.json`) plus a software authenticator (`webauthn.Fake`) for all three algorithms.

**Username and password.** Ik → Instellingen → Account (`/ik/instellingen#account`) → *Gebruikersnaam en wachtwoord*: set, change, remove. The username is unique on the server, compared in lower case (3–32 letters, digits, `.`, `-`, `_`); the password 10–256 characters and not the username. Hash: argon2id (`golang.org/x/crypto/argon2`), m=19 MiB, t=2, p=1, 16-byte salt, stored as a PHC string with its parameters; at most four hashes run at once. An unknown username costs the same time as a wrong password and answers the same 401. Passwords travel only in JSON bodies, never in URLs or logs. There is no reset: the UI says a forgotten password means a passkey, the phrase, another device, band reclaim, or (when the server has it) a sign-in link by e-mail (§10.15).

**Rate limits.** Password sign-in: every failure counts against the public limiter (15 per IP per minute, in the sign-in family) and an exponential backoff per IP (from the 10th failure) and per username from that IP (from the 5th): 1 s, doubling, at most 15 minutes, cleared by a success (`backoff` in `credentials.go`, in memory like the limiter). The username from all addresses together backs off from the 20th failure, at most one minute at a time, so a guesser spread over many addresses still slows down while a stranger who knows a username can hold its owner back for a minute at most, never keep them out (W98). Re-auth by password or phrase has its own per-account backoff. Passkey sign-in and its options are behind the public limiter; at most 2000 open challenges.

**Re-auth.** Adding or removing a passkey and setting, changing or removing the password need a *fresh* session: one that proved a credential in the last 10 minutes (`sessions.auth_at`: a password, passkey or phrase sign-in, a new account) or did *Bevestig dat jij het bent* (a passkey assertion, the current password, or the recovery phrase without using it up). Device codes, pairing and a reclaim do not make a session fresh. One exception: an account with no passkey and no password may add its first one with the session it has (otherwise every existing member would first have to burn their phrase). A failed re-auth is a 403, so the page is not signed out.

**Notices.** Every credential added or removed, and every step of a reclaim, writes an `account_alerts` row for each device of the person and pings their pages live (topic `security`). The device that did it does not warn itself (`session_ref`). One floating card shows the most urgent notice; Ik → Instellingen → Account (`/ik/instellingen#account`) lists 30 days.

**Lid terugkoppelen (band reclaim).** For a person who lost every way in. Only that band's place comes back, never the account.
1. In Band → Leden (`/band/leden`) a lid opens a member's menu → *Lid terugkoppelen…*. It needs **two lids apart from the member concerned**, or the only one when the band has a single other lid (so reclaiming a lid needs two *other* lids when there are two). Only lids start or approve; the member concerned cannot approve; aanhang and invallers cannot; a member waiting for approval cannot be reclaimed. One open reclaim per member; three started per band per 7 days. An unapproved start expires after 7 days.
2. The approval that completes it gets a 12-symbol code (`K7QM-3XPA-H4KD`, ≈58 bits, stored hashed, 24 hours, single use; an approving lid may replace it). The lid hands it over in person.
3. The person types it in the Inloggen card on the new device. That binds a new account (or the account signed in there, if it is not already in the band and not the old account) and starts a **72-hour wait**; the device keeps a ticket (local storage) and shows what comes back and what does not.
4. During the wait the old account's devices get *Dit ben ik niet, stoppen*; the lids of the old account's **other** bands get a notice naming their own member (the asking band is not named) with a stop button; this band's lids see it in Leden. Any of them stops it.
5. After the wait (`SettleReclaims`: every minute, on every status poll, on Leden) only `members.account_id` of that member changes, so name, roles, history, takes, availability and practice come along; the member's device links go. The old account keeps its other bands, personal collecties, settings, phrase, passkeys and password; its open pages of that band are disconnected. The waiting device exchanges its ticket once for a session of the new account (not fresh; the new account has no credentials, so it may add its first).
6. The audit trail (who started, who approved and when, the code use, the outcome and who stopped it) stays in Leden → *Terugkoppelen → Eerder* for lids.

**Getting the account back (K54, band leader's decision, 20 Dec 2026).** Recovery is split in three so no band can take an account over:
1. *A band only moves its own seat.* A reclaim never moves the account (above). After one, the new account's Band → Overzicht (`/band`) shows *Je andere bands*: each other band of the old account with *Vraag je plek terug*. That starts a reclaim in that band marked as asked (`reclaims.asked_at`): it needs the band's lids (two, or the only one), no code, and after the last approval the same 72-hour wait, notices and stop buttons as above. Each band decides separately; a band with no lid to approve cannot be asked.
2. *The account comes back only with something only the person has*: a synced passkey or one on another device, the password, a sign-in link to the confirmed e-mail address (§10.15) or the 12 words. From a fresh account (tonight's invite after a stolen phone) Ik → Instellingen → Account (`/ik/instellingen#account`) → *Ik had al een account*, also in the joining sheet, proves the earlier account and folds the fresh account into it with J39's `linkTx` (both keep everything; seats in the same band become one; `account_returned` in the audit log). With the phrase the earlier account's sessions, passkeys and password go first (as with §6.2); with a passkey or password they stay and get the notice. The e-mail link opened while signed in to another account offers *Inloggen en … samenvoegen* (it names the account) besides plain sign-in. Signed out, the phrase, passkey, password and e-mail link sign in as before.
   **Meedoen makes the passkey** (band leader's decision, 25 Dec 2026): on an invite that admits at once and makes a new account, where the server and the browser can make passkeys, tapping *Meedoen* joins and runs the passkey ceremony in the same gesture (one Face ID or fingerprint prompt); *Zonder passkey* beside it joins without. When the browser refuses the ceremony at once because the gesture was spent on the join, the invite strip offers one more tap (*Passkey maken*, or *Zonder passkey verder*). A request that waits for a lid (*Toegang vragen*) makes no account yet, so no passkey either. A founder is asked the same way (A2 M47): *Band beginnen*, a start code and a draft band ask for the second way in after the founder's first answer, never at the start.
   Akkoord asks for a **second way in** at two moments: after the newcomer's first answer (Kan or Kan niet on a date) when Meedoen made no passkey that goes along (skipped, cancelled, a browser without passkeys, a passkey on this device only, or a join through a request), never between the invite and Vandaag, one sheet (*Kom je er ook in als je telefoon kwijt is?*: a passkey first, named as one that goes along to the next phone, then the e-mail address when the server sends mail, then the 12 words, which open in the sheet itself, and *Ik had al een account*; *Later* keeps it from asking again on that device for 14 days), and the evening before the person's first gig as lid or invaller (a notice and a push between 18 and 23 h, once; Vandaag's row says it from 17 h). *Inloggen zonder dit apparaat* counts only a synced passkey (`passkeys.synced`, the backup-eligible flag), a password, a confirmed e-mail (when recovery by mail is on) or another device seen in 60 days (`store.SecondWay`); a passkey on this device only is named as such.
3. *Last resort: the server admin.* Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`) → the account → *Terugzetcode…*, or `akkoord admin recover -account N -note TEXT` (list: `akkoord admin recover`; stop: `-stop ID`). The note (how the admin checked it is the person; 1–300 characters, no contact details) goes to the audit log and the admin list only. The code has the reclaim format (12 symbols, stored hashed, **24 hours**, single use, one open per account, never for one's own account) and is typed in the same Inloggen field, from a new device or while signed in (then that account is the one that folds). Redeeming starts a **72-hour wait**: a notice and a push to every device of the old account and a security mail to its confirmed addresses; other admins get a notice when a code is made. During the wait the old account cannot add a passkey or password (409), and it can stop the restore only with a credential proved after the code was made (passkey, password or phrase re-auth), so a thief holding the unlocked phone can neither stop it nor arm the account against it; an account without any credential cannot stop it (the notice says to contact the admin); an admin can stop it in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`). After the wait (`SettleRecoveries`: every minute, on status polls and the admin list) the old account's sessions, push subscriptions, passkeys, password, username, phrase, Spotify tokens and playlists ids, mail tokens and its members' device links are wiped, then the new account folds into it with `linkTx`; the waiting device exchanges its ticket for a session (not fresh). Every step is in the audit log (`account_recover`, `account_recover_redeemed`, `account_recover_cancelled`/`_expired`, `account_recovered`); the admin never sees band content. Table `account_recoveries` (migration 0140).

**Threats and mitigations.**

| Threat | What the attacker gets at most | Mitigations |
| --- | --- | --- |
| A malicious lid | Nothing alone in a band with two or more other lids. In a band where they are the only other lid: that one member's place in this band, after 72 h, unless stopped. | Second lid required when there is one; 72-hour wait; notices to the old account's devices and its other bands' lids, any of whom stops it; scope is one member in one band (a lid can already remove members; nothing else of the account moves); one open reclaim per member, three per band a week; audit trail in Leden. |
| A malicious or hijacked lid letting someone in | With *Wie uitnodigt, beslist* (the default): an invaller or lid of their choosing, at once (lyrics, setlists, recordings; not the account of anyone). With *Een tweede lid keurt goed*: nothing alone in a band with another lid. | The band chooses four eyes in Band → Instellingen (`/band/instellingen`); switching it on is immediate, switching it off needs a second lid; every member is visible in Leden and a lid removes them (two clicks); the number check binds the join to the person who asked; a personal invite (§6.1) is single use, tells every other lid at once, and any of them removes the newcomer with *Toch weigeren* for 24 hours (later with the ordinary removal). |
| Two colluding lids | The member's place in this band (to impersonate the member to the band), after 72 h, unless stopped. | Same wait and notices (the victim's other bands and devices are outside the colluders' reach); never the wider account, other bands, personal collecties, credentials or settings; the audit trail names them. |
| A stolen phone (unlocked) | The account while the session lasts; it could add a passkey or password. | Notices on every other device for each credential change; *Ingelogd op* signs it out; the recovery phrase signs out every device **and removes all passkeys and the password**; changes after the first credential need a fresh sign-in or a passkey/password/phrase re-auth, and device codes or pairing from the stolen session do not count as fresh. Accepted: an account with no credential at all lets the stolen session add the first one (the other devices are told). |
| A phished password | The account (all bands), and with that fresh sign-in the power to add a passkey or change the password. | Passkeys are phishing-resistant (origin-bound) and offered first; every credential change notifies the person's other devices at once; the device list signs the attacker out; the phrase removes every session, passkey and password. |
| Password spraying | Guesses at many usernames from few IPs. | Per-IP backoff from the 10th failure, per-username from the 5th, both doubling to 15 min; the public limiter (15/IP/min, 300/server/min); one answer and one timing for unknown users and wrong passwords; argon2id; at least 10 characters. |
| A passkey on a shared computer | Whoever uses that OS account (and its PIN) signs in as the person. | The UI says to add passkeys only on your own device; user verification preferred; each passkey is named with *last used*; removable from any other device; notices when one is added. |
| Session fixation | Making a victim use a session id the attacker knows. | Session ids are 128-bit server-generated tokens; every sign-in (password, passkey, phrase, reclaim claim) issues a new one and deletes the session the device had; `HttpOnly`, `SameSite=Lax`, `Secure` behind HTTPS; the CSRF header on every mutating call. |
| Guessing a reclaim code | A place in a band. | 58 bits, 24 h, single use, public limiter; even a hit starts the 72-hour wait with notices. |
| A band (or a fake account its lids add and call "the new one") taking an account over | One member's seat in that band, after 72 h, unless stopped. Never the account, its other bands, credentials or settings. | A reclaim moves only `members.account_id` of that seat; other bands are asked one by one from the new account, each with its own lids' approval, wait and notices to the old account; the account itself returns only with a credential, the e-mail link or the phrase, or through the admin's return code. |
| A thief with the person's unlocked phone during an admin restore | Nothing beyond what the phone already had until the wait ends; then the session is gone. | Adding a passkey or password is refused while a return code is open; stopping it needs a credential proved after the code was made; after the wait every old session, passkey, password, phrase and provider token is wiped. |
| A thief with the unlocked phone using a reclaim or *Ik had al een account* | The phone's own account only. | A reclaim never moves an account; *Ik had al een account* folds the signed-in (fresh) account into the one proved with a credential, so the thief would have to know the victim's passkey, password, e-mail or phrase. |
| A guessed or socially engineered admin return code | The account, after 72 h, unless stopped. | 58 bits, 24 h, single use, public limiter, one open per account; the admin writes how they checked the person (audit log); every device and confirmed e-mail of the account is told at once and other admins are told; the account stops it with any credential; an admin stops it in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`) or with the CLI. |
| Learning cross-band links | That a member of band A is also in another band. | A peer notice names only the peer band's own member, never the asking band. Accepted: a lid of the other band learns their member is in *some* other band that wants to reclaim them. |
| A fake band request (spam or a made-up band) | A line in the admin queue. Nothing happens until an admin approves it. | Requests are never auto-approved; the queue shows how many came from the same network (/24 or /48) in 30 days; caps (name 40, band 60, note 600, contact 120 characters); unanswered requests expire after 30 days; a rejection note is the only thing sent back. |
| A request flood | A full queue and admin time. | Proof of work in the browser (16 bits by default, 8–28 in Beheer → Toelaten (`/beheer?tab=toelaten`), a signed single-use challenge, at least 4 s between form and send); a hidden honeypot field (silently "accepted", never stored); 3 requests per client address a day; 30 per hour and at most 200 open across the server; the public limiter on status and start; the *Band aanvragen* pause in Beheer → Toelaten (`/beheer?tab=toelaten`) (with a message on the form). Optional Anubis in front (§6.4). |
| An admin account takeover | Pausing sign-up, approving bands, badges, plans, other admins (the last cannot be removed). Never: lyrics, songs or messages of bands the admin is not in; no admin route reads band content. | Admin routes need a fresh sign-in with a credential (passkey, password or recovery phrase, 10 min; the no-credential exception of §6.3 does not apply); every action is in the audit log (`admin_log`, also CLI actions); admin changes notify the account and all other admins; admin status is never sent to non-admins, and `/beheer` and `/api/admin/*` answer 404 to them; claim codes are 10 minutes, single use, stored hashed, rate limited; the CLI on the server can always revoke. |
| Guessing a request status or start code | The status of a stranger's request, or their new band. | 16 symbols (≈ 77 bits), stored hashed, public limiter; a start code is replaced every time the status is viewed and works once. |
| Scraping or crawling a public band page (§6.5) | What a lid switched on for `/p/{slug}`: bio, links, logo, public gigs, takes marked Openbaar, names (and pictures, with their own tick) of members who opted in themselves. Never song text, chords, setlists, notes, private recordings or other members. | Off by default; per-part switches; content filtered on the server from the marked lists only (the template gets nothing else); `noindex` (meta and `X-Robots-Tag`) until *vindbaar voor zoekmachines*; its own limiter (60 requests a client a minute, every request counts; 1200 misses a minute for the server, after which only the clients that missed wait); `-public-pages=false` and plans (`may_public`) switch it off; a strict CSP, no script, no external resource. |
| Hot-linking or keeping a public take | The audio of a take the band marked Openbaar, while it stays marked. | Only published takes, only with *eigen werk / we mogen dit delen* ticked by a lid, with the warning that sung words are audible; served through a signed URL (HMAC, about 6 h) that re-checks the page, the switch and the mark on every request (Range); unmarking, unpublishing or switching off is a 404 at once; `no-store`. Accepted: a visitor can record what they could play. |
| Enumerating band pages or musicians | That a band or person exists. | `/p/{slug}` answers the same 404 for unknown, off and plan-refused pages; Muzikantkaarten are signed-in only (lid/invaller), off by default, carry initials (a band-member photo only with *Foto tonen*) and only the bands the person ticked, so they do not link a person's band profiles. |

### 6.4 Admin tooling, no open sign-up, Band aanvragen (Dec 2026)

**No open sign-up.** Every account comes from an invite (any tier, any band, or a musician invite below), a device code, sign-in/reclaim (§6.3), or an admin-approved *Band aanvragen*. There is no form that makes an account on its own.

**Musicians invite musicians** (SC08; band leader's decisions, 20 Dec 2026; migration `0144_account_invites`, `store/accountinvites.go`, `server/accountinvites.go`, `web/src/app/uitnodigen.ts`). You only get in via someone you know. Anyone the server let in (`accounts.let_in_at`), with or without a band, off probation (§10.5), not frozen, may invite a musician from **Ik → Uitnodigen (`/ik/uitnodigen`)**. That is a different question from "who may join my band", which stays in Band → Leden (`/band/leden`), so it has its own place.
- **The link** is `/i/{code}` with no band in it: three words and three pairs from the public word list (`invite.Musician`, about 53 bits; its shape differs from every other code, so a typed code finds its page, `links.ts codePath`). Single use, 14 days, stored as SHA-256 in `account_invites` (`ref` is the owner's handle to revoke it). It is shown once with *Delen* (the phone's share sheet) and *Kopiëren*; the list shows each open link with its note and end date and *Intrekken*. A lost code: revoke it and make a new one.
- **Slots.** Each account has 3 open invites at a time (`store.AccountInviteQuota`; `accounts.invite_quota` overrides it per account, set by the admin in SC11). A slot is taken by an unused link that has not ended, and by a used one until the invitee's probation is over; then it comes back by itself. Revoking frees it at once. At most 10 links per account a day (`429 {daily}`).
- **Refusals** (`POST /api/me/uitnodigingen`, in this order): the admin's *Nieuwe uitnodigingen* pause (423 `{paused: "invites", message}`), never let in (403 `{no_home}`), probation (403 `{reach: "probation", until, message}`: *Uitnodigen kan vanaf …*), frozen (403 `{reach: "frozen"}`), paused after an invitee's moderation action (403 `{invites_paused}`), allowlist mode without a lid or invaller seat in an allowed band (403 `{refused: "allowlist"}`), no slot (409 `{full}`). `GET /api/me/uitnodigingen` returns `{invites: {quota, free, open, invitees, invited_by, paused, probation, frozen, no_home}, server_paused}`; the pane shows one line instead of the button for each of these.
- **Signing up** (`GET /api/invites/{code}` → `{musician, inviter, expires}`, `POST /api/join {token, name, instruments, region, age16}`, both under the public lookup limits). The page says who invites you, asks your name, optionally an instrument and a region (they go on the Muzikantkaart, which stays off) and *Ik ben 16 jaar of ouder* (§10.5a). One transaction uses the link, makes the account in **no band** with `let_in_at` (so the whole home: Vandaag, the card, the prikbord, the pleinen), `invited_by` the link's maker, the usual 14-day probation, the card, and a fresh session. A signed-in device gets 409 `{has_account}` and nothing changes: a musician invite never merges accounts or moves a member; signed out, *Ik heb al een account. Inloggen* opens the login card. The admin's *Aansluiten met een uitnodiging* pause holds it (423 `{paused: "join"}`; the link is not used up). A link stops working while its maker is deleted, frozen or paused.
- **A second way in.** The new account lands on Vandaag; *Meedoen* made a synced passkey in the same tap where it could (§6.3), and otherwise K54's sheet *Kom je er ook in als je telefoon kwijt is?* (§6.3, `openSecondWay('join')`, after the first answer) asks how they will sign in again, so there is never a second account to merge later: a synced passkey first, then, when the server sends mail, an e-mail address, then the 12 words; a username and password stay in Ik → Instellingen → Account (`/ik/instellingen#account`). *Later* closes it. Each of these signs the account in again with no band (`store.SignIn` opens a session without a band for an account that was ever let in, `HasHome`); any other account with no band left stays refused, as a removal by a lid intends.
- **The chain.** `accounts.invited_by` (the band side stays `members.invited_by`). You see only your own: who you invited (*nog in proeftijd* or *binnen sinds …*) and one line *Jij bent binnengekomen via …*. The admin sees *als muzikant binnen via …* on an account in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`) and in `akkoord admin trust`; the complete tree is restricted to Beheer → Mensen → Keten (`/beheer?tab=mensen&view=keten`) (`GET /api/admin/invite-chain`). Band invitations identify the band at entry, and approved requests identify the approving admin where available. Each account shows its probation, own sanctions and branch total. Two or more in one branch mark it red.
- **Managing a branch.** `PUT /api/admin/invite-chain/{id}` pauses or resumes one account’s musician invitations, changes its limit on open invitations, or freezes social posting by that account and its descendants still on probation. Existing freezes and deleted accounts are skipped. The admin confirms the exact list of accounts, which the server verifies again in the write transaction. A changed list or stale quota returns 409. Freezing also applies the usual inviter pause and band review rules. Lift a freeze per account in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`).
- **Pause after a moderation action.** When someone gets a moderation action (hide, freeze, band read-only after a report, or removal), the account that invited them as a musician stops inviting (`accounts.invites_paused_at`, mod log `invites_paused`) and gets the notice `invites_paused` (*Je uitnodigingen staan stil tot de beheerder ze hervat*), without the invitee's name or the reason; nothing else happens to that account. The admin resumes it with *Uitnodigingen hervatten* in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`) (`PUT /api/admin/accounts/{id}/trust {resume_invites: true}`, or `akkoord admin trust -account N -resume-invites`; notice `invites_resumed`).

**Starting a band.** Any approved member of any band, at any tier (lid, invaller, aanhang), may start a new band from the band menu; not while waiting for approval (`wacht`, 403 `{waiting}`). At most 3 per account per week (`workspaces.created_by_account` + `created_at`; the number is set in Beheer → Toelaten (`/beheer?tab=toelaten`) or `akkoord admin set -bands-per-week`, 429 `{limit}`). Enforced by `POST /api/bands`. The *Nieuwe bands* pause (423) and, in allowlist mode, membership of an allowed band (403 `{refused:"allowlist"}`) also apply; a band started this way in allowlist mode is itself allowed.

**Bootstrap.** A fresh server: `akkoord invite -new-workspace X` prints a setup link; the first account that joins through it is offered *Maak mij beheerder* once in Ik → Instellingen → Account (`/ik/instellingen#account`) (re-auth when the account has a credential). Later, or on a server that already runs: `akkoord admin claim` (or `make admin ARGS=claim` over ssh) prints a one-time code (12 symbols, 10 minutes, single use, stored hashed); signed in, Ik → Instellingen → Account (`/ik/instellingen#account`) → *Beheerder van deze server worden* takes it after a fresh sign-in, under the public limiter; the account's other devices get a notice. `akkoord admin grant -account N` / `revoke` / `list` do the same with ids (list shows names and bands).

**Erbij vragen** (`/aanvragen?muzikant=1`). From sign-in or the public agenda a musician can request admission without a band. The request uses the band form's proof, age declaration, limits, pause and 30-day lifetime. The musician gives a name, instruments, region and 40–600 characters of context. An optional acquaintance is visible only to admins and is never contacted. The private status link carries its code in the fragment, removed before the status lookup. Only the decision note and editable card fields return to the requester. Approval allows one new account with the deciding admin as inviter, on probation with its card off and no membership. The two kinds of start code cannot be interchanged. Signing in to an existing account never merges it. There is no email to unverified contacts.

**Band aanvragen** (`/aanvragen`, linked from the Inloggen card). Name, band name, a note, optional contact. The browser gets a challenge (`GET /api/band-requests/form`: `v1.<unix>.<bits>.<random>.<hmac>`, HMAC-SHA256 under a per-server secret in `server_settings`) and searches a nonce so that SHA-256(`challenge:nonce`) starts with *bits* zero bits (`web/src/app/pow.ts`, a pure-TS SHA-256 in a worker; the server checks with `crypto/sha256`). The idea is [Anubis](https://github.com/TecharoHQ/anubis)'s (a proof-of-work gate in front of a site), here only in front of one form. A challenge is valid 4 s to 2 h after it was issued and is used once. Further guards: a hidden honeypot field, length caps, 3 per client address a day, 30 per hour and 200 open across the server, the *Band aanvragen* pause. The requester gets a private status code (16 symbols, shown once, kept in that browser) and can check it on `/aanvragen` from anywhere: *Wacht op de beheerder*, *Afgewezen* (with the admin's note) or *Goedgekeurd* with a start code. The start code (16 symbols; a new one each time the status is viewed, the previous one void) makes the band (allowed), the requester its first lid, and signs in (a new account when signed out; the signed-in account otherwise). Requests expire after 30 days. No email is sent anywhere.

**A band that waits, set up already** (band leader's decision, 25 Dec 2026, "Alvast klaarzetten, privé"; migration `0277_draft_band`: `workspaces.draft`, `live_at`). While a band request waits, its status page offers *Alvast klaarzetten* (not for Erbij vragen or a request from a night page): the status code (`POST /api/band-requests/draft {code, age16}`) makes the band at once as a private draft, with the requester as its first lid, and signs in (a new account when signed out; the signed-in account otherwise). Once per request; the request keeps waiting and the status page then says *Je band staat al klaar, alleen voor jou* with a link to it. Inside, the draft works as any band: songs, setlists, dates, notes, recordings and its channels; the band bar says *Wacht op goedkeuring van de beheerder* and what works after it (`band_status.state` `draft`). Nothing leaves it: invites (also one made on the command line, except signing in the member's own device), seat codes, the group links of a date or a vote, share links, personal links and briefs, lesbrieven, release links, the band page and its releases, published takes and public media, live streams, camera links and kijklinks, the Scene profile, connections and spaces answer 403 `{draft: true}` (`internal/server/draftgate.go`, `GrowthRefused` reason `draft`, `MayPublic` false), and the app says *Dat kan zodra de beheerder jullie band goedkeurt*. Begin hier's *Nodig je band uit* says the same. A new account in a draft is not let in to the server's home (Scene, Prikbord, Muzikanten) until the approval. The admin decides in Beheer as before. Approval needs no start code: the same band goes live (`draft` 0, `live_at` now, the request `used`), the requester is let in, the founding week (§6.1) starts from then, and the app says once *{band} is goedgekeurd* (`/api/me` `band_live` for 7 days). A refusal, or a request that lapses after 30 days, makes the draft read-only with the admin's note in its bar (`draft` 2, `band_status.reason` `afgewezen`) and deletes it after 30 days like a closed band (`band_closures`); no lid can undo it, and the status page says how long what was set up stays readable.

**Solo of duo** (E95, band leader's decision, 22 Dec 2026). The form asks *Band* or *Solo of duo* (`kind`: `band` or `solo`, on `band_requests` and `workspaces`); the admin sees it on the request, and *Nieuwe band beginnen* takes it too (`POST /api/bands {name, kind}`). The kind is a manual choice, changeable by a lid in Band → Instellingen (`/band/instellingen`) → *Soort* (`PATCH /api/band {kind}`), and sets only the invite's preset tier (Invaller) and the first words. Every count rule follows the active lids: one lid decides alone (rest, wake, Bandafspraken, consent, four eyes), two lids need both; the planner's ask rule skips a band's only lid and her unanswered date counts as covered (`askOpen`, `SoleLid`, `quorum.ts withSoleLid`). Hired players join as invallers with an end date (§10.2c). No open sign-up.

**Admin.** `accounts.admin_at`. `/beheer` (and `/api/admin/*`) answer a plain 404 to anyone else, before anything else is checked; `/api/me` carries `admin` only for admins. Every admin route needs a fresh sign-in with a credential (`FreshStrict`, 10 min), except `GET /api/admin/badge` `{count}`: the number on the header lock on every page (the sum of Overzicht's *Vraagt aandacht* rows, which the admin's own notices already tell), so a sign-in older than 10 minutes never meets a 403 outside Beheer. Admin rights come only from that flag, never from a band or a role in one: an admin in no band at all (an operator who plays in no band on the server, or whose last band ended) reaches `/beheer` and every `/api/admin/*` route as the account (no member, no band; `adminOnly` skips the band gate for them), with the same fresh sign-in, while every band route keeps refusing the account (403). The no-band Vandaag shows the header lock and the Beheer row; `POST /api/account/admin-claim` works in no band too. Creating a plein then needs its owner band named (400 `owner required` otherwise). Tabs:
- **Pauzes** (Beheer → Toelaten (`/beheer?tab=toelaten`)): new invites, joining with an approval invite, starting bands, Band aanvragen; each with a message shown where it bites (423 `{paused, message}`). Never paused: device codes, setup links, passkeys, passwords, recovery phrases, reclaim.
- **Toegang**: *open* or *alleen toegestane bands* (allowlist: only allowed bands may invite, approve joins or start bands); the per-week band number; the proof-of-work bits. **Plans** (`plans`: max members, storage MB, media MB, may invite; `basis` is the default and cannot go): everything is free, a plan only limits (no payments; no cold storage). The storage MB counts recordings and media (photos, videos and their derived files) together: a recording or media upload that would go over it gets 507 `{quota}`. The media MB, when set, replaces the server's `-media-band-quota` for that band (the Foto's quota bar shows it).
- **Aanvragen** (Beheer → Toelaten → Aanvragen (`/beheer?tab=toelaten&view=aanvragen`)): the queue (note, contact, same-network count, expiry), approve or reject with a note.
- **Bands** (Beheer → Bands (`/beheer?tab=bands`)): members, storage, plan, last activity; allow; **state**; **badges**.

**Band state** (one state with a reason, for a pause by the admin and for a plan that ran out; set by an admin, no payments yet): `active`; `grace` (the plan runs out: everything works, members see a bar); `readonly` with reason `admin` (*gepauzeerd*) or `plan` (*plan verlopen*), and `move` while a band moves to another server (§7.0, §9f). Read-only is the whole band: every mutating band route (song save, upload, invite, planner, Overleg, settings of the band…) answers 403 `{readonly, reason, message}` with a Dutch explanation in the app and a bar on every page; reads, playback, downloads, the `.ics` export, sign-in and the person's own things (`personalRoutes`: their settings, devices, leaving) keep working. Nothing is deleted. Read-only bands also cannot grow or start bands. CLI: `akkoord admin band -id N -status active|grace|readonly [-reason admin|plan] [-note …]` (`-pause`/`-unpause` are shorthands).

**Plan en gebruik** (migration `0088_plan_controls.sql`, `store/plans.go`, `server/plans.go`). Akkoord stores no price and no payment state; an operator who charges bills outside Akkoord and writes any terms in the plan's band-facing **description** (≤ 600 characters). Each plan says whether bands may **ask for it** (`offered`). The server setting **default plan** (`default_plan`, Beheer → Plannen (`/beheer?tab=plannen`), default `basis`) is what a new band gets on both creation paths; it cannot be deleted while it is the default. A band's lids see Band → Instellingen → Plan en gebruik (`/band/instellingen#plan`) (`GET /api/band/plan`, `lidOnly`): the plan's name and description, members, storage and media against the limits (the same numbers as Beheer), which features the plan includes and whether this server can run them, the plan period, and *Meer nodig?*: a request for an offered plan with a note (`POST`/`DELETE /api/band/plan/request`; one open request per band; allowed in a read-only band). Requests are counted in Beheer's attention list and decided under Plannen: approving assigns the plan (and an optional period end), rejecting sends an optional note; the band sees the outcome in its panel. The band's lids get a bell notice (kind `plan`, migration `0089_plan_notices.sql`) of the decision and, once per end date, seven days before the plan period ends; on a device that opted in it also arrives as a push under *requests*, saying only what happened, never the plan's description or the operator's note. A reminder for an end date that has since changed is no longer shown.

**Hosten voor andere bands** (E50, band leader's decision, 22 Dec 2026, P0-29; `store/usage.go`, `server/hosting.go`, `server/hosting_text.go`, `adminhosting.ts`; no migration). A place that hosts bands for others (a rehearsal complex, a pop centre, a school: persona R20) finds under Beheer → Plannen (`/beheer?tab=plannen`) one card (`focus=admHosting` scrolls to it) with what it needs beside the plans. *Gebruik per band* (`GET /api/admin/usage?month=YYYY-MM[&band=N]`, admin-only; `akkoord admin usage [-month YYYY-MM] [-id N]` prints the same as CSV): per band, for one calendar month in the server's time zone, its state, plan (with since when: the last revision that changed the plan; *uiterlijk sinds* when only a first revision is known, because a band's starting plan is not recorded), plan end, members now against the plan's limit with how many joined and left in the month, storage now (recordings, Partijen and media, of which media) against the limit, live time streamed in the month cut at the month's edges against the plan's hours, video kept at Frameworks, and the plan history from `capability_revisions`: the first assignment, a plan change (from → to), new exceptions (a save without a change is left out) and an edit of the plan the band was on at that moment that changed what a band gets (not its order or whether bands may ask for it; before a band's first revision its plan is not known, so no edit is claimed). Counts and sizes only, never band content or member names. *Alles downloaden* and each band's *Downloaden* save it as CSV in the admin's language (the locale's list separator, a title line with the month and the read date). *Sjablonen* (`GET /api/admin/hosting/template?kind=terms|dpa&lang=nl|en[&band=N]` → `{text, open, file, operator_missing, where_missing}`): terms between the place and a band, and a processing agreement (Article 28 GDPR; the band is the controller, the place the processor), in Dutch or English, plain text with `## ` headings like the policy pages. Each starts *SJABLOON · GEEN JURIDISCH ADVIES* / *TEMPLATE · NOT LEGAL ADVICE*. Filled from what the server knows: the operator's name and contact (Publiek → Server en steun), the public address, where the server runs (the Beheerderskaart's `host`), the band with its plan, description and limits, the shutdown terms of Onze afspraken, and the sub-processors that are switched on now (hosting, Frameworks, the SMTP relay, the browsers' push services, an S3 store, each machine with a duty and its owner from the card); the security lines name HTTPS and sealed backups only when they apply. What the server does not know stays a `[[fill-in]]`; the card counts them and links to where a missing name, contact or host is filled in. *When nobody maintains it*: nothing is typed or stored here, so the usage and the templates follow the server on every read; a document downloaded earlier does not, so the card says to make a new version after switching a service on or changing a plan. Akkoord still stores no price and charges nothing. Tests: `TestHostedUsage`, `TestAdminUsageCLI`; e2e `plans` (390 and 1440).

**Plan period.** `workspaces.plan_until` (optional, set in Beheer → Bands (`/beheer?tab=bands`), on approval or with `akkoord admin band -id N -until YYYY-MM-DD|none`) ends a plan. At the end date the band enters `grace` (reason `plan`): everything works and members see the bar. After the server's grace days (`plan_grace_days`, default 14) the band moves down one row in the operator's plan list (migration 0187, ascending rank then key, `basis` always first), its state returns to `active` and the period is cleared (audit `plan_expired`). A new end date in the future lifts the grace. The period never sets read-only; read-only stays a manual admin act. Over a limit after a fallback, only new growth stops: uploads get 507, new Partijen wait (below), automatic extras the plan no longer includes stop for new work. Existing files, playback, editing songs, deleting and the band export keep working; nothing is deleted.

**Partijen and storage.** Partijen output counts against the band's storage limit with recordings and media. While a band is at or over its limit no new separation job is claimed (a running job finishes and installs); its status says *bandopslag vol* (`reason: quota`) and an explicit request answers 507 `{quota, capability: parts}`. The `live` flag of a plan is enforced against the server's ceiling (live streaming is not available yet, so it is off everywhere) instead of being forced off. Until a server can stream, bands do not see Live in their plan and Beheer → Plannen (`/beheer?tab=plannen`) shows one line that it is coming, no switch.

**What this server can run** (`available` in `GET /api/band/plan`, `ceilings` in `GET /api/admin`) follows job placement, not the app host's own ffmpeg: a kind counts when this server's tools can make it and its placement is not *only machines*, or a fresh machine with the duty offers it and its placement is not *only this server* (`server.derives`). Video processing needs `mprep` and `mstream`, automatic alignment `align`. In this release machines claim audio kinds only (peaks, proxy, short, chapter, publish), so video and alignment still need this server's ffmpeg; they follow a machine as soon as its lane takes those kinds.
- **Beheerders** (Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`)): search accounts (names, bands, username), *Beheerder maken* / *Intrekken*. The last admin cannot be removed (409). The affected account gets `admin_granted`/`admin_revoked`, all other admins `admin_changed`.
- **Lang niet gebruikt** (Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`), category `inactive`; `store/inactive.go`): accounts whose last use is older than `inactive_months` (default 24, 3–120). Last use comes only from what is already stored, nothing new is tracked: the newest session `last_seen_at`/`seen`, passkey `last_used_at`, `password_at`, `created_at`, and what the person wrote through any of their memberships (also former ones): the newest message (band chat, song and recording comments, 1-on-1s; `messages.created_at` in ms), song revision (`revisions.author_id`) and uploaded recording (`recordings.uploaded_by`). Migration `0104_inactive` indexes `members(account_id)`, `messages(author_id, created_at)`, `revisions(author_id, created_at)` and `recordings(uploaded_by, created_at)`, so each is one index lookup per member (a store test pins the query plan). Signing out removes a device's session, so an account that signed out everywhere, uses only a password and wrote nothing counts from its last password change or creation; the admin sees the date and decides. Nothing is deleted automatically. *Verwijderen…* (typed word) runs `DeleteAccount` with its defaults (every band keeps the name and the work; a band where it was the last lid becomes read-only, shown before) and is refused for an account used within the threshold or one's own; audit `account_delete_inactive`. CLI: `akkoord admin inactive [-months N]`, `akkoord admin set -inactive-months N`, `akkoord admin delete-inactive -account N -confirm verwijderen`; `status` shows the threshold. The privacy template states the rule; `{{maanden}}` in a policy text renders the current number.
- **Server overdragen of stoppen** (Beheer → Inrichten → Server overdragen of stoppen (`/beheer?tab=inrichten&view=overdragen`); `store/shutdown.go`, `server/shutdown.go`; the plan and the hand-over need no migration, all in `server_settings`; the Beheerderskaart below has its own tables). *Nudge*: while there is one admin, Overzicht says so and links to Beheerder maken (`GET /api/admin` carries `admins`; `akkoord admin status` prints it). *Hand-over*: checks for a next operator (`GET /api/admin/lifecycle`: a second admin, operator name and contact, the privacy text, the Beheerderskaart below, a recent backup stamp, `-public-url`); `GET /api/admin/settings-export` (`akkoord-settings/1`: config, about, notice, shutdown, the operator's policy texts, plans, admins; values only through their accessors, so no secret is ever read, plus `not_exported`, the names of every other non-empty setting); `POST /api/admin/handover {to}` grants `to` first, moves the update decision to `to` when the caller held it (as `admin update designate` would: automatic installs off, no approval carried over; during a switch already under way only the name moves; S86), then revokes the caller (audit `admin_handover`). The runbook is SELFHOST.md, *Handing the server over*. *Beheerderskaart* (E49, band leader's decision, 22 Dec 2026, P0-29; `store/admincard.go`, `server/admincard.go`, `admincard.ts`; migration 0227 `admin_card`, `admin_card_checks`): the first card of the same view, admin-only, for the second admin who takes the server over (R21) and finds in the app what lives outside the database. *Van de server zelf*, derived on every read and never typed: the public address, the data folder (with the database, `backup.key` and `provider.key`), where the backups are (the folder, the machine with `class:backups` or the operator's stamp) with the last good one, the last Hersteltest (the newer of the folder's and the machine's, passed or failed), the recovery sheet (kept on, by), the machine listener address (`-machines-listen`, or off), managed updates (a management host offers them, the designated admin, the targets) and the admins. *Wat alleen een beheerder weet*, typed: where the server runs, who pays the host and the domain, where compose and `.env` are, where the keys and the recovery sheet are, where the backups really are, the management host (needed only with managed updates), and per linked machine (not this server, not revoked) its owner and who can get onto its host. Every value keeps who wrote it and when (`GET /api/admin/card`; `PUT /api/admin/card {fields: {key: {value, was}}}` refuses the whole save with 409 `stale` when a value is no longer what the page showed, so two admins never overwrite each other). *Never a secret itself*: the card reads no key file, code, token or password, only paths, names, dates and states; a typed value that looks like one (a password or token after a label, a PEM block, groups of four with digits like a recovery code, a long mixed-case run like base64, a long hex or token run) is refused with 400 `secret` and kept nowhere; the audit log `admin_card` holds the field names only. *Klopt, gecontroleerd* (`POST /api/admin/card/check`, audit `admin_card_check`) records who, when, and the admins and machines it saw. *When nobody maintains it*: the card is *checked* only while that check is younger than 180 days and no admin, machine or typed value changed since; otherwise it says *Nog nooit gecontroleerd*, *Gecontroleerd op … door …, maar sindsdien veranderd: …* or *Niet gecontroleerd sinds …: klopt het nog?*, the export marks every typed value *niet gecontroleerd*, and the hand-over check `card` (also in `akkoord admin handover-check`) fails until an admin checks it again or something is still missing; a hand-over to a new admin therefore asks for a check by the new admin. *Kaart downloaden* saves the card as a text file in the admin's language (facts, typed values with who and when, machines, the state), to keep beside the recovery sheet. Tests: `TestAdminCard`, `TestLooksSecret`; e2e `admin` (390 and 1440, a refused password, save, check, the export, 181 days later), `backups` (the facts after a Hersteltest on kluis, kluis's owner and access, no key or code in the card or its export); reach `tweede-beheerder` (3 taps). *Shutdown*: `PUT /api/admin/shutdown {notice ≤600, readonly, final}` (whole days in the server's time zone; read-only today or later, final on or after it; Beheer → Inrichten → Server overdragen of stoppen (`/beheer?tab=inrichten&view=overdragen`) warns under 90 days, the default promise in Onze afspraken), `DELETE` cancels until the last day has passed (409 `{closed}` after; the CLI's `-force` reopens). Announced: `/api/status` carries `shutdown` (phase `announced`/`readonly`/`closed`), every page shows a bar, starting a band and Band aanvragen are closed with the notice (`Paused` for `bands`/`requests`, not shown as the admin's own switch). From the read-only date `BandStatusOf` and `BandLimits` report every band `readonly` with reason `shutdown` and the notice, an overlay that leaves `workspaces.status` untouched, so the usual gate refuses changes while reads and both exports keep working and a cancel restores each band as it was. Reminders (`account_alerts` kind `server_shutdown`, detail is the Dutch text) go to every account in a band at announcement, on the read-only date and a week before the end, once per plan; changing the plan starts them over; a cancel after one went says it does not stop (`shutdown_cancel`, sent by the next sweep, so a CLI cancel is told too). Each one also goes by Web Push to every device with push on, whatever kinds it chose (a short line, path `/ik/account`; an open tab shows it in the app instead), and, when e-mail is ready, to every confirmed address regardless of its notice choices: a security-class mail in the branded template, no unsubscribe link, outside the per-person and hourly limits (band leader's decision, 18 Dec 2026). After the last day `closedGate` answers every request but static files, `/healthz`, `/api/status`, `/api/about` and `/licenties`: the API with 410 `{closed}` (sign-ins included), pages with a closing page (410) showing the notice and the operator's contact. Audit `shutdown`, `shutdown_cancel`. CLI: `akkoord admin shutdown [-readonly D -final D -message T | -cancel [-force]]`, `handover-check`, `export-settings`, `handover -account N -from M`.
- **Logboek** (Beheer → Logboek (`/beheer?tab=logboek`)): `admin_log` (actor, action, target, detail), CLI actions as actor "CLI".

**Overzicht answers "Vraagt de server iets van mij?" first** (K06; UX §4j). At every width the page opens with *Vraagt aandacht* or *Alles in orde*: the queues with their counts (band requests, plan requests, held invites, reports, problems, failed jobs) and the conditions, one row each with a warning sign: every linked machine with a duty that is unreachable or whose certificate expired (by name; the storage machine also when it reports itself unhealthy), *Geen back-up ingesteld*, *Back-up te oud*, and each disk over 80 %. Each row opens the place that answers it (`GET /api/admin` → `attention`: `failed_jobs`, `offline_machines` `[{id, name, since}]`, `disks`, `stale_backup`, `no_backup`). The nudge for a second admin, a planned stop, *Server inrichten* and *Verbinding testen* follow below. No backup set up is an action, never *Alles in orde*.

**Server inrichten: Basis and Uitbreidingen** (E18; band leader's decision, 22 Dec 2026). Below the attention list, *Server inrichten* opens with one **Basis** card: *Adres* (`-public-url` is set and is the address this browser used), *HTTPS* (the request reached Akkoord as secure: TLS, `X-Forwarded-Proto: https` or Cloudflare's visitor scheme; a browser on this computer counts only with a proxy in front), *Proxy* (the request carried proxy headers, `X-Real-IP` among them, from the address in `AKKOORD_TRUSTED_PROXY`, and the last *Proxy testen* passed), *Naam en contact* and *Back-up* (the one backup truth below). Each missing item has its own step: a Beheer control, the manual section (SELFHOST *Eenvoudig*) or the test. The card folds shut when all five are on and opens again by itself when one goes off (a stale backup, a proxy that stopped sending a header). Everything after it is an **Uitbreiding** (song lookup and keys, the catalogue, push, e-mail, recordings and storage, the public agenda), optional: it never keeps the card open, *Uit* is shown as a plain fact and only *Deels* (set up but missing something) is marked. The Machines tab, the *Video en live* card, the *Sporen* card and the machines line on Overzicht stay out of sight until the operator set up a machine listener, a linked machine, S3 or a catalogue machine (`advanced.machines` in `GET /api/admin`) or a Frameworks endpoint or connection (`advanced.video`; Machines also returns then, for video placement); one line points to SELFHOST *Uitgebreid*, a link to `/beheer?tab=machines` still opens the tab, and Inrichten keeps *Video en live* as the place to connect. **What it reads.** `GET /api/admin/basics` returns what this very request showed (the configured public address, the Host header, secure or not, whether proxy headers came, `X-Real-IP`, the connecting address and whether it is the trusted proxy) and the last proxy test. *Proxy testen* opens `GET /api/admin/basics/stream` (the headers of `/api/live`; one event, then another 1.5 s later: a buffering proxy delivers both at once) and sends one 16 MiB upload chunk to `POST /api/admin/basics/check?stream=1|0`; a chunk the proxy refuses is reported with an empty body and the proxy's status. The result is kept in `server_settings` (`basics_check`) with its time and shown as *Getest op …*; it is a measurement, never a setting, and the next test replaces it. **When nobody maintains it.** Address, HTTPS, proxy headers, contact and backup are derived on every visit, so a changed proxy or a stale backup shows at once; only the upload and stream result is stored, always with its date, and it is never shown as current fact without that date.

**One backup truth** (`backupTruth`, `server/datarights.go`). The backups Akkoord makes itself are the source when there are any: a folder on this server (§9, *Backups to a folder*) and a machine with the duty Backups (`class:backups`, §9); with both, each must be recent, and the last good backup is the newest of the two. Otherwise the operator's stamp file (`-backup-stamp`). It answers *none* (nothing is set up), *stale* (older than its limit, never ran, or the folder cannot be written: not mounted, missing, another key's, full), *sheet* (recent, but the recovery sheet of the current `backup.key` is not confirmed, §9 *The recovery sheet*; Overzicht lists it as *Herstelblad nog niet bewaard*) or in order. Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`), Overzicht's attention list, the Back-up item of *Basis* in Server inrichten (which leads to the folder form on the Back-up card, or to the recovery sheet when only that is missing), the operator's notices and the hand-over check (`backup` in Server overdragen of stoppen) all read it, so they can never disagree.

**The server calls its admins** (K06; `server/opsnotices.go`, `store/opsnotices.go`, migration `0131_ops_notices.sql`). The operator opens Beheer (`/beheer`) about once a week. What should not wait that long reaches every admin as a bell notice (`scene_notices` kind `server`), and from there as a browser notification or by e-mail under the kind **beheer** (*Serverpunten*, §10.8, §10.15), as each admin chose:
- a band request waits (`requests`, with the count) and a report waits (`reports`), at once;
- a member's *Probleem melden* waits (`problems`), a band asks for another plan (`plans`) and an invite of a band on invite review is held (`held`), at once (S86);
- a job failed since an admin last opened Bewaken → Verwerking → Mislukt without a filter (`jobs`; the time is `server_settings.jobs_failed_seen`, unix ms). Failed jobs stay listed until retried, so the notice follows what is new to the admins: the first failure tells, more add nothing until an admin looks, and the next failure after that is news again. A job the admin cancelled does not count;
- no backup is set up (`backup_none`), after the server has run a day; the backup is stale (`backup_stale`), at once;
- a disk is more than 80 % full (`disk`, per disk: `db`, `recordings`, `media`), at once;
- a machine with a duty is out of contact (`machine`, with its name) for more than 6 hours counted from its last contact.
- with the optional version check on (§7, *Optional version check*), a release newer than the running one (`version`, with its tag), once per tag;
- a backup that is made but does not open (W94, OPR-2): the weekly Hersteltest of a target failed (`backup_check:failed`, at once), or a target holding backups for over eight days was never tested (`backup_check:never`); the last run could not read every original whose only copy is on a machine, in S3 or at Frameworks, for a day (`backup_away`). *One backup truth* (`backupTruth.need()`) then answers `check` or `away`: Basis shows the backup as not in order with the reason, the Back-up card's strip says *Let op: hersteltest mislukt*, and the hand-over check and stopping the server do not count it as good;
- a module that fails in the background (W94, OPR-5; `moduleConditions`), each once per incident however often it fails: the mail relay refuses since the last good test (`mail`, from `mail_sent`: the newest send that says something about the relay was refused for connect, TLS, login, sender or timeout; told by the bell and push, never by mail); Frameworks failed three calls in a row or refused its token (`frameworks`, from `fw_connector`); an enabled catalogue dataset on this server still fails after 6 hours (`catalogue`, with the dataset); Spotify's token endpoint answered `invalid_client` to the app's own keys (`spotify_app`); a transfer of originals to the S3 bucket kept finding it unavailable for 30 minutes (`s3_down`) or it answered 507 (`storage_full`, label `S3`); a machine store with a duty is more than 80 % full by its own capacity report (`storage_full`, with the machine's name); provider.key no longer opens a stored secret (`provider_key`, below). The modules without state of their own (`spotify_app`, `s3_down`, `storage_full:s3`) are recorded where the failure is seen and cleared where the module works again (`server/opsfaults.go`, `server_settings.ops_faults`, written only at the start and the end of a fault, so a restart never tells the same incident twice). Overzicht's attention list (`GET /api/admin` → `attention.modules`, `backup_check`, `backup_away`) and the Beheer badge count the same. Each lands on its card: E-mail, Video en live, Catalogus, Spotify, Opslag or Machines.
The server checks every 5 minutes and right after an admin-visible change (a request or a report came in, one was handled). **One notice per condition until it is resolved**: `ops_conditions` (key, since, noticed_at) remembers each active condition; a second request while the first waits adds nothing. Once a condition clears its row goes, its unread notices read as done, and the next occurrence is news again. The notice carries a fixed Dutch line, the disk or machine name and the relevant screen (Beheer → Toelaten → Aanvragen (`/beheer?tab=toelaten&view=aanvragen`), Beheer → Moderatie → Gemeld (`/beheer?tab=moderatie&view=meldingen`), Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) or Beheer → Machines (`/beheer?tab=machines`)); never an address, a requester's name or note, a path on disk or a secret. The bell shows it only while the person is an admin; an admin added later hears of the next condition.

*A lost provider.key* (W94, OPR-6; `server/providerkey.go`). `internal/sealed` makes a new `provider.key` when the file is missing, so after a restore of the database alone or a wrong volume the stored secrets (the Spotify app secret, the Frameworks token and signing key, the SMTP relay password from Beheer, members' Spotify links by their `key_id`) no longer open. That is never silent: the start logs an error naming what is lost, the admins get the `provider_key` condition, and the Spotify card (`GET /api/admin/spotify` → `key_lost`), the Frameworks card (`key_lost`) and the E-mail card (`key_lost`) say why they read as not set up, with `akkoord admin backup restore-keys` to put the old key back from the recovery file or the cards to fill in again. The condition ends by itself once every stored secret opens again. Members' links alone are no operator task (each member links again).

*Startup warnings* (W94, OPR-8; `server.StartupWarnings`). The log says at start when no public address is set or it is not an http(s) address, and when `AKKOORD_TRUSTED_PROXY` is not one IP address (a range, a name or a port is ignored): both otherwise show only when Basis is opened.

*Open the item itself* (S86). With exactly one report, problem report or plan request waiting, the condition's label carries its id and the notice's path ends in `&item=<id>`; Beheer puts that item first, marked (`admfocus`), and scrolls to it. With more waiting the path opens the open list. The same holds for Vandaag's Beheer line (`start.go` `adminRole`): one kind waiting opens that kind's place (and with one item, the item); several kinds open Overzicht. `GET /api/admin` adds `first` {problems, plans, reports}: the id when exactly one waits. A held invite opens Toelaten → Uitnodigingen (`focus=admHeld`), failed jobs Bewaken → Taken with `jobs=failed`. Bell, push and mail take it from `store.OpsPath`, the one notice path table.

*Lid aanwijzen* (S86; Beheer → Bands (`/beheer?tab=bands`), a band, `POST /api/admin/bands/{id}/lid {member}`, admin, fresh sign-in). A band with no lid left whose account still exists (§6.7 *Last lid*; `GET /api/admin/bands/{id}` says `no_lid`) shows *Geen lid meer* with its remaining signed-up members (no seat without an account, no waiting request); the admin picks one and confirms. The member becomes lid (coach label off); a band made read-only with `store.OrphanNote` opens again (`reopened`); any other state stays. Refused with 409 `{has_lid}` while the band has a lid, 404 for a member not in the band. Audit `band_lid_appointed` (band and member, who did it). The new lid is told in the bell (band leader's decision, 23 Dec 2026): band notice kind `lid` (migration `0266_problem_reply` widens `notices.kind` in place), *Je bent nu lid van {band}*, which opens the band's page (`/band`); push and mail follow that person's own choices under *requests*, with the same fixed line in their language and the band as title. The band, the member's pages and the plein sweep refresh. A seat without an account is still handed out with `akkoord claim-seat`.

Every action also exists in the CLI (`akkoord admin help`; `deploy/admin.sh` runs it on the host).

Data (migration `0031_admin.sql`): `accounts.admin_at`; `workspaces.created_by_account`, `plan`, `allowed`, `status`, `status_reason`, `status_note`, `status_at`; `server_settings`, `plans`, `band_requests` (codes stored as SHA-256), `admin_log`, `admin_claims`, `band_badges`.

**Band badges** (`band_badges`): built-in *Beheer* (the admins' band; it appears in the directory even when unlisted, as *Contact met beheer*, and connections to it are always allowed), *Officieel*, *Geverifieerd*, plus up to 6 per band in all with custom text (≤ 24 characters) and a line icon from a fixed list. Only admins set them; they are not plans or tiers and grant nothing. Shown in the directory (sortable *Officieel eerst*, filter by badge), on the band page, in spaces' band lists and in *Bezet bij*.

**Anubis in front (optional, ops).** Cloudflare already sits in front of the public host and the request form carries its own proof of work, so Anubis is not needed. Anyone who puts it in front anyway (`BIND`, `TARGET=http://127.0.0.1:8080`, `POLICY_FNAME`, `DIFFICULTY`) must let these through unchallenged; a challenge page there breaks the app, calendars or links:
- `/api/*` (JSON, the live stream `/api/live`, WebAuthn under `/api/auth/` and `/api/account/`, recordings with Range requests), `/sw.js`, `/assets/*`, `/brand/*`, `/manifest.webmanifest`, `/favicon.ico`, `/healthz`, `/.well-known/security.txt`;
- `/cal/*` (the `.ics` planner feed: calendar apps run no JavaScript);
- share links `/s/*`, invites `/i/*` (also `/i/{band}/{token}`), device codes `/d/*`, pairing `/koppel/*`;
- public band pages `/p/*` (§6.5: calendar apps fetch its `.ics`, players its takes with Range);
- a separate media origin, if one is used.

Example `botPolicies.yaml`:
```yaml
bots:
  - name: akkoord-app
    path_regex: ^/(api|assets|brand|cal|s|i|d|p|koppel)/
    action: ALLOW
  - name: akkoord-files
    path_regex: ^/(sw\.js|manifest\.webmanifest|favicon\.ico|healthz|\.well-known/security\.txt)$
    action: ALLOW
  - import: (data)/meta/default-config.yaml
```
Anubis's difficulty counts leading zeros (default 4, about 16 bits), the same order as the form's default.

### 6.5 Version, licences, Over Akkoord and the broadcast (Dec 2026)

**Decisions around the app** (16 Dec 2026): what surrounds the product, namely the project's front door, transparency, data rights and operator tooling. This section and §6.7 implement them.

- **Over Akkoord** (`/over`, `/afspraken`, `/nieuw`, public): version, licence and third-party notices (`/licenties`, generated by `make notices`), contributors (*Met dank aan*), the source link, who runs this server and how to reach them, and *Steun Akkoord* links that the admin of a server can hide or replace. *Onze afspraken* states fixed values: no ads, no tracking, no AI training on your songs, lyrics never public, your data is yours. *Als het stopt* states the shutdown terms (default: notice, read-only rather than deleted, download until the last day).
- **Self-hosted fonts:** Archivo and Inter ship in the binary (`web/fonts/`); no request to a font CDN.
- **Front door** (rebuilt 20 Dec 2026, J63): one long landing page at `/` for visitors who are not signed in (UX §3), in the interface language: the private band space and the Scene, a week with a fictional band, ten examples (seven folded on a phone), including a server-rendered scat example with placeholders for private lines, who is who, seven ways in (an invitation, a fan door to the Uitagenda and Luisteren without an account, a musician invite, *Band aanvragen*, *Avond aanvragen*, a device code, self-hosting), Onze afspraken with a short privacy note, self-hosting and questions. It speaks for this server: the operator's name, *Band aanvragen* only while requests are open, and the next public gigs from the same server's public agenda (`GET /api/uitagenda`, at most four, the fields of `/uitagenda` only, `{on:false}` when it is off). No external request; links go to this server's existing pages or the repository. Deep links go straight to the app with the sign-in dialog. The repo has a README, CONTRIBUTING (public-domain dedication and a Signed-off-by line), SECURITY.md and SELFHOST.md.
- **Data rights:** *Mijn gegevens downloaden* exports everything the person authored or uploaded. **Account deletion** removes personal recordings and unshared photos and videos. The band keeps its shared work under the member's name or *Oud-lid*. Sign-in methods, devices and sessions are removed and the account can never sign in again. The band export is a separate lid-only download.
- **Operator tooling:** policy pages (`/privacy`, `/huisregels`, `/cookies`) from built-in templates the admin can edit, a server-wide broadcast and maintenance bar, *Wat is nieuw* from a Dutch changelog in the binary, *Probleem melden* to the admin, and server health (disk use, backup age, version) in Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`).
- **Gaps for gigging bands**, built since: bulk import, a *Draaiboek* with set times, a stage plot and input list, and a tuner.
- **Federation** between self-hosted servers is long-term work; see [TOPOLOGY §12](TOPOLOGY.md#12-federation).

**Version.** `internal/version.Version`, set at build time with `-ldflags -X` from `deploy/version.sh` (the nearest tag via `git describe`, else the commit date plus a short hash, `2026.12.16-3faf1e5`, with `-dirty` for uncommitted changes) by the Makefile (`run`, `build`, `build-linux`) and `deploy.sh`; a plain `go build` says `dev`. Shown by `akkoord -version`, `/healthz` (`ok <version>`), `/api/status`, `/api/about` and Over Akkoord. Go `TestVersionLdflags`, `TestVersionScript`.

**Third-party notices.** `make notices` (`cmd/notices`) writes `web/notices.txt`: the Unlicense, Go's licence (runtime and standard library), and every licence file (LICENSE*, COPYING, NOTICE, PATENTS, AUTHORS) of each module linked into `cmd/akkoord` for linux, darwin, windows and freebsd targets, plus `web/fonts/OFL*` when fonts are bundled. The header records go.mod's SHA-256; `TestNoticesFresh` fails when go.mod changed without regenerating. It also writes `web/contributors.txt` (commit author names, no addresses, bots left out) for *Met dank aan*. Both are committed and embedded. `/licenties` serves the notices as text, plus the chord catalogue's CC BY-SA attribution when the catalogue is built in (§IMPORT).

**Over Akkoord** (`/over`, `/afspraken`, `/nieuw`; public, no session): `GET /api/about` gives the version, the source URL, the operator (name and contact, both optional; `null` when unset), the *Steun Akkoord* links (the project's GitHub Sponsors and Liberapay by default; hidden; or up to 4 custom http(s) links), the shutdown terms in effect, whether the catalogue is built in, and the contributors. Admins edit them in Beheer → Publiek → Server en steun (`/beheer?tab=publiek&view=informatie`) (`GET`/`PUT /api/admin/about`): `server_settings` keys `operator_name`, `operator_contact`, `support_mode` (`""` | `hidden` | `custom`), `support_links` (JSON), `shutdown_terms` (empty = the built-in default `store.DefaultShutdown`: 3 months' notice, read-only rather than deleted, download until the last day, self-host). The values on Onze afspraken (no ads, no tracking, no AI training, lyrics never public, your data is yours) are fixed text in the app, not settings. Nothing is fetched from elsewhere; the Steun links are plain `target=_blank rel=noopener` links. No migration: everything lives in `server_settings`.

**Wat is nieuw.** `web/changelog.json` (Dutch, band-facing, newest first; `{id, date, title, items}`; `TestChangelog` checks order and ids), embedded and served at `/api/changelog`. `/api/status` carries the newest id (`news`). A device remembers the newest id it has seen (`localStorage akkoord.nieuw`): on a first visit it just stores it (no backlog); when the server's newest differs, a signed-in member gets one *Nieuw in Akkoord: …* card (*Bekijken* / close). The /nieuw page marks the entries above the last seen one. Publish an entry only when a musician can do something worth announcing or needs to act on a change affecting their work, access or privacy. Group related changes by what the reader can do, in at most three short Dutch points. Skip homepage copy, rearranged controls, routine fixes and operator work. Preserve the latest published ID during editorial cleanup so a rewrite does not trigger a notification.

**Broadcast and reload bars.** `GET /api/status` (public, `no-store`): `{version, build, news, notice}`. `notice` is one server-wide message with an optional end (`notice_msg`, `notice_until`; an ended one is `null`), set in Beheer → Publiek → Server en steun (`/beheer?tab=publiek&view=informatie`) (`PUT /api/admin/notice {message, until}`, admin and fresh sign-in, audit log `notice`/`notice_clear`) or by `akkoord admin notice -message … [-minutes N]` / `-clear`. A change is pushed to every open stream as `changed`/`status` (all tiers); a CLI change is picked up by a 5-second watcher. `deploy.sh` sets *Akkoord wordt bijgewerkt* with the running binary (15 minutes, so it ends by itself if the deploy stops half-way), waits 6 s, and clears it with the new binary once `/healthz` answers. `build` is a hash of the app page and the hashed asset names (not the version: a Go-only deploy needs no reload); the page carries its own in `<meta name="akkoord-build">`. Pages check `/api/status` on load, on every live (re)connect (a restart), when they become visible, every 2 minutes and on the `status` event; a different build shows *Nieuwe versie beschikbaar* with *Herladen*.

### 6.6 The band page, the public band page and the Muzikantkaart (Dec 2026)

Band leader's decision, 16 Dec 2026: Akkoord stays a walled garden for signed-in people, with a few opt-in public features such as a band's public profile with chosen recordings and streaming links (docs/SOCIAL.md §6). Agent P of the social build, docs/SOCIAL.md §9. Migration `0033_band_page.sql`.

**The shared profile.** Band → Bandpagina (`/band/bandpagina`) saves the town, region, genres and bio together. The editor sends `profile_rev` and a stale save returns 409. Migration `0168_band_identity` keeps existing guide text and booking regions independent until the band explicitly adopts the shared fields in each setting. The guide reads the bio and genres through `band_guide`. The town stays in the guide. Boekbaar reads only the region from the profile and retains its own kinds, contact and fee settings. Clearing the region while a linked booking offer is active is rejected. Listing, booking and public page switches are independent. None is enabled by editing the profile.

**The band page (signed in).** Band → Bandpagina (`/band/bandpagina`) (`web/src/app/bandpage.ts`). Next to the bio (`workspaces.bio`) and the directory entry (`band_profiles`): a **region** from the one fixed list of 37 Dutch city regions (`internal/server/regions.go`, served at `GET /api/regions` and read by `web/src/app/regions.ts`, which keeps no copy; the same list for band pages, the Muzikantkaart, pleinen and scene events; `TestOneRegionList`), up to 6 **genres**, and **links** (Spotify, Bandcamp, YouTube, Instagram, website): http(s) only, a named service only on its own host, never fetched, embedded or previewed. A lid chooses an audience for **confirmed** gigs (*Laten weten*, below) and published takes (on the page for signed-in bands, optionally *Openbaar*): the editor lists only the takes on the page; *Take kiezen…* searches the rest (`GET /api/band/page/takes?q=&limit=`, lid only, the band's published takes only), and a take's own menu in Opnames puts it on or off (`band_page` on the recording). Other bands see it on `/scene/bands/{id}` (Scene → Gids → Bands (`/scene/bands`)) when the band is listed in the directory or shares a space with them (not when blocked): bio, region, genres, links, shared gigs, pinned takes (played through `GET /api/directory/{id}/takes/{take}/audio`, which re-checks the card, the pin and that the take is still published) and the admin badges, and *Wie spelen er*: the members who show their name (below). Lid-only: `PUT /api/band/page`, `/gigs/{id}`, `/takes/{id}`, `GET /api/band/page/takes`; every member decides on their own name and picture (`PUT /api/band/page/name`).

**Wie spelen er** (U57, 19 Dec 2026; migration `0119_band_page_photo`). Under Band → Bandpagina (`/band/bandpagina`) each lid or invaller ticks, for themselves only, *Mijn naam op de bandpagina* (with their roles) and then *Mijn foto erbij* (`band_page_names.photo`, off by default, only with the name; unticking the name clears both). The picture is their band-member avatar of this band, never an account-level one; without one the page shows initials on the member's avatar colour. Both show on the signed-in band page (`GET /api/directory/{id}` `names`, picture at `/api/directory/{id}/members/{member}/photo`) and on the public page when it is on (`/p/{slug}/member/{id}/photo`). Each picture route re-checks both ticks and the member's tier and answers `private, max-age=300`, so unticking takes effect within minutes. The signed-in page shows the same list because whoever agreed to an anonymous audience agreed to signed-in bands too.

**Edited in place** (U63, 19 Dec 2026, band leader's decisions; migration `0120_band_questions`). Band → Bandpagina (`/band/bandpagina`) shows the page as visitors (or, with *Bekijken als*, signed-in bands) see it, with a pencil per block (the hero: logo, group photo, bio, region, genres; takes; gigs; Wie spelen er; links; Vraag het de band) and the visibility switches on the blocks and items themselves; what a visitor would not see is dimmed. On each confirmed gig, *Laten weten* asks *Wie mag dit zien?* once. Saving retires any old page mark under the same lock as the event and Scene revisions. A Scene announcement reaches the signed-in band card. A public announcement also reaches the enabled public page and calendar. Both use the same projection, excluding the private planner place, notes and set details. A **group photo** (`workspace_photos`, lid only, `PUT /api/band/photo`; location and other metadata stripped like session photos) sits next to the logo in the hero, behind the logo's switch.

**Vraag het de band.** A form on the public page (`POST /p/{slug}/vraag`, `internal/server/publicquestion.go`; on by default with the page, switched with `show_ask`) takes a name, a way to reach the person (an e-mail address or a phone number), a date or period and a question. No e-mail address of the band is on the page. Guards: a signed form token at least 4 s and at most 2 h old, a honeypot field, 3 a day per client (in memory, IP never stored), 10 a day per band and 200 a day per server, and the public rate limiter; no captcha, no external service. The question is kept in `band_questions` for 90 days or until a lid removes it; Algemeen (the band's own channel, lids and invallers) gets a card `{kind: vraag}` from *Bandpagina* that resolves to the details only in a band-scope channel, and lids and invallers a `vraag` notice that carries no visitor text.

**Vraag deze muzikant** (E59, migration `0225_musician_questions`). The public musician page `/muzikant/{slug}` carries the same form (`POST /muzikant/{slug}/vraag`, `internal/server/musicianquestion.go`), on by default with the page and switched with `musician_cards.show_ask` in Ik → Muzikantkaart (`/ik/muzikantkaart`) → *Openbare pagina*. Same guards and limits as Vraag het de band (10 a day per musician; the 200 a day per server counts both forms). The question is kept in `musician_questions` for 90 days or until the musician removes it (*Weghalen*). A musician has no band channel, so it lands in Ik → Muzikantkaart (`/ik/muzikantkaart`) → *Vragen via je pagina* (`#mkVragen`) (`GET /api/me/muzikantkaart/vragen`, `DELETE …/{id}`, with call and mail links to the contact the visitor left) and a `vraag` notice in the person's own bell (`scene_notices.question_id`, deleted with the question). Push and e-mail say only "Een vraag via je muzikantenpagina", never the visitor's name, contact or words.

**The public band page** `/p/{slug}` (`internal/server/publicpage.go`). Off by default. A lid switches it on and chooses what shows: bio, links, the logo (and the group photo with it), Vraag het de band, public gigs (with `/p/{slug}/agenda.ics`), takes marked *Openbaar*, and photos of the night (the newest three nights, each with its own page `/p/{slug}/avond/{key}`). The slug is fixed the first time it goes on.
- *Openbaar* takes: published takes only (whole takes, never a recording, chapter or session), only with *eigen werk / we mogen dit delen* ticked, after a warning that sung words are audible; revocable at any time. Served from `/p/{slug}/take/{id}?e=&t=`: a URL signed with the per-server secret (HMAC-SHA256, valid about 6 hours), Range requests, `no-store`; every request re-checks the page, the *takes* switch and the mark.
- *Photos of the night* (`internal/server/publicphotos.go`, `internal/store/publicphotos.go`; migration `public_photos`; on with the page, switched with `show_photos`). In a night's album a lid taps *Op de bandpagina* and picks up to 12 photos that are shared, ready and without a warning (videos never), with one question per photo, *Wie staat er herkenbaar op?*: *Alleen wij*, *Ook anderen, ze vinden het goed* (both live at once) or *Ook anderen, vraag het ze* (the photo waits). One tick per save (*Wie herkenbaar op deze foto's staat, vindt het goed …; geen leesbare songtekst of setlijst*); the server refuses without it (`rights`), during probation or a freeze, for an invaller or aanhang, and a caption (one line, ≤ 140) that quotes a band song (`quotesAnySong`). Lids and invallers get one bell notice (`notices.kind = 'fotos'`, never push or mail). Every lid, invaller and the uploader takes a photo down in one tap (`DELETE /api/media/pagina/foto/{id}`): 404 at once, *Weggehaald door …*, and only that person puts it back; nobody else can pick it again. A photo that waits gets a consent link `/toestemming/{code}` (SHA-256 of the code stored, 14 days, `noindex`, `no-store`, no image in its preview): opening it answers nothing, a signed form posts *Ja, mag openbaar* or *Liever niet*; after a yes it can only send a request; silence stays *Geen antwoord* and never counts as yes. *Sta jij hierop?* under every public photo (`/p/{slug}/avond/{key}/{n}/verzoek`; form token 4 s–2 h, honeypot, 3 a client a day, 20 a band a day) only notifies the band with the photo, message and contact; the photo stays until a lid taps *Weghalen* or *Laten staan*; one notice per photo per 30 days, later ones only count. Requests are deleted after 90 days. A night has a random 10-character key (no date or id) and its own page `/p/{slug}/avond/{key}` (scroll-snap strip, `og:image` the first photo, *Terugkijken* when a public replay of that night exists, a strip under that replay); images `/p/{slug}/avond/{key}/{n}.jpg` and `{n}.t.jpg` are the re-encoded 2048/480 px copies (no metadata), `private, max-age=300`, `noindex`; the original is never served. The page shows the newest three nights, older ones under *Eerdere avonden*; nothing expires. The place of a night shows only when that gig itself is public; the photographer's name only with their own name tick. A deleted or unshared photo is gone at once (trigger); when its planner event goes, the night keeps its key. Nobody has to keep it up: no sweeper, no deadline, no reminder; a lock stays when its holder leaves the band (a lid can take the whole night down, never lift the lock).
- *Perskit* (E98, band leader's decision C29, 22 Dec 2026: venues stay without an account; `internal/server/presskit.go`, `presskitpage.go`; migration `0248_presskit`). One link next to the public page, `/p/{slug}/perskit`, for venues, festivals and press: off by default, so nothing becomes public by default; when a lid switches it on, the app ticks only the parts the public band page already shows and that have content (bio, photo and logo, public releases, public replays; S43), and the stored picks start all off for a band that never switched it on. In Band → Bandpagina (`/band/bandpagina`), block *Perskit*, a lid switches it on (`PUT /api/band/presskit`, lid-only) and ticks parts: *Stukje* (the bio), *Foto's* (group photo and logo with download buttons, served by `/p/{slug}/perskit/photo` and `/logo` only while ticked, short-lived cache; plus the photos of the night already on the public page under their own consent rules), *Uitgebrachte nummers* (public releases, signed player URLs as on the page), *Live terugkijken* (the newest three public replays), *Podiumplan* (the band's saved stage plot: people by their roles in the visitor's language, an input's *Wie* is its role, never a member's name) and *Contact* (a typed booking line, at most 300 characters, dated *Bijgewerkt op …*, and the public question form when it is on). A part shows only when ticked and when it has content; with nothing to show the page says so. Only the picks and the contact line are stored (`band_presskits`); everything else is read at each request, so a withdrawn release, a removed photo or a deleted plot disappears at once and nothing needs upkeep. The public page links it (`#kitLink`) only while it is on; it is a 404 whenever the public page is (off, hidden, not allowed). No script, the public CSP, the visitor's language (Accept-Language and the switch), `noindex` unless the page is *vindbaar*, its own link preview (*Perskit · {band}*, the band card, the bio only when ticked) and a print stylesheet (no players or buttons, the kit's address and the links written out, blocks kept whole). *Clip* (W75, band leader's decision 24 Dec 2026; migration `0273_presskit_clip`, columns `clip_kind`, `clip_id`, `clip_start` on `band_presskits`): a lid picks in the same block one public source, from one of the band's public releases, a take marked *Openbaar* on the public page or one of the band's public replays, and the second it starts at (`PUT /api/band/presskit` with `clip_kind` `release`|`take`|`replay`|`''`, `clip_id` (a replay: its stream), `clip_start`; a new pick must be public at that moment, else 422). It plays as-is (M63, band leader's decision 25 Dec 2026; migration `0279_presskit_clip_asis` widens `clip_kind`): no cut, no cap, no copy; audio as audio, video as video. While the kit is on, the kit (`#kitClip`, first block) and the public band page (`#pubClip`, under the bio) play it from the chosen second to the end: audio through the source's own signed public route with a media fragment `#t=start`; a video release (while its public video plays via Frameworks for a signed-out viewer) or a public replay as video, through *Bekijk de video* to its public watch page `/kijken/{key}?t=start`, which starts a replay at that second (public video only via Frameworks, rule 5), and a video release also keeps its sound as the player in the page. No new file, no new public path, no new Frameworks object, never song text; print writes the title and the links out. Only the pick is stored: whether the source is still public is read at each request, so a withdrawn or hidden release, a take no longer *Openbaar*, the public page's takes switched off or a replay withdrawn or past its date drops the clip from both pages at once, and the editor says so (*niet meer openbaar*) until the lid picks another or *Geen clip*.
- Never song text, chords text, setlists, event notes, private recordings, or member names, unless a member ticks their own name (then their name and roles, and their picture only with its own tick).
- Layout (U57): the hero with logo or initials, region, genre chips and the members' faces; links as pills with a line icon drawn by the page (nothing loaded from the services); gigs as a timeline with a date block; public takes with a static SVG waveform from the take's stored overview peaks (64 bars, decorative) above the native player.
- Rendered on the server with `html/template`: no app bundle, no script, no external resource, system fonts, the brand mascot from `/brand/`, Dutch, OpenGraph tags, a link *Muzikant? Log in*. The poster template in `publicposter.go` gets the same filtered view as the metadata. Previews use a card made on the server (`GET /p/{slug}/og.jpg`, 1200×630 JPEG, `bandcard.go`, O10): the group photo cropped to fit, else the logo on the release card's sleeve, else that drawn sleeve, each only while the logo switch shows them, so the card follows the band's own choice without anyone maintaining it; `?v=` names the picture's version, so a new photo gets a new URL in a chat app's cache. A chat app shows a large card only from 600×315; the app icon gave a bare link. Aanhang access stays invitation-only. Neither the poster nor the public agenda accepts anonymous invitation requests (a question through Vraag het de band is not one). CSP `default-src 'none'` with only images, media and inline style from the page itself. The service worker leaves `/p/` alone.
- `noindex, nofollow` (meta and `X-Robots-Tag`) until the band ticks *vindbaar voor zoekmachines*; the `.ics` and takes are always `noindex`.
- **Calendar entries name their zone** (O10). The band feed (`/cal/<token>.ics`), the personal feed, `/p/{slug}/agenda.ics` and `/uitagenda.ics` write `DTSTART;TZID=Europe/Amsterdam` and `DTEND` (the set's end when the gig has one, past midnight the next day; else three hours later) with one `VTIMEZONE` for that zone, the zone push and mail use for the planner's wall-clock times. A floating time shifted on a phone in another zone; `DURATION` alone left the end to the app. Each entry has a `URL` back: the date in the band (`/b/{slug}/afspraak/{id}`; for aanhang the planner on that date) in the band and personal feeds, `/scene/{id}` for a scene event, Ik → Mijn agenda (`/ik/agenda`) for an invalbeurt, the band page for its public gigs. A day part without a start time stays an all-day entry.
- Its own rate limiter: 60 requests a client a minute, each request counted (429 with `Retry-After`). The server counts only misses (an answer of 400 or more), 1200 a minute; once they reach it, only the clients that missed this minute wait, so the visitors of a page that goes round never fill the ceiling for everyone else (W98). The images a page embeds (logo, group photo, member photos, press kit pictures, release covers, night photos and their thumbnails) count against a budget of their own, 600 a client a minute and 12000 for the server (W89, `rateLimit.image`), so a photo-rich page never uses up a visitor's page views; so does audio, every range and seek request included, 1200 a client a minute and 24000 for the server (W92, `rateLimit.media`); content-hashed bundles and fonts are static files outside these budgets. Over a budget a visitor gets a short page in their language that says when to try again and reloads by itself a little after; an `/api` route gets JSON `{error, retry}`; both with `Retry-After` (`busyPage`). The watch page counts per viewer and per stream, not per address, because a room on the venue's wifi is one address (W92, `server/watchlimit.go`): pages 600 a minute per address and 12000 for the server; status and chat polls 120 a minute per viewer (a signed random cookie the page sets, kept in memory for the minute), 600 per address without one, 60000 per stream and 240000 for the server.
- `-public-pages=false` (server flag, default on) and a plan with `may_public = 0` (Beheer → Plannen (`/beheer?tab=plannen`), *Openbare bandpagina*) switch every public page off (404) and refuse switching one on (403 `{refused: server|plan}`).
- Unknown, off and refused pages give the same 404. Threats: §6.3's table (scraping, hot-linking, enumeration).
- Gigs marked *Openbaar* here are also on the server's public agenda `/uitagenda` (§7.0.3), with the band page's region instead of the place.

**The Muzikantkaart.** One per account (`musician_cards`), off by default, edited in Ik → Muzikantkaart (`/ik/muzikantkaart`, `web/src/app/muzikant.ts`): a name, instruments, region (the same list), genres, availability *typed by the person* (nothing from the planner), a short text, and the bands to show (default none; a band the account left disappears). Others see it only signed in, as lid or invaller (`GET /api/muzikanten`), in Bands zoeken → *Muzikanten* and anywhere that calls `musicianCard()`: initials on a colour, and never a band that was not ticked. Ik → Muzikantkaart (`/ik/muzikantkaart`) previews the card as others see it while it is edited (U57). The page is split by moment (P0-30): *Gevonden worden* (the card, the invallerlijst, *Nummers die ik ken*, own Prikbord posts) and *Eigen werk* (live, releases, posts, videos); questions to stand in are answered in Scene → Voor jou (`/scene`). For someone in no band the card's instruments are the answer to "what do I play": `/api/me` returns them to that person only (`card_instruments`, also while the card is off) and the grips follow them. *Foto tonen* (`show_photo`, migration 0036, off by default) shows the member avatar of the first band shown on the card instead, through `GET /api/muzikanten/{id}/photo` (lid/invaller, not to someone who blocked the person, `private, max-age=300`); never an account-level picture. A card can also hold the person's own recordings, releases and posts, be followed, and have an opt-in public page `/muzikant/{slug}` (§7.0.5); the person alone sees the follower total, nobody sees who.

**Scene → Gids (`/scene/muzikanten`).** Muzikanten and Bands have independent list, board and map preferences per account. Both can filter by region. Musicians can be filtered by instrument and by an explicit `#invaller` in the availability text that the musician can add or remove in the card preview. The directory uses only visible card data. Neither the opt-in list nor a person's schedule is consulted (`10.11).

The card editor offers instruments from the band profile (the selected instrument and usual roles) or an explicitly chosen account instrument. Adding one to the draft is optional. The same suggestions supply unchecked rows on the stand-in list alongside card instruments. Neither action changes the other list, enables matching or shares the card.

**The page per musician** (U65, band leader's decisions 19 Dec 2026; migration `0121_musician_page`). `/scene/muzikanten/{id}` in Scene, for whoever may see the cards, never public: the card (from `GET /api/muzikanten/{id}`, the same card and the same rules as the list: on, not in memoriam, only ticked bands, the picture not to someone who blocked the holder), the bands on it, the open prikbord posts of those bands that the viewer may see (a person's own *Beschikbaar* stays anonymous, §10.9, so it never shows here), *Volgen*, *Melden*, and:
- **Niveau per instrument** (`levels_json`, optional, empty by default): per instrument on the card one of four steps in words, *Aan het leren*, *Speelt mee*, *Speelt op podia*, *Ervaren* (stored as `leert|speelt|podium|ervaren`, never a number), and a line of its own (≤ 60, "tweede stem"). The list shows the step as dots beside the instrument, the page the words.
- **Zo klinkt het** (`sample_release`): one live release of a band on the card (lid or invaller there) whose audience, as the release rule reads it now, is scene or public. Played through `/api/releases/{id}/audio`, so the release rule (§7.0.5) decides per viewer; it disappears when the release is withdrawn or hidden, its audience narrows, or the band leaves the card. Alternatively, select a direct upload (`sample_recording`) or a private recording retained after departure (`sample_own`, migration 0156). A card selects at most one sample. Selection and playback both verify that the recording still belongs to this account and has no band. The two stores have independent ids. A foreign key with `ON DELETE SET NULL` clears a deleted selection.
- **Mijn opnames** (U71, band leader's decision 19 Dec 2026; migration `0125_card_recordings`, `internal/server/cardrec.go`): a solo or practice recording that belongs to the card's account, never to a band. Uploaded in Ik → Mijn opnames (`/ik/opnames`) (*Opname toevoegen*) with the recordings' chunked upload and sniffing; with ffmpeg the server measures it, draws an overview waveform and makes a listening copy with the metadata stripped (`-map_metadata -1`, as every listening copy now); without ffmpeg an mp3 or wav plays to others with its ID3/APE tags or extra RIFF chunks cut out on the fly, and other containers cannot be chosen until a listening copy exists. The original is placed under the recordings data class (§9: the server's recording policy, the S3 bucket or the machine holding `class:recordings`); the listening copy stays local. Private to the account until chosen as Zo klinkt het; then `GET /api/muzikanten/{id}/opname` plays it to whoever may see the card (signed in with a home, the card on, not in memoriam, no person block either way), never cached. A quota per account (`card_quota_mb`, default 200, `akkoord admin set -card-quota-mb`). Deleting one recording, account deletion and an abandoned upload (a week) delete the rows and files and retire a remote copy through a `recording_copies` tombstone. *Kaart verwijderen* (`DELETE /api/me/muzikantkaart`, K14) deletes only the card: the recordings are the account's, so they stay under Ik → Mijn opnames (`/ik/opnames`), private again (Zo klinkt het went with the card), and a new card may choose one again. Every delete here asks in the app's own dialog (`modal`), which names what goes; *Uitzetten* is offered there as the way to be invisible without losing anything. A personal upload can also be released on the musician’s channel (§7.0.5).
- **Contact** (lid and invaller: `POST /api/contact` is a player's route): `{card, text}` goes to the holder's invallerlijst profile (else their first lid or invaller profile, else their home) with every rule of a contact request (closed, blocks dropped silently, rate, already in touch). The sender sees the card's name (`contact_requests.to_label`), never the band behind that profile.
- **Vragen om in te vallen** (a lid of the viewer's band, §10.11) on the page and on every card in the list.
The personal export includes the card, its audio originals and page data.
Videos are in the media export. See [the archive contents](#67-data-rights-and-operator-pages-dec-2026).

### 6.7 Data rights and operator pages (Dec 2026)

Decided 16 Dec 2026 (§6.5, *Decisions around the app*): policy pages reflect the real data flows. Members can report problems to the admin, who sees server health in Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`).

**Mijn gegevens downloaden** (Ik → Instellingen → Je gegevens en hulp (`/ik/instellingen#gegevens`); `GET /api/account/export`, any tier, `personalRoutes`). A zip streamed from the server (`archive/zip` straight to the response, revision texts a page of 200 at a time, files copied from disk with `Store`): `README.txt`, `account.json` (account dates, username, whether a recovery phrase is set, passkeys by name and dates only, devices by coarse label and dates, settings), `bands.json` (memberships, tier, instrument, roles, joined/left), `liedjes.json` + `liedjes/<band>/<titel>-<id>/<rev>.txt` (every revision the person saved), `berichten.json` (own messages, not deleted ones), `beschikbaarheid.json`, `collecties.json` (personal collecties), `inkt.json` (own ink layers: band, title, artist, strokes; never song text), `opnames.json` + the originals of own recordings (private ones too; condensed children are left out), `fotos-en-videos.json` + own originals, `eigen-opnames.json` + `eigen-opnames/<id>-<naam>.<ext>` (own recordings on the Muzikantkaart: name, `created_at`, `day`, duration, which one is *Zo klinkt het*; the original streamed wherever its placement keeps it, local, S3 or a machine, else `missing`; `TestMyExportCardRecordings`), `muzikantkaart.json` (the own Muzikantkaart as filled in: shown, name, instruments with levels, region, genres, availability, about, ticked bands by name, show_photo, Zo klinkt het by kind and name, updated_at; never who follows or viewed it), `muzikantpagina.json` (page settings, releases, posts, cards followed, saved releases and credits), `profiel/foto-<band>.*`. Only rows the person authored, uploaded or answered: never another member's recording, message or revision; never hashes, keys or tokens (`TestMyExportOwnDataOnly`). Authored rows are found by account, not by member: messages, message reactions, conversations, recordings, media, revisions and the Wie betaalde wat rows carry the account next to the member they were made as (`author_account`, `owner_account`, …; migration 0108, kept in step by triggers on insert, seat merge and reclaim), so a person's songs, messages, recordings and photos stay in their export after their member row in a band is gone (`TestMyExportByAccount`).

**Account verwijderen** (Ik → Instellingen → Je gegevens en hulp (`/ik/instellingen#gegevens`); `GET /api/account/delete` says which bands would lose their last lid and lists `bands` (each membership but a waiting one: name, slug, tier, the person's name there, and for a lid or invaller the songs with their ink), `POST /api/account/delete {confirm:"verwijderen", orphan_ok, bands:{<band id>:{name, ink:{<song>:choice}}}}`). Needs a fresh session (`Fresh`, as for credential changes; 403 `{reauth}`), the typed word, and the dialog offers *Download je gegevens eerst* (the personal export holds `inkt.json`, the person's ink layers, which is what *Meenemen* keeps). What it does (`store.DeleteAccount`, one transaction):
- **the farewell per band first** (U15, the same choices as the Vertrek, §10.2b): a lid or invaller gets a finished departure with their ink choice per song (`keep`, the default; `give`; `take`) and becomes `oud-lid`, so the Kroniek shows their joining and leaving and kept parts carry their name. Per band the person chooses whether their name in that band's history (songs, revisions, messages, recordings, kept parts, a space's "accepted by") stays or becomes `Oud-lid` (`name: keep | oud-lid`; `members.display_name`, `band_parts.label`, `space_bands.accepted_name`). An omitted band keeps the member's name and ink by default. A choice about another band, a song without the person's ink or an unknown value is 400 `ErrBadFarewell` and nothing happens;
- passkeys, password and username, recovery phrase, link code, WebAuthn handle and challenges, sessions (every device signed out), pairings, alerts, account settings and open join requests are deleted; the admin flag goes;
- every membership then ends (`members.removed_at`): a deleted account is in no band, so nothing that asks "is this person still around" (gesprekken, votes to wake, reclaims, the invallerlijst) sees them; their invite links and profile picture go, as when a lid removes someone;
- open reclaims of or towards the account are cancelled;
- `accounts.deleted_at` is set and `newSession` refuses a deleted account, so no flow (password, passkey, phrase, device code, reclaim, link) can sign it in again;
- songs, revisions, messages and shared uploads stay with the band. The account's recordings, including those for the Muzikantkaart, and its unshared tray files are deleted. This includes never-shared private rounds still in a band.

*Last lid.* A band where the person is the only lid answers 409 `{last_lid:[{name,slug,others}]}`. The dialog explains: make someone else lid first (Band → Leden (`/band/leden`)), or tick that the band may become read-only (`orphan_ok`): it gets `status=readonly`, reason `admin`, note `store.OrphanNote` (*geen lid meer*), and an `band_orphaned` entry in the admin log, so the admin can reopen it. A band with two lids has no guard. The membership still ends as oud-lid with a finished departure.

**At the request of next of kin** (Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`) → *Verwijderen voor nabestaanden…*; `POST /api/admin/accounts/{id}/delete {confirm:"verwijderen", note}`, admin, fresh session). The same `DeleteAccount` with everything kept (name and ink) and `orphan_ok`. The note (who asked and how it was checked; no contact details, at most 300 characters) goes into the admin log as `account_delete_kin`. Not for the admin's own account (409). Go `TestAdminDeleteKin`.

**Band → Instellingen → Gegevens (`/band/instellingen#exporteren`)** (`GET /api/band/export`, `lidOnly`; a read, so it works in a read-only or resting band). This is the one band export: the old `GET /api/export` (Rusten's "Alles downloaden", once a thinner zip for lids and invallers) is an alias that answers with the same zip, under the same lid-only rule, since the zip includes the planner and played log. One zip, streamed like the personal export (`server/export.go`, `bandExport`): `README.txt`, `index.json` (band, members by name/tier/roles/joined/left, songs, revisions with author and parent, setlists, planner events, the played log, recordings and media with each row's file), `liedjes/<titel>-<id>.txt` (the head) and `liedjes/<titel>-<id>/versies/<rev>.txt` (every revision), `opnames/` (originals of the recordings and published takes with `visibility='band'`; never a private round), `fotos-en-videos/` (shared, ready originals), `bandafspraken.txt` (the accepted version; `agreement` and `resting` in `index.json`). Files missing on disk are listed with `missing: true`. This v1 download is for reading. It lacks unique persona IDs, arrangement relationships, attachment bytes and file digests.

**Offline transfer preview.** `akkoord preview-band [-sha256 HEX] bundle.zip` checks a synthetic `akkoord-band-bundle` v2 package. The separate test fixture in `internal/transfer` is the only producer. The command opens no target database, writes no files and performs no import or redirect. Backup recovery remains a separate operation. Supply the independently obtained SHA-256 of the exact `manifest.json` bytes to compare them. Otherwise the JSON report says `unverified`. A digest match alone cannot establish consent, origin or the current state of a withdrawn link.

The preview accepts the binary’s exact schema, compact manifest encoding from `internal/transfer/format.go` and regular ZIP32 entries (`manifest.json` and `blobs/<object ID>`). Limits are 8,192 entries, 2 MiB each for manifest and directory, 2 GiB per file and under 4 GiB total on disk and expanded. It checks ordered set pins, forks, revision ancestry, owners and exact delivered bytes. It reports counts and source-declared omissions. Resolve conflicts at the source and produce a new snapshot. Each person would need an explicit claim. Private material and cross-band history stay behind. No preview grants access.

**Policy pages** (`/privacy`, `/huisregels`, `/cookies`; `server/policy.go`). Server-rendered, no script, no external request (system fonts), readable signed out, linked from the Inloggen card (`#loginLegal`), Ik → Instellingen → Je gegevens en hulp (`/ik/instellingen#gegevens`) and the signed-out Ik menu. The texts live in `server_settings` (`policy_<key>`, `policy_<key>_at`); until the admin edits one, the built-in template shows with a note that it is the template and `[[…]]` fill-ins marked. The templates follow the code: the privacy statement lists what is kept, why, on what basis and how long, a *Wat we niet verzamelen* list (no email, phone, location, analytics, ads, AI training), the only third parties (LRCLIB on a search, YouTube/Spotify on play, the host and proxy as processors), the rights with the in-app ways to use them, and that the date of the 16-or-older declaration is kept (§10.5a; the rule itself lives only in Onze afspraken); the cookie statement names the one session cookie, localStorage and the service worker as functional and says why there is no banner (Telecommunicatiewet 11.7a); the house rules are short numbered items. Beheer → Publiek → Beleid (`/beheer?tab=publiek&view=beleid`) edits them (simple text: `##`, `-`, `1.`, `**vet**`), shows *laatst gewijzigd*, and an empty text goes back to the template. The service worker never stores these pages as the app shell.

**Probleem melden** (Ik → Instellingen → Je gegevens en hulp (`/ik/instellingen#gegevens`), and the Ik menu; `POST /api/problems`, any tier, five a day per account). The person writes what went wrong. Always sent: the route with the band and every segment with a digit replaced by `…` and no query; the version; the coarse browser label (server side, `deviceLabel`). Opt-in, each with a checkbox and a preview: the screen size, and the page's last errors from an in-memory ring of 10 (`datarights.ts`; never stored). The client and the server both redact errors: quoted text of 12+ characters (could be lyrics or a message), band paths, queries and numbers go. Song text is never attached. Beheer → Bewaken → Problemen (`/beheer?tab=bewaken&view=problemen`) lists them (open first), *Afgehandeld* / *Weer open*, and *Kopiëren als GitHub-issue* (Markdown on the clipboard; the admin pastes it in their own browser: nothing is sent from the server). *An answer* (S86; migration `0266_problem_reply`): the admin writes one line of at most 500 characters under the report (`PUT /api/admin/problems/{id} {reply, done?}`; *Meteen afgehandeld* is ticked by default). It is kept on the report (`reply`, `reply_by`, `reply_at`; a later answer replaces it) and reaches the reporter's bell as scene notice kind `problem` (detail: the report id) with the answer as its excerpt; push and e-mail go under *talk* with only a fixed line (*Beheer heeft je probleemmelding beantwoord*), never the words. It opens Hulp → *Jouw meldingen* (`/hulp?melding=<id>`; `GET /api/problems`: the person's own reports, what they wrote, the state and the answer, never the technical details), with that report first and marked. A reporter without an account gets nothing; Beheer says so instead of offering the field. The audit log records `problem_reply` or `problem_reply_done`, never the words.

**Request ids, Logboek van de server, the last unclean stop** (A2 OPR-14, M52; `server/serverlog.go`, `internal/laststop`; no migration). Every answer carries an eight-letter request id (`X-Akkoord-Request`; letters only, so the error redaction above keeps it). A failed answer (`serverErr`) also carries it in its JSON (`{"error":"internal error","request":"…"}`), and its log line names the same id and the route as the mux pattern (`POST /api/problems`), never the path, which may hold a link's secret. The page's error ring keeps a server error as `Server error: POST /api/problems (request abcdefgh)`, so *Probleem melden* carries it. The server logs as `key=value` text to stderr; warnings and errors are also kept in memory (the last 200 since the start, values clipped, never stored) for **Logboek van de server** in Beheer → Bewaken → Problemen (`/beheer?tab=bewaken&view=problemen`; `GET /api/admin/serverlog`), below the reports, with a search field; a report whose errors hold a request id gets a button that finds it there. The card names where the full log is (`docker compose logs akkoord` in a container, else `journalctl -u akkoord`). **The last unclean stop:** while the server runs, `<db>.running` holds its start time and is touched every minute; a clean stop removes it, and Go writes a crash to `<db>.crash` (`debug.SetCrashOutput`). A marker left at the next start is recorded in `server_settings.last_unclean_stop` (`{started, at, crash?}`, the crash's first line) and logged; Status en back-ups shows it for two weeks (`last_stop` in `GET /api/admin/health`), the log card always.

**Server health** (Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`); `GET /api/admin/health`). The version (`server.Version` via `-ldflags`, else the VCS revision Go records), start time and uptime, Go version, ffmpeg on/off; bytes on disk of the database (with its WAL), the recordings folder and the media folder, with free space on each disk; recordings and media bytes per band (from the database). **Backup age** (*One backup truth*, §6.4): the operator's backup job touches a file after each successful run and the server gets its path with `-backup-stamp`; the panel shows its age and warns when it is older than 36 hours or missing. With a backup folder (§9, *Backups to a folder*) the card shows the folder, its state (in order, too old, running with files and bytes done, not reachable, failed), the last good copy, what it holds, the space it takes and what is free on that disk, *Nu back-up maken*, *Hersteltest*, *Andere map* and *Stoppen*; without any backup it offers the form to pick a folder first. When a linked machine holds the backups (§9, *Backups on a machine*), the panel shows that too, with the same scope as the folder: what it holds (database, keys, recordings and media, with the file count), age of the last good backup, its size, the machine and its health, the progress of a running copy, *Nu back-up maken* and *Hersteltest*, warning after four intervals (at least an hour). *Hersteltest* on either names each missing or wrong original with its band (check-recordings, §9 *One backup scope*), and the card asks for attention while the last one failed. Nothing is sent out.

Data (migration `0041_datarights.sql`): `accounts.deleted_at`; `problem_reports` (account, name, note, route, version, browser, screen, errors, created, done, done by).

## 7. Architecture

SQLite migration numbers are durable once deployed, including builds from a working tree. When merging parallel work, keep deployed numbers fixed and renumber unpublished migrations. An early release shipped recovery at version 8. The integrated sequence uses 8 for the played log and 13 for recovery. At version 13 the migrator recognizes the earlier recovery layout and installs the missing played log instead.

Before replacing the binary, the deploy script runs the candidate with `-check-migrations -data <database>` on hosts with an existing database. It opens the source read-only and rehearses startup migrations and integrity checks on a private SQLite snapshot. Allow temporary disk space for a database copy. A failed check aborts the upgrade. The temporary copy is removed on exit and does not replace routine backups.

**Optional version check** (leader 22 Dec 2026; the one exception to "no update checks" in the README and AGENTS.md rule 5). Off by default; an admin switches it in Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) or with `akkoord admin set version_check on|off` (`server_settings` `version_check`, audit-logged). When on, the server sends one plain `GET https://api.github.com/repos/stronk-dev/Akkoord/tags?per_page=100` with the fixed User-Agent `Akkoord` once a day and when an admin taps *Nu kijken* (at most once a minute): no version, channel, address, band or member data, no redirects followed, a 1 MiB answer cap (`internal/server/versioncheck.go`). It keeps only the newest release tag, the time of the last attempt and of the last answer, and a failure cause (`netcheck` causes); switching off deletes them. `GET /api/admin/health` and `GET/PUT/POST /api/admin/version-check` show it with the server's clock, so an answer older than three days is marked stale and shown with its date. A release newer than the running one (or the release a between-build builds on; a development build is never behind) is an operator condition `version:<tag>` (§6.4, *the server calls its admins*): one notice per tag in every admin's bell, push and e-mail by their *Serverpunten* choice, and a line on Overzicht. The check never installs anything. `api.github.com` is in the fixed host list of the connection test (group `updates`). The optional abuse lists (§7.0.5a) are the other fixed background downloads, each off by default: `raw.githubusercontent.com` and `check.torproject.org` (group `abuse`).

**Managed upgrades.** An optional operator process verifies an independently pinned release on the management host. `admin update` opens the installed schema without migrating it. It records an offer, approval policy, activity and one target receipt at a time in server settings. A freshly authenticated administrator designated by the operator may decide on the current offer in Beheer. The HTTP handler accepts no installation command, host or executable. A short reservation drains work, new activity cancels preparation, and the final admission check serializes with new activity in SQLite. An expired switch grant cannot start a replacement. A missing receipt requires reconciliation. The app cannot detect disconnected musicians, so the operator can place a hold. See [verified upgrades](../deploy/UPDATES.md) for staging, recovery and requirements.

**Updating one box.** `akkoord updater` (internal/updater) makes a single Compose box its own management host. It runs as a separate Compose service with the Docker socket and the app's data volume and decides nothing itself: every decision goes through `akkoord admin update` and `admin backup` inside the running app container, so the app's own binary reads its own database. It fetches only a release the operator pinned (`-pin`, `AKKOORD_UPDATE_PIN`) or the designated admin asked for in Beheer (`request`), never polls a registry, checks that the pulled image's binary is that release and offers it with the admin notes since the running release (`akkoord -admin-note`). With approval (or opt-in automatic approval) in the window on a quiet server it asks the app for a backup (the folder on this server, else the backups machine; none means no update), copies the stopped database, starts the new release in a container with the old one's configuration and networks, and waits for its health check and version. If it fails, the database copy and the previous container come back and the plan records a failed target; a switch cut off halfway is put back on the next start. A compose file on `:latest` or `:slim` is pointed at the new image; one that names a fixed version gets a line in Beheer to pin the new one. Its reports are kept apart from the decision's revision, so they never invalidate an admin's open confirmation. *Wie beslist over updates* (A2 OPR-12, M52): the card is always there, also before any helper or management host, so a one-admin box learns it can update from Beheer (*Updaten vanuit Beheer instellen*, the three compose steps). Every admin sees who decides (`decider`). While nobody does (none chosen, or the chosen one is no longer an admin) any admin takes it (`claim`, a fresh session, audited as `update_claim`) or asks another admin (`propose {admin}`); the one who decides hands it on the same way. The one asked gets a bell notice (scene notice `server`, `update_ask`, only who asked; push and mail under *beheer*) and confirms (`accept`) or declines (`decline`, also the asker taking it back); nothing changes until then. `admin update designate` on the server still chooses directly. Kept in the same `installation_update` setting (`Proposed`, `ProposedBy`), no migration. A tag the registry has no image for yet (`manifest unknown`) is the helper problem `unpublished`: *nog niet gepubliceerd*, try again later, never a fault. The card's backup hint comes from the server's backup state with every status read (folder or machine, configured and not stale), so it follows a backup made while the card is open. The verified bundle (format 2) carries `admin.json` with the same notes for the multi-host path.

- One Go binary: `cmd/akkoord`. `net/http`, `modernc.org/sqlite`, `embed` for the built frontend.
- Tables (first cut): `workspaces, members, invites, sessions, songs(id, workspace_id, title, key, capo, voicing_sheet_id, head_revision_id), revisions(id, song_id, parent_id, author_id, body, created_at, kind, label, sheet_json), voicing_sheets(id, workspace_id, name, body_json), setlists(id, workspace_id, name, body_json), share_links(token, kind, target_id, rights, created_by, expires_at)`.
- Member profile (migration `0008_profile.sql`): `member_avatars(member_id, mime, bytes, updated_at)` holds one small picture per member (PNG/JPEG/WebP, sniffed server-side, max 2 MB; the client sends 256×256), `members.planner_confirmed_at` when the whole schedule was last confirmed. `PUT`/`DELETE /api/members/{id}/avatar` only for your own id; `GET` for members of the same band. `/api` is `no-store`, except a versioned avatar URL (`?v=<updated_at ms>`, as listed by `/api/me` and `/api/members`), which never changes and is sent `private, max-age=31536000, immutable` (private: it needs the session, so Cloudflare must not cache it); unversioned requests revalidate by ETag.
- Band profile and settings (migration `0019_profiles_settings.sql`): `workspaces.bio`, `workspace_logos(workspace_id, mime, bytes, updated_at)` (avatar limits and caching; `GET/PUT/DELETE /api/band/logo`, `GET/PATCH /api/band {name, bio}` for any member), `member_settings(member_id, body_json, rev, updated_at)` (§7.1). `/api/members` carries `joined` (unix s) for the *nieuw* badge. Live topics: `band` for the profile, `settings` for a member's own other devices (clients filter by member id).
- Frontend parses/renders songs client-side (live preview); server stores text, enforces auth, generates scat for public links.
- Realtime co-editing (Yjs via pure-Go `ygo`, y-websocket compatible, SQLite persistence) is a *later* option, only if simultaneous editing actually happens.
- Session recordings (§9): metadata in `recordings`, the audio as files on disk next to the database.

### 7.0a Server identity (F0)

On server startup, `internal/fed` creates one persistent Ed25519 key if needed.
Migration `0059_node_identity.sql` stores its seed in `fed_keys` in the server
database. Protect the database and backups as signing credentials. Restore them
only to the same logical server. A new independent server needs a fresh identity.
A key error leaves the rest of the app running and the identity endpoint
unavailable (503). Rotation is an internal operation. It signs the handover with
the old key and clears that seed in the same transaction. The old public key
stays visible for 30 days. Historical backups can still contain the old seed.

`GET /.well-known/akkoord` publishes server version, protocol, public keys and
the operator details already public on Over Akkoord. It always reports federation
off and register false. There is no outgoing federation client, enrolment,
peering, band move or admin switch. Local signing and verification are for
future runner requests. The caller supplies trusted key lookups and reuses a
verifier across requests for nonce protection. See [contract](TOPOLOGY.md#122-build-contract-f0-identity-16-dec-2026).

### 7.0 Accounts, members and the band per request

A person has one **account** (sessions, recovery phrase, settings, picture, personal collecties) and one **member** per band (name, roles, instrument, everything the band sees). Every request names its band: pages live under `/b/{slug}/…` and the client sends `/api/b/{slug}/…`. The server resolves the session's account plus that slug to the member, and everything below is scoped by that member as before. A band the person is not in is a 404. A bare `/api/…` means the band this device used last. Slugs are fixed. Migration `0023_accounts`; the design, decisions and what was built are in docs/BANDS.md (§12, §16).

#### Switching bands (W54, design S99)

A band switch (the band chip, Alt+1…9, another band's notice or link) is a fresh page: `location.assign('/b/{slug}…')`, so no module state, request or live subscription of one band survives into another's tab. The band leader chose (23 Dec 2026) that everything stops with it: the playing take and Meespelen stop, and nothing of the other band is carried along. What a member was doing is kept on the device, per band and member (`owner()` = `{band id}.{member id}`):

- **Drafts** (`web/src/app/drafts.ts`, `draftspure.ts`): a composer keeps its text in localStorage under `akkoord.draft.{owner}.{kind}.{id}` on every input and drops it once it was sent: the take comment (with its moment, reply or edit), the band page's post and replies, a Prikbord reaction, a new Plein topic, release comments and live chat. Composers outside a band use `scene.{account}` as the owner. Overleg's `akkoord.draft.{owner}.{conv}` and the songs' `akkoord.songs.draft.{band}.{owner}.{id}` keep their formats. Another band's page builds other keys and never reads them. Drafts older than 30 days go at start-up.
- **Where you were** (`web/src/app/resume.ts`, `resumepure.ts`): on `pagehide` the take in the player (id, title, second) and Meespelen (song, section, source, second) go to `akkoord.resume.{owner}`. Back in the band, or after a plain reload, the mini player's place offers *Verder luisteren · m:ss* and *Verder meespelen bij {sectie}* for seven days, until used, dismissed or overtaken by new playback. A take the member may no longer open says so (the recording endpoint's own check).
- **Sign-out** warns with the number of drafts left on this device, then removes this account's drafts and resume points: a shared device keeps nobody's half-written text.

Nothing of this leaves the device. When nobody maintains it, a draft expires after 30 days and an offer after seven; the offer is never shown for a take the server no longer serves.

#### Local cells (migration 0063)

`band_cells` records each band's home. `SessionMemberBand` resolves
membership and the local route together for both explicit slugs and the
last-used band. `Store.CellOf` resolves only the route. All bands are
local. Global services and band data still run in one process with one
database. See [TOPOLOGY §6](TOPOLOGY.md#6-horizontal-scaling-of-the-app-itself)
for the scope manifest, local interfaces and prerequisites for a second cell.

#### A band on the move (read-only reason `move`)

`workspaces.status_reason` gains `move` (migration 0253, widened in place like `rustend`). While a band is fenced on the old server, or received and accepted but not yet settled on the new one, it is `readonly` with reason `move`; `BandStatus.move` adds the side (`source` or `target`), the state and the other server's origin, so the bar can say who must act (*Verhuizing bezig · alleen lezen*, *De verhuizing is bijna klaar*, *Wacht op {oud}*). An admin cannot change the status of a band with an open move (409); the move's own steps restore it. Details in §9f, *Moving a band*.

### 7.0b External players (YouTube, Spotify)

A song's `Link:` lines may point at YouTube, YouTube Music or Spotify (`web/src/song/media.ts`). For signed-in members these play in embedded players inside the play-along dock (`web/src/app/player.ts`, `follow.ts`), because the band leader decided to embed whenever possible (16 Dec 2026, AGENTS rule 5):

- **What loads, when.** Nothing until a song with such a link is played along: its source chip under the title, Meespelen, or the stage's source control. Then the provider's iframe player and its API script: `https://www.youtube.com/iframe_api` with an iframe on `https://www.youtube-nocookie.com/embed/<id>?enablejsapi=1&origin=…`, or on `https://www.youtube.com/embed/<id>?…` when the member chose youtube.com (see below) (referrer policy `strict-origin-when-cross-origin` on that iframe, because the app's own `Referrer-Policy: no-referrer` makes YouTube refuse with error 153), or `https://open.spotify.com/embed/iframe-api/v1` with `createController(el, {uri: 'spotify:track:<id>'})`. Only the id (and the page origin the players need) leaves the browser; there is no server proxy and nothing is cached.
- **Off switch.** Instellingen → Luisteren → *Spelers van YouTube/Spotify insluiten* (`embeds`, default on, may be set per device). Off, signed out, offline, blocked or failing (YouTube errors 2/5/100/101/150/153, a script that does not load in 10 s): the link opens in a new tab and the dock runs a manual clock. Spotify plays full tracks only in a desktop browser signed in to Spotify Premium at open.spotify.com that lets Spotify's frame use its cookies (third-party cookies: Brave with Shields up, Safari, Firefox's strict mode and Chrome with third-party cookies blocked refuse them); anywhere else the embed plays 30 s previews. The setting's explanation, the dock's 30 s note and the linked Spotify row in Diensten say so, with one hint for the browser at hand (`web/src/app/embedhint.ts`, from the user agent and Brave's `navigator.brave`, never by asking Spotify). The embed itself has no Spotify sign-in, app registration or tokens. With the member's own Spotify linked and *Hele nummers* on, a track plays whole through that account instead (§7.0c, *Whole songs*); the embed stays the fallback. The 30 s note offers the way to whole songs first: *Spotify koppelen* without a link (when the admin offers it), *Zet Hele nummers aan* with one, and the browser's cookie hint last.
- **YouTube host** (band leader's decision, 18 Dec 2026). Instellingen → Luisteren → *YouTube-speler laden via* (`ytHost`: `nocookie`, the default, or `youtube`; follows the account, may be set per device, because a sign-in belongs to a browser). youtube-nocookie.com does not recognise the browser's YouTube account, so a Premium member still sees ads there; youtube.com uses that sign-in. Either host receives the same request: the video id, the start time and the page origin. The IFrame API script always comes from `www.youtube.com/iframe_api`; an unknown value falls back to nocookie.
- **No automatic following on Spotify** (band leader's decision, 22 Dec 2026). While a Spotify track plays, by the embed, the Web Playback SDK or Connect (§7.0c), the sheet does not follow it by itself: no section is lit on the sheet or the stage, the stage does not turn pages (nor to the next set entry when the track ends, also in a set run with whole songs, E41), Meezingen is not offered (so no LRCLIB line times run on Spotify's clock), and the dock says so in one line (`#dkNoFollow`: "Bij Spotify loopt het blad niet vanzelf mee en is Meezingen uit. Met een eigen opname of YouTube wel."). A tapped section still seeks the track, with the link's own timing. The band's own recordings, tracks and YouTube keep automatic following.
- **No CSP.** The server sends no Content-Security-Policy for the app (only a sandbox CSP on one avatar endpoint), so nothing needs allowing; if one is added, it must allow `frame-src`/`script-src` for exactly these hosts, and on app pages only `script-src`/`frame-src https://sdk.scdn.co` for the Web Playback SDK (§7.0c), which plays inside its own frame from that host. Public pages keep their own strict CSPs without any of these.

### 7.0c A member's own Spotify (built Dec 2026)

Band leader's decision, 18 Dec 2026 (AGENTS rule 5): a member may link their own Spotify account to save a setlist or their werklijst as a private playlist. Band leader's decision, 19 Dec 2026: the same link plays whole songs in Meespelen (*Whole songs* below). Later: adding songs from their own Spotify lists.

- **Off until the admin offers it.** Beheer → Inrichten → Spotify (`/beheer?tab=inrichten&view=spotify`) → *Spotify koppelen per lid* (`server_settings` key `spotify_link`: `on`, `seats`, default 5, the Personal tier's limit besides the app's owner). It needs the app's keys in *Zoekdiensten*. The admin sees who uses a seat (name, linked, expires), never tokens, Spotify ids or playlists. Switching off, or *Alle koppelingen verbreken*, deletes every link at once.
- **Access at Spotify: Persoonlijk or Business.** The same card has *Soort app bij Spotify* (`tier` in `spotify_link`: empty for Persoonlijk, `business`; `tier_at` when it last changed). Persoonlijk is development mode as above: the seats, *Spotify-toegang vragen*, the text that only the owner and five other accounts fit and that use is personal and non-commercial. Business is the admin's word that Spotify approved the app: no seat field or cap, no *Spotify-toegang vragen* (`POST /api/spotify/slot` answers 409), `GET /api/spotify` gives `tier: business` instead of seats, the card's two texts say any Spotify user can link within what Spotify agreed, and choosing it (after a confirm) completes every open request at once: the address goes and each asker gets the bell entry that they can link, which also goes out by push and mail to those who turned those on for it, as with *Klaar* (band leader's decision, 22 Dec 2026). A user-list refusal under Business reaches the member as *weigert* (ask the administrator), since there is no place to ask for. Without upkeep the choice is never shown as fact: while Spotify refuses an account for the user list after `tier_at`, the card says Spotify disagrees, since when, and to check the dashboard or choose Persoonlijk. Back to Persoonlijk keeps existing links; when they exceed the seats the card says Spotify refuses those not on the list at their next attempt.
- **Refused by Spotify.** The card lists whom Spotify refused at linking or at a later call, by the name the band knows, with Akkoord's reading of the reason (not on the user list, refused without reason, no Premium, not every permission) and since when; and, when Spotify said the app's owner has no Premium, since when. These are Akkoord's own notes (`server_settings` keys `spotify_refused:<account>` and `spotify_owner_lapsed`), never a Spotify body, profile or id. This stays within AGENTS rule 5 as written (band leader's decision, 22 Dec 2026): what is kept is a reason code and a date that Akkoord derives from the refusal, not a Spotify response, and it is cleared when the member links again. A member's line goes when they link; the owner line when any call as a member works again; all go with switching off or *Alle koppelingen verbreken*, and a member's with account deletion.
- **Requesting access.** In the same settings row, *Spotify-toegang vragen* collects the member's own Spotify address solely to let an administrator enter it manually in User Management. `POST /api/spotify/slot` seals it under the provider key, bound to the account, separate from sign-in mail. One pending request per account. The operator bell gives the member's name and links to Beheer → Inrichten → Spotify (`/beheer?tab=inrichten&view=spotify`). Only a fresh administrator session can open `GET /api/admin/spotify/slots`. The address never goes to a provider, notification, log, audit record or export. *Klaar* (`POST /api/admin/spotify/slots/{id}/ready`) deletes it and creates a bell entry pointing back to the link control in one transaction. Withdrawal (`DELETE /api/spotify/slot/{id}`), linking, account deletion and switching the feature off also remove the pending address. An old request id cannot act on a replacement. No password, seat reservation or automatic Spotify management.
- **Linking.** Ik → Instellingen → Spelers en diensten (`/ik/instellingen#luisteren`). `POST /api/spotify/link` needs a fresh session (as credential changes, §6.3) and a free seat, then returns Spotify's authorize URL: Authorization Code with PKCE (S256), a single-use `state` bound to the session for ten minutes, the exact redirect `<public-url>/api/oauth/spotify/callback`, and only `playlist-modify-private` (a later feature adds its own scope when first used). The callback exchanges the code, proves with `GET /v1/tracks/{id}` (one fixed catalogue track, Spotify's own example id; no scope, nothing about the person; `GET /v1/markets` served until Spotify removed it in February 2026) that the account may use the app, checks that every scope asked for was granted, stores the link and redirects (303, `no-store`, `no-referrer`) to `/ik/instellingen?spotify=<result>#diensten`. A bad, reused or foreign state answers 400 and stores nothing. Only a 200 from that check links: Akkoord never says *gekoppeld* for an account Spotify refuses. A 403 stores nothing and names its reason, read from Spotify's body (the user-list refusal is plain text, other refusals JSON): not on the app's user list (`plek`), the app owner without Premium (`eigenaar`), no Premium (`premium`), a scope missing (`scope`), or a refusal that names nothing (`weigert`, *vraag de beheerder*); a refusal of the account itself (`plek`, `weigert`) also removes an earlier link and frees its seat. A rate limit, a server error or no answer stores nothing (`fout`); only a 404 of the check itself (the call removed) links, as nothing is known about the account then. The Spotify card in Ik → Instellingen → Spelers en diensten (`/ik/instellingen#luisteren`) says the reason, beside *Spotify-toegang vragen*, until the next attempt. Later calls read a 403 the same way: the dock and *Naar Spotify* say *vraag de beheerder* rather than *Spotify reageert nu niet*, and a user-list refusal removes the link at once (the account no longer shows *gekoppeld* or holds a seat). Without upkeep nothing goes stale: the reason is derived from Spotify's own answer at each attempt and kept only for the tab.
- **Storage** (migration 0095). `provider_links(account, provider, refresh_ct, key_id, scopes, linked_at, expires_at, ended_at)` and `provider_playlists(account, provider, list_kind, list_id, playlist_id, tracks, updated_at)`. The refresh token is sealed with AES-256-GCM (`internal/sealed`) under `provider.key` next to the database, bound to `spotify:<account>`; a database copy or replica alone yields nothing. The app's client secret in `song_lookup` is sealed under the same key (read old, write new at start). Access tokens live in memory. A link expires 180 days after consent (Spotify's rule; refreshing does not extend it): the card warns 14 days before. `invalid_grant`, a lost key file or the 180 days end the link: tokens and playlist ids go, the row says *Verlopen*.
- **Naar Spotify.** On a setlist (Meer) and on the werklijst. `GET /api/spotify/playlist?kind=setlist&id=N|kind=werklijst` shows which songs have a Spotify *track* link (album, playlist and episode links do not count) and the playlist made before; `POST /api/spotify/playlist {kind, id, name, new}` resolves the links on the server from the band's songs (never from the client), creates a playlist off the profile (`POST /v1/me/playlists`, `public: false`, the name the member saw, a fixed description) or checks the existing one, then replaces its items (first hundred `PUT`, the rest `POST` in hundreds). Spotify's `public` flag is only the profile listing (*Toevoegen aan profiel*): anyone with the link can open the playlist, and only the Spotify app makes it private (*Privé maken*); Spotify has been seen to list a playlist created with `public: false`. So the save reads the flag back (`fields=public`, or `fields=id,public` in an update's existence check), switches it off with Change Playlist Details (`PUT /v1/playlists/{id} {"public": false}`) when it is on, reads it once more and answers `profile: true` when Spotify still lists it; the sheet then says how to remove it from the profile in Spotify, and otherwise how to make it private there. A playlist removed in Spotify answers `{gone}` and the sheet offers a new one. One refresh on 401, a rotated refresh token is stored, up to three tries after a 429 with `Retry-After`, none after `QUOTA_EXCEEDED`. Errors reach the member as a short Dutch sentence, never Spotify's text. A list the member cannot open answers 404 before any Spotify call. The update sheet shows what changed (`web/src/song/playlist.ts`).
- **Deel met de band (E42).** On a set, after the playlist exists (the save's done state, or the sheet of a saved one), *Deel met de band* calls `POST /api/spotify/playlist/share {id, shared}`: no Spotify call, it marks the member's own `provider_playlists` row (`shared_at`, migration 0210). `GET /api/spotify/playlist/shared?id=N` gives every member who can open the set the shared playlists of current members (link, name, date, `stale` when the set's tracks differ from the ones last sent); the set page shows them under its size line, `/setlijsten/{id}`. Spotify lets anyone with the link open the playlist, so bandmates need no link of their own; Akkoord shows the link only inside the band. The share is part of the playlist row, so rule 5's deletions take it with them: unlink, an ended link, account deletion, leaving the band (not shown) and the feature switched off; the sheet says so in one line under the share button (*Ontkoppel je Spotify, dan verdwijnt de gedeelde afspeellijst van de setlijst*), before and after sharing. *Delen* gives the playlist name and link to the OS share sheet (local), else the clipboard. A werklijst has Delen only.
- **Unlink, export, delete.** `DELETE /api/spotify/link` deletes the link and playlist ids at once; the playlists stay in Spotify (the card links to spotify.com's Apps page to revoke there). The account export lists scopes, dates and playlist ids; account deletion removes both tables' rows. Logs say "linked", "unlinked", "ended" with the account id, never a token, code, verifier or state.
- **Whole songs** (band leader's decision, 19 Dec 2026; `internal/server/spotify_play.go`, `web/src/app/spotifyplay.ts`, `player.ts`). The embed plays whole tracks only where the browser sends Spotify's login cookie to its frame (§7.0b); with the link a track plays whole two ways, both Premium only:
  - *Web Playback SDK* (`https://sdk.scdn.co/spotify-player.js`): the page becomes a Spotify Connect device named "Akkoord". The SDK asks for an access token when it needs one; `GET /api/spotify/play/token` hands the member's own session the in-memory access token (`no-store`, never logged, never in an export; the refresh token stays on the server). The first play starts the track on that device through the server; then the SDK's own pause, resume and seek, and its `player_state_changed` events drive the clock.
  - *Spotify Connect remote control*: the member's own active Spotify app (phone, computer, speaker). `PUT /api/spotify/player/{play|resume|pause|seek}` call `PUT /v1/me/player/play` (`uris`, `position_ms`, optional `device_id`), `/pause`, `/seek`; while it plays the page asks `GET /api/spotify/player` about once a second (`GET /v1/me/player`, reduced to playing, position, length, track id, the track's title and artists and the device's name) and the clock runs on between answers. *Apparaat kiezen* in the dock lists the member's own open Spotify apps, live, when the member taps it: `GET /api/spotify/player/devices` calls `GET /v1/me/player/devices` (the granted `user-read-playback-state`) and returns id, short name, kind, which one plays and which one Spotify will not let Akkoord control (shown, not tappable); the playing one comes first. A tap plays there: before the first play the pick goes with `play` as `device_id`; once started, `PUT /api/spotify/player/transfer {device_id, play}` calls Transfer Playback (`PUT /v1/me/player`, only that id and whether it plays on), so the song moves on from the same spot. The pick lives in the page only, for the next songs in the same page, and is never stored (rule 5); once Spotify plays somewhere else (moved in the Spotify app), the dock follows that device and drops the pick. No active device at play (`NO_ACTIVE_DEVICE`), or the picked device gone (`Device not found`): the list opens by itself with one line why, so the member picks where it plays in one more tap. With no Spotify open anywhere the dock says so and offers *Spotify openen* (open.spotify.com/track/…) and *Opnieuw*; the list opened by hand says the same with *Vernieuwen*, and when Spotify does not answer, *Opnieuw*. Without upkeep nothing goes stale: the list is read at each tap and the dock names the device Spotify reports.
  - *Which way* (`plan`/`next`): Ik → Instellingen → Spelers en diensten (`/ik/instellingen#luisteren`), once linked: *Hele nummers afspelen via je Spotify (Premium)* (`spPlay`, on by default) and *Waar Spotify speelt* (`spDevice`: *Automatisch*, the default: the SDK on a computer and Connect on a phone or tablet; *Hier in de browser*: SDK then Connect; *Op mijn Spotify-app*: Connect). SDK fails → Connect → embed; no Premium (`account_error`, `PREMIUM_REQUIRED`), no consent or an ended link → the embed at once, for the rest of the page, with one line why. The dock shows *Speelt via Spotify in deze browser* or *… op <apparaat>*; the name is shown live and never stored.
  - *Consent*: the scopes `streaming user-read-email user-read-private user-modify-playback-state user-read-playback-state` are asked only when the member first turns whole songs on (*Zet Hele nummers aan* in the dock's 30 s note or in Diensten), after a Dutch line that says what Spotify will show and that Akkoord keeps nothing of it; `POST /api/spotify/link {feature: "play", back}` adds them to what was granted and returns to the song (`?spotify=spelen` or `spelen-geweigerd`; declining keeps the playlist link). The SDK requires the two profile scopes; Akkoord never calls the profile endpoints and stores nothing Spotify returns.
  - *Set runs* (E41, `web/src/app/listenrun.ts`, `follow.ts`): setlist *Luisteren* offers, when whole songs are ready and a song has a Spotify track link, to fill songs without a take (or every song with a track) from Spotify; the menu tap is the member's start. Such a song is a queue item without a recording (`link: 'spotify'`); a whole track that stops within 3 s of its end (`EndWatch`; Spotify reports position 0 after the end, or another track) moves the queue on and starts the next item, a member's pause or a 30 s embed preview never does. On Podium, starting a set entry's Spotify track keeps Spotify as the run's source for the page: each next entry's track is prepared paused (the SDK player or the Connect source; Connect sends nothing until play). Nothing about the choice is stored, and the server receives the same play, pause and position calls as for a single song.
  - *What goes to Spotify*: the track id (checked on the server to be in one of the band's songs), positions and a device id. Calls happen only on the member's play, pause and seek, and while it plays. Unlinking deletes the refresh token and in-memory access tokens at once (an access token already in a page stays valid at Spotify until it expires, at most an hour, but the page asks again for each new SDK session and gets nothing).
- **Spotify's attribution** (Developer Policy II.4.1, II.4.2, II.5; Spotify Design Guidelines; `web/src/app/spotifybrand.ts`). Wherever Akkoord shows Spotify content or plays through Spotify it shows Spotify's own logo and links back to the item: the dock while whole songs play (the full logo, the track's title and artists as Spotify names them, *Openen in Spotify* to `open.spotify.com/track/<id>`; title and artists come from the SDK's `player_state_changed` or from `GET /api/spotify/player`, are shown live and never stored, like the device name), a saved playlist (*Naar Spotify*: the logo with *Openen in Spotify*), and Spotify's results and suggestions in Bronnen and Bronnen aanvullen (the logo above a Spotify search's results, the icon with *Openen in Spotify* on each track). The embedded player carries Spotify's branding itself. The logo files are Spotify's own downloads, unmodified (`web/brand/spotify-{logo,icon}-{black,white}.svg`, see `web/brand/README.md`), served by Akkoord from `/brand/`: no CDN and no request to Spotify. Black on a light page, white on a dark one; the full logo at least 70 px wide, the icon (only where a row has no room) at least 21 px. Cover art is not shown: it would make the browser ask Spotify's image host (`i.scdn.co`), which rule 5 does not allow and a server proxy would break; that waits for the band leader (O28).
- **Test instances.** `-fake-spotify` mounts an in-process stand-in: its consent page on `/fake-spotify/authorize` and Spotify's token endpoint and Web API behind the member-link client's transport, including the player endpoints. `/fake-spotify/player` lets the browser test's SDK stand-in follow and change that player (and wake a Connect device). The Go tests use the same stand-in.

### 7.0.1 Event states and automatic answers across bands

Migration `0026_event_states` (after `0025_tiers`): `events.state`
(`voorstel | optie | bevestigd | geschrapt`, existing events `bevestigd`), `events.state_at`
(unix ms: took this state, or moved day, part or kind), `availability.set_ms` (unix ms of the
last hand answer, also giving the same answer again). `PUT /api/planner/events/{id}/state
{state, rev}` moves an event (409 `stale` or `move` with the current event); `POST` takes an
optional `state`. The rules (docs/BANDS.md §13):

- **Agenda rhythm.** On `GET /api/planner?from=…&to=…&maat=1` a lid or
  invaller gets `recorded:true` on appointments with a visible session
  source. The evening index supplies the same visibility and matching rules.
  No recording id or count is included.
- **Derived, not stored.** `store.Planner` adds, per member, the strongest booking in the
  member's *other* bands on the same day part: a confirmed gig → `niet`, an optie or any
  rehearsal → `misschien`; voorstel and geschrapt give nothing. A hand answer with
  `set_ms >= state_at` of that booking wins (`override`), an older one is hidden behind the
  automatic one (`hand`). Releasing, cancelling, moving or deleting is therefore reflected at
  once, nothing to keep in sync.
- **What crosses.** A row carries `busy: [{band, name, state}]`: by default only `state`
  (optie/bevestigd), so the other band sees *bezet* and not where (band leader's decision,
  20 Dec 2026). The band's id and name come along only when the musician lets their other
  bands see that band (`members.busy_named`, Ik → Instellingen → Contact en blokkeren (`/ik/instellingen#privacy`) → *Bezet bij je
  andere bands*, per band, off by default; `GET`/`PUT /api/me/privacy` `busy_names`,
  `busy_name {member, on}`); the musician always sees their own bands' names. Hidden
  bookings fold into one *bezet*. A shared person opens another band's card and a
  connection request only through a band shown by name. Never the event (title, kind, place, time, note, setlist, id). Only
  bands the person is an active member of compute it, so only they see it.
- **One personal afwezig** (M27, band leader's decision, 25 Dec 2026: "Ja, voor al je
  bands"; migration `away`, `store/away.go`). Ik → Mijn agenda (`/ik/agenda`) → *Afwezig* holds a
  person's periods away once per account (`away_ranges`: day_from..day_to, merged when they
  touch, at most 24 of 92 days within a year, swept after their last day). Every band where
  it counts reads both day parts as an automatic `niet` with `busy: [{state: "afwezig"}]`
  and nothing else (no band, period or reason), added in `busyDays`, so the planner, Readiness,
  reminders and the range guard follow; a hand answer given after the period was saved wins
  for that date (override), and `askOpen` does not ask for those dates. Per band the person
  may switch it off (`members.away_off`, *Telt hier niet*: Ik → Mijn agenda (`/ik/agenda`) → *Telt in*, or
  their own line in that band's day sheet). Invalwerk always counts it (`freeOn`): Invaller
  zoeken skips the day and it drops out of *Vrij voor invalwerk*. `GET`/`POST
  /api/me/afwezig`, `DELETE /api/me/afwezig/{id}`, `PUT /api/me/afwezig/band {member,
  counts}`; each change pings the person's bands' planners. Hand answers given with
  Meerdere dagen stay per band (that dialog points to Afwezig when *Kan niet* is chosen).
- **Live.** Every event create, edit, state change and delete publishes `changed/planner` to
  the bands that share an active person with the event's band, without path or person.
- **Band page.** `GET /api/directory/{id}` serves another band's card to a band that shares a
  person with it, a space, or (listed and not blocked) the directory; `POST /api/connections`
  also accepts a band that shares a person.
- **Personal availability.** `GET /api/me/agenda?open=YYYY-MM-DD` uses the
  signed-in account and the device's date. It lists one answer per band, day
  and day part in the Planner's 30-day window, using the same membership
  checks and `askOpen` as the personal calendar. Only active lid and invaller
  memberships count. A calendar RSVP or guest job never grants planner access.
  The list carries the destination and label only. Each answer goes through
  the target band's regular availability check. `/api/planner/open` stays
  band-specific.
- **An answer for a bandmate** (E12, migration `0201_availability_via`,
  `store.SetAvailabilityFor`, UX §4ay). `PUT /api/planner/availability`
  with `for: <member id>`: a lid records the answer another lid or invaller
  of the same band gave elsewhere, one day part, with or without an
  appointment (G23, 23 Dec 2026), from yesterday on (no weekly answer, no range; 400 otherwise). `availability.answered_by` holds that lid
  (NULL: the member's own answer); the change is logged with
  `planner_changes.by_member`, and counts as someone else's change for the
  member too. The member's own answer always wins: a via answer never
  replaces an own answer for that date (409). A weekly answer is a default
  (band leader's decision, 22 Dec 2026): a via answer may replace its row
  for that one date, and clearing it (by the member or a lid) brings the
  weekly answer back; a lid cannot clear the weekly answer itself (409). The
  member's own answer, the same one again (*Klopt*), or confirming makes it
  their own. The member hears of it in the bell only: a notice of kind
  `invullen` (`by_member`, `event_id` when an appointment goes ahead, else NULL, `day`, `what` = `answer:part`), one per
  date and day part (an unread one is replaced, taking back deletes it),
  shown while the answer is still via; it has no push or mail alert and opens
  the day sheet at the event (or the day's month without one). A via answer counts everywhere an answer counts (quorum,
  *Compleet*, open asks, reminders). A seat merge (account link) moves `answered_by` and
  `by_member` with the member.
- **Personal feed** (U18, migration `0106_account_feeds`, `server/agendafeed.go`,
  `store/agendafeed.go`). Ik → Mijn agenda (`/ik/agenda`) → *Abonneren*: one secret `.ics` link per account
  (`account_feeds`, only the token hash; `POST /api/me/agenda/feed` replaces it, `DELETE`
  revokes it, `GET` says whether there is one). Served on `/cal/<token>.ics` like a band feed
  (a token is either a band's or an account's). It renders every band of the account with the
  band feed's renderer, each as the account's tier there allows (`AccountFeedEvents`): lid and
  invaller as the band feed; aanhang confirmed gigs only, without note, setlist or the private
  gig details; wacht, oud-lid and a removed member nothing; proposals never. Then, as in
  Ik → Mijn agenda (`/ik/agenda`), the scene events the person answered *going* (kind, band, day, part, start,
  state; never the host's place or note) and the invalbeurten they accepted (instrument,
  band, day, part, start, place, state). Followed bands' public events are not in it: the
  public agenda and the band pages have their own `.ics`. The token is in no export (only `created_at`), notice or
  log; deleting the account drops it.

### 7.0.2 Social events and open jams (built Dec 2026, docs/SOCIAL.md §9)

Migration `0034_social_events` (self-contained). A planner event gets an optional scene side
(`social_events`); without a row it is band-only, as before. Code: `store/social.go` (rules
and queries), `store/lineup.go` (pure), `server/social.go` (routes, listed at its top),
`web/src/app/scene.ts`.

- **Visibility** `band | aanhang | hub`. *band*: the band (its aanhang still sees gigs in the
  planner, as before). *aanhang*: also the band's aanhang, any kind. *hub*: everyone signed in
  (any band, any tier but wacht). Aanhang see an *aanhang* event only once it is
  `bevestigd`. Only a `bevestigd` event can be set to hub (409 `hub_state`),
  and on every read a hub event that is no longer bevestigd counts as aanhang
  (`EffectiveVisibility`). Someone with an answer keeps seeing the event (also cancelled).
  `SceneVisible(vis, state, hostTier, rsvp)` is the one rule; a hidden event is a 404.
- **Scene kind** `gig | jam | open` (open repetitie), set by the host; defaults from the
  planner kind. Region (coarse, everyone who sees the event), address (only the host band's
  lids/invallers and accepted participants: `ShowAddress`), a short text (the planner note never
  leaves the band), house rules, host approval, a publiek cap, a meespelen cap (open repetitie)
  and per-instrument caps (`jam_instruments`, jam). The host's `PUT /api/scene/events/{id}` also
  takes `day`, `part` and `start` (16 Dec): those change the planner event itself (a new rev,
  `UpdateEvent`; a stale rev is 409 `stale`), and everyone with an answer gets the "moved" notice
  (`sceneChanged`), as for a planner edit. A scene event has no title of its own: its page reads
  "kind · band".
- **RSVP** (`event_rsvps`, one per account per event, made as the requesting band profile:
  "Naam · Band"). Categories (`CheckCategory`): *publiek* for anyone, labelled aanhang when made
  as an aanhang profile; *meespelen* only as lid or invaller, only at a jam or open repetitie
  (and, at a jam, on an offered instrument; house rules ticked). Status `going | waitlist |
  pending | removed`. Approval on: pending until the host approves (going if there is room, else
  waitlist). A freed place moves the oldest on that bucket's waitlist up (immediate notice).
  The host can remove someone; a removed row stays, so they cannot sign up again (until T's
  person blocks). Every RSVP and jam suggestion calls `mayReach(from, host, "rsvp" |
  "jam-signup")`; `errProbation` turns a signup into one the host approves.
  Not coming (`DELETE …/rsvp`: Vandaag's *Nee* to *Kom je kijken?*, the Agenda's *Toch niet*)
  drops the answer and keeps one private row (`event_rsvp_declines`, migration 0285; A2 BC-27)
  so Vandaag does not ask again on another device; it holds no seat, nobody else sees it, and a
  later *Ja* deletes it.
- **Wie komt er.** Only a musician attending under their name or the host can see the names
  of other confirmed musicians who share theirs. A fan profile sees no names, even on a
  multi-profile account. Fans appear only as *Ook publiek*. The host has the full list and
  status separately. *Zonder naam aanmelden* also hides the player in the shared line-up
  and song suggestions. The Spelen row shows up to three visible names (past collaborators
  first) and *en anderen* for any more. A quick *Ik kom* signs up as audience without a name.
  Match instrument openings against the member's card, band line-up, roles and instrument.
  Only return whether a place is available, never the number attending.
- **One way to propose a date** (M26; band leader, 25 Dec 2026: "Voorstel wordt prikken"). The
  planner's new-date form offers a lid *Prikken* instead of *Voorstel*: it posts
  `/api/planner/rounds` with one option, the kind, start and place, and creates no event. A round
  reads the day part's availability, so answers given before stay. `POST
  /api/planner/events/{id}/prik` (`rev`, `title`) turns a lid's bare voorstel to come (no setlist,
  note, details, series, owner account, agenda, conversation, line-up, needs, scene or band-page
  row) into such a round and deletes the event without a change notice; anything else answers 400,
  a stale `rev` 409, a non-lid 404. `store.ConvertProposals` does the same once per server at boot
  for every bare voorstel to come whose maker is a lid (`server_settings`
  `m26_proposals_converted`); titles are "Repetitie {maand}" / "Optreden {maand}". The voorstel
  state stays for invallers, coaches, studio days and the API.
- **Standing weekly rehearsal** (M25; band leader, 25 Dec 2026: "Vaste regel, geen einde").
  `POST /api/planner/events` with `weekly: true` (a rehearsal) makes an `event_series` row with
  cadence `weekly`, `open = 1` and `generated_through` (migration `0281_weekly_rule`),
  plans the first date as any date (its change log and ask) and makes the later dates
  quietly (no change log, no ask; the weekly answers fill in by the `rehearsal_add` trigger).
  `store.ExtendRules` keeps every open rule's dates `RuleHorizon` (twelve weeks) ahead: on every
  planner read, for the range itself when it is at most 62 days (browsing the month or week
  ahead, capped at 400 days), and in an hourly sweep. A new date copies the latest date of the
  rule that is no exception (kind, day part, start, place, note, state; never a setlist). The
  rule never makes a day at or before `generated_through` again, so a date moved, cancelled or
  removed by hand stays so. `PUT /api/planner/events/{id}` with `scope: "following"` saves the
  date and gives every later date of the series that is neither an exception
  (`events.series_exception`, set by an own edit of day, day part, start or place, or by
  cancelling) nor cancelled the same day part, start, place and note, moved by the same number
  of days; it opens a finite series as a rule (the form says so) and moves `anchor_day` and
  `generated_through` along. `DELETE …?scope=following` stops the rule (`open = 0`) and removes
  this and every later date of the series. `GET /api/planner/events/{id}/series` tells the form
  whether the series is open, its last date when finite, how many later dates follow and whether
  this date is an exception. Finite series made with `repeat_until` (still accepted) stay
  finite until edited that way.
- **Recurring jam.** A host editing a jam can include `monthly_count` (2–12 dates including
  this one) and both revisions. The host form and the new dates commit together. Migration
  `0147_event_series` groups independent planner events around a calendar rule. Monthly dates
  keep the ordinal weekday, skipping months without that occurrence. The Scene shows only
  the rule, never the other dates through a hidden event. Each date starts with the same
  time, place, visibility, admission rules and instrument caps. Notes, setlists, lyric sharing,
  votes, pool, attendance, signups and takes stay per event. Moving, cancelling or deleting
  one occurrence leaves the others intact.
  A host without a band repeats a personal evening the same way (`POST /api/scene/avonden`
  or `PUT …/avonden/{id}` with `monthly_count`): migration `0215_personal_series` gives
  `event_series` an `owner_account` instead of a band, its dates carry the organiser's name,
  venue and town, and following and the weekly question work as for a band's series. Deleting
  the account removes the schedule with its dates. Spelen's *Vaste avond* is one form for
  both: who hosts (a lid of a band picks the band or themselves), the date, who sees it and
  Herhalen; for a band it plans the first date in the Agenda and sets its scene side in the
  next call (taking the date back if that fails). Planning in the Agenda, then *Zichtbaarheid*
  and *Herhalen* on the event page, keeps working.
- **Open jam.** The pool (`jam_pool`): host songs (added at once), suggestions by accepted players (a song of their own band, or a title; the host takes
  them in). Players vote (`jam_votes`, 3 each, the host may close voting). Pool, songs, line-up
  and takes are for *insiders* only: the host band and accepted players. A song is served by
  `GET …/pool/{pid}` as chords + scat seeded per pool entry (`scatSeed("jam\0"+seed)`, the seed
  never leaves the server). The real words only when the item is the host band's song, marked
  *eigen werk* on the song itself (`songs.work`, read at each request; there is no per-jam tick,
  leader's decision 23 Dec 2026), the event has *tekst delen met deelnemers* on, the viewer is an
  accepted player, and it is the jam window (the day until 06:00 next morning, `JamWindow`).
  Covers and other bands' songs never. The tick says so: players of other bands see the real
  lyrics of the band's eigen werk on the night, covers stay chords and scat. `SuggestLineup` orders by votes and, per instrument, gives each song to the
  player with the fewest slots so far (voters first among equals), so nobody plays twice before
  everyone on that instrument played once. On a confirmed jam the acting host, a band or the
  person whose night it is, can open *Avondlijst* on the event page: the **jam board** (leader 22 Dec 2026, C23). On top,
  the balance per instrument: confirmed players plus walk-ins, against the places offered ("gitaar 3/2"), and an
  instrument with nobody in words ("drums: niemand"). Below, the current and next players per instrument. With songs it
  follows the suggested line-up; with no songs whoever played least goes next, then who waited longest, then sign-up
  order (walk-ins after), which without hand placements is the plain rotation in sign-up order (`jamboard.ts`).
  Advancing stores only the pool id or round number in this tab, never names, and changes no sign-ups or votes.
  The host moves people into a round by tap: a name under *Nu* or *Straks* opens that instrument's players with their
  turns so far, *Open laten (huisband)* and, for a place set by hand, *Automatisch*. A place set by hand is the night's
  (migration `night_places`, `event_places`, `store/nightplaces.go`, `server/nightplaces.go`:
  `PUT /api/scene/events/{id}/places {step, instrument, player}`, `DELETE …/places?step=&instrument=`; step `r<N>` or
  `s<pool id>`, player an RSVP id, minus a walk-in id, or 0 for open, at most 400 a night) and shows on every host's
  phone; only the hosts read or set places. Nobody maintains them: a placed player who signs off or is taken off, or a
  walk-in off the list, is no longer read as placed and the rotation fills the place; places go with the night and
  with its walk-ins (`PurgeWalkIns`). Walk-ins stay names on the board, never accounts. No jam songbook (leader 22 Dec
  2026): the host prints his own songs with their words from his band.
  **Walk-ins** (migration `event_walkins`, `store/walkins.go`, `server/walkins.go`; leader
  22 Dec 2026): under the list the host puts someone who walked in without signing up on it
  with a name and an instrument (both needed, at most 60 a night). They play in the rotation
  and in the suggested line-up after the sign-ups; their slot names no RSVP, so only the host
  sees them, never players, the public night page or *Nog eens samen spelen?*. From the list,
  *Nodig uit voor de volgende keer* makes a musician invite (§6.4) on the tapping host's own
  quota, probation, freeze and pauses; the list says before a tap why it cannot. The link's
  note names the walk-in under Ik → Uitnodigen (`/ik/uitnodigen`), its page fills in their name and instrument, and
  the account it makes opens on the next confirmed date of the night's series it may see,
  else the night itself, else Vandaag. The row then says *Heeft nu een account*. Nobody has
  to clean up: walk-ins go with the night and 30 days after it (`PurgeWalkIns`). The host attaches published takes of the night
  (`event_takes`); insiders stream them through `…/takes/{rid}/audio` while attached and still a
  published take.
- **Following** (`band_follows`) is private: the band never sees who. Its lids see the total (§7.0.5, *The owner's own numbers*), nobody else any count.
  The hub agenda (`GET /api/scene/agenda`) lists aanhang/hub events from today, followed bands
  first, with the going count and my status, never the address.
- **App routes** (the Scene rail item, UX §4n; `web/src/app/sceneview.ts`): `/scene` (agenda),
  `/scene/{id}` (event), `/scene/prikbord…`, `/scene/muzikanten`, `/scene/bands` and
  `/scene/bands/{id}` (another band's card). The old `/overleg/scene…`, `/overleg/prikbord…`,
  `/overleg/banden` and `/overleg/band/{id}` redirect there (query kept); bell notices, push
  paths and the uitagenda's *Aanmelden* use the new ones.
- **Notices** (`scene_notices`, per account, listed with the band notices with negated ids,
  kinds `scene-rsvp | scene-event | scene-request | scene-digest`). Immediate: my answer moved by
  someone else (waitlist → going, approved, removed); an event I answered moved (day, part,
  time) or was cancelled or deleted (band name and day are kept on the notice); a pending signup
  for the host band. Weekly: *Deze week in de scene*, made on the first notice count after Monday
  00:00 with the new aanhang/hub events of followed bands. Following a recurring jam is
  independent of following the band. It replaces that series in the band digest with one
  in-app question per person and series in weeks with a visible, confirmed, unanswered jam.
  The first count that week picks the earliest remaining date. Both the bell and its count
  recheck visibility, blocks, attendance and the follow. Scene is one selectable
  section of the account overview (see Weekoverzicht). Never a browser alert.
- **Tiers.** Aanhang may call the agenda, Volgen, the event page and their own RSVP
  (`aanhangRoutes`); nothing that carries songs. Live: `changed/scene` with the event path, to
  the host band and every account with an answer.

### 7.0.3 "Nog eens samen spelen?" after a jam (built Dec 2026, SOCIAL §8.6)

Migration `0053_samen_spelen`. Code: `store/samen.go`, `server/samen.go` (routes at its top),
`web/src/app/samen.ts`. The rules in SOCIAL §8's decisions
apply: no ratings, no counts, mutual only, in-app only.

- **Who.** Players of a scene event of kind `jam` or `open` (an accepted *meespelen* answer),
  not cancelled. People shared a line-up when they sit in one row of the jam's suggested
  line-up (`SuggestLineup`); without rows (an open repetitie, a jam without songs) everyone who
  played is one group (`SamenGroups`). Never bandmates (they already play together), and a
  block either way (person or band) hides the pair everywhere.
- **The round** (`samen_rounds`, `samen_pairs`). Opens at 00:00 the day after the event and
  stays tickable for 14 days (`SamenWindow`, `SamenOpen`). It is made once, lazily, the first
  time any player's notice count runs in the window (`MaybeSamen`, from `talkCounts` like the
  weekly digest) or a player opens the event page: the pairs are snapshotted then, and each
  person with someone to tick gets one bell notice (`scene_notices` kind `samen`, what `prompt`,
  count = how many people). Never a push (`server/push.go` has no case for it).
- **Ticks** (`samen_ticks`) are private: `PUT /api/scene/events/{id}/samen/{member}` `{tick}`
  answers only about the ticker (`{ticked, mutual}`), and nothing anyone else can call changes
  with a one-sided tick: the other's event page, notices, Muzikantkaart list and export are
  byte for byte the same (Go `TestSamenRoundAndPrivacy`, e2e `samenspelen.mjs`). A tick can be
  withdrawn until it is mutual (then 409). Outside the window a tick is 409 `closed`; one-sided
  ticks of a closed round are deleted on the next sweep (`dropClosedTicks`).
- **Mutual** (`samen_matches`, one per pair, the first event kept as context). Both get a bell
  notice (what `mutual`, `band_name` = the other's "Naam · Band", `about_account` = the other).
  The card then offers *Contact opnemen*: `POST …/samen/{member}/contact` `{text, mode}` goes
  straight through `openPair` (trust.go, the single reveal point the prikbord and accepted
  contact requests use): with the chooser of §10.10 a 1-on-1 Gesprek (default) or a space between
  the two bands, with the text as the first message; once there is one (`samen_matches.conv_id`
  or `space_id`) the button goes there. No request step, no daily contact limit, `contact_open` not asked
  (both said yes). Frozen accounts are refused; a link needs the account off probation.
- **"Speelde al met je".** `PlayedWith(acct)`: the accounts with a mutual match, minus the ones
  acct hid (`a_hidden`/`b_hidden`: `PUT …/samen/{member}` `{hidden}`, per person, the other
  never learns it) and blocks. Marked as `played_with` on people already listed: jam
  signups (*Wie komt er* and the host's list) and the Muzikantkaart directory; the invaller
  search adds it when it exists. A co-player counts as known for `KnowsMember`, so they can be
  blocked.
- **Blocks and deletion.** `BlockPerson` deletes the pair's ticks, match and mutual notices
  (`forgetSamen`); reads filter blocks again. Account deletion removes ticks both ways, pairs,
  matches and the notices about the person. The account export has `samen-spelen.json`: the
  person's own ticks and the mutual ones, never a tick someone else made that did not become
  mutual.
### 7.0.4 The public agenda (built Dec 2026)

Band leader's decision (16 Dec 2026, "Scene discovery"): events get a public discovery surface,
choice "Public agenda + feed". Migration `0054_public_agenda` (`social_events.public`). Code:
`store/publicagenda.go` (which events, which fields), `server/publicagenda.go` (the page and
feeds), the tick in `web/src/app/scene.ts`.

- **One concept, two ways on.** *Openbaar* means "also for people without an account", for
  gigs on the band page as for scene events, so both land on the same agenda:
  - a scene event whose host ticked **Openbaar** in *Organiseren* (under *Scene*, lids and
    invallers of the host band, acting in it: the same `hostScene` gate as every host action).
    Only while visibility is *hub* and the event is *bevestigd*: the tick shows only then, a save
    with another visibility clears it, and it counts only while the stored visibility is hub.
    Off by default; a PUT without `public` keeps it. Shows kind, region and the scene text.
  - a gig marked *Openbaar* on the band page (`band_page_gigs.public`, §6.6) while the public
    band page is on and shows gigs. Shows *Optreden* and the band page's region, no text, no
    Aanmelden (it may have no scene page): its card links to the band page.
  A gig can be both; the Organiseren tick then says it is already on through the band page.
  The two flags stay separate rows (a jam or open repetitie has no band page entry), and the
  agenda reads either.
  - a **night hosted by a person** without a band (migration 0155, `events.owner_account`;
    band leader's decision, 22 Dec 2026, P0-37): its host ticks **Openbaar** in the same form,
    offered when the server's agenda is on, the basis plan allows public pages (the plan a
    personal stream uses, docs/LIVE.md) and the host is out of probation and not frozen.
    Shown with the host's name where a band's would be (no band page, so no link), kind, region
    and the text; never the venue name or the address, and the town only on the night's own
    page (below; band leader's decision, 22 Dec 2026, P0-40). It is listed only while its
    host is out of probation and not frozen, checked on every read (`store.openbaar`): when
    nobody keeps the host's standing up, a frozen or new host's night drops off by itself and
    comes back when that lapses; the stored tick never claims it is public meanwhile (the
    host is not offered the tick then).
- **Which.** `PublicEvents(from)`: today on, `bevestigd`, plus `geschrapt` ones (listed as
  *Afgelast*, so feeds can cancel); never a voorstel or optie; a band whose plan has
  `may_public = 0` has none, nor a person's night while the basis plan has it. Sorted by day,
  day part, start.
- **What, never what.** `PublicEvent` has only band name, public page slug, day, part, start,
  kind, region and the scene text. Never the address, the planner place or note, setlists,
  songs or lyrics, participants (names or counts), followers. `TestPublicAgenda` checks the page,
  the iCal and the RSS for the address, the place, the note and a participant's name and band.
- **`/uitagenda`** (not `/agenda`: that is aanhang's view in the app). Server-rendered like
  `/p/{slug}`: no script, CSP `default-src 'none'` with images, fonts (the self-hosted Archivo and
  Inter by their hashed names) and inline style from the page itself. Month headings, a card per
  event (a date tile, kind, band linking to `/p/{slug}` when that page is on, time, "Regio: …",
  the text), *Aanmelden* (gig) or *Aanmelden of meespelen* → `/scene/{id}`, and *In je
  agenda zetten (.ics)*. Region chips (`?regio=<id>`, ids from the one list; the regions that have
  something on, plus the chosen one; an unknown value is ignored). Title, description and
  OpenGraph follow the region and the count; the preview image is `/uitagenda/og.jpg`, a fixed
  1200×630 card (the mascot beside a calendar sheet, `bandcard.go`), so a chat app shows a large
  card. `noindex, nofollow` (the band page's *vindbaar*
  choice is per band; this page mixes bands). `Cache-Control: no-cache, no-transform`, as every
  HTML page. Each card links the night's own page; a jam or open rehearsal on the scene says
  *Ik wil meespelen* (to that page's `#meespelen`), a scene gig keeps *Aanmelden* → `/scene/{id}`.
- **A page per night** (band leader's decision, 22 Dec 2026, P0-40; `internal/server/publicnight.go`,
  `store.PublicNight`): `/uitagenda/{id}`, the link a host shares in a group chat or a story. The
  same rule as the agenda, checked on every read: while the night is not (or no longer) Openbaar,
  or the agenda is off, it is a 404 that points to `/uitagenda`. It shows the kind, the host (band
  linking to `/p/{slug}`, or the person), the day and time, the town of a person's night and the
  region, the text, the instruments the host asks for that still have a place (counts are never
  shown), *Komende stream* / *Nu live* / *Terugkijken* to the watch page (§7.0.6, publicwatch.go)
  and *In je agenda zetten*; a cancelled night says *Afgelast* and a past one *Geweest*, neither
  takes sign-ups. Never the venue, the address, the planner place or note, the house rules or who
  comes. The preview card `/uitagenda/{id}/og.jpg` is the release card (1200×630 JPEG,
  `releaseCardJPEG`) around the band's logo, or its own artwork for a night without one; cached
  per logo version only. The page speaks the visitor's language (Accept-Language, the `night.`
  keys) and varies on it and the cookie.
  **Ik wil meespelen.** Signed in, it opens `/scene/{id}`. Signed out it opens *Erbij vragen*
  (`/aanvragen?muzikant=1&avond={id}`, §6.4) with the night attached: the form shows the night,
  asks which of its open instruments (at a jam with a list), shows the house rules with a required
  tick and preselects the night's region; the request stores the night, the instrument and the
  tick (migration `0218_night_requests`). The server refuses a night that takes no sign-ups (409
  `night`), unticked rules (`rules`) or an instrument the host does not ask for
  (`night_instrument`). The admin sees the night beside the request. Nobody is told before the
  account exists (a stranger's form never reaches a host). When the account is made from the
  approved request, it signs up to play there as a person, waiting for the host like any new
  account in probation (SOCIAL §4), and the host gets the usual *scene-request* notice; the new
  account lands on the night. When the night was cancelled, is over or stopped being Openbaar by
  then, the account is made without the sign-up and the person finds the night as anyone does.
  `GET /api/uitagenda/{id}` gives the form the same fields (no address) plus the house rules.
- **Feeds.** `/uitagenda.ics[?regio=]` and `/uitagenda.rss[?regio=]`, plus `/uitagenda.ics?id=N`
  for one event; the iCal `URL` and the RSS `link` are the night's own page. iCal: `UID:agenda-<id>@<host>` (not the band feed's `event-<id>`, so both can sit
  in one calendar), `SEQUENCE` = planner rev − 1 (a move or cancel raises it), `DTSTAMP` = the
  latest change, `STATUS:CONFIRMED | CANCELLED`, `LOCATION:Regio <name>`, times in
  `Europe/Amsterdam` like the band feed (below). A deleted event drops out (subscribed calendars remove it on the next refresh).
  RSS 2.0 with `atom:link rel=self`, a `guid` per event. `Cache-Control: public, max-age=300,
  no-transform`; `X-Robots-Tag: noindex`.
- **Aanmelden signed out.** `/scene/{id}` is an app route (also without `/b/{slug}`; the old `/overleg/scene/{id}` redirects there).
  Signed out it is the usual skeleton under *Inloggen*; on that path the dialog's heading reads
  *Inloggen om je aan te melden*, a line says why (sign up as publiek or to play; the address
  once signed up) and *Nog geen account?* explains invitations and links back to `/uitagenda`.
  After signing in the same URL opens the event.
- **One door for the public pages** (band leader's decision, 22 Dec 2026, P0-45;
  `internal/server/publichouse.go`). `/uitagenda`, `/luisteren`, a night's page, band pages
  (`/p/{slug}`), musician pages (`/muzikant/{slug}`) and release and post pages link to the
  public overviews that are on (`/uitagenda`, `/luisteren`; never to the page itself) in their
  footer; `/uitagenda` and `/luisteren` also link each other near the top. A band page links a
  member's name to their own musician page when that page is on (a musician page already links
  its bands). The landing page has a door *Je bent fan of wilt luisteren* (Uitagenda, Luisteren,
  each only while on; the door goes when neither is) in the group *Zonder account* under
  *Zo kom je binnen*, apart from the doors that need an invitation. Signed out, `/scene` and its tabs
  (`/scene/{tab}`, not an event `/scene/{id}`) show the place's public door instead of the
  skeleton and dialog: its name and intro, Uitagenda and Luisteren when on, *Inloggen* (the
  dialog; signing in reloads the same Scene tab) and *Erbij vragen*; it fetches only
  `GET /api/about`. **The place's name and intro** are server settings (`public_name` ≤ 60,
  `public_intro` ≤ 300 characters;
  Beheer → Publiek → Server en steun (`/beheer?tab=publiek&view=informatie`); `PUT /api/admin/public-house {name, intro}`, audit log `public_house`; `GET /api/about` → `public
  {name, intro, agenda, listen}`). The agenda is titled *Uitagenda van {name}* with the intro as
  its lead and `og:site_name` {name}; `/luisteren` says *op {name}*; the other pages show the name
  in their footer; the signed-out Scene reads *De Scene van {name}*. When nobody sets or keeps
  them, the pages say Akkoord and their own lead, as before; emptying the fields brings that back.
- **Switches.** `akkoord admin set public_agenda off|on` or Beheer → Publiek → Agenda (`/beheer?tab=publiek&view=agenda`) (`PUT /api/admin/public-agenda {on}`; `server_settings.public_agenda`, audit
  log `public_agenda`; `Config.public_agenda`). Off, and also with `-public-pages=false`: the page
  and feeds are 404 and the tick is not offered (`public_agenda: false` on the host's event page;
  a PUT keeps the stored value). Under the public pages' rate limiter (60 a client a minute, 1200
  for the server).

### 7.0.5 Releases, posts and following (designed Dec 2026)

Band leader's decisions, 18 Dec 2026 (docs/SOCIAL.md §6, *Publishing and following*): a band
or a musician publishes a take as a **release** with its own page, writes **posts** on its own
**channel** that signed-in people answer, and is **followed** by people who are told about
both, without an algorithm and without public counts. This section is the design. Built so far:
a band's release and its signed-in page (migration 0102, `internal/server/releases.go`), and its
public page, player, download, embed, RSS feed and the signed-out notice form `/melden`
(migration 0115, `internal/server/publicrelease.go`, `publicnotice.go`; signed audio URLs carry
`k` = `a` page, `f` feed, `d` download; a notice is stored as a report plus a `public_notices`
row); the band's channel with posts and replies (migration 0114, `internal/server/posts.go`,
`internal/store/posts.go`, `web/src/app/kanaal.ts`); and following that tells you: Volgen on band
cards, releases and Muzikantkaarten, the bell, push and e-mail kind *volgen* and the digest lines
(migration 0113, `internal/server/following.go`); and public posts (U47): a post with audience
*Iedereen, ook zonder account* gets `/p/{slug}/bericht/{pid}`, a line under *Berichten* on
`/p/{slug}` and an item in the band's feed, without replies, while the band page is on
(`internal/server/publicpost.go`; a signed-out notice on one is `public_notices.target_kind`
`post`, migration 0122; a public post, and one for everyone signed in, may hold no line of any of the band's songs; a band that
beheer hid after a report loses its public pages); and the band's own numbers (U29, migration
`internal/server/numbers.go`): the follower total in Band → Bandpagina → Releases (`/band/bandpagina#uitgaven`), for lids only, and the people who listened per release, one real listen once per person (E83, migration `0229_release_listens`, *The owner's own numbers*). A musician’s own channel (migration `0165_musician_pages`, `internal/server/cardpublish.go`) uses the same release and post tables. A card post belongs to its owner account and has no workspace. Its replies default to off. Hiding the card disables its public page, deleting the card removes its channel, and deleting the account also deletes the uploads. This extends §6.6 (band page, public band page, Muzikantkaart), §7.0.2 (following),
§10.4–10.5 (moderation, trust, *Melden*), §10.8 (push) and §10.15 (e-mail). The journeys are in
[PERSONAS.md](PERSONAS.md) §4, *Publishing and following*.

**Words.** The *owner* of a channel is a band (its lids act for it) or one account with a
Muzikantkaart. A *release* is one recording or video plus a title, a cover, a note and a date. A
*post* is a short text by the owner, optionally pointing at a release. A *reply* is a signed-in
person's answer under a post. A *follower* follows explicitly or through a current entourage membership (0196).

#### Data model

- **`releases`**: `id`, exactly one of `workspace_id` (band) or `account_id` (musician);
  one of `recording_id` (a band take or master), `media_id` (a video)
  or `card_recording_id` (a musician's recording). `title` (≤ 80, defaults to the song's title), `note`
  (≤ 1000, plain text), `day` (YYYY-MM-DD, defaults to the take's day), `cover`
  (`none | logo | image`), `audience` (`aanhang | scene | public`; `aanhang` only for a band),
  `download` (0/1), `own_work` (0/1, checked against the song when linked), `state` (`live | withdrawn`), `mod_hidden`, `post_id` (the
  announcing post), `created_by` (member or account), `created_at`, `updated_at`,
  `withdrawn_at`. A take has at most one live release (unique index on the live row).
- **Drafts** (0197). `/api/band/releases/drafts` is shared by the band's lids.
  `/api/me/releases/drafts` is private to the musician. They store a source
  reference and checked form values. An upload stays with its uploader.
  Each edit, deletion and publication must match the last `updated_at`
  revision. Publishing consumes the draft in the same transaction. The
  minute sweep removes drafts after 30 days. Rights checks and permission
  to activate a public page always need a fresh decision.
- **Wie werkte mee** (0199). A release credit identifies a musician card,
  a band member or one free name and role. A person approves their role in
  the bell and separately chooses public visibility. While pending, only
  that person and the band's lids can see the request. Changing the role
  creates a new request. An account taking over a membership cannot inherit
  a credit. Up to 20 guest names and roles appear as unlinked release text
  wherever the release is available. The same song text guard applies.
- **`release_covers`**: one image per release (JPEG, PNG or WebP, sniffed from the bytes, at most
  2 MB, re-encoded to a 1200 px square JPEG without metadata by the image path the band logo
  uses; `none` shows initials, `logo` the band's approved logo).
- **`release_listens`** (migration `0229_release_listens`, E83): `release_id` → `people`, `since`;
  the people who listened per release (*The owner's own numbers*). `since` is set for the
  releases that were already out when counting began. **`release_listeners`**: `(release_id,
  account_id)`, so that an account counts once per release, ever; read for nothing else. Both
  global, like `releases`. The earlier `release_plays` (0128, U29: a GET from the first byte of
  the file once per client per clock hour) counted downloads, preloads and returns as plays;
  E17 stopped reading it and 0229 dropped it.
- **`card_recordings`** (narrow slice built, U71, migration `0125_card_recordings`: upload, listening copy, placement, Zo klinkt het; §6.6 *Mijn opnames*): a musician's own uploads, outside every band: `id`, `account_id`,
  `name`, `day`, the file fields of `recordings` (`ext`, `mime`, `size`, `received`, `state`
  `uploading | ready`, `duration`, `peaks_json`), `own_work`, `created_at`. Stored under
  `recordings/card/` and placed like band recordings (an object of class `recordings`, §9 and
  TOPOLOGY §11), with the same chunked upload, sniffing, listening copy and waveform jobs. No
  chapters, takes or sessions: one file is one recording, trimmed with the existing skip editor.
  Private to the account until released.
- **Posts reuse the conversation model** (§10). A post is a conversation of kind `post` with the
  new scope `kanaal`, owned by the band (`conversations.workspace_id`) or, later, the account
  (a column of its own: `conversations.owner_account` already holds the creator's account since
  migration 0108), with a `post_audience` (`aanhang | scene | public`), a
  `replies` mode (`on | aanhang | off`; `aanhang` only for a band) and an optional `release_id`.
  Built for bands (migration 0114: the scope and kind CHECKs widened in place, no rebuild).
  `replies = off` still lets the band's own lids and invallers answer; a post that announces a
  release shows only while the release is live, and never beyond the release's audience. The
  lids' hides, undos, replies switches and removed posts go into `channel_log`.
  Its first message is the post (by a lid, shown as the band, `as_band`, or as "Naam · Band"; on
  a musician's channel as the person); replies are messages with `parent` = the post. So the
  composer, edit, delete, unread, live sync, person blocks, *Melden* (kind `message`) and the
  plein moderator's hide (`hidden_at`) are Overleg's. Cards, mentions of `@iedereen`, reactions
  and polls are refused in scope `kanaal`. A post is at most 2000 characters (a musician's 500),
  a reply 500.
- **`card_follows`**: `(account_id, card_account_id, created_at)`, the musician's twin of
  `band_follows` (§7.0.2), which is reused as is.
- **`musician_cards`** gains `public_on`, `public_slug` (fixed the first time it goes on, from
  the same slug rules as `/p/`), `public_photo` (off) and `indexable` (off). Each personal post starts with replies off.
- **`public_notices`**: signed-out notices (below): `id`, `code` (the reference), `target_kind`
  (`release | post | page | musician | lesbrief`; a Lesbrief by its setlist), `target_id`, `category`, `explanation`, `work` (for
  *auteursrecht*: which work, and whether the notifier is the rights holder or acts for one),
  `name`, `contact`, `good_faith_at`, `snapshot_json`, `state` (`open | decided`), `decision`,
  `decided_at`, `created_at`. Name and contact are deleted 6 months after the decision.
- **Notices**: `scene_notices` kinds `scene-release` and `scene-post`, one row per follower per
  owner per day (a second item that day updates the row and its line, it does not add one).
  `reports` gains the category `auteursrecht` and the kinds `release` and `post`.
- **Server settings**: `release_covers` (on), `musician_pages` (on), `public_discover` (off), `card_quota_mb` (200),
  `release_max` (100 live releases per owner). Plans keep `may_public` for bands.

#### Who sees what

The rule lives in one place, `ReleaseVisible(viewer, release)` / `PostVisible`, next to
`SceneVisible`; a hidden release or post is a 404, as for events.

| viewer | `aanhang` item | `scene` item | `public` item | replies |
|---|---|---|---|---|
| lid or invaller of the owning band | yes | yes | yes | read and write; lids hide |
| aanhang of the owning band | yes | yes | yes | read and write (also when `replies = aanhang`) |
| anyone else signed in (any band, any tier but wacht; a home without a band counts, §10.2) | only followers for a release with `include_followers` | yes | yes | read and write while `replies = on` |
| the musician who owns the channel | — | yes | yes | read and hide |
| someone the owner blocked (person block) or whose band the owning band blocked | no | no | as signed out | no |
| signed out | no | no | on `/p/` or `/muzikant/` while the page is on | never shown |
| wacht | no | no | as signed out | no |

- *scene* has the meaning of a `hub` event (§7.0.2): everyone signed in. Being listed in the
  directory decides only whether the band turns up in Bands zoeken; a scene release of an
  unlisted band is reached through a follow, a notice or a link.
- **Never on a release or post**, in any audience: song text, chords text, scat, setlist,
  session, other takes, the planner, member names other than the author's own "Naam · Band"
  (and on public pages only names their owners ticked, §6.6), the uploader of the take, play
  numbers or follower numbers.
- **Lyrics guard.** A release has no lyrics field and the form offers no scat. The server
  refuses a release note, or a post that announces a release, that contains any line of any of
  the band's songs (not only the take's) of four or more words (case and punctuation folded; 400 `{lyrics: true}`, *Geen
  songtekst in de toelichting*). The existing warning that sung words are audible stays on
  *Openbaar*.
- **The take follows.** A release plays the take as it is now: a re-cut (TAKES J10) shows
  *Bijgewerkt* on the page and sends nothing. A take withdrawn from the band, deleted or made
  private withdraws its release (`state = withdrawn`), its feed item and the announcing post.

#### Covers, eigen werk and the operator switch

- Migration 0195 associates a release with its song. `songs.work` can be unknown,
  original or cover. The writers and declaration live on the song and edits use
  its revision. An unknown declaration never proves ownership. A personal release,
  video or unlinked jam can carry a separate declaration. A correction to cover
  removes public playback and downloads. Reference tracks, backing tracks and
  karaoke recordings cannot be released.
- A file upload starts as a restricted recording. A completed band master stays
  available to full band members under Opnames. Publication has its own audience.
  It grants no access to the underlying session, stems or master. Changing a
  schedule, withdrawing a release or opting out of follows leaves previous
  recording shares intact.
- **Public and download need eigen werk.** The server checks the current
  declaration at save and playback.
- **Openbaar needs the public band or musician page.** The publisher sees the address and
  what will become public before agreeing. An established account can opt in with the rights
  tick. Only a successful release save can activate the page. A changed address invalidates
  the choice. A new band page starts with its bio, links, photos, gigs, takes and search
  indexing off. Existing pages retain their settings. A musician must have a visible card.
  Turning the page off hides public releases from visitors again (decision, 21 Dec 2026).
- **A cover** may be released to `aanhang` or `scene`, never `public`, never as a
  download. The form explains the restriction beside the audience.
- **The operator switch** *Covers uitbrengen binnen de server* (`akkoord admin set
  release_covers off|on`, Beheer → Publiek → Covers uitbrengen (`/beheer?tab=publiek&view=covers`); audit `release_covers`). Off: a cover
  reaches at most the band's own aanhang (`aanhang`), and a live `scene` cover release turns
  into `aanhang` with a notice to the lids. A musician's channel has no aanhang, so with the
  switch off a musician releases only eigen werk.
- The huisregels and privacy templates gain lines on covers, public posts, the notice form and
  that the operator is a hosting service that acts on notices.

#### Routes

Signed in (`auth`; tiers in `tiers.go`: the band writes are `lidOnly`, the musician's under
`homeRoutes`, the reads in `aanhangRoutes` and `homeRoutes`):

```
GET    /api/{band|me}/releases/public-page     proposed address, page state and any reason public is unavailable
GET    /api/band/releases                       the band's releases (lids)
POST   /api/band/releases                       {recording, title, note, day, audience, download, replies, post?}
PUT    /api/band/releases/{id}                  the same fields; {state: withdrawn} = Intrekken
PUT    /api/band/releases/{id}/cover            image body, or {cover: none|logo}
GET    /api/band/numbers                        {followers} (lids; plays hidden, E17)
POST   /api/band/posts                          {body, audience, replies, release?, as_band}
PUT    /api/band/posts/{id}                     {body?, replies?}; DELETE removes the post and its replies
GET    /api/me/opnames, POST /api/me/opnames    a musician's own recordings (chunked upload as /api/recordings; built, U71)
PUT    /api/me/opnames/{id}/chunk?offset=, POST /api/me/opnames/{id}/complete, PUT|DELETE /api/me/opnames/{id}, GET /api/me/opnames/{id}/audio
GET    /api/muzikanten/{id}/opname              Zo klinkt het from the card's own recordings (built, U71)
DELETE /api/me/muzikantkaart                    the card; the own recordings stay (built, U71, K14)
GET    /api/me/releases, POST, PUT /{id}, PUT /{id}/cover     as for a band
GET|POST /api/me/posts, PUT|DELETE /api/me/posts/{id}, GET /api/me/posts/log
GET    /api/me/numbers                          the musician's own totals
PUT    /api/me/muzikantkaart/public             {on, indexable, photo}; 403 {refused: server} when off
GET    /api/directory/{id}/channel?before=      a band's releases and posts the viewer may see, newest first
GET    /api/muzikanten/{id}/channel             the same for a musician
GET    /api/releases/{id}                       one release page
GET    /api/releases/{id}/audio                 the listening copy, Range; counts a play
GET    /api/releases/{id}/download              the original as a file, only while download and own_work
GET    /api/releases/{id}/cover
PUT    /api/scene/follow/{band}                 {on} (exists)
PUT    /api/muzikanten/{id}/follow              {on}
POST   /api/posts/{id}/replies/{msg}/hide       {reason}; the owner (lids, or the musician)
```

Replies are posted through `POST /api/convs/{id}/messages` with `parent`, gated by `mayReach(…,
"reply")` (blocks and *Bevriezen*; probation does not stop a reply, but its links wait as
everywhere, `mayReach(…, "link")`). App routes: `/scene/bands/{id}` gains *Berichten van de band*,
`/scene/bands/{id}/r/{rid}` (release) and `/scene/bands/{id}/bericht/{pid}` (post);
`/scene/muzikanten/{id}` with `/r/{rid}` and `/bericht/{pid}`; Band → Bandpagina (`/band/bandpagina`) gains *Releases*
and *Berichten*. Ik → Muzikantkaart (`/ik/muzikantkaart`) owns the public profile and posts.
Ik → Mijn opnames (`/ik/opnames`) manages personal releases under `#releases`. Owner links use `#release-{id}`
in the corresponding workspace. The id belongs to the release. A personal upload uses `#upload-{id}`.

The *Van jou* section of Scene → Uitgebracht (`/scene/luisteren`) and
Band → Bandpagina → Releases (`/band/bandpagina#uitgaven`) share a searchable picker of
the band's published takes. Choosing an existing or scheduled release opens its management
row. Choosing another take opens `/opnames/{id}?uitbrengen=1`. Opnames consumes the hint once
and checks the loaded take and current membership before opening the release form.
Creating, scheduling, editing or withdrawing a release leaves the source recording's
audience unchanged. Only the release endpoint grants playback to the selected audience.

The signed-in release page reads `GET /api/releases/{id}/comments?all=1`.
It combines the release's own discussion with visible replies to channel
posts about it in message order. The server checks each conversation
separately. Replies stay with their original post and inherit its audience.
A comment can have no timestamp (`plain:true`) or start at any point in
the recording, including zero. The waveform comes from the released audio
or the video’s listening copy. A chapter uses its own peaks. Withdrawing
a release removes playback and the discussion. Eligible signed-in visitors
can still see a withdrawal notice, and the publisher can issue a new release
from an available source.

The public routes use the public pages' rate limiter and `html/template`.
The release detail page adds two embedded, hash-authorized scripts to the
usual policy (§6.6). The first enhances native audio with a seekable
waveform and lets eligible signed-in visitors follow via a same-origin
request. Only those visitors receive a follow API path. The page varies by
cookie. The second (`releaselisten.js`, E83) reports one real listen
(*The owner's own numbers*) with a same-origin request and notes it in the
browser's own storage. The public band page retains native controls; the
frame carries only the listen report (its policy adds that hash and
`connect-src 'self'`).
The server renders the social preview from the chosen artwork and keeps
a bounded memory cache by release and artwork version. Every request
rechecks visibility. Changing artwork, withdrawing a release or hiding it
in moderation evicts its preview.

```
GET  /luisteren                       public own-work releases, newest first, with region, genre and kind filters
GET  /luisteren/feed.rss              latest 48 public own-work releases and signed enclosures
GET  /p/{slug}/r/{rid}                 public release with player, cover, title, artist, credits, note, follow and RSS
GET  /p/{slug}/r/{rid}/audio?e=&t=     signed like /take (HMAC, about 6 h), Range, no-store; counts a play
GET  /p/{slug}/r/{rid}/download?e=&t=  only while download and own_work
GET  /p/{slug}/r/{rid}/cover
GET  /p/{slug}/r/{rid}/og.jpg          1200 × 630 social preview
GET  /p/{slug}/r/{rid}/embed           the player alone for an iframe: frame-ancestors * on this route only
GET  /p/{slug}/bericht/{pid}           a public post, without replies
GET  /p/{slug}/feed.rss                RSS 2.0 of public releases (with <enclosure>) and posts
GET  /muzikant/{slug}…                 the same set for a public musician page
GET  /melden?u=<path>, POST /melden    the signed-out notice form
GET  /melden?lesbrief=<report_id>      the same form for a Lesbrief (§13a)
GET  /melden/{code}                    the notice's state by its reference
```

Beheer → Publiek → Luisteren (`/beheer?tab=publiek&view=luisteren`) (`PUT /api/admin/public-discover {on}` or `akkoord admin set
public_discover on|off`) controls both discovery routes. Both return 404 by default and whenever
public pages are disabled. They recheck the owner’s public page and the current original-work
and audience rules of each release. The page shows 20 visible releases at a time, ordered by
publication time and id. No posts, reactions or counts. Disabling the directory leaves each
owner’s public page and feed available.

The service worker bypasses `/luisteren`, `/muzikant/` and `/p/`. Unknown, off,
withdrawn, hidden and refused items all give the same 404.

#### Following and telling

- **Aanhang** automatically follow their band on joining. Existing supporters
  without a subscription receive the same one-time notice in Luisteren and
  the bell. *Niet meer volgen* there, in Ik or on the band page stops news
  without changing which releases they can hear. `band_follow_off` keeps
  that choice across invitations until *Volgen* clears it. Leaving the tier
  removes only `band_follows.via='aanhang'`. Personal follows survive.

- **Volgen** is one tap on a band's or musician's card, on a release and on a post
  (`band_follows`, `card_follows`). Private: the owner sees only the total (below), never who;
  nobody else sees either. *Niet meer volgen* is one tap on the card and in every notice.
- The editor's preview counts each eligible following account once.
  A supporter who follows the band counts in the aanhang. Other followers
  count separately. The band's own players, blocked accounts and people
  who stopped following receive no automatic announcement. An explicit
  `include_followers` extends the aanhang audience of a new release to
  current followers subject to the server's cover policy. Older releases
  retain their previous audience.
- Publication records `releases.told_count` and the first `told_at` (0198).
  A wider audience adds the new recipients. The band sees that total
  on the release, in *Van jou* and under Releases on
  Band → Bandpagina (`/band/bandpagina`); no play count (E17).
  *Net uit* offers *Delen* in Luisteren for seven days.
- **Bell.** A new release or post an account may see, from an owner it follows: one
  `scene-release` or `scene-post` notice per owner per day ("De Wolven bracht *Nachtbus* uit",
  "Femke schreef een bericht"). A release with its announcing post is one notice. Edits,
  re-cuts and replies otherwise notify nobody but the post's owner (a reply notifies the owner's lids or
  the musician as kind `talk`, at most once per post per hour).
- **Push** (§10.8): a new device kind *volgen* (*Nieuw van wie je volgt*), off by default even
  when push is on; payload the notice's band or person and its fixed line, never the post text or
  the release note. The account's quiet hours hold it.
- **Digest.** *Deze week in de scene* (§7.0.2) gains *Nieuw van wie je volgt*: up to five lines
  (owner and title), no numbers.
- **E-mail** (§10.15): *Meldingen per e-mail* gains the kind *volgen*, off by default, only for a
  confirmed address. The usual rules: unread after 15 minutes, at most one mail per 15 minutes,
  held during the account's quiet hours, the daily cap. The mail carries the owner's name, the fixed line
  and a link, never the post or note, with `List-Unsubscribe`.
- **Feeds without an account.** `/p/{slug}/feed.rss` and `/muzikant/{slug}/feed.rss`: RSS 2.0
  with `atom:link rel=self`, one `<item>` per public release (title, the note, the page link, an
  `<enclosure>` to a feed-scoped signed audio URL valid 7 days, renewed on each poll, so podcast
  apps can play it) and per public post (its text). Only public items; a withdrawn or hidden item
  drops out. `Cache-Control: public, max-age=300, no-transform`; `X-Robots-Tag: noindex`. Nothing
  about the reader is stored beyond the limiter's counters. The page shows *Volgen in je
  podcast-app of RSS-lezer* next to the existing *In je agenda (.ics)*.

#### Listening on the go

*Bewaren voor onderweg* in Scene → Uitgebracht (`/scene/luisteren`) is explicit per item or for
the whole saved list. `release_saves.offline` records that choice, without
a device identifier or listening history. The signed-in copy route checks
the current release, audience and save on every request. It serves only
inline listening audio (or a tag-stripped MP3/WAV stream without an encoder).
It counts no play. The ordinary download and own-work rules stay in force.

The browser keeps only this audio and the minimum player metadata in a
separate account cache. Synthetic cache keys have no HTTP handler. The app
uses short-lived blob URLs for native playback and seeking. It checks a
manifest of ids and revision stamps at online start and reconnection, drops
inaccessible or changed items and expires each entry 30 days after its
original save on the device. Logging out clears the cache. Music saves
never opt anyone into offline band material. If the identity request is unreachable, a listener on the last verified account and workspace can reopen a player-only view with no signed-in privileges. Connecting again reloads the session and its permissions.

*Zuinig afspelen* or a slow connection requests `v=rlow`, a normalised
Opus/WebM copy at 48 kbit/s. The ordinary listening copy remains the
fallback. Recording job `rlow` has its own machine duty and server reserve,
following `proxy`. A missing encoder never blocks normal playback. Personal
card uploads follow their existing local listening-copy pipeline.

#### Scheduled releases

The date printed on the release and the optional publication time are independent.
A future `release_at` (UTC milliseconds) reserves the take. Scheduling preserves its
existing shares and grants no additional access to the source recording. Until publication only
the musician or band lids may open the release in the app. A preview invitation
is a separate permission. The editor can reschedule or withdraw a pending release.
New schedules announce by default (0200). Existing schedules and *Geheim
houden tot het moment* stay private. *Binnenkort* in Luisteren and on the
band page checks the future audience before returning the title, publisher,
cover and time. A public band page may announce public originals. The
release link shows a countdown via a separate `/upcoming` projection.
Audio, video, downloads and discussion keep their own release-time checks.
*Herinner me* records one request per release and account. At publication
the server combines requests with current followers, checks access again,
sends at most one notice per account and removes the requests. Making
a schedule secret or withdrawing it cancels reminders.

On startup and once a minute, the server checks the current take and audience.
One transaction clears the reservation, sets the feed timestamp and writes any
requested announcement and credit requests. Only the winning sweep tells followers.
A withdrawn release never goes live. Previously published work cannot be scheduled
again in place.

A scheduled audio première (migration 0181) uses the same transaction. An
indexed check runs every second. Publication fixes the start to the scheduled
instant and the end to that instant plus the duration of the listening copy.
A delayed sweep skips the live phase if the track has already finished.
Eligible followers get one `live` notice per release through their existing
follow preferences. The bell rechecks access and presents an ordinary release
afterwards. No title or chat text enters the push.

The signed-in release page calibrates its monotonic clock against the server
timestamp at the request midpoint. It seeks the existing player on demand.
The shared chat uses a separate `release` room with the same current audience,
the original host and the band's current managers. Posting stops at the end,
with seven days of read-only retention. Public pages and preview invitations
grant no room access. Playback, scheduling and moderation require no provider.

#### The owner's own numbers

`GET /api/band/numbers` (lids) and `GET /api/me/numbers` (the musician): `{followers}`, the
follower total. On the release itself the owner (the band's lids, the musician for their own
channel) gets `listened`, the people who listened (below), and `listen_since` when counting began
after the release. Nothing else: no listener, place, device, referrer, follower name or
comparison with other owners. Invallers and aanhang do not get the numbers (403) or the count.
Numbers never appear on any page someone else can see, in a feed or in an export of another
account. Bandpagina → Releases (`/band/bandpagina#uitgaven`) shows the follower total, one line
saying what a listen is, and per release the people who listened in its status line; the
release page shows the same status line to the band's lids; Ik → Mijn opnames (`/ik/opnames`)
shows it under each of the musician's own releases with the same explanation;
Ik → Muzikantkaart (`/ik/muzikantkaart`) shows the musician's own follower total. Luisteren (*Van
jou*), the done card, the Releases tile and the phone's Bandpagina row show no count.

**One real listen, once per person** (band leader's decision, 22 Dec 2026, E17 then E83). E17
hid every count because the earlier counter took a file request as a play; E83 brought the
count back under this rule, and migration `0229_release_listens` dropped the old rows.
- *A listen* is playback in Akkoord's own player (the release page, Luisteren and every other
  in-app player of a release, the public release page, the embed) that has played at least 30
  seconds of the release, or the whole release when it is shorter (its length less a second),
  reported by the page while it plays (`web/src/app/listencount.ts`, `listenclock.ts`;
  `internal/server/releaselisten.js` on the public page and the embed). Only playback moving
  forward at its own pace adds time: a seek, a jump, a pause, a stall and preloading add
  nothing, and at double speed it still takes 30 seconds of the release. A file request on its
  own never counts: no feed enclosure, podcast app, download button, offline save, preload, link
  preview or crawler (also refused by its User-Agent when it does report).
- *Once per person*: signed in (in the app, or on the public page with a session), once per
  account per release, ever (`release_listeners`, read only to skip a second count, in the
  account's own export, deleted with the account; the count stays). Signed out, once per
  browser per release, remembered only in that browser (`localStorage`, no cookie or id sent:
  the page sends the listen once and notes locally that it did). The server also keeps, in
  memory only, an hourly keyed set of (address, release) so that one address adds at most one
  signed-out listen per release per hour (two signed-out browsers behind one address within the
  hour count once). The band's own lids and invallers, and the musician on their own channel,
  never count. A release planned for later, withdrawn or hidden counts nothing.
- *Shown as*: people who listened, per release since its release, never who; the label says
  what it counts ("12 mensen luisterden 30 s of langer", "Nog niemand luisterde 30 s of
  langer"). A release that was already out when counting began (`release_listens.since`) says
  from when ("geteld vanaf 23 december 2026"), so an old release never reads as if nobody
  listened before.
- *When nobody maintains it*: nothing to keep up; the count is derived from playback only, and
  there is no manual figure to go stale.
No notice, push or digest line when a count moves.

`POST /api/releases/{id}/listen` (signed in, the same audience check as the audio route) and
`POST /p/{slug}/r/{rid}/listen`, `POST /muzikant/{slug}/r/{rid}/listen` (the public page and the
embed: same origin and the `X-Akkoord` header, the public rate limit) answer 204 whether or not
the listen counted, so a report never tells whether someone listened before.

#### The public musician page

`/muzikant/{slug}`: opt-in in Ik → Muzikantkaart (`/ik/muzikantkaart`) → *Openbare pagina*, off by default, the slug
fixed the first time. It shows the card's name, instruments, region and genres, the short text,
public releases (eigen werk only) and public posts, `feed.rss`, and a *Muzikant? Log in* link. It
never shows the availability text, the photo unless *Foto op de openbare pagina* is ticked
(separate from *Foto tonen*), or a band unless the band was ticked on the card and its own public
page is on (then it links there). *Waar speelt {naam}* (`#waarspeelt`, M49) lists the next
eight public gigs of those linked bands and the public nights the musician hosts, as the public
agenda shows them (day, time, kind, band, region; never the planner's place), each linking to its
night or the band's page. Like every other public page it has a link preview (OpenGraph and
Twitter tags, `/muzikant/{slug}/og.jpg`: the photo the page shows, else the drawn sleeve; noindex
unless the page is findable), and the follow form of §10.15 (*Following a musician by e-mail*).
The musician's own public streams show there too (P0-35):
*Nu live kijken* under the card's one watch link while an Openbaar home stream runs, *Komende
stream* for a public night the musician hosts without a band (its own watch link), and *Eerder
live* with *Terugkijken · {day}* per public replay. Each entry is derived on every request from
the same audience-checked rows as the band page and the agenda; nothing is kept up by hand, so an
ended stream, a withdrawn replay or an expired term simply drops off. A band's night stays on the
band's page and never on a member's. With the page on, the card's watch link and its preview carry
the card's name; without it, only an Openbaar stream and its public replay carry it (the musician
chose Openbaar for that stream; the name only, nothing else from the card), and the idle link names
nobody. On a phone *Komende stream* reads a short day on one line (*di 22 dec · 20:00*), on a wide
screen the full date. `noindex, nofollow` until *vindbaar voor zoekmachines*. Off
with `-public-pages=false` or `akkoord admin set musician_pages off` (404; the switch refuses
with 403 `{refused: server}`). Deleting the account or switching the card off takes the page down
at once.

#### Moderation

- **The owner first.** On a band's posts any lid hides a reply (`POST
  /api/posts/{id}/replies/{msg}/hide`, the plein moderator's hide: the author still sees the
  text with *Verborgen door de band*, everyone else only that line), switches replies to
  `aanhang` or `off` in one tap (existing replies stay, new ones are refused 403
  `{replies: off}`), and blocks the person (person block, §10.5). A musician does the same on
  their own posts. Hides go to a channel log the lids (or the musician) see, with a snapshot.
- **Melden** (signed in): on a reply (kind `message`, the snapshot rule of §10.5), a post (kind
  `post`), a release (kind `release`: title, note, cover, the audio reference) and a card.
  Categories gain *auteursrecht*. Beheer → Moderatie → Gemeld (`/beheer?tab=moderatie&view=meldingen`) acts as for every report: *Verbergen*
  (`mod_hidden`: the item leaves every audience and every feed, and the owner sees *Verborgen
  door beheer na een melding*), *Bevriezen*, *Band alleen-lezen*, *Afwijzen*; every action sends
  the statement of reasons with how to object, and goes to `mod_log`. For a release the admin
  may play its audio while the report is open (the snapshot alone cannot carry a sound).
- **Private release previews** (migration `0174_release_links_secret.sql`). In *Delen*, a
  band lid or the publishing musician can issue a private streaming link for one release.
  This includes covers and releases before their scheduled time. A video
  preview requires the publishing musician or the original band uploader.
  It grants access to the audio derivative. Picture is available separately
  only through an independently authorized public video player with its
  usual short-lived playback token. The preview does not publish the
  release or change its audience. `GET/POST /api/band/releases/secret-links/{id}` and
  `/api/me/releases/secret-links/{id}` list or create previews. Only creation returns the
  bearer URL. `DELETE` at the same path plus `/{ref}` revokes a link. A frozen account or an
  account on probation cannot issue one. Beheer → Publiek → Covers uitbrengen (`/beheer?tab=publiek&view=covers`) sets the
  ceilings with `PUT /api/admin/secret-links` (defaults 30 days and 100 plays). Individual
  links default to 14 days and 20 plays, clamped to those ceilings. Lower ceilings shorten
  existing grants and account for plays already used. Higher ceilings leave existing grants alone.
  - `/geheim/{token}` is a server page with a native audio player and no scripts, downloads,
    embeds, previews in feeds, service worker cache or indexing. Only a token digest is stored.
    Page visits and HEAD requests are free. The first audio request spends a play atomically.
    A short-lived ticket lets the player seek during that play even after the last start.
    The limit counts streams served, including a new request from byte zero. A browser can
    replay data it already buffered. Playback checks the release, original owner, source take,
    link expiry, issuer privileges and moderation state on each request. It does not enter
    the public listening statistics. Hiding or withdrawing the release revokes its links.
  - *Melden* passes a separate random report reference to `/melden`. The signed-out report
    kind `secret_link` names the preview and issuer for moderation without storing the URL.
    *Verbergen* revokes only the reported link.
- **Signed out: the notice form** (DSA Art. 16). Every public release, post and page carries a
  *Melden* link to `/melden?u=<path>`. The form: the item (prefilled from the path, checked to be
  public now), a category (*auteursrecht*, *onwettig*, *intimidatie*, *oplichting*, *spam*,
  *anders*), an explanation (≤ 2000), for *auteursrecht* which work and in what role, a name and
  an e-mail address or other contact (required only for *auteursrecht*; any other notice may be
  anonymous, and the form says it then gets no answer; band leader's decision, 18 Dec 2026), and
  *Ik verklaar dit naar waarheid*. No script: a signed,
  timed form token (at least 5 seconds), a honeypot, 5 notices per client a day and 200 for the
  server. The answer is a reference code and `/melden/{code}`, which shows *Ontvangen* and later
  the decision with its reasons; with the mail module on and an address given, the receipt and
  the decision also go by mail. The notice lands in Beheer → Moderatie → Gemeld (`/beheer?tab=moderatie&view=meldingen`) next to the reports, with
  the same actions and statement of reasons to the owner. The notifier is never named to the
  owner.
- **Copyright.** An *auteursrecht* notice about a cover that is public by mistake, or a work
  that is not the band's, is decided like any notice; *Verbergen* is the usual outcome, and the
  owner's objection goes through the beheer space. A rights holder's notice about a signed-in
  cover is decided the same way. The band can always withdraw a release itself.
- **No public replies.** Replies are signed in only, so a public page cannot be spammed through
  them; a public post shows without its replies and without a count.

#### Quotas and limits

- A band or musician has at most `release_max` live releases (default 100; 409 `{max}`), and
  posts at most 10 a day (429 `{rate}`).
- Replies: 30 a day per account, 30 seconds between two replies under one post (429 `{slow}`).
- A musician's own recordings count against `card_quota_mb` (default 200 MB, set with `akkoord admin set -card-quota-mb`; 507 `{quota}` over it, *Nog 120 MB* in the editor), at most 200 MB a file. Band
  releases use takes the band already stores; their covers count against the band's storage.
- The public routes share the public pages' limiter (60 a client a minute, 1200 for the
  server); audio is always the listening copy, never the original (a download serves the
  original only while allowed); signed URLs are `no-store`, so the proxy does not cache them.

#### Lifecycle and data rights

- *Intrekken* (withdraw) takes the page, the feed item and the announcing post down at once;
  the take stays in the band. A resting band (§10.2b) keeps its releases up; posting and replies
  stop until it wakes. A deleted band takes everything with it.
- Band → Instellingen → Gegevens (`/band/instellingen#exporteren`) adds `uitgaven.json` (releases with their notes, covers and the weekly
  plays) and `berichten` for the channel. The personal export adds the musician's own
  recordings, releases, posts and replies written. Account deletion deletes the musician's
  card recordings, releases, posts and public page; their replies under others' posts stay
  like other messages (name or *Oud-lid*, §6.7).

#### What stays out

- No algorithm, ranking, recommendation, trending, related artists or charts.
- No public counts and no counts between owners; no likes, reposts, reactions or polls on posts
  and releases; no follower lists.
- No ActivityPub or other federation for now (a read-only follow of public releases from other
  servers may come later, on F0's server identity). RSS and `.ics` are the open doors.
- No sales, tips, subscriptions or paid supporter spaces; a link to the band's own shop is
  enough.
- No releases of several takes yet (an EP or a live night comes later), no playlists, no timed
  comments on public pages.
- No lyrics anywhere on a release, a post or a feed.

### 7.0.5a Afweer: anonymous writes resist abuse (built Dec 2026)

Band leader's decisions, 27 Dec 2026 (AGENTS.md rule 5, *Abuse lists*). The anonymous write actions are following a band or a musician by e-mail (§7.0.5), `/melden`, *Vraag het de band* and *Vraag deze muzikant*, the band, fan and evening requests (the only way a new account starts without an invite), a new account through an invite (`POST /api/join` with a band, seat or musician invite without a session; a pairing code for an existing account is not affected), and, for disposable addresses only, linking an address in Ik → Instellingen → Account en veiligheid (`/ik/instellingen#veilig`) and an organiser's address (the news consent on `/avond` and its later `POST /api/avond/mail`). A refused follow form shows the refusal with the typed address back in the field: the address stays on the server for that one render behind an opaque single-use cookie (`ak_volgen`, ten minutes), never in the URL. They resist abuse in four layers without breaking real people (`internal/abuse`, `internal/server/abuse.go`):

1. **Disposable addresses are refused openly**: "Gebruik een vast e-mailadres; tijdelijke adressen werken hier niet." (all four languages). The built-in list is the CC0 disposable-email-domains list (`internal/abuse/disposable`, credited on `/licenties`). An admin may switch on a daily download of that list and 7c/fakefilter (`raw.githubusercontent.com`, hourly after a failure, the last good copy kept); a download only adds domains, between a floor and a ceiling of size, never a single label or registry suffix (co.uk, it.com, github.io …) and never a large mail provider or privacy relay (Apple private relay, SimpleLogin, addy, Proton pass, DuckDuckGo …). With the **MX check** switched on, the server looks up the MX record of the typed address's domain at submit and refuses an address whose mail server serves only disposable mail (a short fixed list); at most 2 s, and a failed or slow lookup refuses nobody. The admin's allowed domains (Beheer → Bewaken → Afgeweerd (`/beheer?tab=bewaken&view=afgeweerd`)) win over both.
2. **Sends per client**: each client, as `attempts.client` computes it (X-Real-IP only from the trusted proxy; an IPv6 /64), sends one form family (follow, melden, ask, request) at most 5 times an hour and 20 a day. Over it a person gets an honest 429 with "Probeer het over een uur opnieuw" and keeps what they typed; only the follow form answers its usual "kijk in je mail" and sends nothing, as it answers alike for every address. The older per-day caps of each form stay. The server-wide hourly caps on mail strangers can cause (20 without the gate's work, 60 with it) remain the last fuse, now adjustable by the admin within bounds (`mail_public_hourly` 5–500, `mail_worked_hourly` 10–1000).
3. **Probing is slowed, then banned for a while**: paths Akkoord never serves (`/.env*`, `/.git`, `/wp-admin`, `/wp-login.php`, `/xmlrpc.php`, `/phpmyadmin`, `/pma`, `/cgi-bin`, `/vendor/phpunit`, `/actuator`, `/boaform`, anything below them and any path ending in `.php`) answer a plain 404 at once and count a strike. Two distinct trap paths within 10 minutes, or three lockouts (the sign-in limit tripping) within an hour, ban the client for an hour, a repeat for 4 hours, then a day at most; the steps reset after 7 clean days. A ban covers only the forms above and sign-in; reading public pages goes on under the normal limits. Signed-in sessions and the address an admin's session uses are never affected. No tarpits, mazes, proof of work on reading pages, or range, ASN or country bans; never wider than an IPv4 address or an IPv6 /64. An address many visitors share (loopback, private, link-local or carrier-grade NAT: what every visitor looks like behind a proxy that is not set as trusted) is never banned or limited per client, so one prober cannot shut everyone out (the forms' own caps and the server-wide mail caps still hold).
4. **Tor exits read but do not write**: with the switch on, the server fetches `https://check.torproject.org/torbulkexitlist` daily; an exit is refused the forms and new accounts with "Via Tor kun je hier lezen, maar dit formulier niet versturen." Existing accounts sign in. A list older than 7 days refuses nobody.

**Beheer → Bewaken → Afgeweerd (`/beheer?tab=bewaken&view=afgeweerd`)** (`GET/PUT /api/admin/abuse`, `POST /api/admin/abuse/lift`; `web/src/app/adminabuse.ts`) shows the counts per layer for 24 hours and 7 days, the current bans (address or /64, reason, until when, *Opheffen*), the three switches (all off by default) with the last fetch time and size, the allowed domains and the two caps. Switches, the allow list's size, the caps and a lift are audit-logged without an address. Bans, counts and lists live in memory only; a banned address is never logged, exported or audit-logged, and the privacy template's `{{abuse}}` line says so.

### 7.1 Personal settings follow the account

Display and music settings (instrument, hand, dot labels, sheet, chords, stage, theme) belong to the member, not to the device. Three layers make the settings a page uses: code defaults, then the account's document, then this device's overrides (`effective()` in `web/src/app/prefsync.ts`; only known keys with the default's type are used, unknown keys are kept in the document for newer clients).

- **Server.** `GET /api/me/settings` → `{rev, settings}` (rev 0: nothing saved). `PUT /api/me/settings {rev, settings}` saves when `rev` is current and returns the new rev; otherwise 409 with the current document. The server does not interpret keys; it accepts a JSON object up to 16 KB. Other members never see it.
- **Cache.** `localStorage['akkoord.settings']` holds the account document (the same key that held per-device settings before, so existing values are the seed), `akkoord.settings.sync` holds `{member, rev, base, dirty}` where base is the last document both sides agreed on, `akkoord.settings.device` the overrides. Pages read the cache, so first paint and offline use need no request.
- **Saving.** A change marks the cache dirty and is sent 0.7 s later with the cached rev. Offline (or failing) it stays dirty and goes out on the next change, `online`, return to the page, or the next load. The service worker's offline copy of the GET cannot roll a device back: a document with a lower rev than the cache is ignored.
- **Merging.** On a 409, or when a pulled document is newer while dirty, merge key by key against base: a key this device changed since base keeps this device's value; every other key takes the server's (including removals). Then save on the new rev (at most three rounds). Unit tests: `prefsync.test.ts`.
- **First contact** for a login (base unknown): an account without settings (rev 0) is seeded from this device's cache (the migration from per-device settings); an account that has settings wins and the device adopts them. Another login on the device starts over.
- **Other devices.** A save publishes live topic `settings`; the member's other open pages pull at once, hidden pages pull when they become visible.
- **Device overrides.** Screen-dependent settings (diagram size, text size, max pages, columns, stage layout and letters, theme) and the embedded players switch can be marked *alleen op dit apparaat*: the value then lives in `akkoord.settings.device` only and wins over the account's; unmarking falls back to the account. Panel widths (`akkoord.widths`) are always per device.
- **The planner's filter** (G24) is one account key, `planFilter`: per band id `{min, roles, parts}`, the person's own view of Maand (never seen by others). The page cleans it against the band on read (unknown roles dropped, `min` clamped, at least one day part), so a left member or a renamed role never breaks it.

### Shared band session

Samen is available to lid and invaller in the signed-in band shell. A
musician can start from an empty Agenda. The single control moves to
the edge of the Podium toolbar when the header becomes inert. Presence
still offers one-time visits and follows the user's location setting.

`GET /api/live/sessions` lists session identities, monotonically increasing
sequences, leaders and active followers in the current band. Only a
selected `?session=` can include a destination. Each read checks active
membership and resolves the target for the viewer. An unavailable target
is absent, even if a member knew its previous ID. The SSE notice contains
only the event type `session`. Nothing persists in the database.

`POST /api/live/sessions` takes start, beat, stop, take, follow or leave.
A leader can have one session in a band. Other leaders can present in
parallel. A beat or stop requires the same band, member, tab and current
sequence. A takeover references the observed sequence and creates a new
identity. A beat without a destination keeps the current view during a
private detour. The lease and follower heartbeats expire after one minute.

On Podium a follow heartbeat includes the screen dimensions. For a shared
chunk cue it also carries its sequence and half-open ranges of fully visible
line numbers. The client never sends line keys, words or rendered pixels.
The server bounds the ranges by the current cue, discards them on a new cue
and keeps one report per following tab in the same lease. A changed report
wakes the leader with the existing empty `session` notice. Only the leading
tab receives reports when it reads the session.

The server accepts a closed vocabulary of read destinations. A song can
carry a saved version, `podium`, page and musical section. Page and
section are zero-based. Each reader resolves the section against its
own layout. Entering the in-app reader remotely never requests browser
fullscreen. A recording offset is a visual cue. Each device owns its
playback and the live protocol has no audio transport commands.

A request from Tussendoor uses a regular song destination. Search,
preparation and preview stay local. Optional `if_new` on
`POST /api/songs` requires a title and checks active band charts for
the same normalized title and artist inside the write transaction.
A match returns 409 and `existing`. Ordinary creation still allows
duplicates. Saving a chart and presenting it are separate operations.
Only the controlling tab can present it with a sequence-checked beat.

An optional highlighted set row carries the set revision and index.
The server checks both. The listening queue and its source IDs stay on
the playback device. Only Podium slots create a return point.
Set positions carry the saved revision, occurrence, page and section. When the leader
leaves a slot, only that controller receives the saved return position.
The server rechecks the revision before offering it. A changed set
offers private review, a deleted set offers no link and a takeover
clears the bookmark. A stale revision cannot move a follower. Each device loads its own documents, grips and
view preferences and can choose to read outside Podium. Incoming moves
replace the current history entry. Local input, an active editor, recording
or modal takes priority. The per-tab bookmark contains only band, member
and session identity. Reload offers an explicit return. Reconnect and rejoin
resolve a fresh snapshot and discard stale loads. See [the route inventory](UX.md#samen-destinations).

### Song roles and personal practice

Migration 0079 adds `member_roles.usual`. Existing roles remain usual until
the member opts out per instrument. The profile returns `roles` for the full
list and `usual` for its automatic subset. An empty subset is valid. Role
saves compare both base lists in the write transaction. Clients omitting
`usual` retain prior choices for existing roles. Agenda coverage, missing
player checks and inherited lineup defaults use only usual roles. An explicit
song, arrangement, set or event assignment survives the change. Instrument
icons are decorative and never determine coverage.

Migration 0068 stores complete exception snapshots in `song_role_revisions`. Start with usual band roles, then resolve the song, arrangement, set and event in order. A set item may follow the current arrangement or pin a version. Removing an item or changing the linked set retires the corresponding overrides. Attendance flags missing players without changing assignments.

The band-scoped `/api/songroles` read returns a summary for the current songs, set or rehearsal. A detail read at `/api/songroles/{id}` supplies the exact target and base for a PUT. A changed base gives 409 with the current plan. Invallers may offer themselves on existing parts for a set or evening. Changing the lineup or displacing another musician requires a lid. A pending offline edit waits for explicit review and retry. The text library warms current songs, sets and upcoming events. History and uncached arrangements require a connection. After a player leaves, their live part needs review. The change history still credits the author and player using the farewell name for this band, including *Oud-lid* when chosen. Historical labels never put someone back on the roster.

Migration 0069 extends private work items with a stable part key, display snapshot, optional collection and grip change. `work_receipts` records edits per member in the same transaction. The departure download uses the same visibility check for collection names as a live worklist. Practice never assigns a player or records a song as played. See [Practice §10](PRACTICE.md#10-from-a-gig-or-assignment-to-a-short-practice-session) for conflict handling.

## 8. Non-goals (for now)
Public song library, server-side lyrics APIs, email beyond the optional module of §10.15 (no marketing, no mailing lists, no inbound mail, no password reset), native apps, automatic vocal transcription and third-party audio processing (no public share links for recordings; another band on the same server can only stream a recording a member posted into a shared space, §10).

Audio itself used to be on this list. It came off in Dec 2026 for one narrow use: the band records its rehearsals and gigs on a recorder, and that is where what the band actually played lives; without a place for it the files sit on one phone. Session recordings (§9) keep their uploaded originals. Optional ffmpeg and Partijen processing produce separate derived files on the trusted host. Costs accepted with it: disk space (a 2 h WAV is ~1.2 GB), a second thing to back up (Litestream only covers SQLite), and the service worker must stay out of the way of big Range requests.

## 9. Session recordings ("Opnames")

**Session identity.** A workspace, local day, day part and optional planner
event identify a night. `GET /api/sessions` serves members and substitutes
a paginated, visibility-filtered view over appointments, media, recordings
and play history. Upcoming results use the viewer's day and hour. The cost
flag uses the viewer's running balance with people in visible expenses.
Payments have no per-expense allocation. `/api/sessies` still lists batches.

**Separate uploads.** The session index and automatic play log share the
same conservative rule. A band-visible session recording with no event can
match a confirmed appointment only if it is the only appointment that day
in that part (or the only one that day when the recording has no part).
An explicit event ID wins. Private-only nights and photos alone never
establish a match. The index combines counts for the matched keys after
visibility filtering. For full members `GET /api/sessions/resolve?groups=1&key=…`
also returns the plan and the actual visible night keys for that plan when
there is a match. This grouping is reversible on the next read. Album
settings, bookmarks, review progress, archives and recording metadata
continue to use the original keys.

**Linking a loose night.** `POST /api/nights/link` creates a planner event
and changes the grouping keys, recording revisions and review references in
one transaction. It keeps file paths, ownership and audiences. Migration
0078 stores prior keys in `night_links`. `GET /api/sessions/resolve` prefers
a new visible session at the original address, then a linked night with
visible material. A private target is indistinguishable from an unknown key.
The live notification announces only a planner change.

**One night, one identity** (S96; migrations `0263_nights`, `0267_nights_writers`).
Every dagdeel the band did something in is one `nights` row; an afspraak is
its plan (`event_id`), a night without one is a losse opname, and a losse
opname added to an afspraak's night points at it (`merged_into`, one hop).
Every row that sits at a night carries `night_id`: writers set it
(`store.syncNights`) beside the legacy address they still write until the
cleanup, and readers read the night, so an afspraak's takes, photos and
kladblok are found at the afspraak's current day. Moving an afspraak moves
its night row only; a recording keeps its own day (when it was recorded)
and is shown at its night's. *Bij een afspraak zetten*, *Loshalen* and
*Afspraak van maken* each change one night row on its current revision and
store a night revision (`MergeNight`, `UnmergeNight`, `MakeAfspraak`); the
archive is the night's own (`archived_at/by`). Content that arrives for a
night someone took loose stays with it. A band bundle marks its losse
opnames and the afspraak each was added to; a bundle from before nights is
grouped as the migration grouped existing data. Readers place every row
at its *home* night (`merged_into` or itself; `recHomeSQL`), at the
afspraak's day and part when the home has one, so a losse opname added to
an afspraak counts on that afspraak's row in Geweest, its Gespeeld and its
Erna. A losse opname on a day with exactly one confirmed afspraak of its
part joins it when that afspraak is planned, confirmed or moved there
(leader 23 Dec 2026, `joinDayNights`), unless it was taken loose before or
is archived; *Loshalen* undoes it.

Routes (S96 B3): `GET /api/nights` is the night index (`/api/sessions` stays
its alias; `night=<id>` narrows to one, `archived=1` lists the archived
ones, every response counts them in `archived`), `GET /api/nights/{id}` the
night page (only for a member who sees the night or one merged into it;
otherwise 404, as an unknown id), `GET /api/nights/afspraak/{event}` the
afspraak's night with the losse opnames on it, and `GET /api/nights/resolve`
the old text key's own and home night. `POST /api/nights/{id}/merge`
`{event, base}`, `POST /api/nights/{id}/unmerge` `{base}` and `POST
/api/nights/{id}/afspraak` `{base, part, kind, time, place, title}` are for
lid and invaller; `PUT /api/nights/{id}/archive` for a lid. Each writes on
the night's current revision; a stale base answers 409 with the current
night. Pages (S96 B4): `/afspraak/los/{night}` is the afspraak page with
only its Erna blocks (avondstrook, takes, album, kladblok) for a losse
opname, with *Bij een afspraak zetten* and *Afspraak van maken*; an
afspraak's Erna lists the losse opnames on it with *Loshalen*; Geweest
offers *Gearchiveerd (n)* with *Terughalen*. An old `/opnames/sessie/{key}`
opens the evening its night is at now.

- **Partijen** (migration 0066). Completing or replacing an eligible original, including a private one, queues a `parts` job. Startup reconciles older originals. A dedicated lane claims only this kind. Without a worker jobs wait and ordinary playback continues. A runner can yield a lease without spending a failure. The optional [Partijen runner](../deploy/stems/README.md) uses a separate, authenticated loopback listener. The public handler exposes no runner routes. Only the worker fetches inputs by opaque lease, with a matching row, attempt and deadline. It reports progress every 15 seconds. The server verifies all eight AAC files together, including the bundle checksum, byte boundaries, container and duration, plus codec and channels when ffprobe is available. The final transaction fences the source revision, policy and lease. The runner retains private checkpoints on yield and sweeps abandoned ones after 24 hours. An absent worker leaves completed sets playable. The explicit test flag `-fake-parts` is for disposable databases only. It splits short synthetic PCM WAVs by frequency.
- **Automatic selection** (migration 0067). The `part_sources` view selects complete originals, including published takes with their own audio. The default `all` preserves previous behavior. Under `takes`, published takes, home recordings, original songs and explicitly requested sources qualify. Backfill, upload completion, estimates and claims use this selection. Deferred jobs keep their attempts and delay. A policy edit preserves leases and installed sets. Admins read, preview and save via GET, POST and PUT on `/api/admin/parts-policy`. A stale policy revision returns 409. Each revision snapshots the default and overrides. Preview counts can change as work finishes.
- **On a machine** (M08, band leader's decision, 18 Dec 2026). Partijen run only on linked machines with the duty `job:parts`, over the jobs lane `/m/v1/jobs/` of the machine link (below, *Machines*): the machine is identified by its certificate, runner id `<machine id>:parts`. Every band gets Partijen by its plan and its own choice; the former one-band limit (`-stems-workspace`, `AKKOORD_STEMS_WORKSPACE`) is retired and ignored with a log line, and `/ready` reports `workspace: 0` for older machines. The old loopback listener with its bearer token (`-stems-listen`, `-stems-token-file`) is gone. The runtime and models are in the [operator guide](../deploy/stems/README.md).
- **Part set storage.** One verified object contains four individually playable tracks and four minus-one versions. A private manifest records byte ranges, content types, the source audio revision, generation and model provenance. A complete replacement changes the pointer atomically. Replacing audio invalidates the old set. Superseded, abandoned or deleted objects enter a retirement queue. Sets use the recording storage policy below and count towards storage. Back up the entire recordings directory and any configured bucket.
- **Access.** `GET /api/recordings/{id}/parts` reports state to a lid or invaller who can read the original. Aanhang and oud-lid cannot request generated files or receive their job updates. Each stream and download at `GET …/audio?v=part:<name>` checks the same access before serving a bounded range. Names are `vocals`, `bass`, `drums`, `rest` and their `no-` variants. Append `&download=1` for an attachment. Only the uploader and helpers may use `POST …/parts` to queue a deferred recording or retry a failed job. An explicit request follows its audio revision across model changes. Replacing the audio clears it. Public links never authorize parts. Withdrawing access prevents new requests. A previously saved file stays on the listener's device.
- **Edit history** (migration 0061). The same transaction as a recording save writes the chapter, skip, cut, gain, normalization and duration snapshot with its revision, time and member. The first edit of an older recording also captures the starting state. Snapshots include source-time skips. The cuts of a derived condensed file and transient pause split points are not independent edits on the source. A rendered take has its own history. Replacing its audio sets `audio_rev` to prevent playback or restoration against a different timeline.
- **Review privacy.** `GET /api/recordings/{id}/changes` requires access to the recording and full membership. Only the uploader and recording helpers may read private revisions. Publishing releases the current edit, keeping earlier drafts private. A band export includes only shared snapshots of recordings still shared. Deleting a recording cascades to its history and cursors. The separate `POST …/changes/seen {rev}` cursor belongs to one member and advances only on a matching revision. Ordinary `…/seen` has no effect on review.
- **Original storage** (`internal/recstore`, migration 0064). Existing files and uploads use `-recordings`. The optional operator backend implements path-style [SigV4](https://docs.aws.amazon.com/IAM/latest/UserGuide/reference_sigv-create-signed-request.html) and serves seekable reads through the normal permission-checked handlers, including exports and shared takes. It never sends object URLs, credentials or presigned links to a browser. Listening proxies, peak files, condensed versions and incomplete uploads remain local. The runner temporarily stages verified remote originals for ffmpeg.
  - **Setup.** Use a dedicated private bucket for this instance. Set `AKKOORD_S3_ENDPOINT` (HTTPS origin), `AKKOORD_S3_BUCKET` and `AKKOORD_S3_REGION` or their `-s3-endpoint`, `-s3-bucket` and `-s3-region` flags. Supply `AKKOORD_S3_ACCESS_KEY` and `AKKOORD_S3_SECRET_KEY` only through the service environment. Allow object GET, HEAD, PUT and DELETE under `akkoord/originals/` and listing this prefix. No credentials in SQLite or exports. The provider holds original audio bytes and any Partijen bundles, including private uploads, sealed by default (*Encryption at rest*, below): Akkoord wraps the bucket in the same AKVLT001 codec as a machine's store, under storage settings of its own next to the database (`storage/s3/config.json`, `storage/s3/keys/`, made on first start with S3; settings an earlier version kept in `storage/` itself move there once when no recordings machine is bound to that folder), so the provider sees opaque, encrypted objects; originals the bucket held before (raw bytes) keep reading as they are. With encryption switched off the provider can listen to new uploads: inform band members before enabling it that way. Single PUT is limited to 5 GiB and the provider’s own limit. Larger originals stay local with a failed job. No multipart or automatic cold tier.
  - **Policy.** `GET /api/admin/storage` returns counts, targets and choices. `PUT` accepts `{band,policy}` where zero selects the default. Policies are `local` (initial), `local+s3`, `s3+local` or `s3`. For S3 the first target is preferred on reads. On the managed worker both mirror spellings use the local file first. The admin offers one mirror and accepts the legacy spelling for older clients. Empty policy clears a band override. Choosing S3 affects existing and new originals. A change fences old leases. The local job runner reconciles completed files, streams each required copy, and compares the SHA-256 of a complete read-back before retiring a local original. It can recover a missing local primary from a verified S3 copy. An unavailable or corrupt backup cannot replace an existing verified original. Failed tasks can be retried under *Verwerking*.
  - **Recordings on a machine** (M08). The [linked machine](../deploy/machine/README.md) holding the duty `class:recordings` (one at a time) is the alternative to S3 in the same remote policy slots; its store opens only while it holds the duty. The app keeps the store's keys and vault id in `AKKOORD_STORAGE_DIR` (default `storage/` next to the database when machines are enabled). Switching to S3 requires returning to local storage and completing retirement; another machine takes over with *Vervangen door* (below). The server-wide choice is made on that machine's card, Opnames: *Niet hier* (`local`), *Kopie hier* (`local+s3`) or *Alleen hier* (`s3`) through `PUT /api/admin/machines/{id}/recordings`, which gives the machine the duty for a copy or only-there, switches remote-only on for *Alleen hier* and off again once no policy uses it, and for *Niet hier* keeps the duty until every policy is local and no object is left on the target (`recordings_return`, finished by the transfer sweep or the next overview read). Bands use the same endpoint with a band ID and may select `inherit`. Remote-only is `allow_remote_only` in the store's `config.json`, which the database backup carries; `PUT /api/admin/storage/remote-only {on, session}` alone cannot approve a move and refuses off (409 `remote only in use`) while a policy keeps originals only on the machine. Everywhere else in Beheer the choice is read-only text with a link to that row. Akkoord applies server and band placement to recording originals, Partijen and session media originals regardless of audience (§9b, *Placement*). Media rides on the same duty `class:recordings` and the same store: the machine's single pool offers both, and a second class would need a second key and target for no gain. The machine sees one pool of opaque keys and cannot tell the classes apart. The app keeps class, owner and generation. Sharing or withdrawing access never moves bytes or cancels a placement job. Only the app makes playback decisions and selects the encryption key before sending objects. The machine has no visibility or encryption settings. A machine with the duty `class:catalogue` builds and serves the catalogue index (§9, *Catalogue on a machine*).
  - **Storage change preview.** A fresh administrator sends `{mode, rev, session, preview:true}` before choosing placement on a linked machine. The response counts logical originals, current Partijen bundles and location-clean media once. It separates existing verified remote copies, new writes, verification, retained and retired bytes. Peak estimates allow for overlapping bundle generations, encoded objects, pending uploads and disk reserves. The cache is temporary. A preview has no durable effect and sends no file names, digests or keys. Confirm the same scope with its single-use `plan` within five minutes. The server checks the machine, connection, capacity and inventory again and checks the policy revision, generations and receipts inside the placement transaction. Machine-only storage also requires explicit confirmation of an independent restore by the operator. This is a declaration, not an automatic test of the operator's backup. A database backup alone cannot restore these files. Existing local-first and direct S3 choices keep their semantics.
  - **Transport and permissions.** The machine dials the app's private machine listener over mutual TLS 1.3 (*Machines*). The objects and catalogue lanes run under `/m/v1/objects/` with the store protocol (heartbeat, inventory, transfer, playback, `catalogue` and `query` ops); the app issues opaque keys and one-use commands. The machine has no public route, band membership or database access. A policy change that can enable copies must include the current admin report's `session`. The old storage listener, pairing and `POST /api/admin/storage/revoke` are gone: revoking or retiring the machine closes the lanes.
  - **Machines** (M05, M07, M08; band leader's decisions, 18 Dec 2026). *Whoever owns it* (band leader's decision, 24 Dec 2026, W77; rule 5): a machine may be the operator's own or lent by someone else (a friend's GPU); a linked machine is trusted like the operator's own and may take every duty below, but it never manages other machines or the platform (only the app decides placement, encryption and access), and object encryption, on by default and switchable off by the admin per store that holds originals (one switch and one key set per store, below), keeps what it stores unreadable to its owner (band leader's decision, 24 Dec 2026: on by default, the admin may switch it off; a new store starts with a fresh active key, `vaultlink.InitConfig`). One binary in machine mode (`akkoord machine`) enrolls with a single-use `AKM1-…` join code and keeps a P-256 key and a 90-day client certificate from the app's machine CA. *Adding one needs no checkout* (P0-54): Machine toevoegen answers the code with where this release's machine comes from (`POST /api/admin/machines/codes` → `image`, `image_cuda`, `image_parts`, `binary`, `loopback`, `host_network`, `check`; a release build names its own tag, any other build `:latest` and the newest release) and shows a `docker run` line first: the machine image (`ghcr.io/stronk-dev/akkoord-machine`, Dockerfile stages `machine`, `machine-cuda` and `machine-parts`, ENTRYPOINT `akkoord machine -state /state -join /state/join`, uid 65532, no port), the code in `AKKOORD_MACHINE_CODE`, a named state volume that keeps the link across upgrades, an optional folder prepared for uid 65532, mounted at the same path and granted with `-spaces`, `--network host` only for a listener on loopback or IPv6 alone (the default bridge has no IPv6) and `--gpus all` with the CUDA image; under *Zonder Docker* the static binary of the release, the checkout's `make machine` and the join file. *A machine on another network* (P0-54): the listener stays on loopback, private, link-local and carrier-grade NAT addresses (rule 5; band leader's decision, 25 Dec 2026: Tailscale's IPv4 `100.64.0.0/10` counts as private like its IPv6 `fd7a:115c:a1e0::/48`; a public address is refused, and Beheer says plainly that anyone on the internet could reach it); the operator joins the two hosts on a LAN, WireGuard, Tailscale or a Docker network (deploy/machine/README.md, *On another network*). *An app in Docker* (band leader's decision, 22 Dec 2026): the listener binds the container's own address, so the operator publishes its port on a private host address and sets that as the **address for machines** (`-machines-advertise`, `AKKOORD_MACHINES_ADVERTISE`, or Beheer → Machines (`/beheer?tab=machines`), *Adres voor machines*, `PUT /api/admin/machines/advertise`; the flag wins and Beheer shows it fixed). It passes the listener's own checks (loopback, private, link-local or carrier-grade NAT; a public address answers 400 `code: public`, an unparsable one `code: invalid`); join codes (also from the CLI) carry it instead of the bound addresses, and the listener certificate names both. It is an address, never a key or code, and is audited. Linked machines follow a change: the control reply carries the addresses a new code would (`addrs`), and a machine keeps them in its saved link under the same CA pin, dialling them first with the address that answered last behind them (only loopback, private, link-local or carrier-grade NAT, at most 8; an older machine ignores the field). A machine that was off during the change and can no longer reach the old address needs a new code. With it set, the dialog's self-test dials the advertised address and marks it; from inside the container it may not answer while the machine reaches it, so the machine's `-check` decides. Machine toevoegen tests both ends before the code is used: `GET /api/admin/machines/reach` dials each listener address from the app with the pinned CA and names its network from the address and the interface holding it (loopback, link-local, WireGuard, Tailscale, Docker, LAN); the dialog's test line runs `akkoord machine -check`, which dials every address in the code, verifies the listener certificate and announces itself on `POST /m/v1/reach {secret}` (no client certificate, rate-limited like enroll; 200 `{name}` while the code is open, else 403; it enrolls nothing). The app keeps the last check per code in memory only (time, source address, listener address) and the dialog polls `GET /api/admin/machine-checks/{check}` (the code's secret hash, from the codes reply) until it shows *Test gehoord*. Without a code, `-check` tests an enrolled machine's saved link. The image workflow publishes the three machine images and attaches `akkoord-linux-amd64|arm64` to the release on a tag. Nothing upgrades a machine by itself: its card shows its version beside the app's until the operator pulls the new tag. It offers what its host gave it (`-store`, `-catalogue`) and the processing kinds its self-check passed (ffmpeg encode, Partijen runtime and models; `-kinds` narrows), in the control heartbeat. *The GPU journey* (P0-57): a GPU host also reports its readiness (`offers.ready`, measured every 30 s): the NVIDIA driver and the CUDA it supports, per card the NVENC sessions in use against `-nvenc-sessions` and why video or Partijen would wait now (the same vetoes as the video slot and the Partijen monitor), and which Partijen models are in place; never card UUIDs, processes or paths, and the app keeps only known words and bounded numbers. Beheer shows it as *Gereedheid voor GPU-werk* in the machine's Details; a machine out of contact keeps its last measurement, labelled as such, never as the current state; a machine without a GPU or Partijen runtime reports none. The CUDA images set `AKKOORD_MACHINE_GPU=1`, so a container started without `--gpus all` says no driver is visible. The Partijen image (`machine-parts`, `:vX-parts`) is the CUDA machine with the Python 3.14 runtime and scripts but no models: Machine toevoegen's *Ook Sporen maken* (ticking it ticks NVIDIA, unticking NVIDIA unticks it) shows a one-time line that fetches the two models into a volume with the image's `weights.py`, and the run line mounts it read-only. One `placement` table (migration 0099) holds a mode per subject, `job:<kind>` and `class:recordings` / `class:catalogue` / `class:backups` (migration 0110), and `placement_machines` assigns duties (`PUT /api/admin/machines/{id}/duties`, `akkoord admin machine duty`). A class has one holder; a job kind any number, and a job duty turns the kind's mode from this server to automatic (fallback to this server after the delay). A machine runs a lane only for duties it holds: the store opens with `class:recordings`, its `backups/` folder with `class:backups`, the catalogue with `class:catalogue`, the job runner for job duties it offers; duty changes reach it in the next heartbeat. `class:recordings` cannot be dropped while objects are on the machine, `class:catalogue` not while it serves. Pauzeren (M09; band leader's decision, 18 Dec 2026; `POST /api/admin/machines/{id}/pause {paused, rev}`, `akkoord admin machine pause|resume NAME`, `machines.paused_at`, migration 0101) keeps the duties but gives no new work: claims on the jobs lane answer 204, so this server takes the machine's kinds over after the kind's fallback delay (a fresh paused machine still counts as offering them, as a busy one would); running leases finish. A paused holder of `class:recordings` keeps the placement: new copies wait on this server and are retried as for an unreachable machine, existing objects stay readable while the link is up. A paused holder of `class:catalogue` gets no searches (online lookup instead) and no configuration. The pause shows on the machine card and in Wat draait waar; Hervatten is one step without re-ticking. *Vervangen door* (band leader's decisions, 22 Dec 2026; `PUT /api/admin/machines/{id}/replace {to, rev, preview|plan}`, `DELETE` to stop, `POST …/replace/retry`, `POST …/replace/cleanup` on the new machine; `akkoord admin machine replace FROM TO [-yes]`, `replace status|retry|stop|cleanup`; `machine_moves`, `machine_move_objects`, migration 0227) moves every duty of a machine to another one without this server ever holding its objects, so the old machine can be retired with nothing to bring back. The preview counts the objects of the target (originals, Partijen bundles, photo and video originals, card recordings) and their stored size, the sealed backups and their bytes, against the new machine's free space per folder; names the catalogue datasets the new machine builds; and lists the processing kinds it takes and those that go back to this server. It is blocked when the new machine lacks a folder for a data class the old one keeps, or room. While a move is open the new machine's control reply carries the data classes it takes over (`class:recordings` with the vault id, `class:backups` with the backup id, `class:catalogue`), so its folders open for this app, but it holds nothing (`classHolder`, reads, backups and searches stay on the old machine), and duty changes on either machine wait (409 `replacing`). The steps run in order, each data class switching in one transaction once its part is on the new machine: (1) recordings: the copier streams each object raw from the old machine's objects lane to the new one's (the new machine commits only bytes that match the old machine's recorded sum), then reads it back through the codec and compares the original's SHA-256 from the database; a partial object resumes at its offset, an object the new machine already has is only checked; a mismatch, or an object missing on the old machine, is written from this server's own original under the same key when there is one (the deterministic encoding gives the same bytes); otherwise the move waits (`failed`) for *Opnieuw proberen* or *Stoppen*, while the old machine keeps serving; when the list is empty the copier holds new raw writes and deletions for a moment (`moveMu`), copies what arrived meanwhile and switches; (2) backups: every sealed object the database lists for the old machine goes raw from its backups pool to the new one's: a snapshot (`db_backups`) is never opened and is read back in full against the sealed checksum recorded when it was shipped; a sealed copy of a recording or media file (`backup_objects`, pool key `ako-<obj>`, whose row records the size and SHA-256 of the file it seals) is checked on the way against the old machine's own sum and then read back and unsealed on this server with `backup.key` against the file's checksum; one damaged or missing on the old machine stays behind and its row goes (a file copy with its `backup_files` rows, so the next backup on the new machine seals that file again), and the Back-up card names what stayed behind (each snapshot by its date, the file copies by count; `left_behind` in `GET /api/admin/backups`) until the next move; the switch holds the backup slot so no backup runs meanwhile, moves the rows to the new machine and deletes there what was pruned during the copy; (3) catalogue: when it is served on the old machine, the new one is configured and builds the datasets from the fixed hosts while the old one keeps answering, takes over once the canary queries hit, and the old one drops its datasets; nothing is copied between the machines; (4) the processing kinds the new machine offers move to it, the others go back to this server (Partijen wait), and the move is `done`. The list survives restarts. A stopped move leaves its copies on the new machine for a later move to check; the new machine's card says how many with *Kopieën opruimen*, which reopens the move as `cleaning`, waits for that machine's inventory and deletes exactly those copies (and a catalogue it built) before it is stopped again. Nobody needs to watch it: a move left alone finishes by itself, a failed one stays on the old machine's card with its count and changes nothing for the band, and a stopped one leaves only encrypted copies nobody reads. Uitfaseren (`GET`/`POST /api/admin/machines/{id}/retire`) lists what is left and revokes only when nothing is; revocation closes the lanes at once and returns the machine's duties to this server. No compatibility window: the old workers stop at the switch and are taken over in one operator step (deploy/machine/README.md).
  - **One machines page** (M10, designed 18 Dec 2026; UX §4ac. Built in M10a: the `app` row (migration 0111), modes derived from the holders, `GET /api/admin/machines/overview` and the cards. Built in M13: the job list views (`GET /api/admin/jobs?view=running|queued|failed|today`, `GET /api/admin/jobs/counts`; rows name the subject's class, never the subject). Recording modes use the storage preview. Catalogue ticks submit a preview and a revision-checked move together with the duty. A return keeps its holder through local verification. Planned retirement checks outstanding transfers and policies separately from emergency revocation. Folders from Beheer remain planned. Until then runner ids stay as recorded and are mapped to machines when read). Placement keeps one table, but the admin edits it in one place: a duty checklist per machine, with the app host listed as a machine. Where this bullet and those around it differ, this one describes the target.
    - **Deze server is a machine.** A built-in registry row `app` (`transport: builtin`, never revoked or paused, always connected) has offers computed locally: its folders (recordings, media, catalogue, data directory), the kinds its ffmpeg can run, and no Partijen unless a same-host machine provides them. `GET /api/admin/machines` lists it first, in the same shape as a linked machine. Runner ids are recorded as machine ids. `local` and `storage` become `app`, and `<id>:parts` becomes `<id>`. One `machineName(id)` lookup serves the cards, the overview and the job list. Bewaren lists, per machine, the database (Deze server only), copies of recordings and Partijen, photos and video originals (only photos always follow recordings, §9b *Placement*), the catalogue and backups (`class:backups`: database, keys, recordings and media, never on Deze server's own data disk, *Backups on a machine*; Deze server keeps its own backups in a folder the admin picks on the Back-up card, *Backups to a folder*). The overview cell of a row that is switched off here (the catalogue without datasets) reads *Uit* and links to the card row with the reason.
    - **The mode follows from the holders.** A job kind's holders are rows in `placement_machines`, `app` included. App alone: `app`. App plus machines: `auto`, with the app as reserve after `fallback_s`. Machines only: `worker`, which needs `confirm` when none is connected. `placement.mode` becomes derived and is written in the same transaction as the duty. *Wat draait waar* and its mode selects go. The reserve delay is edited in the app card's row. Every kind keeps at least one holder or a fixed rule: unticking the last holder is refused (`reason: last`). Partijen are the exception, because the app has no lane for them. With no holder they wait, and the overview says so.
    - **A class duty is the move.** `PUT /api/admin/machines/{id}/duties {subject, on, rev, preview}` with `preview: true` returns the move plan without changing anything. For recordings: counts, bytes, verified copies, free space for Akkoord, private rounds and band exceptions. For the catalogue: download size, budget, estimated build time and what serves search meanwhile. It also returns a `plan` token bound to the placement revision and the storage report `session`. The same call with `plan` gives the duty and starts the move in one transaction: the server-wide recordings policy (`local+s3` on that machine) or the catalogue location (`where: worker`, `pending`). "Naar de opslagmachine" (`POST /api/admin/catalogue/location`) remains only for the CLI and is folded into the duty. Unticking a class returns a plan too: catalogue to `local` or `off`, recordings back here; *Opruimen* of copies or of the old index stays a separate confirmation. A class keeps one holder. Ticking it on another machine is a machine-to-machine move under the existing rules: verified copy first, the old holder serves until the new one passes.
    - **One snapshot for the page.** `GET /api/admin/machines/overview` returns `{summary, machines:[{id, name, builtin, state, since, version, offers, health:{folders:[{class, free_akkoord, disk_free, budget}], devices, slots}, rows:[{subject, held, can, why, reserve_s, status, progress, counts}]}], subjects:[{subject, group, cells:{<machine>: mark}}], attention:[…]}`. It replaces the page's five calls (health, storage, job-placement, catalogue, machines). `status` and `why` are fixed codes the client words. `summary` and `attention` are computed server-side from the same state machine (Verbonden, Bezig, Gepauzeerd, Probleem, Niet bereikbaar, Ingetrokken), with one consequence per held duty for a paused or unreachable machine. Bytes are numbers; the client formats them with one decimal helper. Live updates arrive through the admin event `machines` or a 5 s poll while visible. They never redraw an open preview.
    - **Folders from Beheer** (choice C1). The host grants disks at install (`SPACES=/srv,…`, `-spaces`), which the unit adds to `ReadWritePaths`. The machine reports `spaces:[{id, mount, fs, total, free}]` with its offers, where `id` is the device id and mount, hashed. `PUT /api/admin/machines/{id}/folders {space, class, budget_mib, rev}` records the request in `machine_folders(machine_id, class, space_id, budget_mib, state, rev)`. The control reply carries it. The machine creates `<space>/akkoord/<class>`, runs the same checks as `-store` and `-catalogue`, and reports the folder as an ordinary pool. The app never sends a path. A space outside the granted list cannot exist, and a folder that holds data cannot be removed. Folders given with `-store` or `-catalogue` stay valid and take precedence. Migration 0160 stores the latest request per machine and class. Managed classes are `catalogue`, `recordings` (including media) and `backups`, each with a separate root and budget. A request uses the machine revision, just like a duty change. An acknowledgement applies only to its own revision. Adding `remove:true` asks the machine to remove an unused empty folder, checked again there without recursive deletion. Changing disks requires that confirmation first.
    - **Every kind can be placed, unless a stated rule fixes it.** Only two steps stay fixed to the app: removing location data (new kind `mclean`, below) and `probe`, which reads a fresh upload where it lands. Copy transfers (`storage`) are not a kind on the checklist. The app encrypts, sends and verifies them, and they show as the progress of their storage row. `mstream` becomes claimable (`workKinds`); the CPU libx264 path comes first and NVENC stays E03. `align` and `align-vocal` become claimable as an envelope job: the machine decodes the mix or the vocals track and returns `envelope.f32` (one amplitude per 50 ms). The app checks its length against the duration and matches it against the sheet itself. A machine never receives song structure, text or ids. `mprep` is claimable for clean items (below).
    - **Location first, then anywhere** (§9b). Location removal becomes its own app-only step `mclean`, run before `mprep` only when needed: a video whose pure-Go blanking failed (`Warn`) and a HEIC original. HEIC gets the same in-place blanking as MOV: the Exif item's bytes are zeroed and the size is kept. An item is offered to a machine only when `warn = ''` and it is not an unconverted HEIC; the claim SQL checks this. A file that cannot be cleaned stays in the uploader's tray as today and never leaves the app.
    - **Job list.** `GET /api/admin/jobs?view=attention|running|queued|done&machine=<id>&kind=&since=` replaces the runner-id filter. `attention` means failures of the last 7 days plus jobs waiting longer than their reserve delay. Transfers appear only with `kind=storage`.
  - **Encryption at rest** (W90; band leader's decisions, 24 and 25 Dec 2026: "Standaard aan, uit te zetten", S3 originals "Ook standaard aan"; per store since M65). Originals away from the app host live in the `class:recordings` machine's store, the S3 bucket, or both at once (*Two stores at once*, below). Each store goes through the AKVLT001 codec with a storage settings folder of its own: the machine's in `storage/` next to the database (or `AKKOORD_STORAGE_DIR`), the bucket's in `storage/s3/`; each has one integrity key and one active encryption key, so the switch is one per store. New objects are sealed by default. Beheer → Machines (`/beheer?tab=machines`), *Opslag van opnames*, shows *Versleuteling* per store (titled *Versleuteling · <machine>* and *Versleuteling · S3* when both are open) with *Aan* or *Uit*, a plain line about what the store's owner or provider can see, and *Uitzetten* (two taps) or *Aanzetten* (`PUT /api/admin/storage/encryption {on, session, store}`, `store` `machine` or `s3`, without it the machine's store when there is one; the machine's store needs the page's storage session, 409 otherwise; audit-logged as `storage_encryption` `machine|s3 on|off`). The switch writes `active_key` in `config.json` and applies to the codec at once; off writes AKVLT001 plaintext (still authenticated per chunk), on again reuses the newest encryption key in `keys/` (`vaultlink.EncryptionKey`) or makes one, and no key is ever deleted. It changes only new objects: every object carries its own header. The block counts the store's objects by header (`POST /api/admin/storage/encryption/count`, 202; the first look at a store that holds copies counts by itself, and so does a look after the number of copies Beheer reports changed, so the count is never older than those copies): *n versleuteld · n niet versleuteld*, and an object that cannot be read now as *nu niet te lezen*, never as plain. Existing plain objects are not re-sealed: rewriting an immutable object needs a fresh name, a verified copy and a pointer switch (FORMAT.md, *Recovery and rotation*), and with encryption on the block names how many stay plain. The S3 codec reads an object without the AKVLT001 header as it is (`vaultcodec.Config.AllowPlain`, the originals from before), checked against its recorded size and SHA-256 like every copy. The keys go into every sealed backup (`storage/config.json`, `storage/keys/*.key`, and the bucket's under `storage/s3/`) and on the recovery sheet; never into a response, export or log, and the report names no key id.
  - **Two stores at once** (M65; band leader's decision, 25 Dec 2026, A2 R2-7: "Ja, per soort of band"). A server with S3 settings may also have a machine that holds `class:recordings`; then both stores take originals, chosen per band and for the server in Beheer → Machines (`/beheer?tab=machines`), *Opslag van opnames*, *Waar originelen buiten deze server staan* (`PUT /api/admin/storage/store {band, store, session}`, `band` 0 for the server, `store` `machine`, `s3`, `machine>s3` or `""` to follow the server; `storage_choices`, migration 0291; audit-logged as `storage_store`). `machine>s3` puts a new original on the machine and in S3 once the machine reports less free room than the original plus 1 GiB; an original already placed stays where it is, and an unreachable machine is no reason to spill (the copy waits, as for one store). Without a saved choice a new original goes to the machine and every copy stays in the store that holds it. The mode (*alleen hier*, a copy, *alleen daar*) stays the placement policy; the choice only names the store. Partijen bundles and session photos follow their band's choice; video with its own policy names its store there (`worker` or `s3`, both offered under Video when both are open). Every copy keeps its target, so reads, Range requests, backups (*One backup scope*: every original wherever it lives), check-recordings and cleanup find it in either store, and a store that is down falls back to this server's copy where the policy keeps one. A copy in a store the choice no longer names moves on its next storage check: this server's verified original first (fetched back when only the old store had it), then the old copy becomes a tombstone for its store, then a fresh copy goes where the choice points; the old object is deleted only after the cleanup checks this server's original or the verified successor. Saving a choice queues that check for exactly the originals it covers. The machine's store counts once a machine holds `class:recordings`: a server with S3 and machines only for backups or processing keeps placing originals in S3 as before, and S3's *alleen daar* then needs no machine switch. While a machine holds recordings beside S3, *Alleen op <machine>* (the machine's switch) also governs *alleen daar* for bands in S3. The machine keeps `class:recordings` while any choice can still send originals there or copies remain on it (`RecordingsInUseOn`). Each store keeps its own key set (*Encryption at rest*). With one store the choice does not apply and nothing changes.
  - **Verification and reads.** The worker checks disk identities, syncs staged bytes and confirms the immutable object after close. The app verifies the plaintext digest on a fresh read before accepting a copy. [AKVLT001](../internal/vaultcodec/FORMAT.md) authenticates chunks in both modes and encrypts them by default: a new store starts with a fresh active key; the admin switches encryption of new writes off and on in Beheer (*Encryption at rest*, below). The bounded app cache pins active chunks and respects the recording reserve. A fresh open checks access and the remote header. Inventory pauses deletion on reconnect, reports unknown keys without deleting them and rechecks missing objects before repair.
  - **Transfer recovery.** One transfer runner works independently of encoding and separation. For either dual policy a new set becomes playable after local verification. The local set owns its pending target key until full read-back, a matching source, generation, lease and policy permit promotion. An interrupted migration keeps its staging key while the reservation is valid. A retry checks the remote digest before repeating a PUT. A changed target cannot inherit a key. Expired transfer leases and temporary outages consume no failure budget. SQLite stores the next retry, with backoff capped at five minutes. Transfers restart at object boundaries. Access, target, version and checksum failures are reported separately. A verified remote original can replace its local copy under S3-only placement once local jobs release the file.
  - **Take replacements** (migrations 0076–0077). The empty local token retains legacy filenames. A replacement reserves a random token in `take_file_cleanup` before linking the completed recording to a new name in the same directory. The old audio and browser upload still exist. The replacement transaction verifies the previous token, syncs the file and containing directory and commits the new pointer with SQLite synchronous FULL on its connection. It converts the reservation into retirement receipts for superseded files. A failed install leaves the unused token eligible for cleanup in one hour. A sweep rechecks live ownership under the database writer lock, skips reused live paths and retries failed unlinks. The recording filesystem must support hard links and directory sync. Back up the whole directory and database together. Migration 0077 preserves the owning band through deletion and disarms a reservation if its take disappears. Existing 0076 receipts lack that proof. They remain in `take_file_unattributed` for manual review on the source disk. See TOPOLOGY §6.3 for moves and restores. Older binaries cannot use the upgraded schema.
  - **Crash recovery** (migration 0087). A single recording number counter covers uploads, samples and renders across bands. Startup also skips numbers found in the recordings directory. First server-rendered takes and condensed versions reserve a number and random token durably before linking and syncing the file. The insert consumes the reservation in the transaction that checks the lease. A browser-rendered take goes directly from uploading to published, or replaces an existing take and drops its upload in one transaction. A changed source revision rejects either action. Browser replacements carry the expected take number, revision and audience in their private pending specification. A changed or withdrawn target requires a new publication. An in-flight replacement from an older app lacks this information and must be started again. After an ambiguous completion response the browser checks the publication at the same source revision and retries completion at most once without rerendering.
  - **Local deletion.** A database trigger retains the band, number, token, extension, size and upload state even on cascade. The cleanup attempt flushes the receipt before unlinking, rechecks for live rows under the writer lock and syncs the directory before clearing the receipt. Startup and hourly sweeps retry interrupted cleanup in batches of 64. Failed removals retain their receipts. Files of unknown ownership stay in place.
  - **Restore diagnostics.** The on-host `admin check-recordings` command opens the backup read-only. Only `-details` correlates findings with owner IDs, job attempts, cleanup receipts and hashed object locations. Optional worker cache counts use the integrity key to match object identities without initializing the live cache. The HTTP inventory never includes these details.
  - **Inventory and scratch.** `GET /api/admin/storage?audit=local` permits one on-demand comparison at a time. Counts and bytes cover originals, sets, derivatives, temporary and retiring files, and unknown entries. This compares local file names and known sizes without hashing audio. Repeat after transfers settle. Startup and hourly sweeps look only for known disposable scratch patterns at least 24 hours old, excluding live job attempts. The worker's optional inventory extension distinguishes staged keys from readable objects. Unrecognized staged or installed keys are reported and preserved.
  - **Transfer framing.** A new worker advertises 4 MiB writes on Begin. The sender falls back to 1 MiB for older workers. The worker still syncs each acknowledged write. Uncached sequential verification buffers up to 1 MiB per network request, verifying every individual authenticated chunk. Interactive playback keeps its small range requests.
  - **Catalogue on a machine** (M03, M08). The catalogue is a service, not an object: the machine stores downloads, staging and indexes in its own directory and budget (`-catalogue`, `-catalogue-budget-mib`, default 50 GiB), outside the object root and inventory. The machine host offers a catalogue folder, an admin gives the machine the duty `class:catalogue` and then chooses "Naar de opslagmachine" in Beheer → Machines (`/beheer?tab=machines`). Either side alone refuses (M10: ticking the duty in the machine's checklist is the move, with its preview; see *One machines page*). The app sends the configuration revision and pinned manifest. The worker fetches only from the compiled host list and runs the same admission and checksum rules. A search sends the typed artist, title or Spotify id. The worker answers only for datasets enabled at that revision (`stale` otherwise), and the app re-applies `Config.Enabled` and rebuilds URLs from validated ids. Timeout 800 ms; after three failures in a row the worker is skipped for a minute. On failure, search reports `catalogue: "unreachable"` ("Catalogus is nu niet bereikbaar") and lookup continues online. The read path switches only after the canary queries (taken from the serving index when the move starts) all hit on the target. The local index is removed only on a separate confirmation. Moving back rebuilds locally while the worker keeps serving, then asks the worker to drop its index. While the target builds, Beheer → Machines (`/beheer?tab=machines`) says what the move waits for (*Verhuizing wacht tot de catalogus op <machine> klaar is (importeren 86 %)*) and the log has one line per change of state. A build a restart interrupted resumes a minute later and transient failures back off from 5 minutes to 6 hours (CATALOGUE.md); **Opnieuw proberen** starts one dataset at once through the `retry` operation. Revoking the machine, or taking its catalogue duty away (band leader's decision, 18 Dec 2026), switches a worker-served catalogue off at once (`location.where: "off"`, search reports `catalogue: "off"`): nothing rebuilds by itself, lookup continues online and Beheer → Machines (`/beheer?tab=machines`) asks an admin to choose Lokaal or the worker again. A local index that still serves keeps serving. Each step is in the admin log.
  - **Backups on a machine** (M04; band leader's decision, 18 Dec 2026; since E22 the same scope as a folder, *One backup scope*). Backups are a data class: the machine with the duty `class:backups` keeps them; a backup-only machine is a machine with only that duty. Its main store folder offers the class and the backups live in its `backups/` subfolder, a pool of its own (own marker, id derived from `backup.key`, never mixed with recordings or listed in their inventory; the folder may exist before the store is marked for recordings). The pool travels over the objects lane with `pool: "backups"` on each op; a machine advertises it with the `backups` capability and an older machine never gets such an op. *Design:* periodic consistent snapshots, not WAL shipping. Every interval (default 15 minutes, `PUT /api/admin/backups/policy`, `akkoord admin backup policy`) the app runs `VACUUM INTO` on a working file next to the database, packs it with `provider.key` and the recordings storage settings and keys (`storage/config.json`, `storage/keys/*.key`) and a manifest (schema version, SHA-256 per file) as gzip-compressed tar, seals it with AES-256-GCM in 1 MiB chunks (counter and final flag in the nonce) under a key derived from `backup.key` and a random salt, and ships it as one opaque object (`akb-<UTC time>-<random>`); the machine reads it back on commit and the app records key, size and checksums (`db_backups`). Data-loss window: at most one interval plus the time to ship, while the machine is reachable. WAL shipping (Litestream-style) would give seconds but needs WAL frame tracking, generations and checkpoint control alongside the server's own connection pool; a snapshot is one self-contained, verifiable file and needs nothing but SQLite. Operators who want seconds keep Litestream next to it. *Keys:* `backup.key` (32 random bytes, 0600, next to the database) never leaves the host; the machine holds ciphertext only, so the recordings keys inside are no help to it. Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows the key's fingerprint; the operator keeps a copy elsewhere, without which no backup opens: the recovery sheet below (the admin's own copy, the one way it leaves the host). *Retention:* the newest N (8), the newest of each of the last D days (7) and W ISO weeks (8), then a budget (20 GiB) that drops the oldest and never the newest; deleted on the machine first, then forgotten. *Health:* Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) and Beheer → Machines (`/beheer?tab=machines`) show the age of the last good backup, its size, the machine and its state, and warn after four intervals (at least an hour); *Nu back-up maken* takes one at once. *Restore drill:* *Hersteltest* (`POST /api/admin/backups/drill`) fetches a snapshot into a disposable folder, checks its checksum against the record, opens it with `backup.key`, checks every file against the manifest, runs `PRAGMA integrity_check` and checks the schema version against the manifest and this binary, then deletes it. `akkoord admin backup restore -to DIR` asks the running server (through `db_backup_requests`: only it holds the link) to fetch the snapshot and opens it into `DIR` the same way; `-from FILE -key backup.key` does it without a server, also from a `<key>.object` file copied from the machine. A damaged or foreign file is refused, never restored. *Full restore:* the database backup carries the recordings storage keys and settings, so a restored server reads the encrypted copies of recordings, Partijen and media originals that the `class:recordings` machine still holds (their own copy class); every file the app host held is in the backup itself (*One backup scope*). Taking the duty away is allowed; the copies stay on that machine.
  - **One backup scope for a folder and a machine** (E22; band leader's decision, 22 Dec 2026, "Alles"; derived files: "Ja, alles meenemen"). A folder on this server (*Backups to a folder*) and the machine with `class:backups` (*Backups on a machine*) keep the same thing in the same format, by one engine (`server/backupdest.go`, a target per destination): the sealed snapshot whose manifest lists the files it needs, and every regular file under the recordings and media folders (originals, Partijen and derived files alike: listening copies, waveforms, condensed takes; not `*.part`, `*.tmp` or hidden names), each sealed on its own under `backup.key` and named by the HMAC object id, copied only when new or changed (`backup_files`, `backup_objects`, keyed by destination: `folder` or the machine's id). On the machine the files are objects `ako-<id>` in the same backups pool as the snapshots; a file is sealed into a temporary file next to the database first (the link needs the sealed size and SHA-256 up front; *work_full* when that disk lacks the room, nothing sent), the machine confirms each object's size and SHA-256 on commit, and a damaged object is deleted before it is sent again (the store never overwrites). The free space checked before a run is the machine's backups capacity. Runs and *Hersteltest* work in the background on both (`POST /api/admin/backups/run` and `/drill` answer 202), Beheer follows their progress, and each kind runs on its own schedule and weekly check. *Originals kept elsewhere* (band leader's decision, 22 Dec 2026, "Regel aanpassen, ook van elders"; `server/backupremote.go`): an original whose only copy is on the machine that holds `class:recordings`, in the S3 bucket (`local_ok` off) or, for a video, at Frameworks is read over the existing link or client into a temporary file next to the database, checked against the size and SHA-256 the database recorded, and sealed into the backup under the name it has on this host (a recording, a Partijen bundle with policy `s3`, a musician's own recording under `card/`, a photo or video original), so every original has two copies. Unchanged originals are not read again (the manifest row's SHA-256 matches). One that cannot be read now keeps what the backup has; the run still makes its snapshot and reports *originals_away*, and tries again next time. *The shape*: the engine knows destinations only as targets (*Backups as a policy*, below), each with its own run state, Hersteltest result and manifest keyed by its destination id. *Hersteltest runs check-recordings:* after restoring the newest snapshot into a scratch folder and opening every file it names, it runs the check of `akkoord admin check-recordings` (`storageAudit.scan`) on the restored database, read-only, against the recordings files the backup holds that opened whole (their manifest size and SHA-256 stand in for the disk). In a backup it expects every original, also the ones kept only elsewhere, and every Partijen bundle whatever its policy; photo and video originals and a musician's own recordings that have a placed copy are checked against that copy's SHA-256 too. A ready photo or video original without a placed copy gets its SHA-256 recorded once, by the first backup run after it is ready, just before that run takes its snapshot (`media_digests`, migration 0209, under its file name; a placed copy takes precedence), so Hersteltest checks it from that very first backup on and names one whose content changed since (*digest_mismatch*). Each original or Partijen bundle the database expects that is missing from the backup, of another size, of another SHA-256 than the database registered (when it registered one; otherwise checked by size) or unreadable is named with its band from the restored database (at most 20, then a count; *recordings_bad*); derived files are only counted. A missing copy is sent again by the run that follows; a wrong original that is already wrong on the app host is the live file's problem, and the card says to look with `check-recordings`. *Restore without a server:* `akkoord admin backup restore -dir` also reads a copy of the machine's `<store>/backups/` folder (snapshots `akb-….object`, files `ako-<id>.object`, each behind the store's own header, which the backup format skips). When nobody maintains it: the weekly Hersteltest runs by itself on both, and a failed one keeps the card asking for attention until a check passes.
  - **Backups as a policy** (E86; band leader's direction, 22 Dec 2026: local or S3, this server or a storage machine, one copy or several, "maakt allemaal niet uit"). The admin picks any mix of targets and every one keeps the whole scope above, sealed under `backup.key`, on its own schedule, with its own Hersteltest and its own manifest: the **folder on this server** (`folder`, *Backups to a folder*), the **S3 bucket** the server is configured with (`PUT`/`DELETE /api/admin/backups/s3`; dest `s3-<id>`; the same endpoint and keys as the recordings, under the prefix `akkoord/backups/` that is never listed with the originals, so the rule of one S3 backend holds; a marker object `akkoord-backup-marker` names the key, another key's bucket is refused as *other_key*) and **every machine with the duty Back-ups** (any number: `class:backups` is the one data class several machines may hold, migration 0228 narrows the unique index; each keeps a full copy in its own backups pool). `backupSlotList` is the policy: the folder, the bucket, then the machines in the order they got the duty. `POST /api/admin/backups/run` and `/drill` take `{"target": dest}` (empty: every target); `akkoord admin backup run` runs every target, `list` shows each target's snapshots, `restore -to` fetches the newest from any target. *Restore without a server* also reads a copy of the bucket's `akkoord/backups/` prefix as an S3 tool downloads it (bare `akb-…` and `ako-<id>` names). Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows one strip over two or more copies (*In orde · 3 kopieën: map, S3-opslag, kluis*, or *Let op · 2 van 3 kopieën in orde · S3-opslag: niet bereikbaar*), a part per target with its state, Hersteltest, buttons and way back, and *Nog een kopie maken* with the targets not yet chosen (a folder, S3 when the server has S3 settings or else how to give it some, and a machine on Machines). On Machines, Deze server's Back-ups row says it keeps them in its folder or S3 when either is chosen; a backup machine that drops out says the other copies go on. *One backup truth:* Basis, the attention list and the hand-over check count a backup only while **every** chosen target is fresh. *One disk* (R2-6; band leader's decision, 25 Dec 2026, "Telt als 'Deels'"): when the only target is a folder on the database's own disk, the backup counts (the hand-over check and stopping accept it), but the health answer says `one_disk`, the Basis item reads *Deels* with **Tweede schijf kiezen** (so Basis is Deels, not Aan), Overzicht lists *Back-up op dezelfde schijf als de database*, and the bell asks once (`backup_one_disk`, a day after the folder was picked, one notice until a copy off that disk exists). *When nobody maintains it* (rule 7): a target that stops answering (the disk not mounted, the bucket answering 503 or refusing the keys, the machine's link down) is stale at once and turns the card and Basis red with its name and reason, without waiting for its age; the loop asks an idle bucket every 30 seconds and a machine on every tick; the copy stays chosen and catches up by itself once it answers, and only the admin removes a target (Stoppen, or the duty off). Not yet: more than one folder or bucket. *Restoring from S3 or a machine* (M34, M35; band leader's decision, 25 Dec 2026, "Herstel direct van daar"): the first start page asks where the backup is: **Map op deze server**, **Van S3** or **Van een machine**. *Van S3*: the admin types the address, region, bucket and keys once; the page reads the snapshots under `akkoord/backups/` straight from the bucket (List and Get only, nothing written; read-only keys suffice), checks the marker object against the recovery code and restores into the staging folder as from a folder; the keys live only in that request and the staging run, never on the page again, in a file or in the log (the form keeps address, region and bucket). *Van een machine*: the server needs its machine listener (`-machines-listen`); the page shows a restore code `AKR1-…` (the listener addresses, the fingerprint of this server's own machine CA and a 128-bit secret, 30 minutes, kept as a hash) and the command `akkoord machine send-backups -code AKR1-…` (with the machine's own `-store` or `-spaces`, or `-dir` with its backups folder). The machine dials the listener as always, pins the CA from the code and says hello with the list of snapshots in its folder; once the admin typed the recovery code, the restore asks for the newest snapshot and then each file its manifest names, one at a time over three routes that need no client certificate, only the code's secret, and answer only while this page waits for a machine (`/m/v1/restore/hello`, `/next`, `/object`); each file streams straight into the restore and is checked against its SHA-256, nothing is copied to disk first. The machine never gets a key and receives nothing but object names; it changes nothing in its folder or its link to the old server, enrolls nothing, and hears when the restore is done (the code is then spent; a failed run leaves it usable until it expires). After the restart the machine is re-pointed with AKP1 as below. A copied store (a bucket prefix as an S3 tool downloads it, or a machine's `backups/` folder) also restores from *Map op deze server*: its `akkoord-backup-marker`, or else the snapshot itself, decides the key.
  - **Backups to a folder** (E19; band leader's decision, 22 Dec 2026). Without a second machine, Deze server keeps the backups itself, in a folder the admin picks on the Back-up card (`PUT /api/admin/backups/folder {path}`, `akkoord admin backup folder -path`): a second disk, a USB disk or a NAS share mounted on the app host. The path must be absolute, exist, be a folder and lie outside the data, recordings and media folders; it is never created, so an unmounted disk cannot be filled by accident. Picking it writes a marker (`.akkoord-backup`: format and the pool id of `backup.key`); every run first checks that marker, so an empty mount point is reported (*not_mounted*), a missing folder too (*folder_missing*), another server's folder is refused (*other_key*), and nothing is written in any of these cases. *Contents* (`internal/backupdir`): `db/<key>.akbak`, the same sealed snapshots as on a machine, whose manifest now also lists the recordings and media files it needs (class, relative name, size, SHA-256, object id); and `files/<xx>/<id>.akobj`, every regular file under the recordings and media folders (not `*.part`, `*.tmp` or hidden names), each sealed on its own under `backup.key` (AES-256-GCM in 1 MiB chunks as the snapshots, no compression) and named by an HMAC of its SHA-256 under the key, so the name reveals nothing and equal contents are stored once. `backup.key` itself is never in the folder. *Incremental:* the manifest tables `backup_files` (per live file: size, modification time, SHA-256, object) and `backup_objects` (per object: size, SHA-256, written, last verified, orphaned since) let a run seal only files whose size or time changed; each object is synced and read back through the key before its row counts. The snapshot is taken first, then the files are copied, then the snapshot is sealed with that file list, so every file a snapshot refers to is in the folder. Before writing, a run checks that the changed files and the snapshot fit on that disk with 64 MiB to spare (*full*, nothing half written). *Retention:* the snapshots follow the backup policy (newest N, daily, weekly, budget); an object no live file refers to is deleted once every snapshot older than its orphaning is gone. *Verified:* *Hersteltest* on the folder (`POST /api/admin/backups/folder/check`; also once a week by itself) checks the newest snapshot's checksum, restores it into a scratch folder with `integrity_check` and the schema check, then opens every object it names and compares size and SHA-256; a damaged object is named (*corrupt_files*), dropped from the manifest and copied again by a run started at once. Runs and checks work in the background (`POST /api/admin/backups/folder/run`, 202) and Beheer follows their progress. *Restore:* `akkoord admin backup restore -dir FOLDER -key backup.key -to DIR` (or the recovery file or code, *The recovery sheet*) needs nothing but the folder and the key: `akkoord.db`, the key files, `recordings/` and `media/`, each file checked; names are confined below their folder. *Stoppen* (`DELETE /api/admin/backups/folder`) forgets the manifest and keeps the files; picking the same folder again reuses every object already there after reading it back. Nothing about the folder's contents reaches the log beyond counts and sizes; keys never do. When nobody maintains it: the card and Basis turn red as soon as the disk is gone or the last good copy is older than four intervals, and the admins get the stale-backup notice.
  - **The recovery sheet** (E20; band leader's decision, 22 Dec 2026, P0-06). No backup opens without the key files outside the database, so the key files merge into one bundle that an admin keeps once, outside the server: `backup.key`, `provider.key`, the recordings storage settings and keys (`storage/config.json`, `storage/keys/*.key`, the integrity key among them, and the S3 bucket's under `storage/s3/`) and the media link key (`media/.urlkey`, which signs the links of the separate media host). The machine CA and machine identities are in the database and travel in every backup. *Offered* on the Back-up card once any backup is set up (a folder, a machine or the operator's stamp), in the admin's language: **Herstelblad printen** puts the sheet on one A4 page (`#print`, `@page A4`) and opens the print dialog; **Als bestand bewaren** downloads a text file. The sheet carries `backup.key` as a recovery code (Crockford base32, 52 characters plus 4 check characters against typos, 14 groups of four; case, dashes and O/0, I/L/1 do not matter), the key's fingerprint, what each key file does, the restore steps and a six-character check code (derived one-way from `backup.key`). The file carries the same words, the code and the whole bundle between `-----BEGIN AKKOORD RECOVERY-----` lines (base64 JSON, each file with its SHA-256). `GET /api/admin/backups/recovery` serves the bundle only to an admin whose session proved a credential lately (else 403 `reauth`), records the first showing in the admin log by fingerprint, and may be called again (print, then save) until it is confirmed. *Confirmed* (`POST /api/admin/backups/recovery {check}`): the admin types the check code back; a wrong code (400 `wrong_check`) or one before the sheet was shown (409 `not_served`) is refused. The confirmation (`backup_recovery`: fingerprint, first shown, confirmed at and by) is per `backup.key`; from then on the server answers 410 and never serves that key's sheet again, also not after a restart. Only a confirmed sheet makes the backup count: Basis, Overzicht, the hand-over check and stopping the server read it through *One backup truth*, and after a day the admins get an operator notice (`backup_sheet`, bell, push and mail, leading to the sheet) that confirming resolves. *Restore steps on the sheet and the card* (W94, OPR-1): the real restore first, into the new server's own place: the browser page `/herstel` on the server's own address (`public_url` in the sheet's answer, else the browser's), with the one-time code from `herstel-code.txt` next to the database (W98); then `restore … -code … -in-place -data …`; then the Docker form (`docker compose run --rm --entrypoint akkoord akkoord admin backup restore -dir /backup -code … -in-place -data /data/akkoord.db -recordings /recordings -media /media`, the image's entrypoint being the server); `-to` only as the drill. The key named is always the recovery code (or the recovery file with `-key`), never `backup.key` from the old host, which is lost with it; for S3 and a machine the card first says to fetch the `backups/` folder to the new computer. *Restore:* `akkoord admin backup restore -dir FOLDER -key FILE -to DIR` takes `backup.key` or the recovery file, `-code CODE` the typed code; it also writes `backup.key` into `DIR` so the restored server keeps backing up to the same folder, and with a recovery file puts its keys where the snapshot did not bring them. Every backup carries `media/.urlkey` too, so a restored server still accepts the signed media links it handed out. `akkoord admin backup restore-keys -key FILE -to DIR` puts a recovery file's keys into a data folder for a database restored by other means (a file already there with other contents stops it). *Lost sheet:* on the host itself `akkoord admin backup recovery -data PATH -o FILE` writes a new recovery file from the key files there (whoever runs it holds them already); the app does not show it again. *Never* in responses other than that one, exports, the admin log (fingerprint only) or the server log. When nobody maintains it: a new `backup.key` (the old one deleted) shows *Nieuwe sleutel, nieuw blad nodig* and Basis turns red until its sheet is confirmed; other keys added later (a new storage key) travel in every backup and need no new sheet.
  - **A new key at every hand-over** (band leader's decision, 25 Dec 2026, M66: *Nieuwe sleutel, nieuw blad*). `POST /api/admin/handover` and `akkoord admin handover` replace `backup.key` once the new admin is set (`dbbackup.RotateKey`: the database is told first, then the key file is replaced in one rename; the old key is not kept). The database notes the old key's fingerprint and pool id (`backup_key_prev`), clears `backup_files` and orphans every object in `backup_objects`, so the next run on each target seals every file again under the new key; every target runs at once. A folder or bucket still marked for the old key is marked again for the new one at its next run (`backupdir.Remark`, the store marker object); a target of any other key is still refused. A machine's backups folder keeps the first key's pool id (`backup_pool`), since a machine refuses a folder of another id. *What the old sheet still opens:* the snapshots made before the hand-over, with the objects they name, until retention removes them (orphans go once every older snapshot is gone); nothing sealed after it. The successor opens and confirms the new sheet as before; until then the hand-over list shows *Het herstelblad van de huidige back-upsleutel is nog niet bevestigd* (`sheet`) with a link to it, and Basis waits as for any new key. The previous admin is no admin any more and cannot fetch it. *Keep, not reseal:* deleting the older snapshots at the hand-over would leave the band with one restore point; the previous admin had that data already. A leader who prefers resealing would get a run that deletes them once the first snapshot under the new key is read back on every target.
  - **Restoring into place** (E21; band leader's decisions, 22 Dec 2026, P0-52 and P0-11: the first start page restores only). After losing the host the operator has the backup folder and the recovery sheet; a restore brings them back into the new server's own place, not a drill folder (`internal/restore`). *The place* is the `-data` path, the key files next to it (`backup.key`, `provider.key`, `storage/`) and the `-recordings` and `-media` folders, defaults or not. A restore never overwrites a server in use: the place must be empty, or hold only what a first start makes (a database with no band, no account and no linked machine, perhaps fresh key files and `media/.urlkey`); those go into `replaced-<UTC time>/` next to the database, never deleted. Any band, account, machine, recordings or media file, or a key file without a database refuses it and says which. *Staged first:* the snapshot (newest, or `-snapshot`) is restored into `.akkoord-restore/` next to the database (the same disk, so moving in is a rename; across disks it copies and removes), every file against its SHA-256, the database with `integrity_check` and the schema check, the recovery file's keys added where the snapshot did not bring them, `backup.key` written; only then are the files moved, the database last, and `restored.json` written next to it (the next start logs it, records *restored into place* in the admin log by snapshot and time, and removes it). *On the CLI*, with the server stopped: `akkoord admin backup restore -dir FOLDER (-key FILE | -code CODE) -in-place -data PATH [-recordings DIR] [-media DIR]`; it prints what came back (bands, accounts, linked machines, files) and the next steps. *On a fresh server's first start page* (`/herstel`, server-rendered, no script, in the visitor's language): only while the server is pristine; at start it makes a one-time code (`XXXX-XXXX`, a new one each start, ten wrong tries lock it until a restart) and writes it to `herstel-code.txt` next to the database (mode 0600), and to the terminal when the server runs in one; never into the log, which others may read (a hosting panel, `docker logs`), and the log line names only the file (W98); the file goes once the code is used or the server has a band; the browser that typed it gets an HttpOnly cookie for the remaining steps (**Back-up controleren** with the folder path as the server sees it and the recovery code or file; a progress line while it stages; the result with when, which version, bands, accounts, files and machines; **Terugzetten en opnieuw starten** or **Andere back-up kiezen**). *Terugzetten* stops serving, closes the database, moves the copy in and starts the same program again in the same process with the same flags (`exec`; no supervisor needed), then shows **Akkoord is hersteld** to that browser only; everyone else gets *in gebruik* (404). The page creates no band and no admin: a new band stays `akkoord invite` (P0-11). Sessions come back with the database, so whoever was signed in stays signed in. *Backups wait for the admin* (band leader's decision, 22 Dec 2026): the old host may still be running against the same folder or backup machine, so the restored server's first start records the pause (`backups_restored_pause`: when, which snapshot, taken when) and makes no folder or machine backup (scheduled or *Nu back-up maken*, which answers `restored`) until an admin taps **Dit is nu de server** on the Back-up card, which says why; the confirmation is in the admin log. The old host must stay off (for a drill on disposable data use `-to DIR`, which pauses nothing). *Restart without a gap:* the listening socket is handed to the new run (`AKKOORD_LISTEN_FD`), so a browser that reloads meanwhile waits instead of seeing an error, and the page reloads itself (`<meta http-equiv="refresh">`, no script). *Machines re-pointed:* the machine CA and every machine's certificate are in the database, so linked machines stay valid; only the listener address moves. The app records the last listener addresses it had (`machines_listen_known`) and, when it opens elsewhere, the move (`machines_moved`: from where, when). Beheer → Machines (`/beheer?tab=machines`) then lists the machines that have not reached the app since and one command, `akkoord machine repoint -state DIR -code AKP1-…`, also `akkoord admin machine repoint-code`. An AKP1 code carries only the new listener addresses and the CA fingerprint, no secret: the machine takes it only when the fingerprint is the one it pinned at enrollment, rewrites `link.json` (same id, key, certificate and duties), checks that the app answers and knows it, and a running machine reconnects within a heartbeat; the code also works in the machine's join file, and in `AKKOORD_MACHINE_CODE`, where it applies at each start also to a linked machine (a Docker machine needs only an environment change and a restart). When nobody maintains it: the list is derived from each machine's last contact, so a machine leaves it once it reached the new address or when its access is taken away, and never shows as reachable before it did; a machine enrolled after the backup is unknown to the restored app and needs a new join code.
  - **SQLite temp files on the data disk** (band leader's decision, 18 Dec 2026). The app process sends SQLite's temporary files to `<data dir>/tmp` (`SQLITE_TMPDIR`, created 0700 and emptied at start), the storage worker's catalogue service to `<catalogue_dir>/tmp`, and `admin refresh-index` uses the same folder as the server. A catalogue index sort can need many GB, and the system `/tmp` may be RAM-backed. SQLite unlinks each temp file when it opens it, so the folder normally looks empty; the catalogue watchdog counts the open temp files (Linux) and any change in the used space of that file system as progress (CATALOGUE.md).
  - **Local capacity.** See [recording space](../SELFHOST.md#local-recording-space). Account for the remaining bytes of accepted uploads across all bands before admitting another. Derived writes leave an extra upload chunk free. Admins see aggregate capacity and copy counts without recording details.
  - **Missing remote original.** A confirmed object 404 during a remote-first read with a working local fallback, or during verification before a move to S3-only, clears the remote flag for that generation. Placement checks size and SHA-256, uploads from the same open local file and reads the remote bytes back before marking the copy healthy. An outage leaves the flag intact. This is detection on access or migration. Keep independent backups for loss of the sole copy.
  - **Retention.** An opaque random key identifies one audio generation. A hash binds it to the original endpoint, region and bucket. Credentials may rotate. Before switching buckets, choose local, wait for restoration and cleanup, then change the configuration. Deletion or replacement retires the old key. Returning to local requires a live local checksum before remote cleanup. Bounded sweeps retry unavailable targets and recheck interrupted uploads seven hours later. Bucket version history is managed separately by the operator. Keep independent backups of the database and originals, since placement propagates intentional deletions.
- **What.** A recorder's file for a date (and optionally a day part, a planner event and a setlist; the event's setlist counts when none is set). The band listens in the app: a waveform with **chapters** (the songs, each optionally linked to a band song and its setlist position) and **skips** (talking, tuning, silence) that playback jumps over unless "Alles afspelen" is on.
- **Visibility: private until shared** (Opnames 2, migration 0017). Band-only, like lyrics: served only to members of the band, never through share links, scat or the `.ics` feed. Inside the band a new recording (upload or browser recording) is its uploader's **own round** (`visibility = 'private'`, UI "Eigen ronde"): only the uploader and the members they invite to help (**Meekijken**, `recording_helpers`) see it, and helpers can edit it like the uploader. **Hele bron delen** (`visibility = 'band'`, `shared_at`) shows it to everyone and marks it unread for them; the app also publishes it. Only the uploader shares, invites helpers and deletes a private round. The uploader can take a shared recording **back into their own round** (chosen: a mistaken share must be undoable; the band then loses it, including its comments and takes, until it is shared again; helpers keep it). Rows from before 0017 stay with the band (the column default). A condensed version follows its parent. An upload in progress is visible only to its uploader. A shared **draft** shows a "Concept" badge and anyone can finish the edit and publish; published only changes the badge and opens in listen mode. When a member is merged into another, their uploads, comments, takes, rounds and seen-markers move along.
- **Where privacy is enforced.** On the server, never by hiding in the UI. Every `/api/recordings/{id}…` endpoint goes through one check (`server.recording` → `store.CanSee`; a condensed version is checked through its parent) and answers 404 for what the member may not see, so a private round's existence does not leak: GET/PUT/DELETE of the recording, `chunk`, `complete`, `audio` (also `?v=proxy`), `peaks`, `render`, `render/{chapter}`, `comments` and `comments/{cid}`, `share`, `helpers`, `seen`, `publish`, `keep`, and creating a condensed version or a take of it. Lists, `unread` and favourite takes filter in SQL (`visibleSQL`). Setting a take on a recording you cannot see is refused (400). The live channel only tells those who may see it: every recordings request sets its audience (`liveAudience`), and a recordings event without one goes only to the acting member (default deny); ffmpeg job events use the same audience.
- **Unread.** `recording_seen(member, recording)`: opening a recording shared with you (with the band since 0017, or as a helper) marks it seen (`POST …/seen`); `GET /api/recordings/unread` counts the rest. The rail shows the count on *Opnames*, lists and the planner day mark new ones, the planner grid marks days with recordings (accented when new), and open pages get a notice when someone shares one (live event on `…/share`).
- **API (privacy).** `POST /api/recordings/{id}/share` accepts `{band: true, rev}` from the uploader after confirmation. A stale revision or pending upload returns 409. This operation publishes and shares in one transaction. Requests without `rev` retain the legacy visibility-only behavior. `POST /api/recordings/{id}/verify` accepts `{received, hashes}` for the uploader's interrupted upload. SHA-256 covers consecutive 16 MiB blocks through the received offset, including a partial last block. A mismatch returns 422. Other operations include `PUT /api/recordings/{id}/helpers {members: [id…]}` (uploader; current band members, the uploader left out), `POST /api/recordings/{id}/seen`, `GET /api/recordings/unread → {count}`. Recordings carry `visibility`, `helpers`, `shared_at` and, in lists, `unread`.
- **Published takes: one recording per song** (*Selectie publiceren*, migration 0021; ported in Dec 2026 from a parallel private-draft model, keeping Opnames 2 as the base). The uploader picks chapters of a recording; **each selected chapter becomes its own small recording**, a take of that song, holding only that chapter's audio minus its skips. The source stays where it is (typically the uploader's own round). The goal is to keep the songs, not hours of rehearsal.
  - **Link.** A take stores `source_id` (`ON DELETE SET NULL`), `source_chapter` (the chapter's stable id), `source_rev` (the source revision last published) and `source_spec` (what it was cut from: the chapter's kept spans and gain and the recording's gain and normalising, which decide its audio, and its title, song, setlist item and markers). These columns are never serialised. One published take per source chapter (partial unique index); a source can have any number of takes. A take's song comes from the chapter, so it joins that song's takes.
  - **Choice.** Chapter flag `omit` (left out), saved with the edit document like any edit (rev-checked; helpers can prepare it). The review dialog shows each chapter's kept length (its played song segments as the editor shows them, `timeline.ts` `audible`, never limited by a stored duration that came out short; only a chapter with nothing audible is disabled), its publication state and the total.
  - **Publish.** Only the uploader (403 for helpers, 404 for those who do not see the source). `POST /api/recordings/{id}/publish {rev}` names the saved revision (409 when stale, 400 when nothing playable is selected). The server plans every selected chapter itself from that revision (`planTake`: its kept spans by `keepSpansOf`, as the condensed version, laid end to end from 0; markers remapped, those in skips dropped) and compares it with the chapter's take: **no take** or **different audio** (edges, skips or gain) → render; **only words changed** (title, song, markers) → the take's name and chapter are updated, rev + 1; **unchanged** → nothing (the app says *al gepubliceerd, ongewijzigd*); a **withdrawn** take is shared again. The answer is `{state: done|queued|browser, render: [chapter ids], updated, unchanged, reshared}`.
  - **Audio.** With ffmpeg: one job (kind `publish`, on the source, so only the source's audience sees its progress; `result` counts the takes made) renders the chapters in turn with the levels the uploader set: ffmpeg decodes the stored file (loudness-normalised when the recording's `norm` is on, as the other server renders), the server keeps exactly that chapter's samples with 20 ms fades, the recording's gain and the chapter's gain (baked in; the take then carries no gain, a limiter when something is boosted), and a second ffmpeg encodes them at 160 kb/s Opus, without the source's metadata (`-map_metadata -1`). The job checks the source's rev again. Without ffmpeg (`state: browser`): the browser decodes the same spans (`web/src/app/edition.ts`, `music/edition.ts`) to a 44.1 kHz WAV per chapter without levels (the take then carries the recording's gain and normalising and the chapter's gain) and uploads it with `POST /api/recordings {take_of, chapter, rev, size, type, peaks}`: the server checks rights and rev, plans the take itself (the client sends no timeline; 409 `{take}` when that chapter's audio is unchanged) and on `complete` publishes it, or moves it into the chapter's existing take. Either way the row is inserted or replaced in the same transaction that moves its file into place.
  - **Republish in place.** New audio for a published chapter keeps the take: same id, new file, rev + 1, the server derivations (probe, waveform, proxy, condensed version) made again. Its conversation, favourites (its chapter id is kept), unread markers and *Bewaard* stay. Timed comments move by the change in the chapter's start; those that then fall outside the take lose their time and stay in the general discussion.
  - **Independent.** A take is an ordinary recording row: its own file, waveform, conversation, timed comments, favourites and unread marker. It is created **shared with the band** (`visibility = 'band'`, published) and from then on follows the one visibility rule like any recording (`store.CanSee`, `RecordingVisible`, the live audience). The band hears of it by a live event naming only the take. Nothing of the source reaches it: no id, chapter id, audio, peaks, skips, other chapters, comments or favourites. *Uit de band halen* (the uploader; `share {band:false}`) makes it invisible to the band but keeps it, so publishing the chapter again brings it back with its history; deleting it is separate.
  - **Source.** `GET /api/recordings/{id}` gives, for whoever sees the source, `published: [{chapter, state: published|changed|withdrawn, take}]` (no entry: not published; `changed` when the chapter's plan differs from the take's `source_spec`; `take` and `name` only when the viewer may see it), `editions` (those takes, for the editor's *Gepubliceerd als*) and `disk`: what deleting it frees (its audio, derived files and condensed version). Archiving never deletes a file.
  - **Processed session (0163).** Only the uploader can inspect `GET /api/recordings/{id}/process` and confirm with `POST`, `{token,confirm:true}`. The token binds the source revision, published and withdrawn take generations, and the consequences of deletion. At least one band take is required. An ordinary `DELETE` cannot remove such a source. Active jobs, uploads, direct favourites or references, kept audio and dependent publications or alignments block processing. An unclaimed automatic parts job can be cancelled with its source. Before removal the app checks each retained file through its playback store. A writer transaction validates the preview again, records the chapter order and marks the publication batch processed, then removes only the source and its condensed derivatives. The same durable cleanup receipts and remote retirement rules as for other deletions apply. The takes keep their ids, audio, audience, references, favourites and discussions. Their source links become NULL. Only the uploader sees the processed marker. Another publish finds no source and recutting returns 410.
  - **Editor.** The editor's *Selectie publiceren* dispatches the cancelable window event `akkoord:edition` `{recording, chapters}`; `edition.ts` (`onEditionRequest`) takes it and opens the same dialog with those songs ticked. A take's `GET` carries `source: {id, name}` (*Editie van …*) only for its uploader while the source exists; the band never gets it.
  - Whole recordings can still be shared as they are (*Hele bron delen*, above). The parallel model's demotion of shared recordings to drafts, its trigger against sharing them, its one-edition-per-source index and its separate in-process encoder queue were dropped (the ffmpeg job queue does it; each take has its own file and visibility, so no gating of exports or the player was needed).
- **Sessies, references, rights** (TAKES.md, migration 0023).
  - **Sessie.** A publish batch: one `publish_batches` row per source (`source_id` unique, `ON DELETE SET NULL`), set on each take as `recordings.batch_id`; republishing more songs joins it. It stores the uploader, an optional line (`text`) and whether to post a digest (`post`). `GET /api/sessies[/{id}]` lists batches with the takes the viewer sees (none: 404) and the batch's `night` (NightKey of its takes: the app has one session page per night, and `/opnames/sessie/{batch}` redirects there with `?groep={batch}`; the `sessie` card's `href` is that URL); a batch never names or links its source. The first shared take of a batch records `announced_at`. With `post`, one message by the uploader in Algemeen carries a `sessie` card of the visible takes. `POST /api/sessies/{id}/seen` reads its takes. The rail counts a batch once. Publication itself belongs in Gemist. The bell excludes retired batch notices before pagination, as does each band's unread badge. Personal mentions, comments on followed takes and outstanding rating requests keep their own rules.
  - **Performance review** (migration 0065). `GET /api/recordings/judge` returns linked band performances, their current ballots and the requesting member's position per night. Both lid and invaller can judge. A private round contributes nothing, even for its owner. Each source and its published excerpts share a random origin. A hash of that origin and the source chapter identifies one performance through publication and original deletion. The API prefers the published audio and includes alternative chapter IDs only where the whole recording is also band-visible.
  - `PUT /api/recordings/judge` accepts `key, rev, rating, note, propose`. It rechecks visibility and appends a full snapshot against the supplied revision (409 on conflict). Zero clears the rating. Notes have a 280-character limit. Only current, eligible members count. `PUT /api/recordings/judge/progress` takes `night, key` and marks the invitation read. A qualifying share or edit creates one invitation per member per night. The bell rechecks counts and visibility on read. Existing nights are available without sending historical notices.
  - **Reference take.** `song_refs(workspace, song)`: one per song, any lid sets or clears it (`PUT /api/recordings/refs {song, recording, chapter}`, `DELETE ?song=`), with who and when. Only a recording the whole band sees with a chapter of that song (never a private round, not even its uploader's); a take withdrawn from the band stops being anyone's reference (filtered on read). The app falls back to the newest take, labelled as such. Meespelen and setlist *Luisteren* play it.
  - **Edit rights.** A take is edited by its uploader and the source's helpers (`mayEditTake`); for anyone else `PUT /api/recordings/{id}` keeps everything but the chapter markers (`marksOnly`), and the view carries `read_only`.
  - **Followers.** A comment on a recording (outside spaces) notifies its uploader, earlier commenters and those who made it their favourite take (notice kind `comment`), if they can read it. A band recording's conversation with messages is listed with the band's topics. A recording card carries its comment count.
- **Library** (`GET /api/recordings/library`, `store.Library`; v2 16 Dec 2026): the Opnames list, paged
  and filtered on the server. Params: `kind` (`band` default: what the whole band sees; `takes`;
  `bronnen`: the viewer's private sources and those they help with; `alles`: `band` plus those),
  `group` (`sessie` default / `song` / `flat`), `sort` (`day` / `name` / `length` / `who`) and
  `dir`, `song`, `from`, `to`, `event`, `eventkind`, `setlist`, `flag` (`ref`, `kept`, `fav`,
  `mine`), `uploader`, `archived` (`` without / `only` / `all`), `batch`, `night`, `q` (2+
  characters: the ⌘K matcher `store.RecordingMatches`, restricted to the ids it returns, plus
  `hits {id: {hit, t}}`), `offset`, `limit`. **A session is the night**: `store.NightKey` =
  `n<day>_<part>_<event>` (event 0 without one; `NightSQL` in queries), so every recording has
  exactly one, and every source and take of that night, of every uploader, is one group (a
  source has at most one batch: `publish_batches.source_id` is unique). The grouped modes page
  **by group**: `offset`/`limit` (default 50, at most 500) count groups and a page carries every
  row of its groups; flat pages rows (default 100). Answer: `{rows, total, count, next,
  archived, groups, hits}` (`total` in groups when grouped, `count` the rows, `archived` the
  archived nights left out). A row is the list's fields only (never chapters, skips or a source
  link); `groups[key]` describes the whole group under the filter: count, takes, length, day,
  part, event, setlist, uploaders, `batches [{id, uploaded_by, text}]`, `recordings` (its
  non-take rows: name, visibility, chapters, and for its uploader and helpers `edit`,
  `published`, `unpublished`, `changed`), unread, `archived`, `archived_by`, `archived_at`.
  Every row passes the one visibility rule (`visibleSQL`): a private source is in no band kind,
  only under `bronnen`/`alles` for whoever may see it, so it is its own night row for them.
  Order within a night: takes before sources, by batch, then by the source chapter position.
  `GET /api/recordings?batch=N` lists one batch's takes that way.
- **Loose recordings and song tracks** (migration 0040, docs/TRACKS.md; 16 Dec 2026). `recordings.kind`:
  - `session` (default: a night's recording or a take of one), `home` (a take of ours, made at home),
    `original`, `backing`, `karaoke` or `stem`;
  - `song_id` (a loose recording's song), `stem_group` and `stem_label` (stems that belong together
    and their part), `own_work` (the *eigen werk* tick).

  A loose recording goes through the same pipeline and the one visibility rule (private until shared).
  - **No night.** It has no part, event or setlist. It is left out of a night's played log
    (`bandNightRec`), the night archive (`nightArchSQL`) and the planner day. In the library it is the
    group `l` after the nights (`rkind` filters by kind).
  - **Chapters.** A home take's chapters all link its song (`keepTrack` on every edit, `SetTrack` on a
    change), so favourites, the reference and the song's panel treat it as a take. A track's never do;
    tracks are listed per song by `GET /api/songs/{id}/tracks`.
  - **Rights.** `mayShareTrack(rec, target)` (`server/tracks.go`): other artists' tracks never leave
    the band (spaces, public profile, another band's copy); a home take or stem only with `own_work`;
    sessions keep their rules. It is applied to space cards and their audio. A track is never a
    reference. The jam exception is a TODO there (agent E).
- **Take names and context** (Dec 2026, no migration: derived on read). A chapter has an optional band song and a free title. Linked, its name is the song's current title and the title is a subtitle (`store.TakeName` / `web/src/music/takename.ts`: equal to the song, case-insensitive, is none; a prefix plus `:`, `-`, `·`, `(`… gives the rest); unlinked, the title is the name. A take's `name` in every API answer is derived in `scanRecording` from its one chapter and a join on the song (`song`, `song_title`, `subtitle` are added, never stored); the stored name is only the fallback (a gone song, an untitled chapter), so older takes named after their song, or *Song: warmup*, read right without a migration. List queries that do not load recordings (topics, search matching) use the same rule in SQL (`takeNameSQL`). Linking a chapter (`timeline.link`, `assignSetlist`) empties an automatic title. `store.Recording.Ctx()` is the context for the app's pills (song, reference, sessie, day, event, setlist, kept, favourite, uploader), sent with band recording cards (`ctx`, plus `song_meta`: key, tempo, status, artist, never text) and recording search hits (`ctx`, `subtitle`); a card in a space gets only the subtitle. Nothing in it names or links a take's source.
- **Keepers and archive** (migrations 0021, 0027). `PUT /api/recordings/{id}/keep {kept}` marks a recording **Bewaard** (anyone who sees it; no rev bump); a chapter's `keep` flag (in the edit document) marks a keeper take. **The archive is by hand, per session** (16 Dec 2026; the old half-year rule is gone): `PUT /api/recordings/archive {night, archived}` (any member who sees a recording of that night; 404 otherwise) adds or removes a row in `archived_nights (workspace_id, night, archived_by, archived_at)`. An archived night's recordings are **shelved** (`shelvedSQL`) unless something spares them (`spareSQL`): Bewaard, a kept chapter, anyone's favourite, the song's reference. Shelved recordings leave every band list: `GET /api/recordings` (so the song's Opnames panel and count, the setlist *Luisteren* queue, *Meespelen* sources, mentions) and the library's per-row modes and filters; spared ones stay and carry `archived: true`. The library's sessie mode leaves archived nights out (counting them in `archived`) or lists them (`archived=only`, `all`: last). `?batch=N` still lists a batch whole. Nothing is deleted. A song's Meer panel orders its takes favourites first, then keepers, then newest first.
- **Played log from the night's recordings** (Gespeeld, Dec 2026, migration 0028; `store/playednight.go`). A planner event's played entry fills itself, with no confirmation step:
  - **The night.** The recordings with that `event_id`, or with no event on the same day and part (a recording without a part counts only when the day has one event). Only recordings the whole band sees (`visibility = 'band'`, not uploading, not a condensed version): a shared source, or a published take. A private round never feeds the log, not even its uploader's; its unpublished chapters stay out until it is shared. Only a `bevestigd` event (event states; never voorstel, optie or geschrapt).
  - **The songs.** Every chapter linked to a band song counts as played, in recorded order (recordings by id, chapters by position; a take whose source is private sits at its source chapter's position, used on the server only). An unlinked chapter with a real title (not empty, "Nummer N" or "Pauze") is a **los nummer**; one titled like a band song (case aside) is that song. A take whose source is in the night is counted with the source, not twice. Transpose and capo come from the event's setlist.
  - **Takes.** Each item carries `take`, the band's published take of that chapter (or the take itself), derived on read and never stored; a hand-edited list gets them by matching song (or title) in order.
  - **Derived until edited.** `played.auto = 1`: the server rewrites the entry's songs (and day, kind, place, setlist from the event) whenever the log is read and the recordings say otherwise (one sync at a time per process); it removes the entry when the night holds no songs any more. A `PUT` with a different list of songs sets `auto = 0`: stored as written from then on (a note alone does not). `POST /api/played/{id}/reset` ("Terug naar opname") sets it back (204 when nothing is recorded). `DELETE` of an event entry whose recording holds songs keeps an empty hand entry (the night is out of the log; only listed with `?event=`). One entry per event: `POST` for an event that has one answers 409 `{current}`. Entries carry `auto` and `recorded` (how many songs the night's recordings hold).
  - **Los nummer.** `played_songs.song_id = 0` with the title only; stats count it by title. `POST /api/played/{id}/adopt {title}` ("Maak er een liedje van") creates a band song (status uitzoeken, `Title:` only; played at a gig, it then derives to Klaar, §4d) and points the entry's items with that title at it, keeping `auto`.
  - **Toegift** is gone: migration 0028 drops `played_songs.encore` (what it held is dropped with it; it was only a label).

### Rehearsal plan and played history

| Where | Identity | What crosses the boundary |
|---|---|---|
| Set | Set revision and position, including repeated songs | Selecting a suggestion adds a song occurrence to the agenda. A set can change later without rewriting the agenda. |
| Personal practice and learning | Membership and work item or assigned song | Only a deliberately selected band song and optional section may appear on the agenda. Personal notes, ratings, completion and identities stay private. |
| Agenda | Event and item ID | Reordering retains the ID, current focus and notes. Carrying open work forward creates fresh occurrences with a source event. Checking an item off does not log a play. |
| Recording | Visible source chapter or its published take | Existing night matching counts each occurrence once, in recorded order. No private round contributes. |
| Gespeeld | One entry per event and an ordered list of frozen occurrences | Match completed, unmoved items by band song and count. Topics are never songs. Sections can be exercises, so a musician explicitly picks the number of missing performances to add, starting from zero. |

The summary compares the saved agenda with the current log of a confirmed rehearsal. A member can review the existing list, including repeats and loose titles, without changing its source. Only selected additions are appended, in agenda order. Existing entries, notes, snapshots and even deliberate omissions remain under member control. A correction has the same effect as editing Gespeeld by hand. Future recording changes require the existing *Terug naar opname* action to resume automatic tracking. The write checks the reviewed snapshot again in a transaction. Repeating a stale request cannot append a second copy.

The client previews the next gig and the current member's open work in *Voorstellen*. A repeated song occupies a separate position in the set. Inserting a selection checks existing occurrences again after a conflict. Moving an item preserves its neighbours as anchors for a retry. Carry-over saves the destination first and marks the source only after confirmation.

### Recording files and editing

- **Storage.** `<recordings dir>/<id>.<ext>` (flag `-recordings`, default `recordings/` next to the database; `<id>.part` while uploading), metadata in the `recordings` table (migration 0008): name, day, part, event, setlist, uploader, type, size, state (uploading/draft/published), duration (reported by the browser, accepted within 0..12 h), chapters, skips, peaks. Max size `-max-recording-mb` (default 2048). Before accepting an upload the server checks that the size plus 256 MB is free on the disk.
- **Upload** (chunked, resumable; Cloudflare caps requests at ~100 MB): `POST /api/recordings {name, day, part?, event?, setlist?, size, type}` → `PUT /api/recordings/{id}/chunk?offset=N` (raw bytes, at most 32 MB; the app sends 16 MB) → `POST …/complete`. Chunks are sequential and idempotent by offset: a repeated chunk must match acknowledged bytes, a chunk past what the server has gets 409 with `received`, the offset to continue from. The first chunk is sniffed (ID3/MPEG frame, ADTS, `RIFF…WAVE`, `ftyp`, `fLaC`, `OggS`, EBML/WebM); anything else (an HTML or script file renamed `.mp3`) is refused with 415 and the upload is dropped. The declared type and file name are never trusted. The app remembers id, name, size and modification time in localStorage; after a reload, picking the same file again continues from the server's offset. The server syncs accepted bytes before advancing the offset. Completion rejects a short file and installs the final name with a hard link before unlinking the partial. A retry recognizes both paths to the same file. Startup and hourly sweeps recheck the age and state of up to 64 uploads untouched for a week before removing them.
- **Playback.** `GET /api/recordings/{id}/audio` via `http.ServeContent` (Range, If-Range), `Cache-Control: private, no-store`, `Content-Type` from the sniffed container. The service worker ignores Range requests and never caches recording audio.
- **Public copy** (W83). Every route that plays or downloads a recording, a take or a musician's own recording outside the band (public release audio and download, a take on the public band page, the release feeds, *geheim* share links, the gig brief's reference, the Lesbrief, the Muzikantkaart release download, and the signed-in directory, space, scene, jam and release players) serves `<id>.pub.<ext>`: the original without its container tags, because a phone or recorder app may write where and on what it was made into them. It is made once, on the app host, at the first such request, in pure Go and without re-encoding (`server/pubcopy.go`): ID3v2, APEv2 and ID3v1 around MPEG, ADTS and FLAC audio; FLAC metadata blocks other than STREAMINFO and SEEKTABLE (turned into padding); WAV chunks other than `fmt ` and `data`; MP4 `udta`, `meta`, `uuid`, `XMP_` and location boxes (as for videos, `blankMovMeta`); the Ogg Opus and Vorbis comment header (emptied in place, page checksums rewritten); Matroska/WebM tags, attachments, chapters, the segment title, date and muxing and writing apps, and track names (voided in place). A file the walk cannot read is remuxed by ffmpeg with `-map_metadata -1` when the server has it; otherwise that route answers 415 and never sends the original. The copy is a derived file: removed with the recording and when its audio is replaced (under the recording lock, so it is never made from a replaced file), counted by `check-recordings` and the derived-bytes view, and in the backup scope like other derived files; it never goes to a machine. The band's own `GET /api/recordings/{id}/audio` keeps serving the original. The feed's enclosure length is the copy's size once it exists.
- **Edits** are a full document with the rev last seen (`PUT /api/recordings/{id}`, 409 + current on a stale rev). Chapters and skips must each be sorted, non-overlapping and within the duration (+1 s); chapter songs must be band songs; chapters may carry `omit` (not published as a take) and `keep` (a keeper take); a chapter's `gain` is −24..+12 dB (0.1 dB steps; playback and server renders apply it); peaks are at most 8192 int8 min/max pairs and are kept when an edit leaves them out. Once the server measured the duration (`probed`), it stands: an edit's duration is ignored, spans that reached the edit's end are moved onto the measured one (within the tolerance above) and spans past it are clipped rather than refused. Live channel topic `recordings` (chunk uploads are not announced).
- **Levels** (migration 0019): a recording has `gain` (the whole recording, −24..+24 dB, 0.1 dB steps), `norm` (normalise for listeners, default on) and `peak_ref` (the dBFS of the stored overview's full scale, measured by the analysis; −120..0), all part of the rev-checked edit document; an edit that leaves them out keeps them. What is heard is normalising (when on) + `gain` + the chapter's `gain`: with ffmpeg the normalised copy is the proxy, without it the browser gains the original so its loudest point reaches −3 dBFS (at most +30 dB, from the peaks and `peak_ref`; older recordings without `peak_ref` fall back to the RMS of the overview). Playback runs through Web Audio: gain → a limiter (`DynamicsCompressor`, −1 dB, 20:1) → the listening volume's master gain (`listen.ts`, the shared context; 1 at 100 %) → out, with an analyser for the editor's meter (before the listening volume: it shows the recording's level, not how loud you listen). Server renders multiply the recording gain into the per-sample gain, use `loudnorm` only when `norm` is on, and add `alimiter` when anything is boosted. Level math: `web/src/music/levels.ts` (pure, tested).
- **Editor** (`web/src/app/recstudio.ts`, routes `/opnames/sessie/{night}/bewerken` and `/opnames/{id}/bewerken`): mounted in the night page's recording slot (edit mode in place; a full window on a phone; UX §4d), working on the same edit document. The pure segment model is `web/src/music/timeline.ts`: chapters + skips become one partition into song and pause segments (cut at chapter edges, skip changes and session-only split points), the verbs (split, merge, skip, link, to song, remove, move boundary) are functions doc → doc, and a re-analysis becomes a list of suggestions (`suggestions`/`accept`/`adopt`) instead of replacing the edit. The view math (zoom at a point, pan, fit, wheel/pinch, overview window, ruler ticks) is `web/src/music/viewport.ts`. The player's edit mode plays skipped parts (`setEditMode('all' | 'band')`). Editions hook: the editor collects chapter ids and dispatches `akkoord:edition` `{recording, chapters}` on `window` (cancelable; the editions code calls `preventDefault()`), after saving.
- **Undo** is the editor's, not the server's: the browser keeps snapshots of the edit document (chapters with markers and gains, skips, recording gain and normalising) before each change (typing a title is one step; at most 100), and undo/redo save the restored document like any edit (rev-checked; a 409 or someone else's save starts a fresh history).
- **Analysis** (`web/src/music/segment.ts`, pure and tested; `web/src/app/recdecode.ts` decodes, `web/src/music/containers.ts` cuts): mono at 8192 Hz. WAV is read and converted in 4 MB blocks (no decoder). Every other container is cut into ~8 MB self-contained pieces that Web Audio decodes one at a time (an `OfflineAudioContext` resamples), each with its exact start and end on the file's clock and some warm-up audio before it and after it (dropped after decoding; pieces are aligned by their end, where decoders add no delay): MP3/ADTS at frame boundaries (12 frames of warm-up, for the bit reservoir and Chrome's silent start; an Xing/Info frame is left out so its gapless trim is not applied to every piece); M4A/MP4 AAC (also fragmented, as Safari's recorder writes) as ADTS frames built from the sample table; FLAC at frame boundaries (sync code + header CRC-8) behind the STREAMINFO header; Ogg (Opus, Vorbis) at pages, with the codec headers in front and granule positions as the clock; WebM/Matroska at clusters behind EBML + Info + Tracks, block times minus the Opus pre-skip, unknown-size clusters (MediaRecorder) walked element by element. Tested per container in Node (`containers.test.ts`) and decoded and exported in Chrome by `test/e2e/recformats.mjs`, which checks for gaps and jumps where pieces meet. A file that cannot be cut is decoded whole up to 400 MB; bigger, it is **listened to**: played muted-ish through a `MediaElementAudioSourceNode` at 4× (pitch not kept) into the analyser, so a 3 h file takes ~45 min but works in any browser that plays it. So a 2–3 h recording never has to exist as PCM at once. Per 0.5 s window: loudness, low-energy frame ratio over ~1 s (speech stops between syllables and phrases, a band keeps the room full), spectral flatness, and onset regularity over ~6 s (autocorrelation peak at 60–210 BPM). Silence is 35 dB under the loud part of the recording; music is a small score over the rest, smoothed over ~3.5 s. Music runs closer than 8 s merge, runs of 45 s or more become chapters ("Nummer N"), everything else becomes skips. Silence before the first song and after the last is always skipped, however short; gaps between songs need 2 s. **The ends** (`timeline.ts` `reanchor`, `closeEdges`): the length the server measures can differ a little from the analysed one (decoder priming and padding, estimates); a chapter or skip that reached the analysed end is stretched to the measured end when they differ by at most max(2 s, 0.3%) (server: `recReq.anchor`, on measuring and on saves after it; browser: a proposal that arrives after the measurement), so trailing silence stays one skip to the true end. A recording opened by someone who may edit it, with a played pause at either end (next to a skip and within that tolerance, or next to a song, at most 2.5 s and quiet in the overview), gets it skipped and saved once as an edit; only skips change, never chapters. These four numbers are the **Gevoeligheid** options (`Sensitivity`: music bias −2..2, silence 20–50 dB, shortest song 15–180 s, pause inside a song 2–30 s; stored per device); *Opnieuw voorstellen* applies them to the analysis kept from this session without decoding again. Times are rescaled to the duration the browser's media element reports. Peaks (4000 min/max pairs) are computed in the same pass and stored, so listeners never decode the file. The analysis runs alongside the upload, and can be run again later from the server copy (Range reads).
- **Chapters and songs.** "Liedjes uit de setlijst" gives the chapters the setlist's songs in order, breaks skipped; any chapter can be set to any band song. A song's Meer panel lists its chapters across recordings with a small player that plays just that chapter (skips honoured).
- **Chapter ids and markers.** Every chapter has a stable id (8 characters `[a-z0-9]`, given by the server when missing or not unique) so favourites and links survive edits. A chapter holds up to 50 **markers** `{t, label}` (inside the chapter, label ≤ 60 characters), sorted, saved with the chapter document (rev-checked like the rest). Splitting a chapter splits its markers; the second half gets a new id and no song.
- **Recorder markers and start (U97a).** A field recorder writes its MARK presses into the WAV as RIFF `cue ` points (sample offsets, with optional `LIST/adtl` `labl` or `note` text) and a Broadcast WAV recorder writes its start in `bext` (OriginationDate, OriginationTime, TimeReference = samples since midnight). On `POST …/complete` of a source upload (not a take or condensed child) the server reads them with `internal/wavmeta`: a pure Go reader over `io.ReaderAt` that walks the chunk headers of RIFF or RF64 (sizes from `ds64`), reads only `fmt `, `cue `, `LIST/adtl` (each at most 1 MB) and the first 346 bytes of `bext`, and seeks past the audio, so a multi-hour file costs a few small reads; it accepts odd chunks with or without their pad byte, clips a `data` size that overruns the file (a recorder that lost power), and leaves out whatever is malformed instead of failing the upload. Cue offsets become seconds through the `fmt` sample rate; cues past the audio are dropped (at most 200, labels cleaned to 60 characters). The start counts only when plausible: not before 2015 (a reset clock reports its factory date) and within two days of the chosen day's night or of the upload, so a DAW export or a reset clock keeps the file time. The answer carries `file_meta {marks: [{t, label?}], start?}` (local wall-clock time without a zone) for the uploader only, also on a retried `complete`; nothing of it is stored by the server and no other part of the header is read. The uploader's browser feeds the marks into the same path as the browser recorder's *Markering* presses (they become chapter markers, named by the recorder's label or *Markering n*, a gap getting a chapter of its own, as proposals when the recording already has chapters) and sets the clock from the start in its own time zone (`PUT /api/media/clock {start, src: start}`). Visibility is unchanged: the markers are chapter markers of a recording that stays private to its uploader until shared.
- **Timed comments.** The recording's discussion is a conversation (§10) anchored to the recording; a message may carry `at` (and `end`) in seconds within the duration. Messages with a time are the lane under the waveform, the rest is the general discussion. Migration 0018 moved `recording_comments` (0014) into it. The old `GET/POST /api/recordings/{id}/comments` and `PUT/DELETE …/comments/{cid}` stay as thin wrappers over it (timed messages only). Who sees it follows the recording (`RecordingVisible`).
- **Favourite takes** (`recording_takes`, migration 0014): per member and song one chapter of one recording: `GET /api/recordings/takes?song=` (everyone's), `PUT /api/recordings/takes {song, recording, chapter}` (the chapter id must exist and be linked to that song), `DELETE /api/recordings/takes?song=`. Removed with the recording. The song's Meer panel puts the take with the most votes first, with the voters' avatars.
- **Condensed version** ("ingekorte versie"): the whole recording without the skips, rendered in the browser and uploaded as a hidden **child recording** (`recordings.parent_id`, `cuts_json` = the cut spans on the original clock; migration 0014) through the same chunked upload (`POST /api/recordings {parent, cuts, duration, size}`). Children never appear in lists, cannot be edited, die with their parent; completing one removes older ones. `GET /api/recordings/{id}` includes `short`. Listeners stream the short file (mapping times through the cuts; comments, chapters and markers stay on the original clock) unless *Alles afspelen* is on; the app marks it stale when the skips changed since.
- **Export** (`web/src/music/export.ts`, pure and tested; `web/src/app/recexport.ts`): the whole recording or one chapter, skips cut out, a 20 ms fade out and in at every cut, decoded piece by piece and written as it goes. WAV 16-bit, mono or stereo, 22.05 or 44.1 kHz (~150 MB/h at 22.05 kHz mono; fast). Opus in WebM where MediaRecorder can record `audio/webm;codecs=opus` (check availability with `MediaRecorder.isTypeSupported`): the audio is played into a `MediaStreamDestination` and recorded, which runs in real time (a 1 h result takes 1 h) but is ~10× smaller; there is no other Opus encoder in the browser without a muxer of our own.
- **Recording in the browser** (`miccheck.ts` and `recrecord.ts`). A user gesture requests a microphone with stereo preferred and echo cancellation, noise suppression and auto gain off. The ten-second test lives in memory and is discarded on exit. Only Start transfers the selected stream to the recorder. MediaRecorder uses a supported type, preferring WebM/Opus then MP4/AAC. Check the actual playback browser before relying on WebM. A wake lock is best effort.
  - **Registration** (migration 0080). An account, workspace and member own a local draft with a negative key, a random registration token and the creation request before the first sample. Positive v2 keys from older builds remain valid. The browser can start without the server and retries sealed offline starts on reconnect or reopening the same band. A server receipt binds the member and hashed token to a request fingerprint and recording in one transaction. Retry returns that recording even after a lost reply. A changed request or deleted binding conflicts. Capture requests use an extra matching header on subsequent reads and writes. The server stores the reported input channel count, never input names or device IDs.
  - **Local recovery.** Every five seconds the browser queues a piece in IndexedDB (`akkoord-rec` v2). One transaction adds the bytes at the next offset and updates the saved length. Stop waits for the final data event and committed writes before sealing the length. A clean microphone end seals the recorded interval and allows a new private continuation with the previous round's grouping. The link is visible only to its uploader. A gap, encoder error or unflushed crash stays incomplete. Legacy v1 chunks lack ownership and final-length evidence and are left untouched.
  - **Delivery.** A single upload loop sends consecutive data every 30 seconds. On stop it drains before final upload. On resume the browser verifies an unfamiliar server prefix using the same hashes as file uploads. Only exact coverage of a nonempty sealed draft permits completion. The full local copy uses space until private draft confirmation or deliberate discard. Where available, a Web Lock prevents a second tab from discarding a live capture or racing completion.
  - **Limits.** A failed write stops capture. Pending bytes are then volatile until downloaded. Contiguous ranges can be rescued separately. A gap or missing stop never produces an apparently complete take. A local copy survives sign-out, but only the same account and band membership can recover through the app. Storage is browser-profile local and unencrypted. Clearing site data, eviction or a lost device can destroy the copy.
  - **Tonight's night:** started from tonight's form (its day is the session day, until 04:00 the evening before, or the calendar day) with no event picked by hand, the create carries `started` (the browser's wall clock, `YYYY-MM-DDTHH:MM`) and the server puts it on the session day's optie or bevestigd event whose start (else its part: middag 14:00, avond 20:00; a start before 04:00 counts as after midnight) is nearest (`store.PickEvent`), else on the plain session day; so its *Foto/video* shots land in that event's album. An uploaded file keeps its own date. MediaRecorder WebM has no duration in its header (`Infinity` in Chrome); the duration comes from the recorder and seeking works over Range.
- **Listening volume** (`web/src/app/listen.ts`, math in `web/src/music/volume.ts`, pure, tested; 16 Dec 2026). One volume per device (`localStorage` `akkoord.listen` `{v, m}`: 0..2 and muted), shared by every player of band audio; the metronome's click keeps its own. All of it plays in one shared `AudioContext`: element → its one `MediaElementSource` (made once per element, kept in a `WeakMap` and reused) → the player's own chain (the recording's levels below; a stem's gain) → the **master gain** → destination. Above 100 % a limiter (`DynamicsCompressor` at −1 dB, 20:1, knee 0, 2 ms attack) sits between the master gain and the destination; the compressor's automatic makeup gain ((1/full-range gain)^0.6, about +0.57 dB) is divided out of the boost so 150 % is exactly 150 % below the threshold. At or below 100 % the limiter is out of the path, and at 100 % the master gain is exactly 1, so the recording's levels and normalising sound as before. An element is routed only when the element cannot do it itself: a boost above 100 %, turning down on iOS (which ignores an element's `volume`; detected by `elVolumeWorks()`, which reads a set volume back), stems (their mixer) or the recording's levels. Elsewhere 0–100 % is the element's own `volume`, which keeps playing in the background and on a locked screen like any media player; only a boost, or turning down on iOS, goes through Web Audio, which Safari suspends on a locked screen (so normal levels must not depend on Web Audio; band leader, 16 Dec 2026). e2e sets `globalThis.akForceIOSVol` to test the iOS path in Chromium. Our audio is same-origin (or a local blob), so a `MediaElementSource` is never silent; anything else is left alone. Mute is the master gain (routed) or the element's `muted` (not routed). Every `<audio>` that plays is picked up on its first `play` event (a capture listener on the document), so native players (jam tracks, pinned takes) follow too; a pointer or key press resumes the context (iOS starts it suspended). YouTube takes the volume through `setVolume`/`mute`, capped at 100 %; Spotify's iFrame API has no volume (the control is disabled there).
- **Player** (`web/src/app/recplayer.ts`): one audio element outside the views, so playback continues while you browse; a **mini player** (title, chapter, time, ±15 s, play/pause, close; the title opens the recording) appears when you leave the recording. Skips, loops and "stop at the end of this chapter" are applied there, and the Media Session API gives lock-screen title, chapter, artwork-less controls and position. **Loop A–B** (a chapter, or a dragged range that snaps to chapter edges and markers within ~1 s) with speed 0.5–1.0× (`preservesPitch`), for practice from a chapter or the song's Meer panel.
- **The playing context and its line** (`web/src/music/playline.ts`, pure, `playline.test.ts`; 16 Dec 2026). The player keeps every position on the recording's own timeline, but what you scrub, step and see is the *line* of what is playing: a **take** (its own timeline), **one chapter** (played with "until", from a song's Opnames panel, a card or a queue item with a span: the line is only that chapter, ±s clamps at its edges, playback stops at its end and play starts it again), the **whole session** as the band hears it (skips merged and taken out of the line, so a drag or ±s never lands in one and crosses chapter edges smoothly), the **condensed version** (its cuts and any later skips taken out) or **everything** (*Alles afspelen*: the full recording). `makeLine` builds `{lo, hi, length, gaps, marks}`; `toV`/`toR` map recording ⇄ line time (a point where a gap was taken out maps to the gap's end), `nudge` is ±s on the line, `clampLoop` keeps a loop inside the context, `markAt`/`stepMarkV` give the chapter at a point and the next/previous start. A plain seek outside the chapter (the Opnames page, a marker) makes the context the whole recording again; so does opening that recording's page. The Media Session gets the line (`setPositionState` duration and position), `seekto` maps back through it, and the lock screen's seek step is ours: 15 s for a session or chapter, 5 s for a take. **Nu speelt** (`web/src/app/nowplaying.ts`) is the expanded mini player on top of this; its waveform is drawn by the same column renderer as the Opnames waveform (`recpeaks.ts` `drawPeaks`: server levels when zoomed in, else the stored overview).
- **Full-screen listening** (`web/src/app/playerfull.ts`, `recvisual.ts`). A modal contains the same Nu speelt controls. All seeks, loops and timed comments are mapped to the current line. Only the playing recording's authorised discussion is read. It never replaces an open recording editor's conversation state. The current ballot comes from the same access-checked snapshot as the rehearsal review. A whole session resolves by the actual chapter span and chapter ID. A gap has no ballot. Timed comments follow the current conversation and discard responses from previous items. The waveform redraws on receipt of the peak index and its blocks. Without server levels the active queue item can load its own overview. The pictures use Canvas 2D and a local `captureStream()` copy connected only to an `AnalyserNode`. There is no second playback destination, microphone input, persistence or network transport for the audio copy. Pausing, changing source, hiding the page, switching visuals off or closing the dialog stops the tracks, closes the temporary audio context and cancels animation. The listening bus keeps its own routing for boosts and recording levels. Browsers without reversible capture use the existing waveform. Physical iPhone lock-screen playback requires separate verification.
- **Durable local jobs** (T0, migration `0060_jobs.sql`). The `jobs` table uses a recording or media foreign key and an operation (per chapter for chapter exports). Deleting the subject removes its jobs. Replacing a take invalidates its old derivations in the replacement transaction. The job carries identifiers and a revision only. Text, chapter titles, filenames, levels and spans stay on the original. The local handler reads them at execution time.
  - `store.Runner` exposes Claim, Heartbeat, Complete and Fail. `LocalRunner` takes the SQLite writer lock, recovers expired leases, then chooses the least recently served band and prefers audio before video within that band. One local encoder runs at a time. It claims only operations supported on this server. Startup scans reconcile missing requests and leave existing live leases alone. Browser decoding and export remain available without ffmpeg.
  - Every claim increases the attempt. Leases last 60 seconds with a heartbeat every 15 seconds. The owner, attempt and expiry guard progress through the queue and final writes. Outputs stage under attempt-specific names. The installation transaction checks ownership and, for selection-dependent operations, the source revision. Each published take commits independently so a retry can skip completed work. Derived files can be regenerated. A crash between file installation and queuing the next step can cause a repeat pass at startup.
  - Retryable failures and expired leases wait one second, then two, up to three attempts. Timeouts, stale selections and missing inputs fail immediately. Repeated scans do not reset exhausted jobs. An explicit retry resets the failure budget and preserves the attempt counter. Finished jobs remain visible to the recording's audience for ten minutes. The admin view exposes only operational metadata via `GET /api/admin/jobs` and logs `POST /api/admin/jobs/{id}/retry`. Both require a fresh admin session. Rows carry `runner`, `ran_ms` and a fixed failure `reason` (`decode`, `encode`, `input`, `gpu`, `disk`, `timeout`, `cancelled`, `other`), never ffmpeg's text. No outbound request.
  - **Processing on a machine** (migration `0090_job_placement.sql`; since M08 a linked machine, *Machines* above, replaces the separate `akkoord-stems` worker). A machine with processing duties may make the waveform, the listening copy, the condensed version, a chapter's download and the published takes over the jobs lane of the machine link, as it does Partijen. It offers a kind when the machine allows it (`akkoord machine -kinds` can restrict the default list) and its tools pass a self-check (a one-second libopus encode for audio), and it reports `caps {jobs: "akkoord-jobs-v1", kinds, slots}` in `/status`. The app offers derivations only to a worker on the same `version.JobsProtocol`; a worker without caps gets Partijen only. Both sides link `internal/mediaproc` for the same output formats. `job_placement(kind, mode, fallback_s, rev)` decides per kind: `app` (this server), `auto` (the worker when a fresh one offers the kind, this server once the job waited `fallback_s`, or at once when no worker offers it) and `worker` (only the worker). Defaults: peaks and proxy `auto` 60 s, short, chapter and publish `auto` 120 s, the rest `app`. A media item whose location could not be removed is never offered to the worker (claim SQL). Location removal is the app-only step `mclean`; `mprep`, `mstream`, `align` and `align-vocal` are offered to machines too (*One machines page*, M16). Beheer → Machines (`/beheer?tab=machines`) edits placement (`GET /api/admin/job-placement`, `PUT /api/admin/job-placement/{kind} {mode, fallback_s, rev, confirm}`, audit `job_placement`; `worker` for a kind no worker offers needs `confirm`). Protocol, all additive: `/ready` reports `jobs` and `ranges`; `POST /claim {kinds}` with `X-Jobs` returns `{lease, kind, size, duration, recipe, deadline_s}` (numbers only, never names, titles, bands or visibility): `recipe.channels` for peaks and proxy, `recipe.render` for a short or a chapter and `recipe.takes: [{chapter, render}]` for publish, where `render` is `mediaproc.RenderRecipe {keeps, gains, duration, rec_gain, norm, limiter, bitrate}` (spans as times, gains in dB, planned by the same `renderPlan`/`takesPlan` the local lane runs; chapter ids are opaque timeline ids); several leases at once, bounded by the advertised `audio` slots; `GET /source` honours `Range: bytes=N-` and the worker resumes a broken download with it; `PUT /output/{name}` takes only the kind's allowlisted names (`peaks.256|1024|4096`, `proxy.webm`, `render.webm`, `take-<chapter>.webm` for a chapter of the claimed recipe) into attempt-scoped temp names, size-capped and refused with 507 on a full disk; `POST /complete {outputs: [{name, size, sha256}], meta: {samples | duration}}` is checked (SHA-256, WebM magic, peaks sizes against `samples`, proxy duration within 0.5 s of a measured one) and installed through the same store functions and lease fencing as the local lane (a short through `CompleteShort` replacing older shorts, a chapter renamed to its revision's download under `CommitJobOutput`); a publish job installs each take with `POST /complete?part=<chapter>` as it is made (the job's `result` counts them, a retry's recipe lists only the takes still missing) and ends with `POST /complete` without outputs, refused while a planned take is missing; renders must be WebM and, when this server has ffprobe, as long as their recipe; `POST /fail {reason}`. A deleted or replaced subject answers 410 and its staged files are removed at once. Private rounds are processed on the worker as Partijen are; the worker never sees names or visibility and the app keeps deciding who sees progress. The app derives when its own ffmpeg or a fresh worker can; `caps.ffmpeg` stays true only when every audio kind (peaks, proxy, short, chapter, publish) can run somewhere. Runs record `started_at`, `ran_ms`, `units` and `reason` for later estimates.
  - **Video on a machine.** `mstream` has its own video slot. Older workers still share one lease limit across audio and video. Only the app strips location data, decides which copies to keep and verifies the returned files. A worker tests each encoder on a synthetic H.264/AAC clip and checks the scaled result with ffprobe. It reports the working encoders under Beheer → Machines (`/beheer?tab=machines`) → Details. Device identifiers stay on the worker. On a suitable NVIDIA GPU the worker decodes with CUDA, scales with `scale_cuda` and encodes with `h264_nvenc` (P5, VBR, CQ 21 or 26 for the smaller copy). PQ and HLG go through the same Hable conversion to SDR on the CPU after 10-bit scaling. Both outputs use the existing short-edge limits, audio rates, metadata removal and progressive MP4 layout. The app still uses libx264. TOPOLOGY `4 describes load checks and fallback.
  - **Verwerking for members** (`internal/server/procview.go`). The recording page lists each automatic step (Gegevens lezen, Golfvorm, Luisterkopie, Timingvoorstel, Timingvoorstel met zang, Partijen, Ingekorte versie, Takes maken) with its state. The waveform and listening copy remain visible after the ten-minute window for transient jobs. Timing steps are restored only on an authorised recording detail for a lid or invaller, without chapter keys, job inputs or diagnostics. They group matching results across chapters. Partijen uses its own status, audience and retry route, including when other processing is unavailable. Timing retries remain administrative. For other media, photos and videos show theirs in the tray and lightbox. A failure shows a fixed reason in plain Dutch, never ffmpeg's text. Members never see where a step runs, how many jobs wait or whose they are. An estimate (`eta_s`) is the sum of measured durations ahead in the shared lane (80th percentile per kind over the last 50 runs, per second of media), rounded up to a bucket, and only when every job ahead has at least five measured runs; otherwise no number. A step placed only on the worker while none offers it reads "Wacht tot de verwerking weer beschikbaar is". The uploader and helpers may retry a failed step of the current revision once per ten minutes (media: the uploader); live `job` events follow the recording's audience, and a media failure reaches only its uploader.
  - **Bestanden** (`internal/server/recfiles.go`, `web/src/app/filespanel.ts`). Per recording (uploader and helpers) and per photo or video (uploader) a disclosure lists what exists, not what ran: the original, listening copy, waveform levels, condensed version, chapter downloads, Partijen and published takes (media: original, display copy, thumbnail, poster, video copy), each with its size from disk and its place in plain words, "deze server" or "de opslag" (a verified storage copy says so); never a machine name. *Opnieuw maken* re-queues the waveform, listening copy, condensed version or video copy with `by` set and deletes nothing first: the old file is served until the job installs the new one (once per kind per ten minutes). *Nu opruimen* removes chapter downloads, which the daily sweep would remove anyway. No route deletes or rewrites an original; deleting a source stays *Bron verwijderen*. The admin sees only totals per band and kind (Beheer → Machines (`/beheer?tab=machines`), `GET /api/admin/storage/derived`) and can queue what existing recordings and media miss.
  - **Operator view** (Beheer → Bewaken → Verwerking (`/beheer?tab=bewaken&view=taken`), `web/src/app/adminruns.ts`; M10 replaces it with the overview and the per-machine checklists, UX §4ac). Per kind: placement, counts, the median run (per hour of media when runs measured one) and the machine running it now; below it the job list (also under Beheer → Bewaken → Verwerking (`/beheer?tab=bewaken&view=taken`); M13: views *Bezig*, *Wachtend*, *Mislukt*, *Klaar vandaag* with counts, filters by machine and kind), *Opnieuw* and *Annuleren*. Cancel (`POST /api/admin/jobs/{id}/cancel`, audit `job_cancel`) fails a waiting or running job with reason `cancelled`, stops a local attempt at once and answers 410 to the worker's next request for that lease; storage transfers are not cancelled here. Machine names come from one lookup (`machineName(runner)`), so a machine registry replaces the table, not the views.
- **Server-side ffmpeg (optional).** At startup the server looks up `ffmpeg` and `ffprobe` on PATH, or takes `-ffmpeg path` / `-ffprobe path` (`none` disables). Without ffmpeg everything above works as described: the browser analyses, draws, condenses and exports. With it, the local runner (`internal/server/jobrunner.go`) runs one job at a time, each a fixed argument list through `exec.CommandContext` (no shell, a minimal environment, the input is only ever the stored file that the upload sniffed), at nice 10, in its own process group (killed whole on cancel), with a timeout of 10 min + 2× the recording's duration. Progress goes out on the live channel (type `job`, topic `recordings`, to those who may see the recording, at most once a second); a `changed` event follows a finished job. `GET /api/recordings/{id}` includes its recent `jobs`; `GET /api/recordings/caps → {ffmpeg, ffprobe}`. After an upload completes (not for condensed versions), and at startup for recordings that still miss them:
  - **probe**: ffprobe's format, codec, sample rate, channels and bitrate (`meta_json`) and its duration;
  - **peaks**: one decoding pass to mono 16 kHz s16; its sample count is the **exact duration** (it overrides the browser's and ffprobe's, `probed = 1`; chapters and skips past it are clipped without a rev bump) and it writes int8 min/max pairs at **256, 1024 and 4096 samples per pair** (62.5, 15.6 and 3.9 pairs/s) as `<id>.peaks.<spp>`. `GET …/peaks → {rate, levels: [{spp, count}]}` (`{rate: 0, levels: []}` while a recording has none, e.g. without ffmpeg), `GET …/peaks?spp=N&start=I&count=K` (K ≤ 65536) returns raw pairs; the waveform picks the coarsest level with a pair per pixel once the stored 4000-pair overview is too coarse, fetching blocks of 4096 pairs as the view needs them;
  - **proxy**: a listening copy, Opus in WebM at 96 kb/s, 48 kHz, loudness-normalised with EBU R128 `loudnorm` (I = −16 LUFS, TP = −1.5 dB, LRA 11), `<id>.proxy.webm`, served by `GET …/audio?v=proxy`. Players stream it whenever the recording is normalised (the editor's *Niveau*); there is no per-listener toggle (S54). The proxy keeps the original timeline (checked by `TestRealFFmpegTimeline` with `AKKOORD_FFMPEG_TEST=1`).
  - **renders** (`POST …/render {kind: "short" | "chapter", chapter?}` → 202 + job): ffmpeg decodes (loudnorm when the recording's `norm` is on, 48 kHz stereo float) into the server, which cuts the skips with 20 ms linear fades and applies the recording and chapter gains (smoothed over 10 ms) sample-exactly, and pipes the result into a second ffmpeg that encodes Opus in WebM (with `alimiter` when anything is boosted). *short* becomes the recording's condensed version (a child row with `cuts`, uploaded by whoever asked; older ones are dropped), *chapter* a download at `GET …/render/{chapter}` (`<id>.rev-<revision>.chapter-<chapter>.webm`). A chapter render seeks to just before the chapter. After an edit, only a render of the current revision can be downloaded. Replacing take audio retires its previous condensed recording inside the replacement transaction. The browser's WAV / real-time Opus export stays as the fallback and the alternative.
  - **Disk.** Per hour of recording: proxy ~43 MB, peaks ~0.6 MB (all three levels), a condensed version up to ~43 MB, a chapter render ~43 MB per hour of chapter. A job refuses to start without about 24 kB per second of recording plus 256 MB free. **Cleanup**: deleting a recording (or its abandoned upload) stops its jobs and removes its registered audio and recognized proxy, peaks and renders and its condensed versions; rendered chapters are removed after a day (checked at startup and after every job).
  - **Deploy.** `deploy/deploy.sh` reports whether ffmpeg is on the host and prints how to add it (`apt install ffmpeg`, then restart); it never installs it. The systemd hardening (`MemoryDenyWriteExecute`, `ProtectSystem=strict`, …) applies to ffmpeg too, which needs none of what it forbids for audio.
- **Ops and backups.** A backup folder on this server keeps sealed database snapshots, recordings and media (§9, *Backups to a folder*); a machine with `class:backups` keeps the same (§9, *Backups on a machine*, *One backup scope*). Litestream covers SQLite only. Back up the recordings directory and any remote objects separately. See [Backups](../SELFHOST.md#backups) for the read-only local restore check. Preserve unmatched files until their ownership is established.

### Playback ownership

Meespelen resolves a chapter against the active member's [track list](TRACKS.md) each time. The band reference, newest shared take and newest shared take rated *Goed* by this member are dynamic choices. A specific choice holds a recording and chapter ID. The player clips skips to the chapter, uses the remaining duration for the transport and keeps that clock across Partijen changes. Withdrawal invalidates the source. Store choices per member, device and song. Ignore older unscoped device picks.

Opnames and Meespelen read the same `akkoord.mix.<member>.<song>` and `akkoord.speed.<member>.<song>`. Use `r<id>` for a recording without a song. Generated levels follow instrument names, uploaded stems follow recording IDs. Check availability separately per recording. Store no permissions, titles or audio URLs. Migrate the old song and recording presets on first use. Neither key had timestamps, so prefer the explicit song choice on conflict. Discard the old global speed. Podium and setlist runs start at normal speed and leave the practice rate intact. Apply a supported YouTube rate only when the iframe confirms it.

[Timing](TRACKS.md#timing-contract-and-revision-history) uses playable seconds. The active occurrence determines the loop and the written section determines the page. A proposed alignment is separate from confirmed timings. Local jobs use a mix or a vocal envelope and section and syllable counts. They never receive lyric text. The member cache keeps confirmed public-to-band timing only, read-only, scoped to the same member as the sheet. Proposals, private sources, history and audio are excluded.

[Practice pitch](TRACKS.md#pitch-tuning-and-speed) combines versioned fine tuning with personal key changes on the listening bus. Uploaded media stays untouched. YouTube supplies its own speed options through the signed-in iframe. No provider audio is processed.

Within one app tab, `playback.ts` gives one source ownership of the transport. Starting another source retires the previous one, including pending starts. The mini player, Nu speelt, full screen and stage controls use the active clock. Meespelen owns section timing, count-in and source-specific capabilities. Native video keeps its picture controls. The studio keeps its waveform.

Import, farewell, jam and pinned-take previews use the original local object or authorised URL. Closing their originating view releases that preview. Previews never resolve a recording by ID, request edits, or enter the library. An anonymous band page remains independent HTML with native controls on its expressly published audio.

### Without a band

Ownership step 5 (route C, band leader's decisions of 18 Dec 2026; migration 0127). A recording
or a session photo or video belongs to the person who uploaded it (`owner_account`, migration
0108); its band is a context, `workspace_id`, which may now be NULL. A row without a band is its
owner's alone.

- **What it may be** (triggers, so no code path can make band material personal): an owner;
  private and never shared (`visibility = 'private'`, `shared_at` NULL: a recording the band
  heard is the band's, choice 2); finished (not `uploading`; media `ready`); kind `session` or
  `home` (an Origineel, Instrumentaal or Karaoke is someone else's song and stays with the band,
  like lyrics; a Partij too); and no band anchor: no song, version, night event, setlist, source
  take, publish batch, sample, *Ook voor aanhang*, condensed version or continuation, no helper,
  and no chapter that points at a song, a version or a setlist item. Chapter titles the owner
  typed stay. Nothing of a band can be made from it (a take, a condensed version or a
  continuation that names it is refused). A recording never held song text.
- **Who reaches it.** Only the owner's account, through `GET /api/me/recordings?library=1` (`{recordings,
  media, used, quota}`). The library lists both kinds of audio in date order. The card picker uses `GET /api/me/muzikantkaart?library=1`. Without the query flag, both endpoints retain separate id ranges for older tabs. Rows with `upload: true` use the `/api/me/opnames` routes (section 6.6), including `/audio?dl=1` for the original. Other rows use `PUT|DELETE /api/me/recordings/{id}`, `GET /api/me/recordings/{id}/audio[?v=proxy]`,
  `GET /api/me/media/{id}/file?v=t|d|o|p|s|z` and `DELETE /api/me/media/{id}` (`internal/server/ownrec.go`).
  These are the account's routes in every tier and in no band at all (`ownRecRoutesList` in the
  wacht, aanhang, oud-lid and bandless gates). Someone else's id and every band's id are 404.
  Every band route looks a row up by the open band (`workspace_id = ?`), which never matches
  NULL, so no band route reaches it, also not for the owner (`TestBandlessRecordingsAreTheOwnersAlone`
  walks every `/api/recordings/{id}…` and `/api/media/{id}…` route it finds in the sources). No
  live event, list, count, search, share link, space, export of a band or catch-up names it.
- **Server work.** Jobs are band work: a row without a band gets none (the derive, storage and
  media sweeps skip it), and keeps the listening copy, peaks and stored copy it had. The job,
  copy and cleanup tables keep `workspace_id` NOT NULL (no foreign key there); a row without a
  band writes 0, as card recordings do in `recording_copies`. Deleting one queues its file
  cleanup like any recording.
- **Lifecycle.** Closing a band never takes it (no band to cascade from). Deleting the account
  deletes it (`store.DeleteAccount`, the server removes the files). It is in Mijn gegevens
  downloaden with an empty band. Ik → Overzicht (`/ik`) counts it under *Opslag* (private) and shows the
  tile *Mijn opnames* (`own` in `GET /api/me/overzicht`) even before the first upload. The one sample chosen for a visible card is excluded from private bytes.
- **Departure and final closure** (U37). In the same transaction, `detachOwnTx`
  moves the departing account's finished private rounds and tray items to its
  personal library. Closing a band does this for every owner. Sharing a recording
  stores a band revision in `recording_revisions`. Withdrawing it later clears
  `shared_at` but keeps that evidence, so it remains band material. A private
  source can move even if a published cut stays. The move ends helper access,
  removes condensed versions, jobs and band anchors, and preserves original audio,
  listening files, chapter titles and timing. Deleting a Muzikantkaart preserves
  the account's own recordings in `card_recordings` (U71).

## 9b. Session photos and videos (built Dec 2026; docs/SESSION_PHOTOS.md)

- **Standalone video** (migration 0164). A video with an empty `day` belongs to no night and never appears in date groups or recording clock marks. `GET /api/videos` lists the band's loose videos and the caller's tray. With `?song=` it lists attachments across nights. `POST /api/media` with `standalone: true` uses the album ingest path, including sniffing, chunk resume, location removal and `class:video` placement. `PUT /api/media/{id}/song` binds a visible video to a live song of the same band. Only its uploader can change the link, move it (`/move`), or send a never-shared upload to their own library. The move keeps the verified original, rechecks quotas, fences storage transfers, clears the previous audience and never exposes a personal video to a band on arrival.
- **Account videos** (`/api/me/videos`). A video entry in `card_recordings` points to one bandless `media` original. Audio selection and processing use only audio rows. The account quota counts both kinds. `PUT /api/me/videos/{id}/show` explicitly selects the card, whose deletion removes the selection only. Signed-in playback at `/api/muzikanten/{id}/videos/{video}` rechecks audience, blocks in either direction and display on each read. No public playback or original URL is exposed by the card. Only the four processing and placement jobs for a linked account video may have a null workspace. They follow the server's video rule. Media retained after leaving a band stays outside this queue.
- **Unit: the night.** An album item belongs to `(day, part, event)` (`store.Night`; its key is the Opnames library's session key `store.NightKey`, e.g. `n2026-12-12_avond_5`, so a session and its album are one thing). A night may have photos and no recording. Per-night settings (`media_nights`): the aanhang switch and a picked cover (default: the first landscape photo). Deleting an event moves its items to the plain `(day, part)` night (trigger `media_event_gone`).
- **Visibility: one function.** `server.mayViewMedia(viewer, tier, item, aanhangNight)` decides every read: the uploader always (their tray, items still processing); nobody else before it is shared (`shared_at`), `ready` and without a warning; lids and invallers every shared item of their band; aanhang only items of nights a lid marked *Ook voor aanhang*; anything else (wacht, gone) nothing. Every endpoint, list, card thumbnail, waveform mark and live event goes through it (live: `mediaAudience`, default deny; the night switch tells the audience before and after). Not visible = 404. Never in share links, scat, `.ics` or spaces. **One exception, watching a band stream back** (P0-34): the whole archived video of a recorded band night's stream stays the streamer's unshared tray item, yet whoever could watch that stream within the band (lids and invallers for every audience; aanhang when the audience was *Band en aanhang* or wider) plays it from the night and the ended player as soon as it is ready, until the streamer withdraws it (*Intrekken*, on by default). It plays only through the stream's own route (`mayReplayArchive`, which repeats the stream's audience check, blocks and the band's video capability on every request), in the listening sizes, never as the item, its id, its clips or a download of the original, and never in lists; hub, public and signed-out viewers get only a public replay. Deleting or moving the video ends it. The one public path is §6.6 *Photos of the night* (`media_public`): its own routes and checks, never through `mayViewMedia`. Deleting: the uploader their own, any lid anything shared (`mayDeleteMedia`). Aanhang's routes are the read-only ones in `tiers.go` (`aanhangRoutes`); uploading, sharing, deleting and night settings are 403 for them.
- **API.** `GET /api/media?night=` (`{night, items, tray, can_manage, caps, quota (lids)}`), `GET /api/media/nights`, `POST /api/media {night, name, size, type, taken_at, taken_src, client_key, sha256?}` (resume by `client_key`; duplicate by hash → `{dup, item}`; 413 over `-media-max-file`; 507 `{error: quota|disk}`), `PUT /api/media/{id}/chunk?offset=` (the recordings protocol; the first chunk is sniffed: 415 `{code: type|heic|webm|photo_size}`), `POST /api/media/{id}/complete` (a duplicate found now drops the new row), `PUT /api/media/{id}/poster` (browser poster when the server has no ffmpeg), `POST /api/media/share {ids}` (the caller's own ready tray items), `PUT /api/media/night?night= {aanhang, cover}` (lids), `GET /api/media/{id}`, `DELETE /api/media/{id}`, `GET /api/media/{id}/file?v=t|d|p|s|z|o[&dl=1]` (Range, `private, no-store`, CSP sandbox), `GET /api/media/marks?recording=`, `PUT /api/media/clock?recording= {start, src} | {offset}`.
- **Location removed, pixels kept.** JPEG: a streaming segment rewrite drops every APPn and COM but ICC and Adobe, and anything after EOI (motion-photo trailers); the orientation comes back as a minimal Exif with only that tag. The entropy-coded data is byte for byte the original. PNG/WebP: metadata chunks dropped. MP4/MOV: pure Go first (`blankMovMeta`: `udta`, `meta`, `uuid`, XMP, `loci`, `©xyz` renamed to `free` and zeroed, same size), then with ffmpeg a stream-copy remux with `-map_metadata -1`. A container that cannot be parsed gets `warn = meta`: tray only, never shareable. The capture time is read in the browser before upload (EXIF `DateTimeOriginal` + offset, MP4 `mvhd`), else the file time.
- **Derived files.** Photos: 2048 px display and 480 px thumbnail JPEGs in pure Go (`golang.org/x/image/draw`), 64 MP limit read from the header first. HEIC: the browser converts when it can (Safari), else ffmpeg, else 415 with a clear message. Video with ffmpeg (job queue `mprep` then `mstream`): poster, thumbnail, ffprobe, and a 1080p H.264 CRF 21 `+faststart` playback copy (HDR tone-mapped to SDR), unless the original plays in browsers as is (`stream = orig`). Either way `mstream` adds a progressive 480p H.264/AAC copy (`v=z`, migration 0153). A machine receives the same recipe. Existing browser-ready originals and normal streams need only the small copy. The usual stream stays playable if the smaller one is unavailable. Without ffmpeg MP4/MOV play as uploaded with a browser-made poster; WebM is refused. Missing derived files are made again at startup. M10: location removal (`mclean`, app only, also for HEIC by in-place Exif blanking) runs before anything else; only a clean item may be processed on a machine (§9, *One machines page*).
- **Storage.** `-media DIR` (default `media/` next to the database) behind `mediaStorage` (the local folder; originals may also be placed, see *Placement*): `<id>.part` while uploading, `<id>.o.<ext>` original, `.d.jpg`, `.t.jpg`, `.p.jpg`, `.s.mp4`, `.z.mp4`. Limits: `-media-max-file` (MB, default 4096), `-media-band-quota` (GB, default 500; lids see a warning from 80%), free disk checked before accepting and before a render. Uploads abandoned for a week are removed. `-media-url https://…` serves files from a separate origin with HMAC-signed, 6 h links (`/m/{ws}/{id}/{v}?e=&t=`; key in `DIR/.urlkey`); off by default.
- **On the waveform.** `recording_clocks`: a recording's device start (browser recording: its start; uploaded WAV with a plausible BWF start: that start, below; other uploaded file: modification time minus duration; else the upload time, flagged as a guess) and a nudge the uploader sets in the editor. A take maps through its source's kept spans; a photo in a cut-out stretch has no mark. Marks show only what the viewer may see; the clock only to the source's uploader.
- **The camera, during a session.** A *Foto/video* button (UX §4j) on tonight's planner event, the browser recorder and the night's header that night (`isTonight`: the night's day is the session day, which runs until 04:00, or the calendar day). It is a file input with `accept="image/*,video/*"` and `capture="environment"`; what it returns goes through the same `POST /api/media` and chunks into that night, in the uploader's tray. No new route, no server change. *Foto maken* for pictures (§6.6 profile, band logo) is the same idea for one image: a capture input on touch devices, a `getUserMedia` window elsewhere whose frame goes through the existing shrink and `PUT …/avatar` / `PUT /api/band/logo`; the stream is stopped on every way the window closes and nothing else leaves the browser.
- **Placement** (M01, migration 0109). Photos and videos set to *Zoals opnames* follow the recording policy per server and band (`recording_storage`, `recording_policies`). Outside the separate Frameworks video policy (`9e), originals share the same configured remote target (the S3 bucket or the machine holding `class:recordings`) and the same rules as `runOriginalStorage` (`internal/server/mediaplace.go`): hash and upload the same open file, read the copy back before trusting it, retire the other side only after that, restore a lost or changed local original from the verified copy, and never delete the last verified copy. `media_copies` holds one opaque key per item (`media_id` NULL once the item is gone, until the sweep removes it from the target). Only a ready original whose location was removed (`warn = ''`) is placed; an original that may still carry it stays in the local media folder, and a WebM whose ffmpeg remux failed now gets `warn = meta`. Display copies, thumbnails, posters, video copies and uploads in progress stay local as a cache; a derivation of a remote-only original works on a verified scratch copy (`restore-*.tmp`). Reads (`…/file?v=o|s`, exports) take the local file first under a dual policy and fall back to Range reads on the target; an outage answers 503. Inventory counts media keys as known and re-sends a confirmed missing copy. Beheer → Machines (`/beheer?tab=machines`) shows the policy for photos and videos and how many stay here because of their location; Opslag van opnames counts copies governed by the recording policy.
- **Video originals and playback** (migration 0161). `class:video` starts with the mode of `class:recordings`. `video_policies` gives the server default and optional per-band rules. An original can follow recordings, stay here, or live on the configured S3 bucket or recording machine with an optional local copy. A video uses the same opaque store and transfer jobs. The recording machine cannot retire while its video rule, restoration or verified retirement needs the pool. `GET /api/admin/video-placement` shows aggregate bytes only. `PUT` with `preview:true` calculates the affected originals, bytes to copy, verification and retirement. The confirmation checks the revision, target, machine session, operator and receipts again. It requires a backup acknowledgement before a remote-only move. Personal card videos use the server rule. Detached private files and media with unremoved location data stay outside placement.
- Members play through Akkoord by default. Section 9e describes optional adaptive playback. A band can omit the smaller 480p file and choose to build playback copies and posters on first playback. A bounded sweep removes those derivatives after 30 days unplayed, keeping the original and gallery thumbnail. `video_used_at` records a last access time with no viewer id. Both local and machine processing honour the policy.
- **Ops / backups.** Let the backup job `touch` the file given to `-backup-stamp` after each successful run (database and these folders): Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows its age and warns after 36 hours (§6.5).
- **Ops / backups.** Back up the media folder like recordings, e.g. `rsync -a --delete --exclude '*.part' /var/lib/akkoord/media/ backup:akkoord-media/` (keep `.urlkey` if `-media-url` is used; `*.d.jpg`, `*.t.jpg`, `*.p.jpg`, `*.s.mp4` can be excluded: a server with ffmpeg makes them again, photos' copies are pure Go).

## 9c. Band tools: credits, splits and the Buma setlist (removed 16 Dec 2026)

Built in Dec 2026 and removed the same day by the band leader's decision (the band plays covers and its own songs, so rights administration is not needed): credits and splits per song, the Buma/Stemra registration checklist, ISRC/Sena per take, the Buma setlist (XLSX/CSV) of a played gig and its reminder notices. Migration 0037 created its tables; 0043 (`0044_drop_rights.sql`) drops them again (`song_rights`, `credit_sets`, `credit_lines`, `credit_accepts`, `take_rights`, `played_buma`). 0037 stays in place because it may already have run on a deployed database. A song's own `Credits:` metadata line (§4) is untouched.

## 9d. Offline text library (16 Dec 2026)

A lid or invaller can rehearse without making a setlist first. Each browser keeps text for every full membership by default. Ik → Instellingen → App en offline (`/ik/instellingen#dit-apparaat`) → *Wat er komt offline* controls the device. The legacy per-band all-songs flag is ignored. The service worker stays on the same origin. The text library never keeps audio, photos, chat or attachments. Explicit offline listening uses a separate account cache (§7.0.5).

- **Refresh.** On app open, after writes, on live changes, reconnection or *Nu bijwerken*, the client rechecks membership. It processes the visible band first, then the remaining eligible bands one at a time with their own slug and member id. Each worker fetch has an owner header. Lists, setlists, month grids and rehearsal agendas are refreshed directly. The lightweight authenticated `GET /api/offline?from=YYYY-MM-DD` index returns song and version ids, revision ids, ink revision stamps and upcoming event references. It carries no lyrics. A song's content downloads only if missing or changed. Ink and personal transpose/capo updates can refresh independently. Old arrangements stay only when pinned.
- **Selection.** `offlineplan.ts` selects all songs, including archived ones, all setlists, sheets, members, personal views, ink and version lists. Planner grids cover last month through two months ahead plus the months of later upcoming events, so each event's draaiboek remains available. Upcoming rehearsals also keep their agenda. The worker removes discussion notes before storing it.
- **Pruning and privacy.** The worker only serves its allowlist and matches the member to the band's cached identity. A fresh identity clears memberships no longer eligible, including other bands. Sign-out, a 401 or switching off clears all band caches. Leaving one band removes that band's cache. Deleted songs and sets, superseded versions, old agendas and old months leave after a refresh. Per-owner browser bookkeeping stores ids, revision stamps, view offsets and dates without titles or lyrics. The device requests persistent storage and displays the browser's estimate of total Akkoord usage, including the shell.
- **Readiness.** The setlist and event badges check actual stored keys, including pinned versions, views, ink and rehearsal agendas. Browser eviction and incomplete downloads show a partial result. Song and setlist drafts still carry their base revision and go through the normal conflict path when back online.

## 9e. Frameworks video connector

The server owns one optional tenant connection, initially off. The
operator uses Beheer → Inrichten → Video en live (`/beheer?tab=inrichten&view=video`). A fresh admin session is
required for changes. `internal/frameworks` is the only client. It posts
typed operations to one HTTPS GraphQL endpoint with a bearer token, refuses
redirects and discards provider error bodies. Neither credentials nor
provider IDs appear in admin responses, logs, status reports or exports.
The server stores the token, tenant ID and signing material sealed under
`provider.key` and bound to the endpoint and installation prefix. A token
file is bound to the operator's pinned endpoint instead.

The admin page shows video placement, per-plan limits and current usage.
With finite retention it warns when video relies on Frameworks alone.
The video itself shows the expiry date. Before disconnecting, restore
sole copies and change any remaining Frameworks placement rules. The
admin must then type the Akkoord hostname in the confirmation field.

The connection checks tenant verification, tier, retention and active keys.
An unverified tenant cannot issue playback grants. Initial setup chooses
the longest allowed VOD and recording retention for this dedicated tenant.
Frameworks creates the ES256 key and returns its private half once. Only
the public identifier is used in policies. Rotation adds the new key to the
object policies before saving it locally and revoking the old key. Every
audience check remains Akkoord's responsibility. A signed playback grant
has one opaque audience, a random subject and a five-minute expiry.

Object names use `ak-{random server}-{kind}-{random id}`. Never include a
member or band identifier, song, note, chat message, photo, audio track or
location metadata. A video or live job must register the source and
apply the JWT policy before handing out a playback or ingest address.
Connecting does not itself change placement or expose any audience route.
The default privacy template expands `{{frameworks}}` to one removable
line while enabled (and `{{abuse}}`, always, to the line on short-lived ban
addresses, §7.0.5a). A custom policy can place that marker where needed.

`fw_objects` is a durable server-only work queue. A poll or deletion is
eligible by state and due time, one per second. It survives restarts and
source deletion, unlike jobs owned by a media file. Removing the media,
event, band or personal account detaches the row and schedules deletion.
The account's personal media and the band's shared media have separate
export projections, with only local IDs, state, usage and dates. A missing
remote object counts as deleted. Tombstones expire after 30 days.
Three consecutive failures pause work until the next one-minute probe.
There is no background tenant inventory and no inbound webhook.

The [live server](LIVE.md) checks host authority, plan and audience at
start and again for every playback grant. Event and personal streams
share a global reservation per account. A host band also reserves its
own slot. Only the publisher can retrieve a new ingest key or see a
viewer count. Neither is stored. The live scheduler collects protected
recording parts separately from video transfers.

**One watch link per night and per card** (leader 22 Dec 2026, P0-32;
LIVE.md *One watch link per night and per card*). Switching Live on for a
night, or showing a musician card, makes one `/kijken/{key}` that the band
shares with *Link delen* (the Live block, the streamer screen, the after
page) and the public pages link. Nobody maintains its state: every request
derives Komend, Nu live, Terugkijken or Afgelopen from the night's streams
and repeats the audience check, so a link posted weeks ago never shows a
stale state; a night that is not public asks to sign in and names nobody.

**Kijklinks** (leader 22 Dec 2026, I12; LIVE.md *Kijklinks*). Between *Band
en aanhang* (an account) and *Openbaar* (the rights tick, a public band page,
the public agenda) a lid can give family one more audience: a kijklink for
one night, or a streamer for one home stream (also from its start panel,
before the stream exists: the link waits and works once it starts). Two fields: *Voor wie?* (a name
only the band sees) and *Geldig tot* (*Na de avond*, *7 dagen*, *30 dagen*;
7 by default). The link is shown once; the server keeps its hash. Whoever has
it is an ordinary viewer without an account: the player, *Alleen geluid*, the
chat read along with names (writing needs an account: whoever came in
through the link and is signed in writes along on the page, also from
outside the audience, and writers see that kijklinks read along). No declaration, covers allowed, no viewer cap; it is in
no list, agenda or feed and changes nothing on the band page. It names a
person (a home stream, a night a person hosts) only as their public card page
does; without that page it reads *Een livestream*, never the account's name
(S89, PERSONAS R9). It needs no
upkeep: it follows the night's date, ends on its date or when any lid revokes
it (running grants lapse within five minutes), keeps a recording at Frameworks
for watching back only as long as it lasts (the sheet says so), and when nobody acts it says what is true: the
countdown before the night, *Dit optreden wordt niet uitgezonden* once the
night is cancelled or Live is off, *Er was geen uitzending* after 06:00 the
next morning without a stream, *Afgelopen* without a recording, and *Deze link
werkt niet meer* once revoked or expired. It belongs to the band: a maker who
leaves changes nothing.

Pausing stops remote work without removing content. Manual *Controleren*
compares the inventory with the local registry. Confirmed disconnect first
refuses any sole copy, then includes orphaned objects bearing the exact
installation prefix. The connector retains the sealed credentials until a
fresh inventory is empty and its keys are revoked. Restoring a sole original
belongs to the placement workflow. The in-memory `-fake-frameworks`
transport supports lifecycle and admin tests without a live provider.

*Gone for good* (band leader's decision, 25 Dec 2026, R2-9). Bringing video
home needs a tenant that answers. After three failed checks (or a stuck
disconnect) the admin page shows, per band and per musician, how many videos
and unfetched stream recordings live only at Frameworks and their size, never
a title. Typing the hostname and *Video opgeven en loskoppelen* first probes
the tenant once: one that answers as itself is refused (`reachable`), so a
blip never costs video. Otherwise the items are removed with their files and
jobs, unfetched stream recordings are given up, Frameworks receipts of items
kept here as well are dropped (the copy here plays), bands that placed video
at Frameworks follow the server again and the server default follows the
recordings, every remote object is marked gone and the connector is forgotten
without a request to the tenant. Each band's lids get one bell notice
(`videoweg`, pushed and mailed under *Verzoeken*) with how many videos were
lost; a musician whose own videos or stream recordings were lost gets the
same in their own bell (scene notice `videoweg`, migration 0289, opening
Ik → Mijn opnames (`/ik/opnames`)); the admin log says how many. The per-musician row in the
lost list shows the card name, else the sign-in name. Objects at a tenant that returns later are
no longer Akkoord's to delete.

### Video placement and delivery

Migration 0177 adds `frameworks` and `frameworks+local` to the existing
video rules and a separate `delivery` switch. Both default off. A connected
tenant must be verified and the plan must allow video and have space.
A clean, ready private tray item is eligible only for sole storage. A
delivery upload requires actual sharing or an enabled musician card showing
that item. It uses a separate 1080p playback file with `keepOriginal: false`,
even when the source already plays in a browser. It never counts as a copy.
The client playback grant and adaptive player are separate from placement.

For a signed-in viewer, `GET /api/video/{id}/play` applies the session or
band video's normal file permission. Owners of personal videos use
`GET /api/me/videos/{id}/play`. On a musician page, `v=play` on the visible
video route still requires an enabled card, the owner's selection and the
two-way block check. These routes never authorise public playback.

Only a shared, clean video with an eligible, unexpired object and delivery
enabled can request adaptive playback. The configured API resolves the
asset's playback ID to an HTTPS HLS edge via `resolveViewerEndpoint` with
the five-minute viewer grant. The application rechecks audience, object,
policy and connector before returning the viewer grant and URL as a
non-cacheable response. A browser without native HLS uses the existing
progressive player without invoking resolution. Native players begin on the
same progressive source and switch on actual play, keeping their position.
A playing video requests a fresh grant shortly before expiry. Resolution
failure, a playback error or a sustained stall returns to the chosen
progressive quality at the position reached. Downloads stay on the original.
The server never proxies an edge playlist or issues a provider account
credential to the player.

The VOD lane registers the upload's artifact hash and sets the JWT policy
before sending parts to the signed HTTPS URLs. Only random file names
are sent. The bearer stays at the GraphQL endpoint. The original uses
`keepOriginal: true`. After processing, `createVodOriginalDownload` returns
a byte-identical download. Its exact size and SHA-256 must match before a
`media_copies` receipt can be committed. A second transaction can then
remove the local original under an unchanged sole policy. A dual copy is
checked again before promotion. Storage transfers between Frameworks and
another backend first stage and verify an original on the app server.
A cap is shown in the admin review and as a removal date to the uploader and
band members with full access. No automatic rescue occurs at expiry.
Disconnect requires changing storage and delivery first. The admin can
restore the originals from the connection panel using the same reviewed
placement operations. Failed downloads never retire the verified receipt.

## 9f. Restoring a band from a band bundle (built Dec 2026)

A band bundle (format `akkoord-band-bundle`, version 5) is a closed ZIP: one compact `manifest.json` and one `blobs/<id>` file per object, every id local to the bundle. `akkoord preview-band` checks one offline and writes nothing. `akkoord import-band -data akkoord.db -sha256 HEX bundle.zip` restores it on the server that will hold the band (`-recordings` and `-media` name its folders, by default next to the database):

- **Verified first.** The manifest digest, obtained from the source by a separate channel, is required; the whole bundle is checked as in the preview (inventory, typed manifest with no unknown keys, schema equal to this binary's, graph, size and SHA-256 of every blob) and each blob is hashed again as it is read.
- **A new band, one transaction.** The band gets a new workspace (fresh slug, default plan and channels, no creator account, no public page, no connections). It is never merged into an existing band. Any error rolls everything back. `band_imports` keeps the manifest digest and the content digest (the manifest without the source's omission counts), so the same band is imported once, also from a fresh bundle or a re-export of the imported band; deleting the band removes the mark.
- **Seats, not accounts.** Every person becomes a named member with their tier, instrument and usual roles, and no account, recovery or inviter. Equal names stay separate seats. Only an explicit claim on the target binds an account to a seat (below); nothing matches by name or e-mail.
- **What is restored.** Song roots and their versions (Bandversie, forks with their fork revision, Oude versies); every revision as a full snapshot with its parent, author seat, kind, label, time and grips snapshot; band grips per arrangement; shared ink layers (the band's and each person's); sets with order, repeats, pins, breaks, notes and set date and place. Title, artist, key, capo, tempo and duration are derived from the head text (rule 3). A status of *Oefenen* or *Klaar* arrives as a manual choice (§4e), since the gigs it came from stay behind.
- **What never travels.** There is no field for accounts, sessions, passkeys, passwords, recovery phrases, invites, join codes, share links, feeds, provider tokens, machine keys or server keys, and the import creates none of them. Personal grip sets, private ink and other personal material stay with their owner unless the owner chose to take their own along (below); cross-band history stays at the source.
- **Shared media, never wider.** Only what the band shared travels: PDFs on songs, recordings, photos and videos. Each keeps its uploader's seat and arrives shared with the band; a private round, an unshared photo, a release master or a helper list stays behind, and no night is marked for aanhang, no item made public. A recording keeps its night, set, song and version, its edit document (chapters with their ids and markers, skips, levels, checked by the app's own edit rule) and, for a published take, the source chapter it was cut from; a take whose source stayed behind stands alone. Recordings are sniffed from their bytes like an upload.
- **Locations never come back.** A photo loses its metadata and gets its display copy and thumbnail through the upload code; an MP4 or MOV has its metadata boxes blanked. What cannot be cleaned without ffmpeg (WebM, HEIC) arrives hidden (processing, warn meta) and is shown only after this server's `mclean` removed the location.
- **Files with their rows.** Each asset is hashed while it is streamed into a hidden staging file in its target folder; inside the transaction the staged files are renamed to their final names, so rows and files appear together. An error removes what was renamed and staged; a retry after a kill removes the bundle's staging and replaces files no row owns. Derived files never travel: recordings arrive without probe, peaks or listening copy and the server's start-up scan makes them where it can. Storage jobs follow the placement table as for an upload.
- **The report** names the new band id and counts (restored assets, derivations and location removals the server still does, storage jobs queued), never names, song text, paths or codes.
- **Writing a bundle.** `akkoord export-band -data akkoord.db -workspace-id N -out bundle.zip` (with `-recordings`, `-media`) writes the bundle from one read snapshot of the database and the local folders, checks it exactly as `import-band` will, and names it only then; the file is the operator's (mode 0600: it holds the band's song texts) and the report gives only the manifest digest and counts. People are the current members; a removed member or a waiting joiner is no seat, and their revisions and uploads travel without a person. Trashed songs, private recordings, unshared media and media still waiting for location removal, personal grips, private ink and the ink layer of someone who left stay behind and are counted as omissions, except a member's own material they chose to take along (below). Open uploads, joins, departures, reclaims, a closure, queued storage moves and files that are not on this server's disk (bring them home from a machine or S3 first) block the export.
- **The rest of the band (version 5).** Besides songs and media the bundle carries the agenda (every band event in any state with its draaiboek, line-up and weekly or monthly series; a personal night of an account never), the night a recording or photo belongs to, availability answers, the band's agreements with their votes, song tags, each song's reference recording, the Bezetting history (players as seats; the concurrency base starts empty), the required roles and the band's bio, the played log with its frozen song lines, the gear list with its loans (the audit trail starts again with one revision per row), the edits of each recording that the band saw (never a private draft; the recording's revision counter continues after the newest, and a take stays in step with its source), the discussion under each recording (band and internal threads; deleted and hidden messages, cards, scene authors, reactions and read state stay behind), take ratings (keyed again by the target recording's own judge origin), and night settings (aanhang tick, cover photo, archive mark, and each losse opname with the afspraak it was added to). Anything of someone who left (an answer, vote, rating, role player, own gear) stays behind; a reference to something that stays behind is dropped; both are counted as `left_out`. **What was shared travels as an intent, never as a link**: a song, grips or set shared by link, a lesbrief, a gig brief (for an outsider without name, role or fee), the stage plan and a kijklink that still work become `share_intents` rows (kind, object, audience, expiry, who and when, the settings to pick again) that grant nothing until a lid shares again and makes a new token. The band page travels with its settings but **switched off** (no public slug); public nights, band page takes and public media stay behind and are counted as `public_surfaces`. Venue agreements (they hold a code hash), live settings, RSVPs, crew, chat channels and private conversations never travel. The manifest may be up to 16 MiB.
- **Round trip.** Bundle ids are numbered by kind in the order `import-band` writes rows (originals before takes), times are kept and no slug or row id travels, so exporting a band, importing it and exporting the result gives the same manifest once the source's omission counts are set aside (product/V08/README.md). An unchanged band exports to the same bytes.

**Claiming a seat (V12).** A seat becomes a person's only through a claim code for that one seat; nothing matches by name or e-mail.

- **Who makes one.** The operator, also when nobody is in yet: `akkoord claim-seat -data akkoord.db -workspace-id N` lists the unclaimed seats (id, tier, name, on the operator's terminal only) and `-member M [-base-url URL] [-ttl 168h]` prints that seat's link once. Afterwards a lid in Band → Leden (`/band/leden`): a seat's row says *Nog niet overgenomen*, its card and menu have *Plek laten overnemen…* (no Bericht or Lid terugkoppelen on a seat), which needs a fresh session (§6.3; 403 `reauth`, the app asks and retries) and shows the link once with its end. `POST /api/members/{id}/seat-claim` (rule `beheer`).
- **The code.** A single-use invite bound to the seat (`invites.seat_id`), in the long setup format, stored hashed, 7 days by default; making a new one for the seat deletes the old one, and it stops working once the seat has an account. It is in the CLI's output or the creating response only, never in a list, log, export or notice; the open links list shows it like a personal invite (revocable by its reference).
- **Taking it over.** `/i/<code>` names the seat, band and tier and asks no name. Signed in: *Plek overnemen* binds that account (409 when the account is already in the band; folding two seats of one person is `akkoord link-accounts`). Signed out: *Inloggen*, or the 16+ declaration and *Plek overnemen* make a new account and its (fresh) session; claiming never makes an existing session fresh. Only `members.account_id` changes (and `claimed_at`), so tier, roles, ink layer, revisions (with `author_account` through the 0108 owner trigger), set notes and history stay. Claiming is not growth: the plan's member limit and the join pause do not hold it.
- **The band decides.** The claimed lids get the personal-invite notice (§6.1, *nam de eigen plek over*) and may refuse for 24 hours. With *Een tweede lid keurt goed* on, a lid or invaller seat claimed through a lid's code waits for a second claimed lid; the operator's code does not wait. Refusing or rejecting gives the seat back: no account, its tier, its revisions no longer name that account, the account's private material, device links and links it made leave with it; the seat is never removed. After *Toch weigeren* the devices stay signed in, to no band, and the app says once which band refused (`members.refused_account`, as §6.1 after a personal invite; band leader's decision, 25 Dec 2026); a rejected claim that waited for a second lid signs out an account with no other band, as before. An unclaimed seat neither approves nor makes anyone wait, and gets no notices.
- **When nobody maintains it.** An unused code ends after its term and leaves nothing; an unclaimed seat stays a named seat with its label until claimed or removed.
- **Someone without an account (A2 M39).** A lid may add a seat by hand for a bandmate who does not use Akkoord (yet): Band → Leden (`/band/leden`), *Iemand zonder account*, a name unique in the band and a tier (lid, invaller, aanhang; `POST /api/members`, rule `beheer`). Nothing goes out, so a draft band may do it too; a read-only band or a full plan may not. Lids fill in what that person said (§4ay, via), the date's group link lists them, and *Link voor {name}* is offered at once: the same claim code as above.
- **A seat counts once answered for.** Without an answer for a date, a seat is *nog niet binnen*: outside Kan/Misschien/Niet/Open and every total, never in *Wie antwoordt nog* or a reminder, shown as *+N nog niet binnen* beside the count (the planner's day part, Vandaag's regel line, Klaar voor) and as its own row on the day sheet where a lid fills it in. With an answer it counts like any member's; after a claim its answers stay.

**Own material by the owner's consent (V14).** Private recordings, personal grip collecties and private pen stay behind when a band moves, unless their owner chose otherwise.

- **Only the member.** Ik → Instellingen (`/ik/instellingen`) → *Jij in {band}* → *Als de band verhuist* names what is theirs alone in this band (own recordings, grip sets, pen on songs) and has one switch, *Mijn eigen opnames, grepen en pen meenemen*, off by default (`GET`/`PUT /api/me/carry`, the session's own member, no member parameter; `members.carry_own_at`). No lid, operator or admin can set it, and no CLI flag exists.
- **What travels.** For each current member who switched it on, `export-band` adds their private recordings in the band (not uploading, not a release master), their personal collecties made in the band and their private pen on its songs that are not in the trash as `own` items of the bundle (person, kind, song, name, time; a recording with its night and edit document, never a set, take source or aanhang mark). Everyone else's stays behind and is counted as before. The report counts `own`.
- **Held, not shown.** `import-band` holds each item for its person's seat (`seat_carry`): a held recording is a private row with no uploader and no owner account, held grips and pen keep their JSON apart from the band's tables. No list, search, player or count of any member reaches them, the operator's report names only counts.
- **Arrives once the claim is settled.** When the seat has an account, does not wait for a second lid, and no other claimed lid can still refuse the claim (the refusal day passed, or nobody could refuse), the items become that member's: the recordings their private rounds, the collecties theirs, the pen their private layer (added to strokes drawn since). The claim itself, opening the row, or the server's minute sweep does it. Until then the row says what waits and from when. A refused or rejected claim takes nothing; a seat that is never claimed keeps them hidden until the band is deleted, and a new export carries them on for that seat with the consent they came with. On the new server the switch starts off again.

### Moving a band (built Dec 2026, rehearsal by command line)

A band moves from one Akkoord server to another as a band bundle plus three small signed files that the two operators carry by hand (scp, a USB stick). No server sends a request to the other, except the one key check an admin taps for in the app (below, rule 5). `akkoord move-band` runs every step; the app offers the same steps to lids and admins (below). State lives in `band_moves` (one row per move and side), `band_move_map` (bundle id ↔ row id per kind, so links and offline edits from the old server find their object here) and `band_tombstones` (what the old server still answers about a band that left). These three tables are global: they outlive the band's own rows.

- **Signed by each server's own key.** Each file is a statement (`akkoord-move`, version 1, one `kind`) signed with the server's federation key (§7.0a, `fed_keys`); `backup.key` is never used. A file carries the statement, the signature, the key id and, after a rotation, the succession chain. Each file has a code: the first 120 bits of the SHA-256 of the statement, as 24 Crockford base32 symbols in groups of four. The operators compare a code by voice or chat; it is shown once, to the operator, and never logged or stored.
- **1. Offer** (old server, `move-band offer -workspace-id N -target ORIGIN -out DIR`, optional `-public-redirect`): fences the band (below), writes `bundle.zip` (mode 0600, as `export-band`) and `verhuisbrief.json`, which names the move id, both origins, the source key, the manifest and content digests and `accept_until` (72 hours). Its code is the **verhuiscode**. A rerun returns the same move and the same bytes.
- **2. Receive** (new server, `move-band receive -offer verhuisbrief.json -code CODE bundle.zip`): checks the code, the signature, that the offer names this server's origin, that its key is not this server's own (a restored copy of this server elsewhere carries the same key), the expiry and the bundle's digests, then imports it as `import-band` does in one transaction with the id map. The band is hidden and read-only (`received`). The same offer is taken once.
- **3. Accept** (new server, `move-band accept -move ID -out DIR`, *Klopt*): writes `ontvangstbewijs.json`, which pins the source key and the offer digest; its code is the **ontvangstcode**. `accepted` waits for the release until `settle_until` (7 days). `move-band decline` (*Klopt niet*, with a reason code) writes `weigering.json` and deletes the received copy.
- **4. Release** (old server, `move-band release -receipt ontvangstbewijs.json -code CODE -out DIR`): checks the code and that the receipt answers this server's own offer, then signs `vrijgave.json`, the single baton: from here on the old copy never takes a change again. The band's rows stay read-only for 30 days and are then wiped; the tombstone stays.
- **5. Settle** (new server, `move-band settle -release vrijgave.json`): checks the release against the pinned source key and `settle_until`, then makes the band active (`home`). Before the release the old server may stop the move (`move-band abort`, or `abort -decline weigering.json -code CODE` after a decline): the band returns to the status it had before (also `grace` or a pause), and `settle -abort afbreking.json` on the new server deletes its copy. A released move cannot be aborted. At no moment are two copies writable.
- **The fence.** While a band is fenced or released on the old server, every band route answers 403 `{readonly, reason: "move"}` and no background worker writes its rows: the store's write path is guarded by triggers generated over the scope partition (`internal/db/scopes.go`, `fence.go`): an insert into a band-scoped table of a fenced band aborts, an update or delete skips its rows so a sweep over all bands goes on, and the job queue does not claim its jobs. Read marks (song views, seen flags) stay free. Mixed global tables (release drafts, conversations) do not travel and are not fenced.
- **After the release, on the old server.** A former member (an account that held a seat, until `members_until`, one year) gets 410 `{moved: {move, target, resolver, band}}` on every band request; a song request also carries the bundle ids of the song and of the base revision it was edited on. The app shows the Verhuisd page: where the band went, one way there, and the drafts still on this device. Anyone else gets the ordinary 404. Every old secret link (invite, share, lesbrief, gig brief, stage plan, watch, calendar feed, a release's secret listen `/geheim`) answers a calm moved page or 410 and grants nothing; it names the band page through the target's resolver only when the move was offered with `-public-redirect`, and the lesbrief never does. A calendar feed shows one all-day item saying the band moved. With a public redirect the old server keeps the target's address whatever the band page's state there (an imported page arrives switched off; the receipt's `public_page` is informational), and every `/p/{slug}/…` path sends a 302 to the target's resolver until `public_until` (90 days), keeping its kind where the target has an equivalent: the page (`page`), `feed.rss` (`feed`), `agenda.ics` (`agenda`) and the press kit (`perskit`); releases, takes, nights and posts stay behind, so they lead to the band page; a one-gig calendar (`agenda.ics?id=`) has no equivalent there and gets the one-item calendar. Without the redirect the page says *Deze band is verhuisd* (410) and the feed and calendar stay valid with one item, until `public_until`. The slug stays taken until the tombstone ends.
- **The resolver, on the new server.** `GET /verhuisd/{move}/{kind}/{bundle id}` opens the object here only for a viewer who may see it here (signed out: sign in first; a non-member or a missing object: the same 404; `page`, `feed`, `agenda`, `perskit` with id 0: the band page, its feed, its calendar or its press kit only when the page is public here now, under this server's own rules for each; otherwise *nog niet openbaar*, as a page, or as a feed or calendar with one item; only `concept=1` passes through). `GET /api/verhuisd/{move}/song/{id}?base={bundle revision}` gives the song and the base mapped to this server's revision, with `stale` when someone saved since: the editor then makes the normal save on the head or shows the line comparison, never a silent save.
- **What the command line shows.** Each step prints a JSON report: status, move id, state, the band id, the code once where one is made, and the files it wrote by name. Never song text, names, paths, keys, signatures or tokens.

Tests: `TestMoveBand`, `TestMoveRefusals`, `TestMoveKillRerun` (a kill at each step, then a rerun, ends with one writable home), `TestMoveRollback`, `TestMoveExpiry` (injected clock), `TestMoveFenceCoversPartition`, `TestMoveFenceRefuses`, `TestWorkersLeaveFencedBand`; e2e `verhuizen` (two server processes).

### Moving a band in the app (built Dec 2026, V15)

The same five steps, started by the band and carried by the two admins in the app (band leader's decisions, 23 Dec 2026). The command line keeps working; both use the same steps (`internal/transfer`, injected into the server as `server.MoveRunner` with `server.WithMoves`, because the server cannot import the transfer package). Bundles the app packs and uploads it takes in live in `moves/` next to the database (mode 0700); a packed bundle is removed once the move is released or stopped.

- **The band asks** (Band → Instellingen → Verhuizen (`/band/instellingen#verhuizen`), lids only). A lid enters the new server's address (a bare host is https; a loopback host is http, for rehearsals), a moment, whether public pages point on for 90 days, and whether this server deletes the band at once after the move instead of after 30 days. The tick says what happens: *Oude openbare links 90 dagen naar het nieuwe adres laten wijzen. Daar is de bandpagina pas te zien als jullie hem op de nieuwe server aanzetten.*; the summary reads *oude openbare links wijzen 90 dagen naar het nieuwe adres* or *oude openbare links zeggen 90 dagen alleen dat de band verhuisd is*. The page shows what goes along, what stays behind and what must finish first (the bundle's preflight, a read-only snapshot). With another lid who has claimed a seat, a second lid agrees (*Akkoord* / *Niet nu*); the lids read the request in their channel. Any lid stops it before the moment. The request lives in `band_move_requests` (migration 0259, global so it can be updated while the band is fenced: `asked`, `agreed`, `approved`, `fenced`, `done`, `cancelled`; one open request per band). Every member sees the moment and the target in the band's bar (`/api/me` `move_planned`).
- **The old admin** (Beheer → Bands (`/beheer?tab=bands`), *Verhuizen en ontvangen*) sees each agreed request, checks the new server's key with one tap and approves for the moment or moves now. The key check is the one server-to-server request rule 5 allows here: a fixed GET of `/.well-known/akkoord` at the address entered for that move, only on that tap (`fed.FetchDocument`: https only, http only for a loopback host, no redirects, no cookies, 10 s, 64 KiB, a fixed User-Agent); the key it returns is pinned in the offer (`target_key`) and shown to the admin. At the moment a sweep (every minute, one at a time) checks the preflight again, posts the line to the band before the fence, then fences and packs (step 1); the lid's pane and the admin's card show the **verhuiscode**, and the admin downloads `bundle.zip` and `verhuisbrief.json`. A lid may ask the admin to stop a fenced move (`stop_asked_by`); the admin aborts (*Verhuizing afbreken*), which writes `afbreking.json`. The key check also compares the database schema the other server names in its document (`schema`): a bundle is read only on the same schema, so the card says which server to update first (*werk eerst {host} bij*, `band_move_requests.target_update`); with another schema the request is not fenced at its moment until a new key check finds the same one. The same check on the new server says it too, and a receive of another schema says to update first instead of the raw error. A request that cannot start at its moment (the other version, something that blocks the export) keeps its reason, tells the two lids once per reason with a line in the lids' channel, and raises the operator notice `moves` while any request is blocked. Originals whose only copy is on the recordings machine, in the S3 bucket or at Frameworks travel: the export reads them the way the backup does (`server.OriginalSource`) and checks size and SHA-256; one that cannot be read counts as missing.
- **The new admin** uploads the bundle (`PUT /api/admin/moves/upload`, streamed to `moves/uploads/`), picks the verhuisbrief, may check the old server's key against the one the verhuisbrief names (the same one GET), types the verhuiscode and receives (step 2). The admin then makes the first seat link for the band leader (V12 claim, *Plek-link voor het eerste lid*); once a lid has claimed a seat the admin makes no more: the band hands out the other seats.
- **The band checks** on the new server: a lid's bar leads to *Klopt alles?* (*Klopt, hier verder* accepts, step 3, and shows the **ontvangstcode**; *Klopt niet, terug* asks what is wrong, deletes the copy and makes the weigering with its code for the admin). The admins exchange the receipt (or the refusal), and then the release, through Beheer's *Bestand van de andere server laden*, which takes any statement and dispatches by its kind (with the code a lid read out where one belongs).
- **After the release**, the old server deletes the band's rows after 30 days, or at once when the lids ticked it (`band_moves.wipe_now`); the tombstone, the map and the 410 for former members stay (signed-in former members: 12 months; the slug stays reserved for 12 months, `MoveSlugFor`). A former member's Verhuisd page lists the drafts on the device with **Meenemen** (the old page asks its own server for the move's ids of the song and base, opens `/verhuisd/{move}/song/{id}?concept=1` on the new server, which says it is ready to its opener; the draft goes by `postMessage` only to that origin, and the new page takes it only from the move's old origin and only for a member of the band; it becomes an ordinary local draft on the mapped base, so the editor saves it normally on the head or opens the line comparison, with *Wijziging van {oud} ({datum})*), **Kopiëren** and **Bewaren als bestand**, and the person's own private recordings that stay until the wipe.
- **Old secret links** answer *Deze link werkt niet meer, vraag de band om een nieuwe.*; a lesbrief says *Vraag je docent om de nieuwe link* and never names the new server. On the new server the carried share intents (V13: kind, object, audience, settings, never a token) wait in *Links opnieuw maken*: one tap per link (*Opnieuw delen*) makes a new one with the same settings, under this server's rules and the member's own rights; *Niet meer nodig* drops it. A lid's bar says how many wait. Every token route is under the check, `/toestemming`, `/prik` and `/stemmen` included. At the release the hash of every link token of the band is kept in `band_moved_links` (band leader's decision, 25 Dec 2026, *Mail wacht, links uitleggen*), so an old link explains where the band went also after the band's rows are wiped: a link handed to people outside the band (share link, secret listen, gig brief, stage plot, lesbrief, kijken link, invite, consent link) for 90 days, naming the band page's resolver only with the redirect tick; a members' own link (calendar feed, a date round's or a date's group link, a vote link) for 12 months, naming the new server (*{band} is verhuisd naar {host}*; a calendar gets one item that says so). The computed group links are hashed at the release. After their period the hashes are deleted and the link is an ordinary dead link.
- **Terms** (constants in `internal/store/moves.go`): public paths 90 days, former members 12 months, the slug 12 months, the band's rows 30 days (or at once).

Routes: `GET/POST/DELETE /api/band/verhuizen`, `POST /api/band/verhuizen/akkoord|klopt|klopt-niet`, `GET /api/band/opnieuw-delen`, `POST/DELETE /api/band/opnieuw-delen/{id}` (lids; the GET also for other members, without codes or preview); `GET /api/admin/moves`, `POST /api/admin/move-requests/{id}/approve|key`, `POST /api/admin/moves/key`, `GET /api/admin/moves/{move}/files/{name}`, `POST /api/admin/moves/{move}/abort|decline`, `GET /api/admin/moves/{move}/seats`, `POST /api/admin/moves/{move}/seats/{member}`, `POST /api/admin/moves/statement`, `PUT /api/admin/moves/upload`, `POST /api/admin/moves/receive` (admins, a fresh session). A band fenced for a move still takes a lid's stop and the new side's *Klopt* through `moveGate`. Tests: `TestMoveInTheApp`, `TestMoveInTheAppDeclineStopWipe`; e2e `verhuizenapp` (two server processes, one browser signed in on both).

- **Followers by e-mail** (band leader's decision, 23 Dec 2026; rule 5, e-mail): at the release every confirmed follower moves from `mail_follows` into `mail_follow_moved` (global, so it outlives *Meteen wissen*; unconfirmed addresses are deleted at once). The mail loop sends each one last mail in the follower's language with the fixed template and the one-click unsubscribe (`/m/volg-weg/{id36}.{mac}`): *{band} is verhuisd · volg ze opnieuw op het nieuwe adres*, with the band's public page on the new server: the link is the new server's resolver `{target}/verhuisd/{move}/page/0`, which opens the public page once the band switched it on there (an imported band starts with it off) and otherwise says it is not public yet. The link goes in also when the band did not tick public redirects (band leader's decision, 23 Dec 2026, "Wel de link"); the tick governs only the old server's own public pages (the tombstone's target). The row, with the address, is deleted once the mail went or was refused for good, and after 30 days in any case. Addresses never travel. Test: `TestMovedFollowersLastMail`. The last mail waits until the band page is public on the new server, at most 30 days after the release (band leader's decision, 25 Dec 2026, *Mail wacht*; `MovedFollowHold`; a mail that still cannot go is given up after 37 days). The new server says so with one signed request of that move, `POST /api/fed/move/{move}/openbaar` with the body `{"kind":"openbaar","move":…}` and nothing else, when a lid switches the band page on, or on the admin's *Versturen* when that attempt failed, and only when the move is linked both ways; the old server accepts it only from the key it pinned for that move, for a move it released within the wait (`band_moves.peer_public_at`; the new side marks `public_told_at`). Until then the move pane on the new server tells the lids that followers on the old server wait for the page (*Naar de bandpagina*). Without a link the mails go after 30 days.

### Direct hand-off between two servers (built Dec 2026, V16)

Rule 5 (*Band moves*) allows one more kind of request, only on an admin's tap: when both admins entered each other's address for that move, a server sends that move's statements and the bundle to that one origin as signed requests. Files stay the fallback for every step.

- **Entering the address pins the key.** The old admin enters the new server's address in the move's card (*Rechtstreeks versturen*; it must be the move's own target) and the new admin enters the old server's address under *Rechtstreeks ontvangen* (one waiting link per address, 72 hours) or in a received move's card. Each entry makes the one key GET of §9f above and pins the key in `band_move_links` (migration 0260, global); a move that already pinned a key (the offer's `target_key`, or the source key of a received offer) must find the same key there.
- **Versturen** (`POST /api/admin/moves/{move}/send`) makes one attempt in the background of that tap and shows how far it got: the old server sends the verhuisbrief and the bundle while fenced, the vrijgave after the release, the afbreking after a stop; the new server sends the ontvangstbewijs or the weigering. Each is a `POST /api/fed/move/{move}/{kind}` through `fed.PostSigned` (RFC 9421 with the server's identity key; https, http only for loopback; no cookies, no redirects, 60 s, a 64 KiB answer, a fixed User-Agent). The bundle goes in chunks of at most 4 MiB (`?at=&size=&sha256=`), in order: the receiver answers how much it has, so a new tap resumes; the whole file's SHA-256 is checked at the end. A failed attempt says why (*not expected there*, *refused*, *unreachable*) and is never retried without a tap.
- **The receiver** verifies the signature only against keys its own admin pinned for a move that is still open, refuses replays (nonces), takes a verhuisbrief only from the waiting address, for this server's origin, with the pinned source key and before it expires; a chunk only after that verhuisbrief; an ontvangstbewijs or weigering only for its fenced move; a vrijgave or afbreking only for its received move. Statements are capped at 64 KiB, a bundle at 64 GiB (`MoveDirectBundleMax`; larger goes as a file). What arrives waits in `band_move_inbox`; the admin still confirms: the verhuiscode to receive, the ontvangstcode to release, the weigeringscode for a refusal, a tap for a vrijgave or afbreking. Responses and the audit log carry host names, key ids and kinds, never keys, codes or credentials.

Routes: `POST /api/fed/move/{move}/{kind}` (signed, no session); `POST/DELETE /api/admin/moves/{move}/link`, `POST /api/admin/moves/{move}/send`, `POST /api/admin/moves/{move}/inbox/{kind}`, `POST /api/admin/move-expected`, `DELETE /api/admin/move-expected/{id}`, `POST /api/admin/move-expected/{id}/receive`. Tests: `TestMoveDirect`, `TestMoveDirectAbortDecline`; e2e `verhuizenapp` (a second band moved directly).

## 10. Conversations, spaces and notices

### Part proposals

Migration 0085 adds a structured decision to a `topic` with `internal` scope. The server validates the target, role base and proposed part using the ordinary Bezetting rules. The record keeps the original effective part for comparison and the original override for undo. Full members can propose for a song, version, set or event. The editor links one pending discussion per target. A direct edit remains possible. New proposals also fingerprint the reviewed part, its stored override, any parts sharing the proposed name, the eligible membership and tiers, band version and set and event revisions. Under the writer lock an unchanged fingerprint allows the server to append the proposed change to the latest snapshot, preserving unrelated assignments. Older records without that fingerprint still require the original base. Ordinary direct saves keep their exact base check.

The shared conversation provides discussion, read state and votes. An explicit `nee` blocks automatic application at the deadline, `ja` expresses support and `neutraal` removes the member’s response. A final `ja` that brings every active full member, including the author, into agreement applies the change in the same transaction. Missing responses have no vote. Earlier proposals already unanimous when upgrading still follow the deadline unless someone acts. Only the author may withdraw.

Every active full member can explicitly apply or reject a pending part before the deadline, including over an objection. The confirmation shows the member and current objections. The server requires the reviewed response version and retains the votes, resolution method, actor and timestamp in the decision record. A concurrent response invalidates that confirmation. Early application uses the same base and access checks as scheduled application. An override cannot replace newer edits. On an open part, a volunteer can offer or retract interest independently of voting. Interest does not change the proposal. Once applied, assigning players is a separate revision of the actual part. The server refuses late responses even between timer ticks. Mute is per reader, suppresses unread indicators and future conversation notices and leaves votes intact.

The app checks due decisions in batches at startup and every five seconds. After taking the write lock it rechecks the deadline, objections, author, access, scope and role base. It commits one role revision and the applied state together. Objections close the decision as blocked, a conflicting change or vanished target as stale. A stale addition can be reviewed as a fresh draft after checking the current lineup. The earlier votes stay on the original thread. A failure rolls back the transaction for retry. An applied decision can be undone by a full member against its exact resulting base. Undo is another revision, including when removing the override restores inheritance. The proposal and its discussion remain accessible. Existing add and drop proposals keep their majority rule.

### Song and setlist proposals

Migration 0162 distinguishes key, tempo, ending, reference, setlist and retirement
decisions from part assignments. `POST /api/threads/change` opens an internal
topic with its own immutable target and deadline. It shares the part decision
worker, voter eligibility, explicit override confirmation, withdrawal, muting
and discussion. Each question can be pending once per target. The member
reminder route rechecks the deadline, eligibility, missing votes, blocks and
mute settings under the existing daily limit.

The transaction checks the original song head and Bandversie. Key changes
use the editor's chord, tab and grip transposition. An ending is a Notes
entry. These edits and undo each make a checkpoint revision. A setlist move,
addition or removal keeps the other rows and checks the set revision.
Retiring a song follows its regular status path. A reference requires the
exact shared recording revision and chapter of that song. Recording details
are resolved again before display. Status and reference changes each advance
a guard even when the value is later restored. Only the server keeps the
inverse and applies it against the resulting version.

**A guest's proposal** (J11, S66). An invaller or coach may offer only a key
change of a song, from a transpose trial's *Als voorstel aan de band*; every
other kind, a setlist change and every other decision step stay a lid's (the
server refuses them with 403). The record is marked `Guest`. It stays in the
internal scope: the lids and its author see it, no other invaller or coach.
The author may withdraw or mute it and never votes. Silence counts nothing
(band leader's decision, 23 Dec 2026): at the deadline it applies only with at
least one lid's Akkoord and no Bezwaar; without an Akkoord it closes as
blocked with the method `unanswered` and nothing changes. A lid may still
apply or reject it at once, and all lids' Akkoord applies it as before. A
lid's own proposal keeps the consent rule above.

### Conversation model
One model for every discussion: band channels, subject threads and repertoire
proposals, a song's (or section's) threads, setlist and rehearsal agenda-item
notes, a recording's comments, and channels shared with another band. Messages,
replies, reactions, mentions, cards, edit/delete, unread, notices, the live
topic and the context menu are built once (`internal/store/conversations.go`,
`messages.go`; `web/src/app/conv.ts`).

- **Conversation** (`conversations`): `kind` channel | topic | add | drop; a
  `scope` (the audience); optional anchors: song (+section), setlist, event
  (+agenda item), recording, or a space item; title, archive, and the proposal
  fields (artist, link, closed, outcome).
- **Message** (`messages`): author and the author's band, plain-text body (≤4000
  characters), an optional card reference, `parent` (replies are one level: a
  reply to a reply hangs under the root; the client shows it as a quote), an
  optional position `at`/`end` (ms in the table, seconds in the API), soft
  delete (body and card cleared; a stub stays only when it has replies), edited
  time. The body may use a markdown subset (bold, italic,
  strike, code, code block, quote, lists, `[text](https://…)`, `:shortcode:`),
  rendered client-side with everything escaped (`convtext.ts`); stored as
  typed. Reactions (`message_reactions`) are one Unicode emoji each
  (`store.ValidReaction`: emoji code points, ZWJ, variation selectors, skin
  tones, keycaps, flags; nothing else). The first version's word keys (duim,
  hart, lach, noot, vraag, check) are read as their emoji, no migration.
  The app's chrome stays line icons; emoji are what members type. Mentions are `@` + a
  reader's display name (longest match, case-insensitive, word boundaries), the
  same rule in Go (`store.Mentions`) and TS (`convtext.ts`).
- **Audience, decided in one place.** `Store.CanSeeConversation(ctx, conv,
  member)` is the only rule; listings use a SQL superset and then this check,
  and every handler loads a conversation through it (404 otherwise). The
  member's tier comes from `Store.MemberTier` (`members.tier`, §10.2):

  | scope | who reads | used for |
  |---|---|---|
  | band | lid + invaller of the band | Algemeen, Kroeg, song/setlist/agenda/recording discussions, subject threads |
  | internal | lid only | repertoire proposals; "Alleen leden" channels |
  | aanhang | lid + invaller + aanhang | the Aanhang channel; no anchors, no cards |
  | private | the listed members (`conversation_members`) | a small group or DM-like channel |
  | space | lid + invaller of every band in the space | space channels and a shared item's discussion |
  | direct | the two accounts of a `direct_pairs` row, in any band they are in (not while waiting; §10.10) | Gesprekken: a 1-on-1 across bands |

  A recording-anchored conversation also needs `RecordingVisible` (same band,
  not a condensed child, `CanSee`: private rounds and helpers; a published
  take is an ordinary recording here). Anything
  anchored to band material is never `aanhang`. The people list for mentions,
  notices and live pings is the candidates (band, private list, or the space's
  bands) filtered by the same function, so nothing in the conversation code
  means "all members of the band".
- **Talk hangs on the thing first** (E70, leader 22 Dec). Starting a topic asks
  *Waarover?* before anything else: the band's next dates, songs (those on
  Instuderen first), sets and newest shared takes, from the same lists the app
  already loads; a date, song or set anchors the new topic (`event`, `song`,
  `setlist` on `POST /api/threads`), a take opens the take's own comments.
  The whole band (an unanchored topic) is the last, quiet choice and says it
  is optional. Algemeen, the band's first channel, carries one line that
  points to the same chooser, once per person: the first visit marks it seen
  in the account settings (`talkThingSeen`, S48), so it does not return on
  any device. No server change; nothing to maintain.
- **Cards are references, not copies.** A message stores `{kind, id[, chapter]}`
  (band) or `{kind, item}` (space). The server resolves it for each viewer at
  read time: a song (title, artist, key, capo, the header's tempo, status;
  never the text), a setlist (name, song count, the first four titles),
  a planner event (day, part, start, place, with RSVP through the planner's
  availability answers), a recording or a chapter (played in the shared player,
  with a 48-bar sketch of its peaks).
  A card of something the viewer may not see renders as "niet beschikbaar"; a
  recording card goes through `RecordingVisible`. Only items of your own band
  can be carded. Of recordings only what the band sees (`cards.go
  shareableRec`): never a private round (a session source), not even by its
  uploader or a helper, and a stored card of one renders as gone for everyone;
  a published take as itself (no chapter card of a take); chapters of a
  recording shared with the band as a whole.
- **Attachments** (J08; migration 0230). A photo, video, voice
  message or file sent with a message is a `media` row of the band with
  `conversation_id` (and `message_id` once sent), uploaded with the media
  chunk protocol after `POST /api/convs/{id}/attachments {name, size, type,
  voice?, duration?, client_key}`, then named in `POST …/messages
  {attachments: [ids]}` (≤ 10; text optional). Photos and videos take the
  album's ingest: location removed on the app host first (§9b, `mclean`),
  then placed like any media original. A voice message is the browser's
  recording (WebM/Opus, MP4/AAC with its metadata boxes blanked, Ogg). A file
  is any other document (≤ 100 MB), always served as a download and never
  placed on a machine or bucket (it may hold song text; `store.mediaPlacedSQL`).
  Only in a band's own conversations (band, internal, aanhang, private and
  anchored threads); lids and invallers send, aanhang reads. Readers: the
  uploader until sent; then exactly `CanSeeConversation`, while the message
  stands (not deleted, not hidden by a moderator, not from someone the
  viewer blocked; `server.seesAttachment`). Never in an album, the loose
  videos, the band export or a share; the person's own export lists them in
  `fotos-en-videos.json` with their conversation and message. A processing
  update pings only the conversation's readers. Notices, push and mail carry
  no part of it. Deleting the message or conversation deletes the files; an
  unsent upload goes after a week. The band media quota counts them.
  Conversation lists carry `last_attach` (the kind) for the preview line.
- **Spaces between bands** (`spaces`, `space_bands`, `space_invites`,
  `space_items`). A space has channels like a band. A band joins through an
  invite link (`/ruimte/<token>`, single use, 14 days, stored hashed) that a
  member accepts on behalf of their band; who accepted is recorded. Nothing
  crosses unless a member posts it: posting a card into a space creates a
  `space_items` row (owning band, kind, its own row id — never sent to the other
  band — optional chapter, a random scat seed, who shared). The other band sees
  only what the item allows:
  - song: title, artist, key, capo; *Bekijken* returns server-side scat (§6)
    with a per-item seed, plus the chord list — never lyrics;
  - setlist: name and song titles;
  - event: date, part, start, place, kind; no notes; RSVP only for the owning band;
  - recording: streamable only through `GET /api/spaces/{id}/items/{item}/audio`
    (Range, `private, no-store`), checked against the space and the sharer's
    own visibility. The band endpoints (`/api/recordings/…`) are unchanged and
    band-only. **Only a published take crosses, whole** (400 for a session,
    private or shared with the band, and for any chapter): the audio endpoint
    serves the whole file, so a session's chapter would give away the session.
    Items made before this rule stream only while the band still sees the
    recording, and never for a chapter of a session.

  Discussing a shared item opens a separate space-scoped conversation
  (`space_item_id`), never merged with the band's own discussion. The owning
  band can unshare an item (the cards say "niet meer gedeeld", the audio stops).
  Leaving a space removes the band's items, cards, reads and notices there; an
  empty space is deleted.
- **Directory and connections** (`band_profiles`, `band_connections`,
  `band_blocks`). Off by default: a band opts in with name, city, style and a
  short text. A listed band can be asked to connect; the other band accepts
  (a space named "A & B" is made) or declines. Blocking a band hides it from
  your directory and its invites and requests, declines pending requests, and
  makes your band leave every space it shares with it.
- **Notices** (`notices`): mention, reply, dm, share (into a space),
  connect, space (a band joined), event, mededeling (§10.8). The list re-checks
  visibility when read. Opening a conversation marks its notices read. Some
  kinds also as browser notifications on devices that opted in (§10.8), and
  by e-mail for people who chose that kind (§10.15).
- **Unread.** `conversation_reads` per member (`GET /api/convs/{id}` returns
  `read_at`, the previous mark, for the *Nieuw* line); counts per channel, per space
  channel and for subject threads (`GET /api/convs/counts`), shown as dots in
  the Overleg sidebar, on the Overleg rail item and in the songs list.
- **Live.** A change publishes `{topic: "talk", path: "/api/convs/{id}"}` only to
  the people who can read the conversation (the middleware does not announce
  these paths band-wide); clients fetch `?changed=<updated_at>`. `notices` and
  `spaces` topics go to the members concerned.
- **Limits.** Posting is rate limited per member (a burst of 12, then one per
  3 s; 429). Bodies are escaped on render and only `http(s)` URLs become links.
- **Endpoints.** `GET/POST /api/convs` (filters song, setlist, event,
  recording, space, kind; create: kind, title, text, anchors, `audience`
  band|internal|aanhang, `people`, `space`), `GET /api/convs/counts`,
  `GET/PUT/DELETE /api/convs/{id}`, `PUT …/archived`, `POST …/seen`,
  `GET …/people`, `GET/POST …/messages` (`before`, `limit` ≤200, `changed`,
  `timed=1`, `all=1`), `POST …/vote|apply|close`, `POST /api/recordings/{id}/conv`,
  `GET/PUT/DELETE /api/messages/{id}`, `POST …/reactions`, `POST …/promoted`,
  `GET /api/notices`, `POST /api/notices/seen`, `GET/POST /api/spaces`,
  `GET/PUT /api/spaces/{id}`, `POST …/leave`, `POST …/invites`,
  `GET/DELETE …/items/{item}`, `POST …/items/{item}/conv`, `GET …/items/{item}/audio`,
  `GET/POST /api/space-invites/{token}`, `GET /api/directory`,
  `GET/PUT /api/directory/profile`, `GET/POST /api/connections`,
  `POST /api/connections/{id}`, `GET/POST /api/blocks`, `DELETE /api/blocks/{band}`.
  The old `/api/threads…` and `/api/comments/{id}…` paths remain as aliases.
- **Migration 0018** rebuilt `threads`, `comments`, `thread_votes`,
  `thread_reads` (0015) and `recording_comments` (0014) into these tables
  (thread and comment ids kept), and added the default channels to every band.
  0017 is a placeholder for the recordings-privacy migration.

### 10.1 Global search
`GET /api/search?q=…[&kind=song|setlist|event|recording|conv|collectie|chord|member]` →
`{q, groups: [{kind, hits: [{kind, band, id, title, sub, hit, href, t?, take?, kept?}]}]}`.
For queries of 2 to 100 characters, `SearchBands` searches each active
membership of the signed-in account on its own cell, current band first,
with up to eight matches per band and group. The server resolves the
membership and tier, excludes expired replacements even before the sweep
and leaves the session's active band unchanged. The label includes the
slug for bands with the same name. Another band's link uses `/b/{slug}/…`
and loads that band in a fresh document. A shared conversation appears once.

Text matching uses case-insensitive `LIKE` with literal `%` and `_`.
Saved chord names match exactly, with a case-insensitive root and
case-sensitive quality. Member matches use display names only. Both
groups require full access in the result's band. Every group uses the
item's own rule: songs, setlists, events and collecties of band `ws` (personal
collecties only for their owner; song text matched for members, a hit there
returns one line of context); conversations only through `Store.Conv`
(`CanSeeConversation`), band ones and those of spaces the band is in;
recordings only with `visibility = 'band'` (no condensed children, no
uploads in progress), so a private round, its chapters, markers and comments
never reach a result, not even for its uploader or a helper; recording
comments only from conversations the viewer can read. Go `TestSearchPrivacy` and `TestSearchBands`,
e2e `search.mjs`.

### 10.2 Membership tiers

Not everyone around a band plays in it. A band member has one tier
(`members.tier`, migration 0025):

| tier | Dutch | sees | does |
|---|---|---|---|
| lid | Lid | everything | invites, approves, changes tiers, manages the band |
| invaller | Invaller | songs with lyrics, setlists, planner, practice, recordings, Overleg except "Alleen leden" (internal) | plays along and books the shared rehearsal room; no band name, no band calendar feed, no band management: the table *Lid and invaller* below; optionally until a date (§10.2c) |
| (coach) | Coach | as invaller | an invaller with the coach label: reads and comments; no votes, money, roles or line-up (*Coach* below) |
| aanhang | Aanhang | the Aanhang channel (and private channels they are in), gigs (not rehearsals) with setlist **titles** only, takes marked "Voor aanhang"; of the band only who plays: lids and invallers with name, picture and instruments (`GET /api/members`, the avatars, a conversation's people and presence), never the other aanhang, coaches, tiers or seats (leader's decision, 23 Dec 2026) | listens, chats, answers nothing in the planner |
| wacht | (waiting) | nothing of the band: Ik and a "Wacht op goedkeuring" page | waits for a second lid |
| oud-lid | Oud-lid | nothing current: Ik and an *Afscheid* page with the afscheidsmap (own recordings and photos, only if the band left it open), the takeaway, the Bandafspraken and, of a resting band, the Kroniek | may vote to wake a resting band (§10.2b); history stays attributed |

**Lid and invaller** (band leader's decision, 20 Dec 2026). One list, in
code as `tierRules` (`internal/server/tierrules.go`): the routes of every
rule an invaller lacks form the server's gate (`lidGate`), handler checks
that depend on the request ask `tierMay`, and `/api/me` sends the rules the
member has as `may`, which the client reads with `may()` (`core.ts`,
explained in `tiers.ts`) for every control. A control shows exactly when
its endpoint says yes. Go `TestTierRulesOneList` checks each rule's routes
against the gate, that no route is in two rules, that every route exists,
and walks the invaller through the room booking and the refusals.

| rule (`may`) | lid | invaller | covers |
|---|---|---|---|
| `muziek` | yes | yes | full musical access: everything not under a lid-only rule or one of `stemmen`, `geld` and `bezetting` (*Coach* below: an invaller has those too). Songs with lyrics, versions, setlists, planning and proposing (editing, moving or deleting only events they planned, `store.MayManageEvent`), availability, practice, recordings, Overleg except "Alleen leden", reading and printing the Podiumplan, share links of songs and sheets |
| `oefenruimte` | yes | yes | booking a slot in the shared rehearsal room and removing the band's own slot (*Oefenruimte boeken* on a rehearsal); the invaller sees the room, its bands and its agenda, not the rent or the shares |
| `lesbrief` | yes | no | making a Lesbrief of a set (§13): the set as a link for pupils, with only the maker's own recordings. A coach has it too (*Coach* below) |
| `bandnaam` | yes | no | the band's name and logo (`PATCH /api/band`, the logo); an invaller reads the name |
| `bandagenda` | yes | no | the band's calendar feed (band ics): making, sharing and revoking it. The invaller's own feed is Ik → Mijn agenda (`/ik/agenda`) |
| `beheer` | yes | no | everything else that manages the band: invites, approvals, tiers, removal, reclaims, an invaller's end date, band settings, the planner's *Vereist* roles, Zichtbaarheid, Invaller zoeken (asking, picking, closing, the jam-oproep), the Podiumplan and its links, brief links, the band page and its posts and releases, money (the pot, shared costs, renting and sharing rooms, the Wie-betaalde-wat flag), spaces and connections with other bands, Boekbaar and the mediated evening's answers, Leerlijsten, resting, the Bandafspraken, exports, plan and sample songs |

**Coach** (band leader's decision C25, 22 Dec 2026; migration `coach`). A coach across bands, adults only: a popschool or course coach who hears the band, reads along and comments, but is not one of its players. Not a tier of its own but a label on the invaller tier (`members.coach`, kept only while the tier is invaller or wacht; a trigger clears it for any other tier). A coach has everything an invaller has (songs with lyrics, versions, setlists, the planner, practice, the recordings shared with the band, Overleg except *Alleen leden*, an optional last day and the Vertrek), except three rules split out of the invaller's access, and `oefenruimte`:

| rule (`may`) | lid | invaller | coach | covers |
|---|---|---|---|---|
| `stemmen` | yes | yes | no | voting on proposals and decisions (`POST /api/threads/{id}/vote`, `POST /api/convs/{id}/vote`, and taking back a vote given via the group link, `DELETE /api/threads/{id}/vote/{member}`); only lids' votes count, as before |
| `geld` | yes | yes | no | the band's pot (an invaller's own lines and *Betaald*) and the gage proposals; a coach is never a candidate in the pot's forms or on the band's side of Wie betaalde wat. Wie betaalde wat at an evening the person went to stays theirs, as for aanhang |
| `bezetting` | yes | yes | no | usual roles, a song's Bezetting, a date's line-up and *Ik neem over*; a coach is never asked to pick roles |
| `oefenruimte` | yes | yes | no | (unchanged) booking the shared rehearsal room |

A coach may make a Lesbrief of the band's set for their pupils, with only their own recordings, and changes or withdraws only the links they made (band leader's decision, 23 Dec 2026; rule `lesbrief`, a lid's and a coach's, not a plain invaller's). `coachGate` (`internal/server/tierrules.go`) refuses those routes to a coach with 403 `{coach: true}`; `/api/me` sends `coach: true` and a `may` list of `muziek` and `lesbrief`, so every control that asks `may()` hides itself. Vandaag never shows a coach a vote or *Kies je rollen*; instead one tile, **Coaching**, lists every band the person coaches with what is new since they last looked (that band's Gemist, the newest new take) and its next date, nearest first; a band's row opens that date's page, where the plan and the set come first, and the newest new take has its own line under it; Gemist leaves those bands out.

*Dates* (band leader's decision G26 Q4, 23 Dec 2026). A coach is never asked about a date and never counts (`askedRule`, `internal/store/askedrule.go`): no badge, *Nog jouw antwoord*, Begin hier ask or reminder; not among the planner's members or answers, so never in *Compleet* or a count; no clash in Ik → Mijn agenda (`/ik/agenda`); and a coached band's dates never hold them in their own band. A plain invaller is asked only for a date in their line-up (or otherwise asked for it) or up to their last day.

*Who decides.* A lid invites *als coach* (Band → Leden (`/band/leden`), *Uitnodigen als* → Coach; personal or not, with an optional last day) or changes a member's *Soort lid* to Coach. Becoming a coach from invaller or lid lowers rights and is immediate; becoming one from aanhang, or an invaller or lid from a coach, raises and follows **Nieuwe leden en invallers** like any raise (`tier_requests.coach` holds the label the request gives). A coach invite under four eyes waits as `wacht` and comes in as coach once approved.

*Under 16.* Accounts stay 16 and over (§10.5a); a teacher's pupils under 16 get the *Lesbrief* (§13), never a coach or any other account.

*When nobody maintains it.* The label is a fact a lid set, not a state that ages: without a last day the coach stays until a lid changes or removes them, as an invaller; with one, the sweep makes them aanhang or oud-lid and the label goes. The Coaching tile derives everything from the planner and Gemist.

**Who decides.** Only a lid invites (choosing the tier on the link),
approves joins, changes tiers, removes members or changes band settings.

- *Aanhang* is immediate: an aanhang invite admits after the usual
  number check, a personal invite (§6.1) without it; lowering a tier is
  immediate.
- *Invaller or lid* depends on the band setting **Nieuwe leden en
  invallers** (Band → Instellingen (`/band/instellingen`), `workspaces.second_lid`, migration 0051):
  - *Wie uitnodigt, beslist* (one lid is enough; the **default for every
    band**, existing ones too): an invaller/lid invite admits at once after
    the usual number check, and raising a tier is immediate.
  - *Een tweede lid keurt goed* (four eyes, against one hijacked account
    letting someone in): an invite or a raise needs the OK of **one lid
    other than the one who asked** (`tier_requests`, a notice of kind
    `approval` to the other lids, Goedkeuren / Afwijzen in Band → Leden (`/band/leden`), or
    Intrekken for the asker). A join is approved at once when the lid who
    compared the number is not the lid who made the link. Otherwise the new
    member is `wacht` until a second lid approves; rejecting removes them.
  - Switching four eyes **on** is immediate. Switching it **off** again
    needs a second lid's OK through the same machinery: a `tier_requests` row
    of kind `one_lid` (member = the asking lid), an `approval` notice to the
    other lids (it opens Band → Instellingen (`/band/instellingen`)), Goedkeuren / Afwijzen there,
    Intrekken for the asker. A second lid asking for it too counts as that
    OK. Switching on again drops an open switch-off.
  - When it goes off, the open requests (joins waiting as `wacht`, raises)
    are **approved**: the band chose that one lid is enough, and each was
    asked by one. The migration leaves requests that were open before it
    as they are; a lid decides them as before.
  - The Kroniek does not log the switch: it is built from what exists
    (start, line-up, gigs, sessions, agreement, rest/wake), not from
    settings changes.
- *Edge case, one lid.* When the band has no other lid (only the asker,
  apart from the person concerned), the asker's own OK is enough, for
  joins, raises and switching four eyes off: a band of one is not locked
  out of growing. The same holds for the admin CLI (`make invite`, setup
  links): they grant lid, whatever the setting.
- The band always keeps a lid: lowering or removing the last lid is refused
  (409 `last_lid`).

**Enforced on the server, default deny.** `internal/server/tiers.go` lists
the routes each tier may call (`aanhangRoutes`, `personalRoutes` for
`wacht`, `lidOnly` for everything that manages the band); `auth` answers 403
for any other route, so a new endpoint is closed to aanhang until someone
adds it on purpose. On the allowed routes the data is filtered:

- *Agenda* (`/planner`): aanhang gets confirmed gigs (`optreden`, `bevestigd`) only, never an optie or
  voorstel (band leader's decision, 18 Dec 2026; also their changes, the unseen badge and
  search), no note, no availability
  grid, no other members' answers, and `setlist_titles` (titles, never a
  song body or setlist note); the unseen badge counts gigs only; `MyAgenda`
  (Ik) likewise, and the personal `.ics` feed carries only their confirmed gigs (§7.0.1).
  Each gig on their Agenda is whole (W32): the draaiboek's public part already in the planner
  shows as the doors and the address (load-in, soundcheck and curfew stay off the row); *Kom je?*
  (`rsvp: {mine}`) only on a gig the band shared with the aanhang or the hub as a scene event,
  answered as the scene RSVP as publiek (*Ik kom*, then *Je gaat* with *Toch niet*); *In je agenda*
  is that gig alone (`GET /api/planner/events/{id}/ics`: the feeds' UID, stripped as the feed,
  a confirmed gig only for aanhang); and `watch`, the night's one watch link (`/kijken/{key}`),
  only while Live is on for an audience they belong to (a past gig once a stream of it started).
  Nothing to maintain: every part derives from the draaiboek, the scene sharing and the Live block.
- *Recordings*: `visibleSQL` / `CanSee` give aanhang only band takes marked
  `for_aanhang` (set with `PUT /api/recordings/{id}/aanhang` by the uploader
  or a lid); no sources, rounds, drafts or condensed children.
- *Overleg*: `CanSeeConversation` (scope table above) and no anchored
  conversation for a non-full tier; cards resolve to `gone` for aanhang
  except recordings they may hear; aanhang cannot open internal channels or
  proposals, nor post cards.
- *Search, notices, live*: search returns only gigs (place, day) and
  readable conversations; notices skip spaces, shares and song work; the
  live stream filters by topic (`liveFor`) and relays nothing a non-full
  member did not already get; a recordings event reaches aanhang only when
  it is about a published take marked for them (`forAanhang`, decided on the
  server, never by their browser; W98); someone waiting (`wacht`) gets no presence
  and no band event, only their own membership changing (`bands`, let in or
  refused) and server-wide news; a tier change updates open streams at once.
- *Everything with lyrics* (songs, sheets, setlists, practice, exports,
  share/scat links, copying a song to or from another band, offline
  download) is simply not in the aanhang list. The service worker drops a
  band's cache when `/api/me` reports a tier other than lid or invaller.

**A home without a band** (band leader's decision, 18 Dec 2026). People
already on the server keep a home that depends on the account, not on the
open band's tier: the Muzikantkaart (read and edit), the Muzikanten list,
the Prikbord as the person (reading, own posts, reactions, saved searches,
answering interest), the invallerlijst opt-in and asks, *Nummers die ik ken*,
contact requests to the person, the contact switch and block list, Gesprekken
(direct pairs only) with reactions, and the
pleinen once the Muzikantkaart is on (`store.PleinReader`). `homeRoutes` in
`internal/server/tiers.go` lists them; `auth` lets such a route through for
a member whose tier refuses it, and for an account in no band at all, when
the account was ever let in (`store.HasHome`: `accounts.let_in_at`, set by
any membership in a tier but `wacht` and never cleared, migration 0130;
U32 choice 3), and then runs the handler with tier `thuis` and no band
(`homeMember`; in no band also no member id). A conversation or message
route additionally needs a direct pair of that account or a plein. A
person without a band can be asked from the invallerlijst, picked, accepted
from a prikbord reaction or reached from their card: such a first contact
opens a Gesprek of the two people only (`pairSide`, `openPairPeople`), the
person named by their name alone. Reactions are per account
(`message_reactions.member_id` optional, with the name it was given under);
a member row that goes leaves the reaction under the person. In the home a person speaks as themselves: labels carry no band,
no band post or *interest* in a band, no jam call, no *Met onze bands* pair,
and only lid/invaller bands appear on a card. Newcomers still come only by
invitation. The Afscheid page links to the home, and an oud-lid's rail shows
Overleg and Scene.

**Leaving and withdrawing** (`POST /api/band/leave`, in `personalRoutes`).
Aanhang stop following (*Niet meer volgen*, band menu) and someone waiting
withdraws (*Verzoek intrekken*, waiting screen and band menu): the member
row is removed like any non-player (no oud-lid, no afscheid), open tier
requests go with it. Lids and invallers get 409 and leave through the
Vertrek (§10.2b).

**In no band at all** (band leader's decision, 18 Dec 2026). When that was
the account's last membership, its devices stay signed in with an empty
home: `SessionMemberBand` answers `ErrNoMembership` (a member with only the
account and tier `geen`), `auth` lets only `bandlessRoutes` through (who am
I, sign-in and devices, the recovery code, linking accounts, settings with
e-mail, notifications and Spotify, Probleem melden, export, deleting the
account), the person's own Gesprekken with their counts and the bell
(`bandlessGesprekRoutes`, §10.10), and a live stream of what is sent to the
account itself (no band, no presence); for an account ever let in also the
whole home above (`/api/me` says `home`); 403 for the rest; the header has no search, and
`/api/me` carries no band. The app shows Ik, Overleg with the Gesprekken
(and the pleinen, with a home), Scene and Ik → Muzikantkaart (`/ik/muzikantkaart`) with a home,
and a page that says how to get back: an invite link from a lid, or *Aanhang worden* on a band's
public page. An invite or a page request joins the same account. A lid
removing someone's last membership still signs them out.

**Aanhang worden** (the public band page, §6.6). The public page's fans
section has a button to `/aanhang/{slug}` (`web/src/app/fanjoin.ts`); `GET
/api/fan-requests/form?band=` and `POST /api/fan-requests`
(`internal/server/fanrequests.go`) carry the same guards as Band aanvragen
(§6.4): proof of work with a minimum age, a hidden field, three requests per
client a day, plus at most 20 open page requests per band. A closed join
(paused, growth refused, invite review) answers 423 with the reason. Signed
out, the request makes an account and signs the browser in; signed in, the
account gets a member in the band. Either way the member is `wacht` with a
`tier_requests` row (`via = 'page'`, the person's note, no asker; migration
0100). Any one lid approves or rejects it in Band → Leden (`/band/leden`); switching four
eyes off does not auto-approve page requests. Unknown, off and refused pages
answer the same 404; an existing member gets 409 only when signed in.

`TestAanhangNeverGetsLyrics` walks every `/api` route registered in the
server (parsed from the source, ids 1–8) as an aanhang member of a band
whose songs, setlist notes, gig notes, messages and cards carry marker
words, and fails if any response contains one.

### 10.4 Pleinen (scene channels, Dec 2026)

**Starter set** (P0-44). `POST /api/admin/pleinen/starter {moderator, pleinen}` (admin only,
`server/pleinstarter.go`) opens up to 12 instrument or topic pleinen with one first moderator, under a
lock, skipping any title that already exists (case-insensitive, any state). The client sends the titles
in the admin's language (`web/src/app/pleinstarter.ts`); nothing is stored about the set itself, so the
offer in Beheer is derived from which titles exist.

**Café.** Every musician automatically belongs to one national forum. The account can mute its unread dot, digest and notifications without leaving. Migration 0148 pins the read-only rules and the introduction topic. Regions belong on topics. An admin can transfer an existing regional conversation to a locked topic in the Café, keeping message and conversation ids.


**A newcomer's first post.** A personal message in a forum conversation
during probation carries only a `new_here` flag. The first such message
can notify the account's inviter. The first topic schedules a single
`plein_held` check in the same transaction. After 24 hours the forum sweep
checks for a visible reply by another person and resolves the current
moderators of that forum (including administrators for the Café).
Prompts use account reply notices, marked `first-post` or `unanswered`.
They respect quiet hours, blocks, mutes and the current conversation
audience. The bell, push and mail carry no excerpt or topic title.
Removing the post, losing access or answering a pending question also
retires the corresponding prompt.

**Forum news.** The signed-in pleinen response also returns a personal list of unread topics.
It contains title, author label, time and routing IDs, never a post body or follower list.
Only a musician who can read that plein receives an item. Following a topic works
independently of joining its plein. A reply is new after the account's read mark.
A Café opening post is new even without a follow, unless the reader opted out
or muted the Café. A later reply by itself does not surface that post again.
The Inbox and Voor jou use these same items. Opening the conversation in
the Scene updates the existing account read mark.

Pleinen are the scene's channels, for signed-in people only (SOCIAL.md §6). A plein is a `pleinen` row (migration 0035) with its
own `spaces` row (no `space_bands`) and one channel conversation in it; the
store reads that conversation as scope `plein` (`ScopePlein`, `Conv.Plein`),
so the whole chat machinery (composer, replies, reactions, edits, unread,
live sync, cards) is Overleg's, with the rules below on top.

- **Kinds:** `regio` (a region of the one list, `server/regions.go`, stored
  as its id; pleinen made before stored the city name, which `regionKey`
  maps to the id on read and on edit; the title defaults to the short label,
  "Utrecht"), `genre`, `instrument`, `onderwerp`.
- **Making one.** An admin picks the first moderator in Beheer → Moderatie → Pleinen (`/beheer?tab=moderatie&view=pleinen`). Any musician
  past probation may propose a plein (`POST /api/pleinen/propose`), becoming
  its first moderator on approval. The proposer sees the decision and note.
  Migration 0149 moves existing moderators to their accounts. A forum has
  one to five people in `forum_moderators`. Changing or resting a band
  confers no authority on other members. Server admins moderate everywhere.
  Only a member ID or the negative ID of a visible musician card appears
  alongside a moderator's name. Account IDs stay on the server.
- **Editing.** A moderator can change the title and description through
  `PUT /api/pleinen/{id} {title?, about?}`. Audience, kind, region and state
  stay admin-only (`PUT /api/admin/pleinen/{id}`, fresh sign-in).
  Only the proposer can change all fields of a pending proposal
  through the same route; others get 404, and a decided one is closed.
  `Store.EditPlein` writes one `plein_log` line per save ("bijgewerkt:
  titel gewijzigd van “X” naar “Y”; omschrijving …"), renames the
  conversation and space, and the admin route also writes `admin_log`; the
  change pings `/api/pleinen` so open plein pages update their header.
- **Audience: musicians only** (band leader's decision, 20 Dec 2026: the
  Scene's forum). Lid and invaller of any band read and write; from any
  other band tab (aanhang, or the person in their home, store.TierHome) a
  musician account-wide: lid or invaller in any band, or the Muzikantkaart
  on (`Store.Musician`, `Store.PleinReader`; the Scene is the account's); otherwise not in lists and 404 on the
  conversation. `wacht`: nothing. The audience column is always
  `muzikanten` (migration `0143_plein_musicians` retired `iedereen`; the
  API refuses it with 400). One rule in `CanSeeConversation`; `TierSees`
  covers the scope; the routes are in `tiers.go`. `/api/me` carries
  `musician` for someone who is not lid or invaller but has the card on.
- **Who speaks:** a post is made by the member of the tab's band and shows
  "Naam · Band", or the band itself (`messages.as_band`, lid only; the
  author id is hidden from others). Pictures (16 Dec): a message carries
  `pic`, a message-scoped URL (`GET /api/pleinen/{id}/messages/{msg}/avatar`,
  `private, max-age=300`) that serves the author's band-member avatar, or the
  band logo for a post als band; initials when there is none. The route
  answers 403 unless the viewer may see the plein and did not block the
  author, and its URL holds no member or account id. Never an account picture. Nothing in the JSON reveals another band
  of the author or their account. Renaming, archiving or deleting the
  conversation through the band endpoints is refused.
- **Content:** a song card carries only title, artist, key, capo and a scat
  view (`/api/pleinen/{id}/messages/{msg}/scat`, seeded per card; rule 1 and
  2); a recording card only for a take the band put in the hub (`PUT
  /api/recordings/{id}/hub`, `hub_takes`: an *In de hub* button on a
  published take; audio through `/audio` on the plein); a gig card is promotion and follows the public agenda's rule
  (`store.PromoGig`, the same projection and the same `openbaar` rule as
  `PublicEvents`): only a *bevestigd* optreden marked **Openbaar** may be
  posted (band leader's decision, 20 Dec 2026: on the band's public page,
  or a scene event ticked Openbaar); a card whose gig stops being Openbaar
  is gone until it is Openbaar again. The picker lists the band's other
  bevestigde gigs off, with one line why and *Openbaar maken* (Band → Bandpagina (`/band/bandpagina`), the gigs; `GET /api/pleinen/promogigs` says `openbaar` per
  gig); the card shows day, part, start and the
  band's region, never the planner place or note; once *geschrapt* it says so
  (`cancelled`, "Gaat niet door"), and back to *voorstel* or *optie*, or
  deleted, it is gone. Promo cards: one per band
  per plein per 7 days (429 `promo`). Aanhang post no cards. Links go
  through `mayReach(…, "link")`, every post through `mayReach(…, "post")`
  (T's trust layer, `trust.go`; a refusal answers like `reachErr`, plus the code as a flag). `@iedereen`, `@allen`,
  `@everyone`, `@here` are refused (400 `everyone`). Slow mode: 0, 30 s,
  2 min, 10 min or 1 h between two posts of one account, moderators exempt
  (429 `slow`, `wait`).
- **Topic moderation.** `PUT /api/topics/{id}/moderation` accepts one action
  and a reason. The server checks the displayed title, plein, pin and lock
  against the current row. A move requires moderation of both open pleinen.
  Both log the move. The conversation keeps its ID, replies, followers, lock
  and read marks and drops its pin. Up to three topics can stay pinned,
  including the two protected Café guides. A lock with a matching log entry
  can be lifted. Imported archives remain read-only.
- **Moderation.** Moderators hide a message with a reason (`POST
  …/messages/{msg}/hide`). Its author sees the text, moderator and reason
  and can send an appeal through *Bezwaar maken*. Only the reference and the
  author's explanation go to the admin problem inbox. Others see an anonymous
  stub. Replies quote nothing. *Logboek* (`GET /api/pleinen/{id}/moderation`)
  shows readers the moderator, time, action and disclosed reason. Reasons
  entered before the disclosure stay private. The reader projection excludes
  reporters, rejected posts and snapshots. Only moderators (*Beheerlogboek*)
  and Beheer → Moderatie → Geschiedenis (`/beheer?tab=moderatie&view=geschiedenis`) get the original `plein_log` with snapshots.
  *Melden* sits in the topic and message menus
  (report.ts, as in every conversation; also for a post made as the band).
  A plein moderator's hide (`hidden_at`) differs from beheer's after a
  report (`mod_hidden`, §10.5: nobody sees the text, JSON `moderated`).
  A report about a message in a plein reaches its moderators too, who
  answer it on the plein (*Meldingen*, §10.5 "Moderation a place can
  delegate").
- **Attention:** no counts anywhere in the plein API (no member, message or
  unread numbers). Joining is explicit (`plein_joins`, per account); a joined
  plein shows a dot when someone else wrote after you last read it, an
  unjoined one never does. Mentions and replies notify as in Overleg, but in
  the person's quiet hours (`plein_prefs`, default 23:00–09:00) they wait in
  `plein_held` and are delivered after. *Deze week in je
  pleinen* (`store.Digest`, `GET /api/pleinen/digest`): per joined, unmuted
  plein the three topics with the newest post by someone else in the last
  7 days, one line each (topic title, who wrote, the first line), linking
  to the topic; topics a blocked person started stay out, as in the topic
  list. The pleinen page (`/scene/pleinen`) shows it folded above *Jouw pleinen*, read on
  request; the optional weekly overview (off by default) carries the same
  lines in the week in Ik and only a count-free line in mail. No numbers.
- **Live:** a post, edit or hide pings every member who may read the pleinen
  (topic `talk`, path `/api/convs/{id}`); plein settings ping
  `/api/pleinen`.
- **Without a moderator** (`store/pleinhandover.go`). When the last
  moderator loses musician access, admins receive a notice once. A plein
  stays open to musicians. An admin may close it or appoint a musician
  (`PUT /api/admin/pleinen/{id}/owner {moderator}`). The Café remains under
  server administration. Moderators can select people from the current
  roster, their own band and people who have posted in their own name.
- **Overdragen.** A moderator can offer an open plein to another participant
  through `GET` and `POST /api/pleinen/{id}/handover`. Only visible personal
  contributions count. A band post cannot identify a candidate. The person
  receives a notice in their account bell and accepts or declines through
  `POST …/handover/answer {accept}`. Acceptance replaces the roster and
  records the change in the moderation log. Setting a new roster cancels
  outstanding offers.

Go `TestPleinen`, `TestPleinEdit`, `TestPleinQuietHours`, `TestOneRegionList`,
`TestPleinHandover`; e2e `pleinen.mjs`.

### 10.5 Trust: contact requests, person blocks, Melden, probation

The social layer (docs/SOCIAL.md) reaches people outside
one's own bands, so every social write asks one hook first:
`mayReach(ctx, from, to, action)` in `internal/server/trust.go` (accounts;
`to` = 0 when there is no single target). Actions: `contact`, `post`,
`jam-signup`, `rsvp`, `channel-create`, `link`. It answers nil or one of
`errBlocked`, `errProbation`, `errFrozen`; `reachErr` writes
403 `{error, reach, message}` with a Dutch message. Blocked reads
neutrally ("Dat lukt niet bij deze persoon"), so it does not leak.
Migration 0032.

- **Contact requests.** A stranger (no shared band, no shared space) sends
  one message of at most 500 characters (`contact_requests`; 5 a day; one
  open request per pair). Players can reach someone who chose to be
  findable on a listed band’s page (Ik → Instellingen → Contact en blokkeren (`/ik/instellingen#privacy`), off by default), or
  the holder of a visible musician card. The recipient gets a notice
  (`account_alerts` kind `contact_request`) and decides at the top of
  *Alle gesprekken* (`GET /api/contact`). The account’s home in no band
  allows an answer, withdrawal of one’s own requests, and managing the
  contact switch and blocks. Its `/api/me/privacy` response omits messages
  and busy names. Sending an ordinary request still requires a player.
  In no band *Accepteren* opens the personal conversation directly.
  Players choose how to go on (§10.10). *Alleen wij tweeën* (the default)
  opens a 1-on-1 Gesprek, *Met onze bands* opens (or reuses) a space between
  the two bands; either way the request is the first message. The sender
  sees which (`conv` on an accepted request = the Gesprek, else `space`);
  *Negeren* closes it silently. *Blokkeren* blocks the person.
  In both cases the sender still sees "verstuurd". A request to someone who blocked the sender is
  stored as `dropped` and answered 201 like any other. Closed
  contact (the switch) is said honestly (403 `closed`).
- **Koffie?** Migration 0151 adds a personal purpose, a display name and
  an optional time preference to `contact_requests`. `POST /api/contact/koffie`
  accepts one visible musician card, a named player on a jam (event and RSVP),
  a visible co-player on a shared stage (event and member), or a mutual
  introduction on a short-term call. The other members of an interested
  band cannot use that introduction. The server checks the musician role,
  probation, blocks and contact settings. The receiver sees the name and a
  link to the sender's card while visible. The note permits 180 characters,
  excluding digits, links and email addresses. Users agree on a place later.
  Sending and checking the limits are one statement. Three unanswered
  invitations in 14 days fill the allowance, including silent refusals and
  dropped requests. The same person cannot be asked again within 30 days.
  After 14 days unanswered invitations disappear from both inboxes. Accepting
  opens a personal conversation with the invitation and its purpose. Only
  the recipient can report the pending request.
- **Person blocks** (`person_blocks`): account level, next to band blocks
  (§10). The blocker picks a member ("Naam · Band"); the block holds the
  account behind it, so it covers that person's other bands without the
  blocker ever learning which they are. Effects: their messages show as
  "Bericht van iemand die je hebt geblokkeerd" (body blanked on the server),
  no contact requests either way, pending ones are closed. The blocked
  person is never told. A block outlives the membership it was made on
  (migration 0103: `blocked_member` is SET NULL on delete, the block keeps
  its `blocked_account`; a detached one is lifted with
  `DELETE /api/person-blocks/0?blok={id}`).
- **Melden** (`reports`): on a message (also member and band; other
  features register kinds in `reportKinds`). The reporter picks a category
  (spam, oplichting, intimidatie, onwettig, anders), a note, and which of
  the up to 10 previous messages to send along. The server stores that
  snapshot (`snapshot_json`) at report time, checked against what the
  reporter could see; admins read only the snapshot, never the
  conversation, space or band. The reporter is never named to the person.
- **Moderation a place can delegate** (E63; migration `plein_reports`,
  `store/pleinreports.go`, `server/pleinreports.go`, `web/src/app/pleinreports.ts`).
  A report about a message in a plein (the Café included) records that
  plein (`reports.plein_id`). Its moderators, except the reported person,
  get a bell notice (`scene_notices` kind `plein`, what `report`; bell only,
  no push or mail, as Beheer's own queue) and a *Meldingen* button with the
  open count on the plein (`GET /api/pleinen/{id}/reports`). The panel pins a
  short moderator guide (never say who reported; hide with a reason the
  writer sees; leave doubt, unlawful content and under-16 to beheer; every
  choice is logged) above the open reports: what the reporter sent along,
  never who. *Verbergen* is the plein's own hide (`hidden_at`, reason to the
  author, *Bezwaar maken* unchanged); *Geen actie* closes it; both go into
  `plein_log` (`POST /api/pleinen/{id}/reports/{report}`). Categories
  *onwettig* and *jonger16* stay with beheer: a moderator may hide the
  message, the report stays open. Beheer → Moderatie → Gemeld (`/beheer?tab=moderatie&view=meldingen`) still lists
  every report, labelled with its plein; its count (and the Overzicht badge)
  leaves out the ones a plein's moderators answer. With no moderator but the
  reported person, a plein's report is beheer's. **The Café's moderators**
  (`forum_moderators`, zero to five) are chosen by an admin only, in Beheer
  → Moderatie → Pleinen (`/beheer?tab=moderatie&view=pleinen`; `PUT /api/admin/pleinen/{id}/moderators`); they
  hide, set slow mode and answer reports, they never rename or hand over the
  Café. With none, beheer moderates it. Nothing changes when nobody keeps
  this up: a plein without a current moderator sends its reports to beheer,
  and the Basis line (below) names the Café's moderators as they are now.
- **What is public, in Basis** (E63). One line under the Basis card of
  *Server inrichten* names what anyone can see on this server now (band
  pages and releases, musician pages, Luisteren, the Uitagenda: the same
  switches as the privacy page's modules) and who moderates (the
  administrators; a plein's own moderators; the Café's by name, or beheer),
  derived from `public` in `GET /api/admin`, with a link to
  Beheer → Publiek (`/beheer?tab=publiek`). The defaults are unchanged.
- **Moderation** (Beheer → Moderatie → Gemeld (`/beheer?tab=moderatie&view=meldingen`), `akkoord admin reports|report`):
  *Verbergen* (`mod_hidden`, the message reads "Verborgen door beheer na een
  melding"), *Bevriezen* (`accounts.frozen_until`: no social posting, the
  own band keeps working, the beheer space stays open for objections),
  *Band alleen-lezen* (the existing band status), *Afwijzen*. Every action
  sends a DSA statement of reasons to the person (`account_alerts` kind
  `mod_action`: what, which rule, the moderator's note, how to object) and
  is written to `mod_log` (Beheer → Moderatie → Geschiedenis (`/beheer?tab=moderatie&view=geschiedenis`) and `akkoord admin modlog`).
- **Invite chain.** A musician invite (§6.4) records `accounts.invited_by`; a moderation action against the invitee pauses the inviter's musician invites. `members.invited_by` records who made the band invite used;
  only admins see it (accounts in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`), `admin trust`). When two people
  invited by the same member get a moderation action, that band goes on
  invite review (`workspaces.invite_review`): new links are `held` and work
  after an admin approves them (Beheer → Toelaten → Uitnodigingen (`/beheer?tab=toelaten&view=uitnodigingen`), `admin invite`); the
  inviter gets a neutral notice (`invite_review`).
- **Probation.** Accounts are new for 14 days (accounts that existed before
  0032 are exempt; admins too): no links in shared places (space messages,
  channel names, connection notes), no contact requests, no channel
  creation, no jam signup without host approval. An admin lifts it
  (Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`), `admin trust -lift-probation`).
- **16 and older** (§10.5a). There is no age mark and no rule depends on
  age.

### 10.5a Minimum age 16

Akkoord is for people of 16 and older (band leader, 18 Dec 2026). The rule
is stated in one place, Onze afspraken (`/afspraken`); every tick links
there, and the privacy text only lists that the declaration date is kept.
Every way in that makes an account asks *Ik ben 16 jaar of ouder* and keeps
the time of that declaration (`accounts.age16_at`, unix s; migration 0097).
No date of birth is asked or kept.

- **Invitation** (`POST /api/join {token, name, age16}`): a signed-out join
  that would make an account needs `age16` (400 `{age16: true, message}`
  without, before a join request is stored); the banner shows the tick under
  the name. A device code or a signed-in join into another band asks nothing.
- **Band aanvragen** (`POST /api/band-requests {…, age16}`): the form's
  tick is required and checked before the proof of work is spent; the
  request keeps its date (`band_requests.age16_at`) and the start code gives
  it to the new account. A request from before the rule asks the tick at
  *Band beginnen* (`age16` on `/start`; the start code stays valid).
- **Terugkoppelen**: the new account carries the old account's declaration
  (same person, vouched for by their band).
- **Accounts from before the rule** keep `age16_at` NULL; nobody is asked
  again (band leader's decision).
- **Removal.** *Melden* has the category *Jonger dan 16* (`jonger16`). On
  such a report Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`) offers *Account verwijderen…*
  (`POST /api/admin/reports/{id} {action: "remove"}`), which runs the
  person's own *Account verwijderen* (`DeleteAccount`, a band where they
  were the last lid goes read-only) and logs `remove` in the moderation log.
- **The old mark.** The *jonger dan 16* mark (0032, `members.minor`) and
  every rule built on it (contact requests, findability, the invallerlijst,
  the Prikbord, repertoire comparisons, *Nog eens samen spelen?*, moment
  cards, crew candidates, Boekbaar and mediation candidates) are gone. The
  column stays, unread by any rule, so an old mark still shows in the
  person's export (`memberships.marked_under_16`).
- Youth bands and music schools are a separate persona to work out later
  (PERSONAS R16, M3).
### Equipment loans

Migration 0086 adds one item per physical object. GET and POST `/api/gear` require an active lid in its own band. A shared room, Prikbord post or accepted space grants no access. The only room data used is a calendar date in a link. The inventory stores no location. A live change invalidates the board for full members only. Today shows actionable requests and custody. These actions require a connection.

The creator owns a personal item or manages a band item. Only the personal owner or another full member for band items can approve and hand over. A borrower cannot approve their own request or confirm receipt. Any other full member can receive it. Requests are tentative. Reservation declines overlapping requests in one write transaction. Intervals include both dates in the server calendar. An overdue physical loan blocks handover even if a later reservation has begun. An expired request or uncollected reservation lapses without a job.

The latest revision for the item guards every operation. Each changed item or loan row has a full snapshot with its previous revision, including automatic cancellations. Removal, demotion or account transfer cancels uncollected loans by that member and retires personal items. Band property can be claimed by another custodian. Outstanding physical loans stay visible until someone confirms receipt. An archived item is then omitted. Recent receipts show the latest five closed requests per active item. The full-member band export includes inventory and loans, including archived items. The account export includes only the items the member manages and their own loan requests in bands where they remain a full member.

### 10.6 The band pot and shared costs (built Dec 2026)

A ledger only, as decided in SCALE §7 and docs/SOCIAL.md: Akkoord
holds no payments and no payment links, and no bank numbers but the one a
person chooses to add for themselves (*Own account number* below). Money that changes hands
in cash or by bank is recorded as *verrekend*. Amounts are euro cents
(integers). The tables are in migration 0038 (`pot_entries`, `pot_shares`,
`shared_costs`, `shared_cost_bands`, `rooms`, `room_bands`, `room_codes`,
`room_bookings`).

**Money logic** lives in `internal/pot`, a pure package with unit tests:
- **Splits.** `Equal`, `Weighted` (largest remainder) and `Fixed` (fixed fees
  first, the rest equal; with fees only, the rest goes to the pot).
  Remainder cents go one each to the first parts in the order given. Callers
  order members by id, with the pot (key 0) first, and bands by id. So a
  split is deterministic and always adds up to the total. A loss splits the
  same way, as negative amounts.
- **Driving.** `Km(km, rate)` is km × cents per km.
- **The ledger.** `Work(entries)` processes entries by id.
  - Income: the holder received it. The net (the amount minus every cost
    entry on the same planner event, "minus costs first") is split among the
    shares.
  - Costs: the holder paid them. A cost on an event that has an income entry
    is *covered* by it (taken off the gage). Otherwise the shares bear it.
  - Verrekend: the holder paid the receiver.
  - A balance is what an account is entitled to minus what it holds.
    Positive: the band owes this account. Negative: this account still has
    to pay out. The balances add up to 0. *In kas* is what the pot itself
    holds.

**Who played.** Gespeeld does not record players and events have no
line-up. The gage form ticks the members who answered *kan* for the event's
day part in the planner, and a lid adjusts that.

**Privacy.**
- A lid sees and edits everything (all mutations are `lidOnly`).
- An invaller gets `GET /api/pot` filtered in `store.PotView`: only the
  entries they are in, with only their own share. Other amounts, holders,
  names and the creator are removed, and they see only their own balance.
  They get no summary and no CSV.
- Aanhang get nothing (default deny).
- Another band never reads a pot. Shared items show the item, its split per
  band (players or shares, amount, status, who decided) and the origin band's
  name. The origin's event id stays with the origin.

**Shared costs.**
- A lid proposes a cost on one of the band's events (or on a day) and puts
  other bands on it.
- `CostCandidates` decides which bands can be added: today, the bands that
  share a space with this band, minus blocks either way. This is the hook
  for the social-events branch, which adds an event's jam participants.
- The split is equal per band or by players. It is fixed at proposal time.
- Each band's share is a proposal in its own pot. A lid accepts it (a cost
  entry, category *gedeeld*, paid by a member or the pot, borne equally by
  the members ticked) or declines it.
- The origin band's own share keeps the event, so it comes off that gig's
  gage first.
- The origin can withdraw a proposal while no other band has accepted it.
- Deleting an accepted entry turns that share back into a proposal.

**Shared rehearsal rooms.**
- A room is a cross-band record. A band joins only with a single-use code
  (`XXXX-XXXX`, 7 days) that a lid of a member band gives to a lid of the
  other band. Blocked bands cannot join.
- When the trust layer lands, the merge adds `mayReach(…, "link")` on join
  (marked `TODO(trust)` in `store/rooms.go`).
- Each band has an agreed share, a weight that any lid of a member band can
  edit. *Huur verdelen* turns a month's rent into a shared cost split by
  those shares, once per room and month. The accepted entry goes under
  *oefenruimte*.
- The calendar holds slots per band. Overlaps are allowed and shown as
  conflicts to every band. A slot's note is seen only by its own band. Only
  a band's own slots can be removed. An invaller books and removes the
  band's slots (rule `oefenruimte`, §10.2), from *Oefenruimte boeken* on a
  rehearsal. With `GET /api/rooms?day=YYYY-MM-DD` she sees the room, its
  bands and the agenda but not the rent or the shares (`roomFor`). Renting,
  shares, codes, leaving and the room's list are a lid's.

**Exports.**
- `GET /api/pot/export?year=` (lid): CSV with semicolons and decimal commas,
  a UTF-8 BOM, one row per entry and a column per account with its share.
  Cells that start with `=`, `+` or `@` are quoted as text.
- The year summary (in `GET /api/pot` for a lid): income, costs per
  category, result, km, gigs, and each account's share of the result. It is
  printable and carries no tax advice. It links the Belastingdienst page
  "Bron van inkomen", checked 16 Dec 2026:
  https://www.belastingdienst.nl/wps/wcm/connect/bldcontentnl/belastingdienst/zakelijk/winst/inkomstenbelasting/wanneer_bent_u_ondernemer_voor_de_inkomstenbelasting/bron-van-inkomen
  ("Activiteiten in de hobby- of familiesfeer leiden niet tot een bron").

**Verrekenen: one running balance per person per band** (band leader,
22 Dec 2026; migration `0211_settlements`, `internal/store/settle.go`,
`internal/pot/running.go`, `web/src/app/potsettle.ts`).
- **The balance.** Per member (and the pot, key 0): the ledger's balance
  above, plus the band's own Wie betaalde wat (§10.7: an expense whose payer
  and every participant are band people, lid, invaller or a removed member,
  never aanhang or wacht; a Betaling between two band people that counts,
  unless the two share a cost outside this band, which it then settles in
  §10.7),
  plus the transfers marked Betaald. It runs on across gigs (gage with an
  invaller's fixed fee, K49), costs (K44, room rent, shared costs) and
  outings, and across years. It is derived on every read (`pot.Running`),
  never stored. `GET /api/pot` sends it as `balances` (with the parts `wbw`
  and `paid`) and the kas after transfers to and from the pot.
- **The fewest transfers.** `pot.Fewest`: the minimum is n − g, where g is
  the largest number of groups of people whose balances add up to zero.
  Up to 14 people with a balance it finds those groups exactly (subset
  search); beyond that the greedy `pot.Settle` (at most n − 1). Within a
  group the largest debt pays the largest credit, ties by key, so the
  suggestion is deterministic. The pot pays out no more than it holds (the
  kas after transfers): its debt beyond that is left out of the suggestion
  and runs on, owed to the people it would have paid
  (`pot.FewestFromPot`). Sent to a lid as `money.suggestion`.
- **Sending or letting it run on.** A lid taps *Zo verrekenen*:
  `POST /api/pot/verrekenen {transfers}` with the suggestion it saw; the
  server recomputes and answers 409 with the current state when the
  balances moved, so nothing stale is sent. It replaces earlier open
  transfers. *Laat doorlopen* sends and stores nothing.
- **Betaald.** A `settlements` row is `open` until its receiver marks it
  (`POST /api/pot/settlements/{id}/paid`; for the pot any lid); the payer
  and others get 404. Only a `betaald` row moves the balance. A lid
  withdraws an open row (`DELETE`); a paid row stays. Bell notices (kind
  wbw, `scene_notices.workspace_id` the band): `verrekenen` to both sides
  when sent, `betaald` to the payer; the bell line carries the band and the
  amount, never a note, and opens that band's Pot. Push and mail (kind
  *Wie betaalde wat*) have their own fixed lines in the recipient's
  language, titled *Verrekenen*: "{band} verrekent: er staat een
  overboeking met jou klaar" and "{band} zette je overboeking op Betaald",
  without the amount; they open `/b/{slug}/band/pot`.
- **When nobody keeps it up.** The balance is derived, so it is never out
  of date. An open transfer nobody marks stays "wacht tot … Betaald zet"
  and the debt stays in the balance: an unconfirmed transfer is never shown
  as paid. When the balances change after sending, the card says the open
  transfers no longer bring everyone to zero and offers *Opnieuw
  verrekenen* (`money.stale`: after the open transfers something could
  still be settled).
- **Privacy.** A lid sees every balance and transfer. An invaller sees only
  her own balance and the transfers she pays or receives, with the other
  side's name (she needs it to pay or to know who pays), no suggestion.
  Aanhang get 403. No payment link and no payment processing.
- **Own account number** (E53; migration `0233_account_iban`).
  Optional, per account (it holds in every band and in Wie betaalde wat):
  *Jij in {band}* → *Rekeningnummer* (`/ik/profiel#prIban`, in the tab *Ik als muzikant*), an
  IBAN checked on form, the country's length and mod 97 (`pot.NormIBAN`,
  `ibanpure.ts`), and an optional *Ten name van* for the bank's name check.
  `GET`/`PUT /api/me/rekening`; an empty IBAN removes it. Only the read
  handlers add it (`store.PotPayTo`, `WbwPayTo`), never the views other code
  uses: on an open transfer, `pay_to` (or `no_iban`) for its payer only, and
  for every lid when the pot pays; in Wie betaalde wat for a person the
  viewer owes. The receiver, other members, invallers who do not pay,
  another band, `/api/members`, `/api/me`, notices, public pages, the band
  export and another person's export never get it. The payer sees *Maak het
  over aan {naam} in je eigen bankapp*: the number, the holder, the amount
  and a description (*Verrekening {band}* or *Wie betaalde wat*), each with
  *Kopieer*; no link to a payment service. A receiver who is owed an open
  transfer and has no number sees *Zet je rekeningnummer erbij* (`ask_iban`);
  a payer whose receiver has none sees *{naam} heeft geen rekeningnummer
  ingevuld. Vraag het even.* When the receiver adds, changes or removes
  it, an open Pot follows without a reload: a `pot` *changed* event (no
  number in it) goes only to the receiver's own pages and to whoever would
  see the number, the payer of each open transfer to them and every lid when
  the pot pays them (`store.IBANAudience`); each page reads its Pot again.
  Wie betaalde wat has no live refresh and shows it on the next open. The
  person's own export has it
  (`bank_account`); deleting the account clears it; linking accounts keeps
  the one into which is linked, or takes the other's. When nobody keeps it
  up: it is the person's own statement, shown as typed with their name, and
  only next to a debt that exists; a closed account is corrected by the
  owner (or the payer's bank warns on the name check).
- **A seat merge** (account link) moves the sides; a transfer between the two merged hats
  nets out and is deleted.

**Tests.**
- Unit: `internal/pot` (equal, weighted, fixed, km, remainders, the gig
  ledger; `TestRunningAddsTheBooks`, `TestFewest*`).
- `web/src/app/potmoney.test.ts`: euro parsing and formatting;
  `potsettle.test.ts`: the Verrekenen card in each state.
- Go: `TestPotGigSplitAndExport`, `TestPotPrivacy`,
  `TestSharedCostAcceptance`, `TestRoomRentAndBookings`, `TestVerrekenen`,
  `TestVerrekenenThePot`.
- e2e: `pot.mjs` (Verrekenen with an invaller), `wbw.mjs` (the band stand).

### 10.6b What the band needs from a room (built Dec 2026)

A fixture-only extension to the date page compares two synthetic rooms against
headcount and equipment. An empty `venue_pilot` table gates the exercise.
Only a lid of the fixture workspace can record a pending phone enquiry or
confirm terms on its existing rehearsal. Nothing is sent to a provider.
The event and choice revisions guard replacement. Overlap is checked per
workspace, room and local day with half-open intervals. Only the reviewed
place and start reach the calendar. No payment is implied. The cost form
can attach one advance or one pot entry in the ledger write transaction.
Releasing a room preserves expenses and any newer manual location.


For rehearsals and gigs the list is derived on every read by
`store.DeriveNeeds` (`internal/store/needs.go`, pure, table-tested) and never
stored. Three sources feed it, each kept in one place:

- **Who comes:** planner answers for the event's day part (a stale *kan*
  weighs as *misschien*, as in Bezetting), plus substitutes found for the
  event (`invaller_requests` state `found`). *Kan* counts; *misschien* is a
  separate number; *niet* and no answer are left out.
- **What they play:** the union of assigned parts in the evening's Bezetting
  (`ListSongRoles` for the event); without agenda or set, the member's *Vast*
  roles.
- **What a role needs:** the band profile `band_needs` (one JSON body with a
  rev): `{roles: {role: [{k, n, l}]}, extras: [...]}`. Kinds are a fixed
  vocabulary (`NeedKinds`: gitaar-, bas- and keyboardversterker, zang- and
  instrumentmicrofoon, DI channels, drumstel, keyboardstandaard, monitor,
  stekkerdoos, overig with a label). A role missing from the map counts
  nothing and is reported; an empty list means nothing is needed. Role words
  only pre-fill suggestions in the editor, never the derivation.

Rules: per person and line, the largest count of their roles (one mic for a
singer with lead and backings); drumstel counts once per evening; what an
attendee brings for a role (`member_brings`, their own rows only) is
subtracted, and drum parts make "drumstel zonder bekkens en snare"; profile
extras are added; the evening's changes apply last. A line whose count was
changed stays even when nobody who uses it comes (not even a maybe); it is
marked `unused` ("Niemand meer die dit gebruikt") so a member removes it.

`event_needs` holds only the evening's changes (`count`, `removed`,
`extras`, `who`, `room`, `attend`) and its own rev. Each change is one op
(`PUT /api/planner/events/{id}/needs {rev, op}`); a stale rev returns 409
with the current list, and the client re-applies the op unless the same line
changed. Without its own row, a rehearsal starts from the latest earlier
rehearsal that has one: extras, removed lines and counts carry over; room
answers, who-brings and attendance overrides do not. `asked_json` keeps the
copied text and a snapshot of the asked counts; the response lists
*changed_since_asked* in Dutch without names. Nothing of this is in
`events.details`, `place` or `note`.

Gigs start without rehearsal changes or a linked rehearsal room. A gig-only
`split` operation saves the total, venue quantity, band quantity and one
carrier per line in a single revision. The remainder stays open. A carrier
who leaves the band no longer counts. The released sound crew view is
scoped to the seat and gig and shows totals by fixed kind only, with all
custom items combined under *overig*.

Shared rooms (§10.6) gain `rooms.gear_json` with `gear_rev`: what stands in
the room, one list for every band in it, edited by any lid of those bands
(`PUT /api/rooms/{id}/gear`). It holds kinds and counts only. A rehearsal is
compared with the room the band booked on that day.

**Privacy.** Band data only: lid and invaller read; lid changes the profile
and evenings; everyone their own brings; aanhang gets 403 and no live pings
for `/needs` paths. Never in the calendar feed, public pages, push payloads,
the Podiumplan link or other bands, except the shared room list. The band
export carries the profile and evening changes; the account export the
member's own brings.

**Tests.** Go: `TestDeriveNeeds*`, `TestAskedDiff`, `TestSuggestNeeds`,
`TestRoomNeeds` (permissions, revision 409, carry-over, shared-room
visibility, calendar feed). TS: `needstext.test.ts` (the copy text byte for
byte, no names). e2e: `needs.mjs`, with additions in `pot.mjs` and
`gear.mjs`.

### 10.7 Wie betaalde wat (built Dec 2026)

Who paid what at an event, for the people who were there, from any band:
"Pizza na de jam, € 48, betaald door Sanne". A ledger only, like the pot:
Akkoord moves no money, links no payment service (no Tikkie, no payment
links) and stores no bank numbers beyond a person's own optional one (§10.6,
shown to whom they owe). Store: `internal/store/wbw.go`; server:
`internal/server/wbw.go`; sums: `internal/pot/wbw.go`. Migration
`0048_wbw.sql`.

**Where (band leader, 16 Dec 2026).** Adding an expense is an action on the
event itself: a *Kosten* section on the planner event and on the scene event
page (open jam, open repetitie, gig). The balances are personal and live
under **Ik → Wie betaalde wat (`/ik/wiebetaaldwat`)**, next to Mijn agenda,
not under Band → Pot (`/band/pot`) (the pot is the band's books; it links here). A bell
notice goes out when someone adds an expense with you in it, or records or
answers a Betaling.

**At no event (J36).** Strings, a taxi: Ik → Wie betaalde wat (`/ik/wiebetaaldwat`) has the same
Uitgave form, with *Bij welke avond?* (*Geen avond* by default, or one of the
acting band's evenings of the last 60 days) and, at none, the day it was paid
(up to today). At no event the acting band's lids and invallers may be ticked;
`event_id` stays NULL and the label is "day · band" (`GET /api/wbw/free`,
`POST /api/wbw/expenses`). Aanhang add costs only at an event they went to.

**Expense.** Paid by one person (`payer`, a member) for a set of ticked
participants, at one event (`event_id`, with the event's label kept for when
the event goes).
- *Naar gewicht* (default): a weight per person, 0, ½, 1, 2 or 3, stored in
  halves (0..6); equal by default (1 each). Split by `pot.ByWeights`: every
  part its floor, the cents left to the largest fractional parts, ties to the
  lower member id. Amounts are integer euro cents; the parts always add up.
- *Precieze bedragen*: an amount per person; they must add up to the total.
- The amount per person is stored with the part when saved (`wbw_parts.amount`).
  The client shows the same split live (`web/src/app/wbwmoney.ts`, the same
  algorithm, pinned by `wbwmoney.test.ts`).

**Who may be ticked.** At event e: the host band's lids and invallers, and
everyone with an accepted answer (`event_rsvps.status = going`) on it, from
any band. One hat per person (the host band's first). The person filling it
in must be one of them (`WbwAttendee`), and must be the payer or ticked. No
one with a person block either way with the payer or with the person filling
it in (the candidates list leaves them out quietly; a save with one is 403).
- **Aanhang:** not through membership. An aanhang member who went to the
  event (an accepted publiek answer) was there and may be ticked or fill in.
  Their tier gate (server/tiers.go) admits the `/api/wbw` routes; the
  handlers refuse anyone not at the event (404).
- **Wacht:** never (not a candidate, and the gate admits nothing).
- **Naar de pot:** a lid may book an expense to their band's pot instead
  (a band cost): it becomes a pot *kosten* line paid by the payer (a member
  of that band) and borne by the pot, so the pot owes it back (§10.6). Then
  nothing is split here. The evening shows a reference to each current
  cost in its own band's ledger, only to a lid of that band. No reference
  crosses a band boundary. The single form offers an advance or a band
  cost, keeping payer, description and amount while switching. Selecting
  the event in Pot shows its costs and the member's visible advances.
  Repeating a description and amount needs explicit confirmation.

**Visibility.** An expense only to its payer and participants (by account:
any hat of theirs). Not to someone the payer or its creator blocked (they
keep the balance, which is needed, but not the entry). Non-participants get
404 on the event's Kosten and see nothing in their overview. Account ids
never leave the server: the other side is always the member it was ticked
as.

**Balances.** Pairwise and running, across events: for each expense, every
participant owes the payer their part. Except the band's own money (E52,
22 Dec 2026): an expense whose payer and participants are all band people of
one band (lid, invaller or removed, not aanhang), and a Betaling between two
of them who share no cost outside that band, count in that band's running balance (§10.6, Verrekenen) and not
here; the overview lists the viewer's stand per band (`bands`, non-zero, lid
or invaller now) with a link to that band's Pot, the total includes them, and
the red flag and its suggestions look only at the rest. Such an expense
carries `in_band` in the list. My balance with a person (the member
I saw) is the sum over expenses and Betalingen between my account and theirs;
the overview lists only people with a non-zero balance and the total. No one
is made to settle.

**Betaling.** "X betaalt € Y aan Z": either side records it with someone it
has a history with (not with someone who blocked it). It moves balances at
once; the other side answers *klopt* or *klopt niet*. A disputed one
(*klopt niet*) does not count until the recorder removes it. Recording only
moves balances.

**Red flag.** A lid sets the band's threshold (`workspaces.wbw_red`, default
€ 30; 0 = off; *Rode vlag* in Ik → Wie betaalde wat (`/ik/wiebetaaldwat`)). The group is the
viewer's overview in that band. When my total is at or below −threshold, the
overview flags it and suggests payments by the fewest-payments algorithm
(`pot.Settle`: the largest debt pays the largest credit, ties by key) over my
balances, keeping the ones I make; each fills in a Betaling. Anyone who owes
me at least the threshold is flagged too, with "Betaling invullen".

**Edits and removals.** Only the payer or who filled it in, on the current
`rev` (409 otherwise). Each create, edit and removal is a `wbw_log` row
(who, when, amount and people count); the people involved see "Aangepast
door …" and the history. A removal keeps the line, struck, "Weggehaald door
…", out of the balances.

**Routes.**

    GET    /api/wbw                           overview (balances, red flag, suggestions, Betalingen, expenses)
    PUT    /api/wbw/threshold     {cents}     lid
    GET    /api/wbw/events/{id}               Kosten of an event (404: not there)
    POST   /api/wbw/events/{id}/expenses      {description, amount, mode, payer, parts, pot}
    PUT    /api/wbw/expenses/{id}             {…, rev}
    DELETE /api/wbw/expenses/{id}
    POST   /api/wbw/payments                  {other, i_pay, amount, note}
    POST   /api/wbw/payments/{id}             {ok}: klopt / klopt niet
    DELETE /api/wbw/payments/{id}

**Tests.**
- Unit: `internal/pot` `TestByWeights`, `TestExact`, `TestSettle`;
  `web/src/app/wbwmoney.test.ts`.
- Go: `TestWieBetaaldeWat` (split, remainders, exact mode, cross-band jam
  candidates, visibility, balances across events, edits and the log,
  Betaling klopt / klopt niet, red flag with suggestions, blocks, removal,
  naar de pot, notices).
- e2e: `wbw.mjs`.

### 10.8 Browser notifications (built Dec 2026)

Band leader's decision, 16 Dec 2026: browser notifications, with Web Push as
an opt-in, documented exception to AGENTS.md rule 5. Client:
`web/src/app/notify.ts` (and `web/sw.js`); server: `internal/server/push.go`,
`internal/store/push.go`; crypto: `internal/webpush` (stdlib only: ECDH
P-256, HKDF-SHA-256, AES-128-GCM, ECDSA P-256). Migration `0050_push.sql`.

**The setting.** Ik → Instellingen → Meldingen (`/ik/instellingen#meldingen`) → *Meldingen op dit apparaat*: off by
default, per device (`localStorage['akkoord.notify']` = `{on, kinds}`, never
the account). Turning it on calls `Notification.requestPermission()` on that
tap only. The device offers the following kinds.

- *talk* covers mentions and replies plus direct messages in one-on-one
  Gesprekken. The recipient can mute a Gesprek. The bell groups bursts as
  described below.
- *mededeling* reaches even a muted band or channel.
- *requests* covers stand-in and availability requests, approvals,
  leerlijst changes and jam signups.
- *events* covers changes to upcoming dates.
- *wbw* covers expenses and payment confirmations.
- *datum* (Kun je op een datum?, E13) covers a date ask: a new
  appointment asking the members it waits for, and a bandmate's Herinner
  for it. On by default (band leader's decision, 22 Dec 2026: "Datumvragen
  standaard aan"), with Kan and Kan niet in the notice (below).
- *reminders* covers unanswered votes.
- *volgen* covers releases, premières and live streams by bands and
  musicians you follow. Each broadcast gets its own notice on first signal.
- *beheer* is visible only to admins and covers the conditions in §6.4.

A new device starts with *reminders* and *volgen* off. Devices and mail
addresses still at the old default got *datum* once (migration
`0203_date_ask_default.sql` for the server's copies, `notify.ts` for the
device's own); a choice made by hand stays as it was. The remaining
available kinds start on when the user enables notifications.
Never moment cards, the weekly digests, shares, takes or anything
promotional: those notice kinds have no alert.

**Quiet hours.** One local interval per account (initially 23:00–09:00)
defers push, open-tab alerts and notice mail. The browser supplies its zone
when saving, with a fixed offset for older choices and servers without zone data. The bell remains available.
A tab reads the delay on the first notice and rechecks when it expires.
Push holds only notice tags in memory and rechecks the audience, unread
state and device choices. Security mail and server shutdown remain immediate.

**One text, made on the server.** `alertOf` (push.go) turns a notice of the
bell (`store.AccountNotices`, the same audience rules) into
`{kind, title, body, path, tag}`: the band (or Akkoord) as the title, one
line in the recipient’s selected language ("Anna noemde je in Algemeen" in Dutch), the in-app path with
`/b/{band}`. Never lyrics, never message text, never an excerpt. User-written
words appear in two places only: an expense's description, and the place of a
moved date. A moved date says where it is now, read from the event at send
time, so a mail or a lock-screen line is enough without the planner: "De
repetitie van 7 januari is verplaatst naar vr 8 januari, 19:30, Oefenhok
Noord" (the weekday, the day, the start or the day part, and the place; never
the note). The place may appear because it is the one every recipient already
sees on that date in the planner, and the alert goes only to them; it stays
out of every other line, and the Weekoverzicht never names places (§10.15).
The bell says the new day too ("… is verplaatst naar za 14 feb", the weekday,
day and month in the reader's language), so its list matches the mail without
opening the date. `GET /api/notices`
carries each notice's `alert`, so the open tab says the same as a push.

**One path per notice** (A1 2C). Where a notice lands is decided once, on
the server, by one table (`store.NoticePath`, `internal/store/noticepath.go`)
and kept on the notice (`notices.path`, `scene_notices.path`, migration
`0269_notice_path`, written at the notice's first read; a trigger clears it
when the notice is refreshed in place, a follow notice that points at the
latest live release keeps none). `GET /api/notices` carries it as `path`
(band-relative): the bell opens it, switching to the notice's band first;
`alertOf` puts `/b/{band}` in front for push and mail; search's event hits use
the same `EventPath`. A notice that asks something lands on the answer: a
date ask on its Kom je? with the day part (`/planner/{month}?event=&antwoord=`),
a moved, changed or cancelled date on its day sheet where Kom je? is asked
again; what changed on the gig itself (its set, who plays, a shared evening's
agreement) opens its page. A comment on a take reaches its followers by push
and mail too, under *Berichten* (`talk`): who and which take ("Bas reageerde
op Repetitie die je volgt"), never the comment's words.

**Answer from the notice** (band leader's decision, 22 Dec 2026: "Kan en
Kan niet in de melding"; `internal/server/askanswer.go`). A date ask (an
availability reminder for an appointment, *reminders*) carries
`alert.answer`: `{api: /api/b/{band}/planner/availability, day, part,
actions: [kan, niet], done, other}` in the recipient's language. The
service worker shows the two as notification actions; *Kan* or *Kan niet*
sends `PUT {day, part, answer}` with that device's own session (the same
request as Kom je? in the day sheet, so the answer is the member's own and
replaces one a bandmate filled in), then replaces the notification with
what it noted ("Genoteerd: je kan op 24 december (avond).") and *Toch
anders*, which opens the day. When the request fails (signed out, offline,
the date moved) the day opens instead. A tap on the notification itself
opens the day sheet as before; Misschien and everything else stay there.
Browsers without notification actions (Safari) show no buttons: a tap opens
the day. The open tab's local notification carries the same actions. A vote
reminder has none. **A new date asks by itself**: creating an appointment
(a weekly series: its first date) sends the same notice as a Herinner to
the lids and invallers it waits for (`askDate`, `store.Remind`): never the
creator, never who already answered, an invaller nobody asked, a band whose
reminders the person muted, or across a block; it counts as that day's
ask, so a Herinner the same day sends nothing twice. Quiet hours and the
mail's batching apply as to any notice. **A run of dates is one notice**
(`askbundle.go`): pending date asks from one sender in one band, each made
within 10 minutes of the next, share one alert, "N nieuwe datums: kun
je?", without buttons. It carries the oldest ask's tag, so it silently
replaces that notification as the run grows, and opens the earliest date's
Kom je? on its day sheet, whose Volgende › walks the rest. The mail waits
until the run's newest ask is past the mail wait and sends one mail that
lists every date with its own Kan and Kan niet links. The bell keeps each
date as its own row. A single date keeps its own Kan and Kan niet. When nobody maintains it: the answer is derived from the
ask itself; a moved or cancelled date makes the request fail and opens the
day, so a stale button never writes a stale answer.

**Direct messages, once per burst** (K50, `store.addDirectNotice`).
Every message in a one-on-one makes a `dm` notice for the other person in
their account's bell (unless they muted that Gesprek or blocked the writer).
While that notice is unread, a message within 10 minutes of the previous one
folds into it: it keeps its id (push and e-mail go by id, so they do not
tell it again), points at the newest message and counts them. After a longer
pause the unread notice is replaced by a new one with the running count, so
it is told again; reading the Gesprek reads it. The alert is the other's band
as the title, "Noor stuurde je 3 berichten" and the path, never the text.
The same Gesprek gives a row in Vandaag (`/vandaag`) ("Gesprek met Noor ·
De Wolven · 3 nieuw") for everyone, with or without a band.

**A Mededeling for the band, and Stil** (K51, `store/announce.go`; band
leader's decision 20 Dec 2026, like `@all` in a chat app). Any lid or
invaller marks a message in a band's own channel (not a space, plein,
Gesprek or channel post; not a reply) as a Mededeling: *Mededeling* in the
composer toolbar puts it in announce mode (an accent border and a line
"iedereen in Algemeen krijgt een melding, ook wie het stil heeft gezet. Eén
per dag."), the send button sends it (`announce: true`). Everyone who reads
that channel but the writer gets a `mededeling` notice instead of mentions
and a reply, **whatever they muted**; the message carries `announce` and
shows *Mededeling* by its name. **The brake:** one per member per 24 hours
(rolling), a deleted one counted; the server refuses another with 429
`{next}`, `GET /api/convs/{id}` gives `conv.announce` (unix ms, 0 = now) to
who may announce there, and the button then reads *Vanaf 17:02* or *Morgen
17:02* and says so when tapped. The alert: kind `mededeling`, the band as
the title, "Mededeling van Sanne in Algemeen", the path to the message,
never its text (the bell, signed in, shows the excerpt like any notice).
Devices that chose their kinds before get the new kind once (it is on for a
new device, like *talk*); e-mail stays the person's own choice. Vandaag lists
an unread Mededeling first among the band's rows, with its first line.
**Stil** mutes: per channel (the header's bell opens *Meldingen* / *Stil* /
*Ook vermeldingen stil*, `PUT /api/convs/{id}/muted {muted, quiet}`,
`conversation_reads.muted` and `.quiet`; any band conversation, a space
channel too) and per band (Ik → Instellingen → Meldingen (`/ik/instellingen#meldingen`) → *Bandgesprekken
stil*, with *Ook vermeldingen stil* under each band, `GET/PUT
/api/talk/muted {muted, quiet}`, `members.talk_muted` and `.talk_quiet`, per
membership, aanhang too). As in WhatsApp and Slack (platform default), Stil
stops the ordinary notices (take comment, share, channel-post replies),
leaves the Overleg rail dot (`counts.unread`) and Vandaag's chat rows, and
shows quiet in the side list with its own count kept, but an @mention of
you or a reply to you still comes through; *Ook vermeldingen stil* (quiet,
only together with muted) stops those too. A Mededeling and a Gesprek
always come through. A decision thread's *Niet meer volgen* is total
(quiet), as before. Migration `0139_announcements.sql` (`messages.announce`,
`members.talk_muted`, `members.talk_quiet`, `conversation_reads.quiet`;
db.go widens `notices.kind`). Tests: Go
`TestMededeling`, `TestMailMededeling`; e2e `overleg.mjs`; reach
`lid-announce` (one-hand, 4 taps), `lid-mute-channel` (desk, 4 taps: Overleg, the channel, the bell, Stil).

**While a page is open** (even hidden): the live channel's `notices` ping
makes the page read the bell and show a local notification
(`registration.showNotification`, tag per notice) for unread notices of the
chosen kinds that came after the page loaded. No notification for the page
you are looking at (visible, focused, same path). A hidden page stays
connected and is listed as "op de achtergrond" until the away limit (UX.md,
presence states); after that it closes, or with notifications on stays
connected as `bg=1`, which presence leaves out. No external service is
involved.

**When Akkoord is closed: Web Push.** The store calls `Store.Noticed` for
every notice it writes (`notices`, `scene_notices`, approvals per band); the
dispatcher gathers them (0.8 s), re-reads each person's bell, keeps a
watermark per person (`push_marks`: the newest band and scene notice ids
already considered; the first subscription starts it at the newest, so
nothing old is sent; notices older than 15 minutes never go; the marks move
only over notices the person may see, so one its audience rule holds back,
such as a remark on a take that is still private, goes once it may be seen,
within those 15 minutes, and never before; one pass at a time reads the
marks) and sends each
new alert to every subscription of that person whose kinds include it and
whose device has no page open (`hub.sessionOpen`: that page shows it
itself). Messages: RFC 8291 aes128gcm (one record, a fresh sender key and
salt each), `TTL` 6 h, VAPID (RFC 8292) ES256 JWT with `aud` the endpoint's
origin, `exp` 12 h, `sub` the public URL. 404/410 drops the subscription;
429, 5xx and network errors retry after 2 s and 10 s, then the message is
dropped (never queued for long); 20 failures in a row drop it too. Endpoints
must be https on a known push service (fcm.googleapis.com,
*.push.services.mozilla.com, *.push.apple.com, *.notify.windows.com), so a
subscription can never make the server call anything else.

**Keys.** The VAPID key pair is made on first start and kept in
`server_settings` (`vapid_key`, the private scalar in hex); browsers
subscribe with its public key (`GET /api/push`). A new database is a new
key: devices subscribe again on their next visit.

**Subscriptions** (`push_subscriptions`): per person and device session
(`session_hash` references `sessions`, `ON DELETE CASCADE`: signing out,
*Ingelogd op* → afmelden and deleting the account remove it), endpoint
(unique), p256dh, auth, kinds, the session's coarse device label, created,
last accepted, failures. The page re-subscribes on every load while the
setting is on (`PUT` upserts by endpoint; one per session). The service
worker answers `pushsubscriptionchange`. Ik → Instellingen → Apparaten (`/ik/instellingen#apparaten`) joins push to
the session by account and session hash. Only the push ID, provider and kinds
join the public device fields. Stopping push sets `sessions.push_paused` until
the next explicit switch-on. The
account export has `push_subscriptions` (device, service, kinds, dates; no
keys); deleting the account deletes them and the watermark.

**Admin.** `akkoord admin set push off|on`, or Beheer → Inrichten → Meldingen (`/beheer?tab=inrichten&view=meldingen`) (`PUT /api/admin/push {on}`, audit log `push`).
Off drops every subscription and refuses new ones (409 `off`); the setting
then says *Uitgezet door de beheerder* and only the open-tab notifications
remain.

**New notice kinds** (0050 rebuilds `notices` with `event_id`, `day`,
`what`): `dm`, a message in a private conversation of exactly two people
(one unread at a time per conversation); `event`, an optie or bevestigd
planner event from today on that moved (day, part, start or place) or was
cancelled or deleted, for the band's lids and invallers but the one who
changed it (`what` = `moved|cancelled:<kind>`, opens the planner month).

**Endpoints.**

    GET    /api/push                 {push, key, subscribed, kinds}
    PUT    /api/push                 {endpoint, keys: {p256dh, auth}, kinds}
    DELETE /api/push                 this device
    GET    /api/push/devices         my devices with push
    DELETE /api/push/devices/{id}
    PUT    /api/admin/push           {on}
    PUT    /api/convs/{id}/muted     {muted, quiet}: Stil for this channel
    GET    /api/talk/muted           {muted, quiet}: Bandgesprekken stil
    PUT    /api/talk/muted           {muted, quiet}

**Tests.** `internal/webpush` `TestRFC8291Vector` (the RFC's Appendix A,
byte for byte, and its intermediate values), `TestEncryptRoundTrip`,
`TestVAPID` (sign and verify, expiry, wrong key, tampered signature); Go
`TestPushSubscriptionsAndDelivery` (CRUD, a fake push service that checks
VAPID and decrypts, no message text, no push to a device with a page open,
kinds, moved gig, dm, export, sign-out), `TestPushGoneRetryAndAdminOff`
(410 cleanup, 503 retry, aanhang never gets band events, admin off),
`TestPushRespectsRecordingVisibility`, `TestAlertKinds`, `TestAdminSetPush`;
e2e `notify.mjs`.

**By e-mail.** The same kinds and the same `Alert` text can also go by
e-mail, per account rather than per device, for people who confirmed an
address and chose those kinds (§10.15).

### 10.9 Prikbord and Bewaarde zoekopdracht (built Dec 2026; SOCIAL §8.1–8.2)

Scene → Prikbord (`/scene/prikbord`) sits beside Uitagenda (`/scene/spelen`) and the other Scene tabs. Bands look for
musicians, musicians look for a band, and a few more kinds of notes that
bands put on a rehearsal-room wall. Migration `0052_prikbord.sql`; store
`internal/store/prikbord.go`, routes `internal/server/prikbord.go`, UI
`web/src/app/prikbord.ts`.

**Kinds.** *Gezocht* (a band looks for someone; band only), *Beschikbaar*
(a person looks for a band; person only), *Support/co-headliner* and
*Ruimte te delen* (band only), *Te leen* (lending only, never sales or
payments) and *Les* (band or person). Gezocht and Beschikbaar carry a
**commitment** (Decision 5): *Vast bandlid* (default, first in form and
filters), *Invaller*, *Project*, *Jammen* or *Sessie*. A Beschikbaar may tick several.
Spelen lists support requests and short-term availability with the same post ids, visibility,
limits and saved searches as the Prikbord. A gig announcement can create a support post
in the same transaction. The post shares only the date, band, region, shared genres and
the separately entered request. The band can withdraw the request on the sheet. A change
of date, cancellation or deletion closes it. A member past probation can reply as the
band. Acceptance uses the shared space between the bands.
A Gezocht for a vast bandlid must say its rehearsal rhythm and may add gigs
per year and a *proefrepetitie* line. Fields are typed: instruments (one
list, `store.PrikInstruments`), region (the one region list,
`GET /api/regions`), genres, a title for the other kinds, text ≤ 600.

**Who may do what** (`prikMay`, 403 with `code` and a Dutch `message`):

| | read | band post | person post | react / Interesse | saved search |
|---|---|---|---|---|---|
| tier | anyone with a home | lid | anyone with a home | anyone with a home can reply, lid or invaller for outgoing Interesse | anyone with a home |
| probation | yes | Gezocht and Gezocht voor een avond for eligible bands | Beschikbaar | one link-free response per Gezocht, no outgoing Interesse | yes |
| frozen | yes | no | no | no | search yes |
| band ≥ 14 days | | except Gezocht and Gezocht voor een avond for approved bands or bands with an established full member | | | |
| Muzikantkaart on | | | needed | | |

*Gezocht voor een avond* (a `support` post, placed from the Prikbord's
*Plaatsen*, Uitagenda's *Gezocht voor een avond* or a gig announcement) follows
Gezocht's rule (band leader's decision, 24 Dec 2026): a band that may already
recruit (`store.CanRecruit`) posts it at once; otherwise it waits like a Gezocht.
The board's `can.avond` carries its own answer, so the *Plaatsen* menu greys it
with the same date line as the refusal.

Aanhang and former members use their personal home for the board. A
person who has only ever waited for admission cannot enter. Only a lid
can answer a support request on behalf of a band.

The first block in Scene → Voor jou (`/scene`) helps new musicians with or without a band
set up their card, post availability, switch on private stand-in matching and
introduce themselves. The account remembers dismissal or completion. During
probation, the board checks links on creation, edits and responses. Withdrawing
a response cannot be used to send a second one. An approved band is one that
used a start code from an accepted band request. Administrators and full
members whose probation was lifted count as established.

Limits: 3
open Gezocht per band, one open post per kind per person, 5 posts, 10
reactions and 10 Interesse a day.

**Visibility.** Every post records `visibility` (`server` now) and
`federable`; the schema allows `peers`/`federable=1` only for band posts,
so a person post can never travel to a peer server (SOCIAL §8, Decision 4).
Person posts are shown without name, band or photo, and never to the
author's own bandmates (05 §6.13). Blocks hold both
ways (person blocks and band blocks). A post someone reported is hidden
from them. No ratings, view counts, "who viewed you", last seen, distance
or maps.

**Expiry.** Every post expires 30 days after placing or renewing.
Owners renew with a tap, or close as *Gevonden* / *Niet meer nodig*.
Expired and closed posts leave the board; their owners still see them under
*Van mij*.

**Contact (Decision 3).**
- *A band post*: a signed-in player may react once with a short message
  (≤ 500). At 8 open reactions the post reads *vol* until the band accepts
  or lets one lie. The band (leden and invallers) reads them; a lid
  decides. *Kennismaken* opens a space between the two bands with the
  reaction as its first message and records an accepted contact request;
  *Laten liggen* is silent. A reaction from someone a band member blocked
  is stored as `dropped` and answered as sent.
- *A person post*: a band taps **Interesse** (optionally showing one of its
  own live posts). The person sees "een band" with its region, genres and
  that post, never the name. Only when the person taps Interesse back
  (`mutual`) are names revealed and a space opens. Nothing is ever said to
  a band that is not answered. 30 days quiet per band–person pair after a
  withdrawn Interesse.
- **The single reveal point** is `store.openPair(from, to, body, mode)`
  (internal/store/trust.go), also used by `DecideContact` and samen spelen:
  an accepted reaction, a mutual Interesse, an accepted contact request and
  *Contact opnemen* all go through it. Whoever takes the step picks in the
  chooser (§10.10): `pair` (default) a 1-on-1 Gesprek between the two
  accounts, `bands` a space between the two bands. The ids are kept on the
  row (`conv_id`, `space_id`) so both sides get "Naar het gesprek" / "Naar
  de ruimte". For a band's reaction or Interesse the 1-on-1 is with the
  member who accepted or tapped (the other members see only that it became
  a gesprek).

**Bewaarde zoekopdracht.** A saved filter (kind, commitment, instrument,
region, genre), at most 5 per person, each pausable or deletable. It
matches **only posts placed after it was saved** (renewing is not new) and
never people; it skips the searcher's own posts and posts they may not see.
A match is a quiet `scene-prikbord` notice (`what: match`), counted into
the weekly digest; no push. Reactions, Interesse, mutual and accepted
notices push under the `requests` kind.

**Data rights.** Export carries posts, reactions, Interesse and searches.
Deleting an account deletes its person posts and searches and withdraws its
open reactions. Reports: kinds `prikbord` and `prikbord-reactie`.

Tests: Go `TestPrikbordTrustLevels`, `TestPrikbordReactions`,
`TestPrikbordInterest`, `TestPrikbordExpiry`, `TestPrikbordSavedSearch`;
e2e `prikbord.mjs`.

A match for a permanent member can lead to a normal Invaller invite. A lid explicitly creates and privately shares the bearer link. Matching confers no band access. Membership remains in effect until changed, even after the invite expires. When dropping second approval, the decision lists pending joins and promotions that will be granted immediately.

### 10.10 Gesprekken: 1-on-1s across bands and between bandmates (built Dec 2026)

Band leader's decision (16 Dec 2026, "Person picks"): when two people of
different bands get in touch after a match (an accepted contact request, a
prikbord reaction or mutual Interesse, a mutual samen spelen tick), the one
who takes the step picks **Alleen wij tweeën** (default) or **Met onze
bands**. One chooser (`web/src/app/gesprek.ts`), one line per option.

**Model (migration 0055).** A Gesprek is a channel with scope `direct`,
stored the plein way: a `spaces` row with no `space_bands`, read as its own
scope. `direct_pairs` has one row per account pair (`a_account < b_account`,
unique): the conversation, each side's member they met as and each side's
label "Naam · Band" as it was when it opened (the other person's other bands
never show). `band_space` remembers the space of "Met onze bands verder".

**The person's, not a band's (ownership step 3, migration 0116; route C).**
Authorship, reads and notices of a Gesprek and of a plein are the
account's: a message carries `author_account` and `author_label` (the name
it was written under) and no band (`messages.workspace_id` NULL; a message
with a card always has a band, a trigger refuses otherwise), read marks
are `account_reads`, and mentions, replies and the `dm` notice are
account notices (`scene_notices` with a conversation and message, in the
same bell list as the band's). So unread and mentions are the same in every
band, the message says `mine` for its writer from any band, and posting from
another band still shows "Kees" of the pair. Someone in **no band at all**
keeps their Gesprekken: the server lets an account without a membership reach
`GET /api/gesprekken`, the counts, the bell and the conversation and message
routes of its own Gesprekken (`bandlessGesprekRoutes`, `ownGesprek`); reacting
is for an account ever let in (the home, §10.2), as the person. A Gesprek ends for the other only when the account is
deleted.

- **Who reads:** exactly the two accounts (`CanSeeConversation`), in every
  band they are in (any tier but a member still waiting) and from no band.
  Search and the band's lists never hold it; bandmates get 404.
- **Side list:** Overleg → Alle gesprekken (`/overleg/inbox`) (`GET /api/gesprekken`), "Naam ·
  Band" of the other, newest first, an unread dot (`counts.directs`), also
  for aanhang members who have one. Rename, archive and delete: 403.
- **Notices:** every message is told to the other as a `dm` notice (push and
  e-mail: `talk`, "Noor stuurde je een bericht"), one per burst (§10.8, band
  leader's decision 20 Dec 2026). *Stil* on a band channel or *Bandgesprekken
  stil* never silences a Gesprek (only muting that Gesprek does), and a
  Mededeling (§10.8) is for a band channel, never a Gesprek. Vandaag (`/vandaag`) has a row per Gesprek
  with unread messages, also for band members. Live updates go to both accounts.
- **Between bandmates (K50):** *Bericht* on a member's card in Band → Leden (`/band/leden`)
  (and its long-press menu), and by a face in *Wie leest mee* of a channel,
  opens or resumes the Gesprek with that bandmate (`POST
  /api/members/{id}/gesprek` → `{conv}`): no channel, no name, no form. Only
  between lids and invallers of the open band (403 otherwise, 404 for someone
  of another band, 409 when you blocked them). It opens without a message;
  the other sees it once something is written (`Directs` hides an empty one
  from the one who did not open it). A private channel stays for a group.
- **Text only:** no cards (400), so never a song, lyrics or recording; a
  share link pasted as text is the way to show a song (and a link needs
  the account off probation, as in spaces). No `at`/`end`.
- **Met onze bands verder** (`POST /api/gesprekken/{id}/bands`, lid or
  invaller): opens (or reuses) the space between the bands the two met in
  (or, when one left it, a band they play in as lid or invaller) via
  `openPair(…, bands)`, posts a short system note in the Gesprek, and links
  to it from then on. The Gesprek stays theirs.
- **Blocks:** the blocker no longer sees it (list, 404); the other keeps it
  read-only (posting 403 `reach: blocked`, as everywhere). Band blocks
  refuse a new one. Unblocking brings it back.
- **Melden** works as on any message. **Probation:** the same contact rules
  as before (no links on probation).
- **Data rights:** export holds `gesprekken.json` (the whole Gesprek, both
  sides: it is yours too). Deleting an account clears that person's messages
  in their Gesprekken and closes them for the other ("gebruikt Akkoord niet
  meer", 409 on posting).

Tests: Go `TestGesprekPrivacyAndLife`, `TestGesprekFromPrikbordAndSamen`,
`TestBerichtBandmate`, `TestBerichtPushBurst`; e2e `gesprek.mjs` (and the chooser in `trust.mjs`, `prikbord.mjs`,
`samenspelen.mjs`).

### 10.11 Invaller zoeken, the invallerlijst and the jam-oproep (built Dec 2026; SOCIAL §8.3, §8.7)

Band leader's decision (16 Dec 2026, SOCIAL §8, Decisions 1): the planner is
used for **opted-in invallers only**; free/busy on that one date decides who
is asked; the band sees only people who tapped *Kan*, never "bezet" or which
band; at most 3 dates per band per week. Code: `internal/store/invaller.go`,
`internal/server/invaller.go`, `web/src/app/invaller.ts` (migration 0056).

**The list (opt-in).** Ik → Muzikantkaart (`/ik/muzikantkaart`) → *Invallerlijst*: a switch per
instrument ("Beschikbaar als invaller: basgitaar"; the card's free-text
instruments suggest rows, *Ander instrument toevoegen* adds one), the region
from the one list (stored on the Muzikantkaart, which may stay off), *Ook
last-minute (binnen 48 uur)*, and with more than one band "Je reageert als"
(the hat member answers and is named). All off by default
(`invaller_optin`, `invaller_instruments`). Frozen
accounts cannot switch it on (403 with the reason, shown in the section) and
are never asked, even if they were on the list before.

**Vrij voor invalwerk** (E94; band leader's decision C21, 22 Dec 2026). Under
the switches the person marks days or ranges free for dep work (*Van*, *Tot en
met*, *Toevoegen*; × removes a row at once, *Alles weghalen* all). Off by
default (`invaller_free`, one row per range, touching ranges merged; at most
24 rows of at most 62 days, no further than a year ahead). A lid of any band
(the tier that may ask) sees on the Muzikantkaart, in the musician list
(`/scene/muzikanten`) and on the musician's page, "Vrij voor invalwerk: za 9 jan · vr 15 jan – zo 17
jan" and can filter Muzikanten by *Vrij op* a date (never remembered); the
person sees it on their own card. Shown are only the marked days from today
to 120 days ahead that are free in **both** day parts across all their bands
(`FreeOn`), while they are on the list (an instrument on), not frozen, not in
memoriam, with no person or band block either way. A day a band claims drops
off by itself and nothing says why: no *bezet*, no band. The person sees per
row how many of its days dropped off ("1 dag bezet: die zien bands niet").
Switching the list off hides the days and keeps them; rows whose last day
passed are swept. *Vragen om in te vallen* pre-selects the band's gig on such
a day and marks it; Invaller zoeken asks the people who marked the date first
(after a card's person, random among themselves; nobody learns the order).
In the personal export (`invallen.json`, `vrij`); deleted with the account.
No requests board, ratings or fees (SOCIAL rules). Code: `store/invallerfree.go`,
`server/invallerfree.go`, `web/src/app/freedays.ts`.

**Asking (planner).** On a *bevestigd* optreden or repetitie, today or later,
a lid of a band at least 14 days old (and off probation) taps
*Invaller zoeken* under the event card (an invaller does not ask or pick on
the band's behalf: `invalMay` refuses "ask" and "pick" for them, U49): instrument pills (the roles the day
misses are picked already), the region (the band page's, else the asker's
card), an optional note (200, no links). Gigs can include a fixed fee
per player in cents (blank by default, zero means no offer). One request per instrument
(`invaller_requests`); a second open one for the same instrument is 409
`open`. Who gets the question (`invalTargets`), at most **8 per
instrument**, shuffled (no ranking):

*Vragen om in te vallen* on a Muzikantkaart (U65, a lid only) opens the
same request in a dialog: the band's next bevestigd gigs and rehearsals
(soonest first), the card's instruments mapped to the list, the card's
region. It sends `card`: that person goes first among the people below,
only when every rule below lets them be asked at all; nobody, the band
included, learns whether they were.

- on the list for that instrument, in that region (last-minute: only those
  who ticked it);
- not a member of the asking band (any tier), not frozen;
- no band block either way, no person block with any account of the band;
- **free that day part across all their bands** (`FreeOn`): the planner's
  automatic answer (an optie or bevestigd event in any band where they are
  lid or invaller is busy, the Bezet bij logic), a hand-given *niet*, or
  already picked elsewhere that day. Nothing about this is stored or shown.

Limits (rolling 7 days, per band): at most **3 distinct dates** (jam calls
count too; 409 `dates`), and within 48 hours of the start (part default
14:00/20:00) the request is the **Invallerlijn**: only last-minute people,
at most **1 per week** (409 `last_minute`). A request uses its date even if
nobody was free (else the limit would leak who is).

**The person.** A bell notice (`scene_notices` kind `inval`, what `ask` /
`lastminute`) and push under *Verzoeken* ("Invallen"); the card in
Scene → Voor jou (`/scene`): date, *Kan jij op za 21 dec?*, band and instrument,
optreden/repetitie, time, place (gigs only; never a rehearsal address),
region, note, "Je antwoordt als …", **Kan / Kan niet**. The card includes
the count of songs in the set and, on gigs, the known schedule (load-in,
soundcheck, set times, curfew) and any offered fee. No song titles, set
contents, private contact or route details go with it. Silence is no. A
*Kan niet* is never shown to the band; both can be changed while open.

**The band.** Only the people who said Kan, as "Naam · instrument" (the hat's
name; never their band, never how many were asked) with *Speelde al met je*
(`PlayedWith`), a live update (topic `invaller`) and a bell notice to the
asker (`kan`). `InvalAnswer.Knows` carries the repertoire fraction ("kent 9
van de 14", §10.12). *Kiezen* opens the
Gesprekken chooser (default *Alleen wij tweeën*, `openPair` between the
picking member and the invaller's hat) with a first message; the request
becomes `found`, the picked person gets a `picked` notice (push), everyone
else who did not say *Kan niet* gets "Er is al iemand gevonden, dank je"
(`found`, bell only) and their asks are deleted. The picked person fills
the part **by name** on the date (the planner's `sub_names`, next to `subs`;
A2 BC-19), and Kiezen has **one next step**: where the date may get a
personal brief (a lid, a confirmed gig or rehearsal, today or later, §13),
that brief opens at once with their name and the offered fee filled in, and
the date invitation (an account) waits on the picked row under *Speelt
{naam} vaker mee?*, for when they come back. Otherwise, for a gig, the
chooser prepares a private date invitation as before. The lid shares the
link separately. The conversation never receives it automatically. After the usual number
check and approvals, the player gets the role for that date and its set as
a leerlijst, with access through the day after the gig and then the selected
*aanhang* or *oud-lid* status. A lid can reopen the invitation action on
the date. *Niet meer nodig* closes an open question (`closed`).

Only a matching picked account joining for the same event, date, day part
and instrument carries an offer into `event_invaller_fees`. This proposal
survives the question and the player's departure. On a new Gage for this
gig a lid sees the proposed fixed share (`10.6). On an existing booking a
button applies it to the edit form. Nothing enters the ledger until saved.

While no one has said *Kan*, a lid can post a separate *Gezocht* on
Prikbord in one tap. The action shows what goes on the board first:
band, instrument, region, date and day part. It uses ordinary board limits,
excludes the venue, private note and fee, and links the post to the
question in the same transaction so repeated taps cannot post twice.

**Jam-oproep.** The acting host of an open jam (hub, bevestigd, today or
later, with a region) sees *Oproep: drums* per jam instrument the list knows
(`InvalMatch`: bas → basgitaar/contrabas, keys → toetsen, …): the same
targets and limits, counted for the host band, one call per instrument per
event; people already signed up are skipped. The card reads *Speel je mee
op …?* with the house rules; *Ik speel mee* is a jam sign-up as meespelen
with that instrument (`SetRSVP`, waitlist if full, rules accepted), *Toch
niet* cancels it. The host sees them in Aanmeldingen like anyone else.

**Privacy.** Nothing about availability is kept: only who was asked, for
the life of the request. Closed requests lose their unpicked asks at once;
every ask goes the day after; request rows (which name nobody) after 60
days (`sweepInval`; moment cards look 60 days back for demand, §10.13).
No pattern is derived. Export: `invallen.json` (own list and answers).
Deleting an account deletes the opt-in, instruments, asks and the `inval`
notices about or for it. Push carries only the band name, instrument and
date.

Tests: Go `TestInvallerAskFreeBusyAndPrivacy`, `TestInvallerTrust`,
`TestInvallerLimits`, `TestInvallerLastMinute`, `TestInvallerPickCloses`,
`TestJamOproep`, `TestInvallerExportAndDeletion`, `TestFreeOnAcrossBands`;
e2e `invaller.mjs`.

### 10.12 Repertoire answers (built Dec 2026; SOCIAL §8.4, Decision 2)

Band leader's decision (16 Dec 2026, SOCIAL §8, Decisions 2): outside an
accepted space the overlap is **a fraction only**, never titles or which
band, and only from bands that opted in. Code: `internal/store/repertoire.go`,
`internal/server/repertoire.go`, `web/src/app/repertoire.ts` (+ the pure
`reppure.ts`), migration 0057.

**Opt-in per band.** Band → Bandpagina → Gevonden worden (`/band/bandpagina#gevonden`) → "Overlap tonen bij
invallers, prikbord en jams" (`workspaces.repertoire`), off
by default; a lid switches it (`PUT /api/band/repertoire`, on `lidOnly`),
lid and invaller read it. It lives on Band → Bandpagina (`/band/bandpagina`) next to the bandgids
opt-in, because it is a band-wide data-sharing decision, not part of the
public face (Band → Bandpagina (`/band/bandpagina`)). On, the band's song **titles and artists** are
compared on this server; never lyrics, chords or sheets. It works both ways:
the band sees fractions, and its songs count toward what its own leden and
invallers know when another opted-in band looks at them.

**What is compared.** A key per song: title and artist normalised
(`SongKey`: lower case, accents folded, apostrophes and dots dropped, other
punctuation a space, `&`/`+` → "and", bracketed parts and version tails
like "- Live" / "- 2011 Remaster" cut, a leading "The" dropped, "feat. …"
cut from the artist). A song without an artist, or with the band's own name
as artist, is an **original** and has no key, so it never matches outside
its band (06 §2.4). A band's songs: not deleted, not a version row, not a
*suggestie*; archived ones still count as known, the asking list uses only
active ones.

**A person's repertoire** (the candidate): the keys of every band where they
are lid or invaller that opted in (not the asking band, not a band either
side blocked), plus their own private list *Nummers die ik ken* (Ik → Muzikantkaart (`/ik/muzikantkaart`), `tunebook`; title and artist both required, at most 500,
added one by one or pasted "titel - artiest" per line, only its owner ever
reads it).

**Where it shows** (only `{known, of}` in the JSON, `knows`):
- invaller results: against the setlist linked to the planner event, else
  the band's active songs ("kent 9 van de 14");
- prikbord reactions to a band's post, against the band's active songs
  ("kent 9 van jullie 40");
- the samen spelen card, against the active songs of the band the viewer
  played with ("kent 9 van jullie 40").

Only for an asking band that opted in, is at least 14 days old, seen by a
lid or invaller. **Thresholds:** the comparison list has
at least 8 songs and the overlap is at least 3; otherwise nothing at all
(never "0"). The denominator is the asking band's own list; the other side's
size is never shown.

**Open jam.** The host band must meet the same age and opt-in rules.
`GET /api/scene/events/{id}` returns an optional `pool_knows` with only
`{known, of}` to the musician looking at their own pool. This requires
existing pool access (host or confirmed player) and lid or invaller
status. Their own bands can include the host. The denominator
is the approved pool, including accepted guest suggestions, at least
eight entries. Only linked covers from opted-in, unblocked bands match.
A bare title or an original contributes only to pool size. At least
three distinct matches are required. No participant's score is shown to
another person.

**Probing limits** (so nobody can work out another list by changing their
own and watching the number):
1. **Snapshots a day old.** Every list is compared as a snapshot
   (`repertoire_band`, `tunebook_snap`) retaken at most once per 24 hours,
   lazily on the first comparison after that. A change to a band's songs or
   a person's own list counts only from the next snapshot; Band → Instellingen (`/band/instellingen`)
   and the person's list say from when. Switching the band off deletes its
   snapshot but keeps the time, so off-and-on does not refresh it sooner.
2. **Five lists a day.** A band is answered for at most 5 different
   comparison lists (setlists, active songs) in 24 hours
   (`repertoire_lists`: a hash of the sorted song ids, nothing else); a list
   already answered that day keeps answering.
3. **One pool per hour.** Separate from the band quota, each account
   can compare one distinct approved list per jam per rolling hour. A
   reload or vote can show the same comparison again, always with current
   permissions. A changed pool hides the count until the hour expires.
   `jam_comparisons` (migration 0062) holds only event and account IDs,
   a digest of approved entry IDs, source IDs and original flags, and
   the start time. The next fresh comparison clears expired rows.

**Privacy.** Computed on demand; no comparison result is stored. Another
band's titles never reach a client. Export: `nummers-die-ik-ken.json` (title, artist, date).
The personal export includes `jamvergelijkingen.json` with event ID and
start time only. Deleting the account removes the list, snapshot and
comparison limits.

Tests: Go `TestSongKeyNormalisation`, `TestRepertoireOptInAndNoTitles`,
`TestRepertoireThresholds`, `TestRepertoireProbingLimits`,
`TestRepertoireOwnListExportAndDeletion`, `TestJamRepertoire`,
`TestJamRepertoireMinPool`; TS `reppure.test.ts`; e2e
`repertoire.mjs`.

### Rehearsal preparation and catch-up

Migration 0070 adds preparation checks to the existing moment switch, dismissal and mute controls. A rehearsal can show its checks inline without consuming the weekly suggestion. Planner proposals within seven days supply date warnings. Room checks use the booking and location available in the planner. Other checks cover missing parts, songs still in *Uitzoeken* and the absence of a next rehearsal. These are links back to the underlying records.

Vandaag uses a separate per-membership receipt. The baseline is the migration or membership start. Restoring membership resets the baseline. The server projects applied decisions, role changes, newly shared band recordings and new song topics for assigned players. Creating a band or members-only topic advances the existing clock inside the creation transaction. Replies and edits leave it alone. The read checks the live song, version, audience, mute settings and effective lineup, including fixed instruments and exceptions. It returns the topic title and song context without message bodies. Each newly shared recording has one listening row even if it has several chapters or the viewer has multiple parts. New references for assigned songs take precedence and retain their distinct start times in a whole session. A published take can stand alone without a song. No private rounds, helper-only material or personal practice activity enter that list. A visit never advances it. The member expands any remaining rows and acknowledges the visible set. Concurrent changes invalidate the receipt and force a refresh. This is independent of notification and conversation read state.

**Sinds je laatste keer** (W31, A1 3D). The same card is one union per member, in four groups: *Wacht op je antwoord* (the dates of this band that wait for the member's answer, `MyOpenAgenda`; not news: they leave when answered, never by the acknowledgement, and do not count in the Gemist tile), *Anders dan toen je ze speelde* (songs changed since the member last played them), *Opmerkingen voor jouw partij* (open remarks of the song layer, §4f, whose part is one the member plays in the Bezetting, by label or instrument; read through `SongRemarks`, so a take remark shows only while the take may be seen; not Klaar, not the member's own) and *Nieuw in de band* (the rows above, new takes among them). `GET /api/catchup` adds `waiting` and the item kinds `song` (`base`, the revision the member last played, `head`, `by`, who changed it last, `via` and `day`, how and when they last played it) and `remark` (`message`, `thread`, `label`, `by`; a take remark's `recording` and `start`). Songs and remarks are part of the receipt: the acknowledgement reads them, and a song comes back when someone changes it again, still marked from the last time the member played it. *Last played* is derived (`store/catchupsince.go`): the latest of the member's practice of the song (`practice_log`) and a confirmed date they answered *kan* for whose set or Gespeeld had it; a date they missed or did not answer does not count, so a missed rehearsal never hides what changed there. A song the member never played is not listed (new songs come in as band changes); changes by the member alone do not count. *Wat is er anders* on the row reads the two revisions and draws the history compare's diff in place (`histdiff.ts`). Nothing is pushed: it is a pull surface, the passive member gets no new channel.

*When nobody maintains it.* Everything is derived: practice, answers, revisions, remarks and dates. A band that never answers dates or practises in Akkoord sees no song rows (no false "changed since"), only the rest.

**New takes in the bell** (W31). A take the band may hear now (published, shared or shared again: `PublishTake`, `CreateTake`, `ReplaceTake`, `ChangeAudience`) makes one notice of kind `take` per lid and invaller who may hear it (not its uploader, not aanhang, who have *Nieuw om te horen*), keyed on the night (`what`, the night address); while unread it moves to the newest take (`recording_id`, `by_member`, `created_at`), so a night of twelve takes is one line. The bell says who shared new takes and how many of the night the member has not heard, and opens the newest take on the evening strip (`store.NoticePath`). It is read only while the take may be seen (`CanSee`); a take made private again takes its notice away. Bell only: `alertOf` has no case for it, so it is never pushed or mailed. Migration `0270_take_notices` (provisional number) widens the `notices.kind` CHECK.

### 10.13 Moment cards (built Dec 2026; SOCIAL §8.5, Decision 4)

A calm card that suggests the right discovery tool when a moment calls for
it, instead of a search page nobody visits. Rules (the band leader's):

- **In-app only.** Never the bell, never a push, never a modal, never the
  digest for now. The card sits at the top of the Liedjes list (UX §4y).
- **A day after the trigger** (`MomentDelay`): time to react in person
  first; the card never arrives while the news is still raw.
- **One card per kind per week per person** (`MomentWeek`), counted from
  when a card of that kind was first shown. A shown card stays until it is
  acted on or closed, or its moment is over.
- **One card at a time.** A card already showing wins; otherwise the first
  due kind in the order gig_gap, member_left, after_jam, be_found, sub_list.
- ***Niet nu*** mutes that kind for 30 days. **×** closes the card; a
  closed or acted-on subject never comes back.
- **A global switch**, Ik → Instellingen (`/ik/instellingen`) → *Tips op het juiste moment*, on
  by default, for all bands of the account.
- **Every card says why**, from facts the person may already see; no counts
  of people, no engagement bait.

| Kind | Trigger (and who) | Action |
|---|---|---|
| `member_left` | A lid left the band 1–14 days ago (removed or deleted their account; not a move within the band). Lids of that band who were there before. | *Nieuw bandlid zoeken*: a prikbord draft (`/scene/prikbord/nieuw?soort=gezocht&vorm=vast&inst=…`), kind Gezocht, *Vast bandlid*, the instruments of their planner roles (or profile instrument) ticked. Nothing is posted until *Plaatsen*. Second, when the band may ask invallers and has a bevestigd event within 60 days: *Invaller voor …* on the next one. |
| `gig_gap` | A bevestigd optreden or repetitie within 10 days with a required role (planner *Vereist*) that is missing (*Mist*: nobody who plays it said kan) and settled: nobody who plays it is still open or misschien (no member plays it, or all said kan niet, by hand or booked elsewhere). Roles already asked for on the event do not count. The trigger is the latest of the event's confirmation and those answers. A lid who may ask (`invalMay`; an invaller does not ask for the band). | *Invaller zoeken* on that event: `/planner/YYYY-MM?dag=…&inval=…&inst=…` opens the day and the form with those instruments on. |
| `after_jam` | A jam or open rehearsal you played at, 1–3 days ago, whose *Nog eens samen spelen?* round is open and has people for you (§7.0.3). | *Naar de jam*. |
| `be_found` | The band is 28 days (and a day) old, not in the bandgids and never shared an event on the scene agenda. Lids. Once per band. | *In de bandgids* (Band → Instellingen (`/band/instellingen`), scrolled to the listing); *Scene-agenda*. |
| `sub_list` | You show a Muzikantkaart with a region and are not on the invallerlijst, and a band you are not in asked for an invaller in that region 1–60 days ago (real demand, never made up). Lid or invaller who may switch the list on. Once. | *Instrumenten kiezen*: Ik → Muzikantkaart (`/ik/muzikantkaart`) at the invallerlijst. |

**Data** (migration 0058). Cards are derived on each `GET /api/momenten`
and never stored as such. Stored per account: `moment_cards` (kind,
subject such as `m12` / `e40` / `j7` / `b3` / `lijst`, `shown_at`,
`done_at`, `how` = act, dismiss or mute), `moment_mutes` (kind, until) and
`moment_off` (the switch is off). Rows of the repeating kinds go 60 days
after they were shown; the once-only kinds stay. Export: `tips.json`;
deleting the account deletes all three. Invaller request rows (no people
in them) are now kept 60 days instead of 30 for the demand check.

**Routes.** `GET /api/momenten` → `{on, card}` (lid and invaller; prepares
due samen rounds first, as counting notices does); `POST /api/momenten/done`
`{kind, subject, how}`; `GET`/`PUT /api/me/momenten` `{on}` (personal). The
client writes the Dutch words (`web/src/app/moments.ts`).

Tests: Go `TestMomentMemberLeftDayAfter`, `TestMomentOnePerKindPerWeekAndMute`,
`TestMomentGigGap`, `TestMomentBeFoundOnce`, `TestMomentSubListDemand`,
`TestMomentSwitch`, `TestMomentAfterJam`, `TestMomentExportAndDeletion`;
e2e `moments.mjs`.

### 10.14 The mediated evening (first slice, built Dec 2026)

An organiser asks for an evening with live music; a person (the
*Bemiddelaar*, an account role an admin switches on in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`),
separate from admin)
composes it from bands that opted in. Migration 0092, `store/mediation.go`,
`server/mediation.go`.

**Only where someone reads it** (E59, band leader's decision, 22 Dec 2026:
"Deur die aankomt"). The server takes an evening request only while an
account holds the Bemiddelaar role and is not deleted (`HasMediator`);
`POST /api/avond` answers 409 `no_mediator` and the store refuses as well, so
no request waits unread. Without one, the same door (`/avond`, linked as
*Vraag een band of muzikant* from `/uitagenda` and from the landing page)
lists the bands whose public page has *Vraag het de band* (Boekbaar bands
first, marked *Speelt op avonden*) and the musicians whose public page has
*Vraag deze muzikant* (§6.6), filterable by region, each one tap from its
form. *Ik heb een code* still opens a direct agreement card (K57), which a
band sends once it agrees with the organiser. A band page shows *Deze band
vragen voor een avond* only while the server has a mediator; `/api/about`
says `mediator` for the landing. The role itself is unchanged. When nobody
maintains the role (the last mediator leaves), the door derives this from
the accounts on every request; nothing is kept as a stale switch.

- **Organiser** (no account required): the public form `/avond` (proof of
  work, honeypot, limits as *Band aanvragen*) asks when, where, what is
  already there, the kind of evening and a budget or *voor de lol*. A private
  request code opens the status page: *Ontvangen*, *In
  behandeling* (the mediator's name once called), the proposal and the
  agreement card. Answers: *Zo is het goed*, *Ik wil iets anders* (a note),
  *Toch niet* (cancels). The organiser sees the proposed bands' names and
  public pages, never members, setlists, planners or other asked bands.
  *Aanvraag verwijderen* (U39, migration 0123) asks first and says what goes
  (name, organisation, phone, wishes, the place name, the code); an evening
  still ahead is cancelled as with *Toch niet*, then those fields, how they
  heard of it, the coarse network and the mediator's call note are erased
  (`store/erase.go`: secure_delete on, the WAL checkpointed and truncated)
  and the code stops working. The row stays without them, `deleted_at` set:
  bands that answered *Interesse* see *Verwijderd door de organisator*, bands
  that never answered no longer see it, the mediator sees the request
  without the organiser. A visitor's question (*Vraag het de band*) removed
  with *Nu weghalen* or after 90 days is erased the same way.
  *Retention* (U73, migration 0124): a request that simply passes or
  expires is purged by the minute sweep `store.EveningKeepDays` (90) days
  after the evening date; one that never got a date counts from its expiry
  or its last activity (call, proposal, answer, ask, card line), whichever
  is later. The purge erases the same fields as the organiser's delete, the
  same way, sets `deleted_at` and `purged_at` and stops the code; it cancels
  nothing, so the bands' gigs, card lines and fees stay. Bands that
  answered see *Verlopen; gegevens gewist* (and can still open the card);
  the mediator sees the same state. The privacy template states the term
  (`{{avonddagen}}`, filled from the constant).
- **Band**: *Boekbaar* in Band → Bandpagina (`/band/bandpagina`) (lid, off by default; kinds,
  region, for fun, minimum fee per musician, own sound, set length, contact
  person). The calm request shows in Vandaag (`/vandaag`) with the town, the band's own fee range and why it was
  asked; never the organiser, the phone or the total budget. *Interesse* puts
  the date in the planner as a *voorstel* at once (marked Bemiddeling);
  silence past the deadline is no, and no "no answer" state exists.
- **Mediator** (`/bemiddeling`, a 404 for anyone else): the queue with
  what is missing; a request shows the evening's places (one per band asked
  for, Plek, Geluid, Techniek, Podium), each filled by the organiser's own
  kit, a band (card line, chosen, or Interesse) or a production line, or
  *Nog open* (UX U67); *Gebeld* (spoken to the organiser by phone) before any
  band can be asked; only Boekbaar bands that fit and have no optie or
  bevestigd event that day part, never why others are absent. Limits: 8 bands
  per request, 3 requests per band per 7 days. The proposal picks Interesse
  bands (their gig becomes an *optie*); the others stay on the
  *reservelijst* (their voorstel is struck).
- **The band's gig** is the same event throughout. When chosen, the band
  gets its own set start, end and venue on the gig and its Draaiboek.
  The event start, venue and `details.set_start` follow the card while
  they still match the old defaults. A band's own edits survive. The end
  (`details.set_end`) comes directly from its active line, separate from
  curfew. The calendar uses this end, including sets crossing midnight.
  Migration `0157_mediated_gigs` corrects placeholders in existing options
  and confirmed bookings, skipping events with crew assignments to avoid
  invalidating those assignments. Deletion or expiry clears the copied
  venue with the request. A subsequent change requiring the band's new
  confirmation revises the gig and notifies members through the existing
  event bell for upcoming options and confirmed gigs. No fee or note is
  included in the notification.
- **Interest** (*Interesse*). A mediator sees the number of active players answering *kan* for the requested day and day part, alongside the number of current members and stand-ins. Only interested bands contribute. The response includes no players or individual answers.
- **Agreement card** (*Afspraken van de avond*): a line per band, production
  line, the organiser and the mediation (shown at €0 while nothing is
  charged). **Who sees which amount** (band leader's decision, 20 Dec
  2026): the organiser and the mediator see every line in full. A band on
  the card sees every line's party, name, times, what is included and its
  confirmation, but money only on its own line: another band's, the
  production's, the organiser's and the mediation's fee, fee agreement,
  VAT, fee statement, payment status and cancellation cost are blanked on
  the server (`store.EveningCard.ForBand`, `fee_hidden` per line, the total
  and cancellation cost the band's own, `own_only`), and a line's change
  note loses its money parts; never hidden in the client only. The card's
  head says when it last changed (*Gewijzigd op …*, `card_changed_at`,
  stamped by a trigger whenever `card_rev` rises), not a revision number;
  the revision still guards confirms (409 when stale). Each party
  confirms only its own line on the current revision (409 when stale); a
  change clears only that line's confirmation and shows old → new (the
  payment status, a text slot, does not). When the organiser said *Zo is het
  goed* and every line is confirmed the card is *Rond*: each picked band's
  gig becomes *bevestigd* and its fee waits in Pot as a proposal a lid
  accepts (a normal Gage line, into the pot) or declines. A change after
  Rond keeps the gigs *bevestigd* (band leader's decision): only the changed
  line asks again, and the card says it was rond. A band can cancel
  late (*Afzeggen*, reason for the mediator only): its gig is struck and the
  card asks for a replacement; *Reservelijst vragen* asks the reserve bands
  that are still free. When the organiser cancels, every gig is struck and
  the card shows what the cancellation terms say as text; no pot changes.

**Direct booking** (migration 0190). On a gig outside mediation a *lid*
opens *Afspraken met de organisator*. One organiser line uses the same
agreement card. Saving the terms creates a private revision. A separate
action creates a code for `/avond`. Its holder can read the band name,
place, date, time and terms and confirm the current revision. The server
stores only a hash and checks the newest snapshot. A replacement or
revocation, another organiser, moving or cancelling the gig invalidates
the code. Changing the terms clears the confirmation except for payment
status. Both the event and the card revision guard the band's saves.
This creates no mediation request, contact record or Pot entry.

At a confirmed gig from the day of the event, *Erna → Setlijst voor de
organisator* lets a *lid* copy or print the running order, whether booked
directly or through mediation. The authenticated endpoint returns only
explicit titles and composers, preserving repeats and skipping breaks.
Missing credits stay blank rather than attributing the music to a
performer or lyricist. The organiser's code and the crew's briefing link
do not grant access to this export.

**Organiser access and contact** (migration 0169). From a bookable band's
public page the band is an editable wish. The mediator checks availability.
A second application can use the current code or a separate one. Existing
codes become single-request groups. Each request expires independently
30 days after its date. Writes require both the code and a request in that
group (the id remains optional for a single request). The organiser's
Draaiboek is derived only from active agreement lines in overnight order.

An outgoing committee can offer all live requests under one code. The
recipient enters a separate, single-use 24-hour transfer code, name and
phone and accepts responsibility. One transaction replaces the contact,
rotates the owner code and removes old mail consent and links. Reissuing,
withdrawing, adding or deleting a request invalidates an outstanding offer.
No grouping by name, address or telephone. Only hashes of codes are stored.

The relay has a separate *Organisatoren* switch, off by default. Per
request the organiser can opt in and confirm their address with a POST
within 24 hours. Only the mediator sees the confirmed address. Otherwise
the mediator calls. Status mail contains fixed text and the date, never
the code, notes, wishes or contact details. Its link grants read-only access
to just that request. A fragment supplies the token once, then the app drops
it from the address. Acceptance, deletion and transfer require the owner
code. Unsubscribe (including RFC 8058), handover, rejection, cancellation,
deletion and expiry remove the address and invalidate previous links. The
rejection mail directs the owner to their code. The retention sweep removes
expired and unconfirmed addresses even when mail is disabled.

Tests: Go `TestMediatedEvening` (with `ownFeeOnly`), `TestEveningCardForBand`, `TestMediationLimits`, `TestOrganiserHandover`, `TestOrganiserMessages`, `TestOrganiserContactTerm`. Browser journeys in `bemiddeling.mjs`, `agenda.mjs` and `mail.mjs`.

### 10.14b One evening, two bands (E80, built Dec 2026)

Band leader's decisions, 22 Dec 2026 (evening): a guest band without public
pages is listed as "*host* + gast" until it allows its name; when the host
calls the evening off it lapses for both bands; streaming is decided per
set, with an automatic pause during a set without consent.

`double_bills` (migration 0234) holds one card per host gig: the
host and guest band, both bands' own events (the guest's is created as a
voorstel when the host starts the card, optie on the guest's confirmation,
bevestigd when both lines are confirmed), the running order (`times`:
load-in, soundcheck, doors, first set, end, changeover, who plays first),
one line per band (set length, what it brings, contact, stream consent
nee | leden | openbaar and replay), each band's confirmation and what changed
since, the guest's cancellation and reason, the host's choice afterwards,
the manual "Nu speelt", and the hashed venue key. It is separate from the
mediated evening's `evening_requests`, which is organiser-centred (phone,
status links, purge). The host's gig being struck lapses the card and
strikes the guest's gig (also by trigger on delete); a moved host gig moves
the guest's on its next confirmation and asks both again.

Only members of the two bands read the card; a lid after probation
changes its own line, the times (both confirm again), costs and the venue
link. The other band's availability is one word; members who play in both
are a count. `busyDays` skips the other band's gig of an open shared
evening, so a member of both is not "bezet" against the other set.

Costs reuse shared costs (`shared_costs.bill_id`, `revenue`, `advanced_ws`;
`shared_cost_bands.paid_at`): each band's share is a proposal in its own
Pot and lands on its own gig when accepted; income only from the evening
day on. The card lists transfers between the bands, never either band's Pot.

Public: the listing and the band pages name both bands (`PublicEvent.Bands`,
"host + gast" until the guest confirmed and its page is public); the guest's
own gig is never listed separately. The venue link (`/optreden/{key}`,
after the crew and plot links) shows the running order and each band's
stage plot, no money, notes or contacts; `/optreden/{key}/agenda.ics` is one
entry for the evening.

Streaming (rule 5's Frameworks paragraph applies unchanged): a lid of
either band may start the one stream on the host's gig. `BillLiveFor` gives
the set playing now (the manual override, else the card's clock) and its
consent; the viewer gate narrows the stream's audience to that consent
(leden = members and entourage of both bands) and pauses it during a set
without consent: viewers get the status with `set_paused` and no grant. A
no from either band keeps recording off for the evening (per-set clips into
each band's tray are a later step).

Notices (`event`, what `samen…`) go to both bands' lids and invallers, with
push and mail lines; Vandaag lists a line that waits for the band; a card
not settled a week before reminds both bands once.

Routes: `GET/POST /api/samen`, `GET /api/samen/options`, `GET/POST
/api/samen/{id}`, `POST /api/samen/{id}/costs`, `GET /api/samen/{id}/live`.
Tests: Go `TestDoubleBillJourney`, `TestDoubleBillGuestCancels`,
`TestDoubleBillStream`; browser `avondsamen.mjs`; outside the app in
`buiten.mjs` (venue preview and calendar entry).

### 10.14c A committee's programme (S39, built Dec 2026)

Band leader's decision, 23 Dec 2026 (J16): a committee, studentenvereniging
or café runs an afternoon or evening with several bands, a time schedule and
volunteers itself, on every server, also one without a Bemiddelaar; *Zoek
een band voor ons* is offered only when the server has one. *Programma
maken* has the same proof of work, honeypot, per-client and server-wide
limits as a request (§10.14). The design and its personas are in the
private J16 notes; every element traces to a persona's moment.

**Model.** A programme is an `evening_requests` row with `mode =
'programma'` (migration 0261): the same code group, card, *Rond*, Pot
proposal, deletion and 90-day purge as a mediated request, but it never
enters a mediator's queue and starts in *afspraken* with the committee's
own line on the card. Its rows are `evening_slots` (`optreden`,
`onderdeel`, `soundcheck`, with a performance's fee, band name and state:
uitgenodigd, ja, naam, kanniet, gezocht; *bevestigd* and *geenantwoord* are
derived), its volunteer tasks `evening_tasks` with `evening_task_names`
(a first name, *via de link* or *via de commissie*, a browser hash for
*Jij*), and its shared links `evening_links` (`plek` per slot, `helpen`,
`draaiboek`, `commissie`): tokens derived from the mail MAC and a
generation, stored as hashes; *Nieuwe link* bumps the generation. Every
edit is on `programme_rev` with 409 when stale (rule 4); a time change on
a band's line clears only that line's confirmation and tells its members
without the fee; after *Rond* the gig stays bevestigd. *Uitloop* is a
value for the day only (`uitloop_day`), not a revision of the agreed times.

**Bands.** The slot link `/avond/plek/{token}` (server page, plain forms,
Open Graph card with the programme, day and slot time) shows the day, the
slot, the town, *Wat is er al*, the order ("Optreden 2 van 4"), the slot's
fee, other bands' names only after their yes, and the committee's address
and phone only after this band's yes and with the tick. A band without
Akkoord answers *Ja, wij spelen* with a band name and a first name ("Ja
(via de link, Henk)", never *bevestigd*), *Kunnen niet* (the link dies) or
later *Toch niet*. A lid signed in answers *Ja, voor {band}*: the gig is a
voorstel in the planner marked *Programma*, the band gets a line on the
card (`evening_asks` gekozen), and the afspraak shows *Programma van de
middag* (`ForBand`: every row, its own fee only, *Neemt mee* chips from
the E80 list, the stage-plot tick for the draaiboek). Confirming works as
K58. *Zoek een band voor ons* makes a mediated request in the same code
group with only that slot's time and the programme's what and where.

**Volunteers and the day.** One helpers link `/avond/helpen/{token}`
(no script, no account): tasks by time with places, *Ik doe dit*,
*Iemand anders opgeven*, *Weghalen* with *Ongedaan maken*, a reserve when
full; after signing up the address, the contact (tick) and an .ics for that
shift. The read-only draaiboek link `/avond/draaiboek/{token}` has every
row, *Neemt mee*, who helps, the address and the committee's name (never
money or a phone), ticked stage plots, *Afdrukken* and one calendar entry.
*Uitloop* (+5/+10/+15 from two hours before Begin) shows on every page.
The helpers, slot and draaiboek links die at noon the day after (the
crew-link rule) and the volunteer names are erased then; the commissielink
(co-organisers: all three tabs and the fees; never the phone, the tick,
deletion, handover or another commissielink) dies when revoked or with the
programme. *Programma verwijderen* erases the contact, the address, the
volunteer names, non-Akkoord band names and every link at once.

Routes: `POST /api/avond/programma`, `POST
/api/avond/programma/{view|slot|slot-remove|verdelen|opschuiven|soundcheck|band|seek|contact|task|task-remove|name|name-remove|link|link-revoke|uitloop|confirm|line|volgend-jaar}`,
`GET /avond/commissie/{token}` (the app), `GET/POST /avond/plek/{token}`,
`GET/POST /avond/helpen/{token}`, `GET /avond/helpen/{token}/agenda.ics`,
`GET /avond/draaiboek/{token}` and `/agenda.ics`, `POST
/api/band/bemiddeling/{id}/brings`. No external request (rule 5): every
link travels because a person shares it. Tests: Go `TestCommitteeProgramme`,
`TestProgrammeSlotLink`, `TestProgrammeHelpers`, `TestProgrammeCommitteeLink`,
`TestProgrammeErase`, `TestProgrammeSeekBand`; browser `programma.mjs`;
outside the app `programmabuiten.mjs` in `buiten.mjs`.

### 10.15 E-mail (built Dec 2026)

Band leader's decision, 18 Dec 2026: e-mail is an optional module and a
server-side exception to AGENTS.md rule 5, like Web Push. Code:
`internal/mail` (relay client, message builder, the HTML template, the
`.eml` sink for test instances), `internal/mail/mailtest` (an in-process SMTP relay for tests),
`internal/server/mail.go` and `mail_http.go`, `internal/store/mail.go`,
`web/src/app/mail.ts` and `adminmail.ts`. Migration `0093_mail.sql`
(follows: `0213_mail_follows.sql`).

**Relay only.** Akkoord hands every message to one operator-configured
SMTP relay: Beheer → Inrichten → E-mail (`/beheer?tab=inrichten&view=email`) (host, security, port, user,
write-only password, sealed under provider.key like the other provider
secrets and never stored in plain text; a plain value from before W94 is
sealed in place at start), or on the server with `-smtp`
(`smtps://user@host:465`, `smtp+starttls://user@host:587`,
`smtp://localhost:25`, with `?from=…&name=…`), `-smtp-password-file`
(keeps the password out of the database and its backups) and `-smtp-ca`.
It never looks up MX records. TLS is required: implicit TLS, or STARTTLS
that must succeed before AUTH and MAIL FROM (no downgrade), TLS 1.2+, the
certificate checked against the system roots and the host name. Plain SMTP
only to a relay on this machine (the host must resolve to loopback).
SPF, DKIM and DMARC are the relay's and the domain's job; *Domein controleren* (band leader's decision, 18 Dec 2026; `POST /api/admin/mail/domain {selector?}`, `mail_domain.go`) checks them on the admin's tap only: TXT lookups of the sender domain (SPF), `_dmarc.<domain>` and, with a typed selector (one DNS label), `<selector>._domainkey.<domain>`, answered per record as In orde, Kan beter, Ontbreekt or Niet gelukt with a Dutch line and the record. Nothing is stored or cached. Test instances (`-fake-smtp-dir`) answer from a fixed table for `voorbeeld.nl`. *Testmail sturen*
reports the step that failed in Dutch (connect, TLS, login, sender,
recipient, temporary, timeout), never the relay's answer. The uses
(*Meldingen per e-mail*, *Weekoverzicht*, *Herstellen per e-mail*) unlock
after a test mail that went through; a changed relay needs a new test.
Limits: at most N mails per hour for the server (default 120) and N notice
mails and overviews per person per day (default 12). Security notices and
recovery links never wait for the hourly cap. Mail a stranger can cause from
a public page never counts toward the cap, so a wave of it never holds back
the bands' notices (M50): a follow confirmation whose gate work was done
(`follow_confirm`) has 60 an hour; one sent without script (`follow_slow`)
and a report's receipt and decision from `/melden` (`melden`) share 20 an
hour (`publicMail`). `akkoord admin set mail
off` (or the switch in the box) stops everything and keeps addresses and
choices. *Server inrichten* has an *E-mail* journey.

**Addresses.** One per person, in every tier (lid, invaller, aanhang, oud-lid, wacht and in no band; `personalRoutes` and `bandlessRoutes` in `tiers.go`): the routes act only on the signed-in account. Ik → Instellingen → Account (`/ik/instellingen#account`) → *E-mailadres*. A link
(24 hours, single use) confirms it; the link's page shows a button and only
the POST confirms (mail scanners fetch GETs). Adding an address that is
confirmed on another account answers the same in the app; that mailbox gets
a mail saying so instead of a link. Replacing or removing a confirmed address
needs a fresh session (§6.3). Every confirm, change and removal is a security
notice on the person's devices; a removed address gets a last mail. An
unconfirmed address is deleted after a day. The address is stored as typed,
with an HMAC under a per-server secret for lookups. Admins see confirmed
addresses in Beheer → Mensen → Accounts (`/beheer?tab=mensen&view=accounts`), for sign-in support; bandmates never do.
The account export lists the address, its choices and a count of mails per
kind in the last 30 days; deleting the account deletes it all.

**Notice mails.** Ik → Instellingen → Meldingen (`/ik/instellingen#meldingen`) → *Meldingen per e-mail*: the push kinds
(events, requests and *datum* on once confirmed; *Serverpunten* for admins only when
ticked) and the *Weekoverzicht*. A notice
goes by mail only if it is still unread 15 minutes after it was made (the
open tab and push come first), at most one mail per person per 15 minutes
(several notices go together), outside the person's quiet hours and never
older than 12 hours. The
content is the notice's `Alert` (§10.8: band, a short line, a link), read
from the person's own notice list at send time, so the audience rules
apply. Never lyrics or the text of a message. A moved date's line (subject
and body) may name the place where it is now, as push does (§10.8); no other
notice mail names a place, and never a note. Every such mail carries
`List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058) and links to
switch one kind or all of them off (`/m/u/…`, stateless, bound to the
account and its current address; it can only switch mail off). Three
refused deliveries in a row mark the address as not working.

**Answering a date ask from the mail** (band leader's decision, 22 Dec
2026, P0-03; `askanswer.go`, `store/answerlinks.go`, migration
`0202_answer_links.sql`). A date ask in a notice mail carries two buttons,
*Kan* and *Kan niet*, and the day's link for Misschien and the rest. Each
is a link `/m/a/{token}` bound to that member, that appointment's day part
and that one answer; only its SHA-256 is stored; it works once, expires at
the appointment's start (the end of its day without a start, at most 30
days) and never signs anyone in. Opening it (GET) only shows the band, the
question ("Kun je 24 december (avond)?"), the kind and start time (never the
place or a note) and one button; the answer is the POST from that page
(same origin), so a mail scanner or chat preview that fetches every link
answers nothing. The confirmation (*Genoteerd: Kan*) has *Toch anders*:
the other answer once more (a fresh single-use link, same binding and
expiry) and the day in the app. A used, expired, forged link, a moved or
cancelled date, or a member no longer in the band gets *Deze link werkt
niet meer* with the way to the agenda. Failed attempts count against the
per-address limit of the link pages. The pages follow the member's
language. Expired links are swept a day later.

**Weekoverzicht.** Migration 0175 extends `plein_prefs`. `GET/PUT
/api/me/notifications` controls the account's quiet interval and the Band,
Scene and Pleinen sections. The bell opens `/ik#week`, loaded on demand
from `GET /api/me/week` with current audience checks. The mail option needs
an enabled relay and a confirmed address, with consent in `mail_addresses`.
Earlier band mail and in-app topics stay separate until the first explicit
weekly edit. A quiet-hours or notice-kind edit never opts back into mail.
Once per ISO week from Monday 08:00, outside quiet hours, mail the selected
non-empty sections only. Band carries dates, event kinds, start times and
counts. Scene has totals and Pleinen only a link when there is news. Never
include places, notes, profile names, releases or message text in those lines.

**Security mail.** Credential changes, address changes and a sign-in by
e-mail also go to the confirmed address. Not a choice, no unsubscribe link.

**Volgen per e-mail** (fans without an account, P0-21; `internal/server/mailfollow.go`,
`internal/store/mailfollow.go`, migration `0213_mail_follows.sql`). A use the
admin switches on in Beheer → Inrichten → E-mail (`/beheer?tab=inrichten&view=email`) (*Volgen per e-mail*, off by
default, after a test mail like the others). While it is on and a band's public
page shows, `/p/{slug}` (a jump in the header and a box above *Dichter bij de
band*) and each public release of that band carry a form with one address
field, no script: `POST /p/{slug}/volgen[?r={release}]` (same origin, a
honeypot, the public pages' rate limit, and a proof-of-work gate, below)
answers the same for every valid address (`?volgen=verstuurd#volgen`, back on the page it came from) and stores
the address with its HMAC lookup and the visitor's language
(Accept-Language). A confirm mail goes only when the address does not follow
yet, at most once per 15 minutes per band and five a day per address; it names
the band, says what comes and that nothing goes without the tap, and has no
unsubscribe (nothing to stop yet). `/m/volg/{token}` (24 hours, single use)
shows a button; the POST confirms. An unconfirmed row goes after a day.
**The gate** (M50, Anubis-style; band leader, 25 Dec 2026: "anubis of iets in
die richting?"): the public pages stay without script, so the form's POST
first answers a short page (`followgate.go`), the only public page with a
script: our own (`followgate.js`, the search of `pow.ts`, no comments because
`html/template` drops them), allowed by its SHA-256 in the CSP alone
(`default-src 'none'; script-src 'sha256-…'`). It solves a challenge of the
*Band aanvragen* kind, its mac bound to the band and the address
(`challengeFor`, `checkWorkFor`), waits out the minimum age (4 s) and posts
the form again; a solved challenge counts once (`requestGuard.once`). Without
script the page shows *Versturen*: after the same 4 s the follow goes, its
mail through the small public budget (`follow_slow`); a tap before that asks
to tap again. Operators may still put Anubis itself in front (§6.4).
**What comes**: only public releases (the page's own list) and upcoming gigs
marked public, and only what became public after the confirmation. The mail
loop records each band's public items in the order it first sees them
(`mail_follow_items`, while someone follows); a follower's mark starts at the
newest one at confirmation. An item waits as long as a notice (15 minutes;
the band may take a click back), then one mail per follower carries what is
new and still public: the title or the day, time and public place, with links
to the public page. Never a note, an address, a set, lyrics or a member name.
A page switched off or hidden sends nothing. Every follow mail carries
`List-Unsubscribe` and `List-Unsubscribe-Post` (RFC 8058) with
`/m/volg-stop/{id36}.{mac}` (bound to the row and its address): GET asks, POST
(a button or the mail program's one-click) deletes the row and with it the
address; a second POST answers the same. Three refused deliveries in a row stop
the mails. **The band** sees only a count in Band → Bandpagina (`/band/bandpagina`) (*Volgen per
e-mail*, `GET /api/band/page` → `mail_follow`, `mail_followers`), never an
address; the rows are not in any export. The same block holds the band's own
switch *Fans kunnen ons volgen per e-mail* (`public.follow`, column
`band_pages.show_follow`, on by default while the use is on; a save without the
field keeps the band's choice). Off: no form on the page or its releases, the
route and the confirm link answer 404, and no follow mail goes; who already
follows stays (still counted) and, once it is on again, gets what became public
meanwhile in one mail, like a hidden page. Mail off, the use off or
`-public-pages=false`: no form and the route is a 404; the addresses stay until
their owners unsubscribe or the band is deleted. The privacy page carries one
line while it is on (`{{follow}}`). Nothing needs upkeep: the news is derived
from what the band already makes public.

*From viewer to follower* (M49, band leader's answer of 25 Dec 2026): the
form comes first wherever a signed-out fan meets the band in public, and
*Heb je al een account? Log in* is the second line: on a release, and on a
public watch page (`/kijken/{key}`) before, during and after the stream,
where the form posts to `/p/{slug}/volgen?w={key}` and comes back to the
watch page (a musician's own stream uses the musician's form below). The
form carries the page's language (`lang`, from the language row) and the
confirm mail and later mails follow it. The band page has one *Volgen* door
in its header to `#volgen`, which holds the form and the other ways: RSS,
the agenda feed and *Aanhang worden* (only while the band and the server
take requests). A gig's place in a follow mail is the venue of a
scene-announced night or the night's town, never the planner's free text;
a gig without either names no place. A confirm link used while the band's
switch is off says the band takes no followers by e-mail now and that the
address goes within a day.

**Following a musician by e-mail** (M64, band leader's decision of 25 Dec
2026, "the same rules"; `internal/server/cardfollow.go`, migration
`0292_card_mail_follows.sql`). Under the same admin use
as bands (*Volgen per e-mail*), a public Muzikantkaart (`/muzikant/{slug}`)
carries the same form (`POST /muzikant/{slug}/volgen`), unless the musician
switched it off in Ik → Muzikantkaart (`/ik/muzikantkaart`), *Openbare pagina* (*Volgen per
e-mail*, `musician_cards.show_follow`, on by default; a save without the
field keeps it). Rows live in `card_mail_follows` and
`card_mail_follow_items` (keyed by the musician's account), with their own
confirm and stop routes (`/m/volgm/{token}`, `/m/volgm-stop/{id36}.{mac}`;
the MACs are domain-separated from the band routes); limits, the day's
sweep of unconfirmed rows, three refusals and the one-click delete are the
band's. **What comes**: the musician's own public releases and the gigs of
*Waar speelt {naam}* (below) that became public after the confirmation;
never a note, address, set, lyrics or another member's name. The musician
sees a count in the same block (`/api/me/releases` → `mail_follow`,
`mail_followers`), never an address. The rows travel with nothing.

**Recovery by e-mail** (band leader's answers, H16): signed out, Ik → Instellingen → Account (`/ik/instellingen#account`) → Account herstellen → *Via e-mail*. The request answers the same at
once for every address (the mail goes in the background). A confirmed
address gets a link valid 30 minutes, single use, at most one per 15 minutes
and three a day; its page shows a button and the POST (same origin only)
signs the device in to the account, all bands, without waiting or
approvals. Credentials are untouched; old sessions stay signed in and get a
security notice (*Ingelogd op* signs them out) and the address gets a
security mail.

**Branded mail** (band leader's decision, 18 Dec 2026; replaces "plain text
only for now"). Every mail is `multipart/alternative`: the `text/plain` part
first, unchanged, then a `text/html` part rendered from the same fixed,
catalogue-driven template data in the recipient’s selected language (`internal/mail/html.go`, `mail.Page`:
preheader, header with the logo and the server's host, heading, paragraphs
or notices, one button with a plain-link fallback, notes, and a footer with
the reason, *Kiezen wat je krijgt* and the unsubscribe links). The HTML is
table-based with inline CSS, at most 600 px wide (a fixed 600 px table for
Outlook only), with `prefers-color-scheme: dark` overrides, and reads with
images blocked (alt text on the ink header block). Branding comes from
`web/brand`: the logo as a 96 px PNG (`akkoord-logo-mail.png`) inside
`multipart/related` as an inline `cid:` image, the palette, and the fonts'
fallback stack; no remote fonts, images, styles or tracking pixels, and the
only links are the server's own. `html/template` escapes every value.
Security mail (account changes, address confirmation, recovery) keeps its
own tone (*Beveiliging*) and has no unsubscribe or preferences link.
Beheer → Inrichten → E-mail (`/beheer?tab=inrichten&view=email`) → *Voorbeeld van een mail* shows a sample with
fictional notices (`GET /api/admin/mail/preview`, the logo as a `data:` URL)
in an `<iframe sandbox srcdoc>` without scripts; *Testmail sturen* sends the
branded version.

**Logs.** `slog` lines carry the kind, the account id and the outcome class;
`mail_sent` keeps kind and outcome for 30 days. Never an address, subject,
token or the relay's answer. The audit log records `mail_relay` (what
changed, never values), `mail_test` (the outcome class) and `mail` (the
switch).

**Test instances.** `-fake-smtp-dir DIR` writes every mail as an `.eml`
file instead of sending it, with waits of seconds and no quiet hours
(`test/e2e/mail.mjs`, `mailrecover.mjs`; `eml.mjs` reads the MIME parts and
renders the HTML part in a page).

### 10.17 The kladblok of an evening (built Dec 2026)

A free typed notepad per evening, not tied to a song: loose lines during a rehearsal, a gig, a studio day or a jam, read back afterwards at that evening. It is not the pen, not a kanttekening and not a werklijst item: a line has no song, no section, no status and no counter.

- **Storage.** One table of its own, `pad_lines` (migration 0235), chosen over a `pad` conversation kind: band, the evening (day, part, event or none), author (member, account and a frozen name), `scope` (`me` or `band`), the text (1–2000 characters), a client id for idempotent resends, the time it was typed (`taken_at`, clamped to the server's now) and an edit time. Lines are deliberately not conversation messages, although the first design had them so: everything that reads messages (Overleg, unread counts, mentions, notices, push, e-mail, exports) would have to learn to hide private lines, and a missed reader would leak them.
- **The evening.** Keyed like the night pages (`n<day>_<part>_<event>`). A loose evening, with no appointment, is `n<day>__0`; *Bij een afspraak zetten* links it like a Losse opname, and `LinkNight` moves its lines to the event. `GET /api/pad/today?day=` lists today's appointments (not cancelled) so the client picks the running one (an hour before its start until three hours after) or a loose evening.
- **Who reads.** `me` lines only their author; `band` lines every lid and invaller of the band (`store.Full`). Aanhang, share links and the public never reach `/api/pad` (403, 401). A private line is not counted, searched or listed anywhere for anyone else: the Geweest index counts only lines the member may read.
- **Routes.** `GET/POST /api/pad/night/{key}`, `PUT/DELETE /api/pad/lines/{id}` (author only: text and scope), `POST /api/pad/lines/{id}/agenda` (onto the agenda of the next rehearsal or studio day, 404 `{none:true}` when there is none). Forwarding to Overleg (`POST /api/convs`) and to the werklijst (a song picked first, then optionally one of its sections, M45) uses the existing routes; the line stays.
- **Live.** A band line is pinged to the band (topic `pad`, the night path); a private one only to its author's other devices.
- **Offline.** The client keeps every typed line in a per-band, per-account queue in local storage and sends it in order with its client id; a resend answers 200 with the same line. A line leaves the queue only when the server confirms it (2xx) or refuses it for good (no longer a member, the evening gone, a line it never takes: 400, 403, 404); then a notice says so and carries the line's text with *Tekst kopiëren*. No network, a server error, 401 (until the next sign-in), 409, 429 and a read-only band keep it queued; it is sent again on the online event, when the live stream reopens, after signing in, with the next line, or after a pause that doubles from 15 s to 5 minutes (`sendOutcome`, padnight.ts). Signing out first awaits a send already on its way (at most 3 s), then counts the lines still queued in all of the person's bands and asks first.
- **Data rights.** The member's own export has all their lines; the band export only band lines. Deleting an account deletes its private lines; its band lines stay with the frozen name, like messages.
- **Nobody maintains it.** Nothing in it asks for attention: no badge, no notice, no due date. Unread lines are simply there at the evening; an old evening's kladblok stays as written until its author deletes a line.

### 10.2b Band transitions (built Dec 2026)

Line-up changes and the end (and return) of a band. Migration 0039
(`departures`, `departure_items`, `band_parts`, `learn_lists`, `learn_items`
(folded into `work_items` by 0132),
`band_rest`, `rest_members`, `rest_votes`, `rest_log`, `band_agreements`,
`agreement_votes`). It widens two CHECKs in place: `members.tier` gains
`oud-lid` and `workspaces.status_reason` gains `rustend`. SQLite cannot
alter a CHECK, and rebuilding `members` or `workspaces` would cascade-delete
half the database, so `db.widenChecks` edits the stored `CREATE TABLE` text
under `PRAGMA writable_schema` and bumps `schema_version`. It refuses unless
each pattern occurs exactly once (`TestBandTransitionsWidenChecks`). Server:
`internal/server/lineup.go`, store: `internal/store/lineup.go`, client:
`web/src/app/lineup.ts`.

**Vertrek (a member leaves).** A lid starts it for a lid or invaller
(`POST /api/departures {member}`), or the member does it for themselves. The
band always keeps a lid: 409 `last_lid`. Every song with ink on the leaver's
layer is listed. The **leaver** chooses per song: `keep` (the default: the
layer stays at their member id, labelled "Partij van Sanne (drums)" in
`band_parts`, read-only for the band), `give` (the strokes are appended to
the band layer 0, still attributed to them) or `take` (removed from the
band, and part of the takeaway). The takeaway (`GET …/takeaway`, JSON) holds
the taken ink and their work list notes, never song text. A lid (or the
leaver) finishes it (`POST …/finish`). Finishing applies the choices, stores
the takeaway, drops open tier requests and makes the member `oud-lid`. A lid
may leave the *afscheidsmap* open. The owner's never-shared recordings and tray items stay available independently through `/api/me/recordings`.

**Oud-lid.** Default deny like every tier (`oudLidGate` = personal routes +
`oudLidRoutes`). They can reach `/api/afscheid` (+ takeaway), their own uploads that stayed in the band only while the afscheidsmap is
open (`CanSee`, `sees`), `/api/afspraken`, `/api/rust`, `POST
/api/rust/wake` and `/api/kroniek` (only while the band rests). Their
messages, songs, revisions and takes keep their name. They are not counted
as lids in votes.

**Leerlijst (a newcomer).** A lid makes one per member (`POST
/api/leerlijsten {member, predecessor}`). It holds the songs of the
setlists of upcoming gigs (`optreden`, not *geschrapt*), in the order of the
next gig, or else the latest setlist (409 `no_set` without one). Each song
links its reference take, the predecessor's kept part (the chosen
predecessor, else the latest kept part) and the Reeks drill. Ticks are
private. Others see only "klaar voor de gig: 9 van 14", and only if the
newcomer shares it. There is no score, streak or ranking (PRACTICE §8.4).
Since migration 0132 (UX §4ap) the songs are rows of the member's
werklijst (`work_items.learn_list`), so a song is ticked in one place and
every count (Oefenen, the gig ring, Band → Leden (`/band/leden`), Vandaag) reads
`work_items.done_at`; `learn_items` is gone. A remake keeps the list row,
its sharing and the ticks of songs that stay; removing it drops the open
songs and detaches the ticked ones (they stay under *Klaar*). `GET /api/leerlijst`
answers 200 with `null` for a member without a list: no list is an answer
(the phone badge, Liedjes and the planner ask it on every page), not a 404.

**A take moment on the werklijst (M45; A2 BC-8, "de brug op 1:42 ging mis").**
A werklijst item may carry the take it came from and a span on that take's own
timeline (`work_items.take_id, take_start, take_end`, migration 0284; `take`,
`start`, `end` on `POST /api/practice/work` and the offline queue's `add`).
*Op mijn werklijst* on a take sends the moment only when the take played here:
the loop when one is set, else the section the playhead is in by the take's
Timing (at most two minutes), else 5 s before to 15 s after the playhead
(`music/practice.ts takeMoment`); the section name goes along. Not played: the
song alone, as before. The server takes a span of at most ten minutes, only on
a take the member may hear (`RecordingVisible`, else 404), and a read shows the
moment only while that still holds (a take made private again, or deleted,
leaves the song item). Two moments of one take are two items. The row has
*Speel dat moment* with its times: the take in the mini player from that start
to that end, repeating (`recordings.ts playMoment`).

**Leerlijst from one gig (E91).** `POST /api/leerlijsten {member, event}`
makes the list from that one event's set only (any kind with a set, not
*geschrapt*; 409 `no_set` without songs, 404 for an unknown event): every
set of the night in set order, each song once. Leden's form (no `event`)
keeps the union of the coming gigs. Each item of `GET /api/leerlijst` then
carries its slot, read from the current setlist at every read
(`store/learngig.go`, nothing stored): `in_set`, `set_no` (only when the
night has more than one set), `slot_key` (the slot's or its version's key,
transposed by the slot), `capo`, `version` and `version_name`; `reference`
prefers the version's take, and the list names its event's `setlist`. A
song looks first in the list's own event, then in the coming gigs; on none
it reads `in_set: false`. `GET /api/leerlijsten` marks a list `changed` when
a song of its event's set is missing from it or an open song is on no set
any more; a remake (*Bijwerken*) follows the set and keeps the ticks. The
band still sees only the count, and only when the owner shares it.

**Rustend and Wekken.** Any lid votes to rest (`POST /api/rust/vote`). With
a majority of lids (one when the band has one), the band gets `status =
readonly, reason = rustend` (the same readonly state as an admin pause). It
is hidden from the band directory unless a lid turns *Zichtbaar blijven in
de bandgids* on, and every tier is snapshotted in `rest_members`. Reading,
playing, the Kroniek and the export keep working. The auth middleware
refuses every non-GET except `restGate` (wake, directory). Waking needs two
*former lids* (lids at rest time, or oud-leden who left as lid), or one when
the band had only one. Waking restores the snapshotted tiers, gives a waking
oud-lid their old tier back, posts "De band is wakker!" in the first band
channel and clears the rest state. An admin `SetBandStatus` also clears it. Forum moderation belongs to people and continues during rest (`10.4).

**Export.** One band export (16 Dec: the two merged): `GET /api/export` is
an alias of `GET /api/band/export` (§ "Band → Instellingen → Gegevens (`/band/instellingen#exporteren`)"; `export.go`,
lid only), and Rusten has no button of its own: Exporteren sits just above
it in Band → Instellingen (`/band/instellingen`) and keeps working while the band rests. Only rows of
the member's own band are read (`TestRustendAndExport` checks both paths,
and that another band's marker never appears).

**Bandkroniek** (`GET /api/kroniek`). This is a timeline built from what
exists: the band's start, the first song, joins and departures, gigs from
Gespeeld, sessions (band-visible original recordings by day), accepted
agreements, rest and wake.

**Bandafspraken.** A versioned plain-text document per band (template:
naam, opnames, geld, vertrekken, repeteren). `PUT /api/afspraken {base,
body}` proposes a new version: a stale `base` gives 409 and the proposer
votes ja. Lids vote ja/nee on the latest open version (`POST
/api/afspraken/{id}/vote`). A version is accepted once ja beats nee plus every
lid who has not voted (`agreementResult`; a song proposal counts only the votes
given since 23 Dec 2026, `ProposalResult`), and the accepted one is shown in
the Vertrek.

Tests: `TestOverdrachtAndOudLid`, `TestOudLidGate`, `TestLeerlijst`,
`TestRustendAndExport`, `TestWekken`, `TestBandafspraken`,
`TestBandTransitionsWidenChecks`; e2e `lineup.mjs`.

Account verwijderen runs the same Vertrek per band (§6.7,
`TestDeleteAccountFarewell`, e2e `memoriam.mjs`).

### 10.2c Invaller until a date (built Dec 2026)

An invaller often plays for a season or a few gigs. A lid can give an
invaller a **last day**. The default is no end date, so existing bands see
no change. Migration 0096 adds `members.invaller_until` and
`invaller_after` (`aanhang` | `oud-lid`), the same pair on `invites`, and
the notice kind `invaller`. Store: `internal/store/invallerend.go`, server:
`internal/server/invallerend.go`, client: `web/src/app/band.ts`.

- **Setting it.** Band → Leden (`/band/leden`) → *Iemand uitnodigen* → *Invaller* offers
  *Speelt mee tot en met* (optional) and *Daarna* (aanhang or oud-lid):
  `POST /api/invites {tier: "invaller", until, after}`. The link, the join
  page and the member row say it ("t/m 14 mrt, daarna aanhang"). Later, a
  lid sets, moves or removes it from the invaller's row:
  `PUT /api/members/{id}/invaller {until, after}` (lid only, `until: ""`
  removes). A date before today is 400 `date`. A member who is not an
  invaller gets 409. Only the lids and the invaller see the date
  (`GET /api/members`). Any tier change other than to invaller or wacht
  drops it (trigger `invaller_until_clear`), so an old date never comes back.
  A tier change also drops a date that already passed (`setTier` in
  `store/tiers.go`): someone approved as invaller after their invite's last
  day starts without one, instead of being swept back to aanhang a minute
  later. A date still ahead stays with the approval.
- **The end.** The date is the last day in server time. From midnight on,
  the member is no longer an invaller. The server enforces it in two places.
  `SessionMemberBand` ends an ended period before it serves a request, so the
  first request after midnight already has the new tier. A sweep runs every
  minute and on start (`runInvallerSweep`). *Aanhang* is a tier change.
  *Oud-lid* runs the Vertrek with its defaults (every layer stays as
  their part, §10.2b), so the afscheidsmap, the takeaway, the Leerlijst and
  the pot lines follow the oud-lid rules. It also runs in a resting band.
  There the rest snapshot gets the new tier too. Open streams take the new
  tier at once (`TierChanged` → `hub.retier`).
- **Notices.** Three days before (`InvallerNoticeDays`), the invaller and
  every lid get one bell notice per member and date (`what` is
  `<member>:<date>`, unique). It also goes to devices that opted into Web
  Push, under *requests*. It carries only the name, the date and the next
  tier. A moved date reminds again. A notice for a date that no longer
  holds is not listed. When the period ends, every lid gets one more
  notice, "Jesse is nu aanhang" (or oud-lid), with the same content rules
  (`what` is `ended:<member>:<date>:<tier>`).

Tests: `TestInvallerUntilADate` (fake clock: the last second still counts,
midnight ends it, notice once, moved date, open stream, oud-lid),
`TestInvallerEndDropsWithTheTier`; e2e `invallerend.mjs`.

### 10.2d In memoriam (built Dec 2026)

When a member dies, the band keeps their name and work and stops asking
them anything. Migration 0098 (`memoriam`), store `memoriam.go`, server
`memoriam.go`, client `lineup.ts` (Leden) and `security.ts` (the alert).

**Two lids.** A lid picks *In memoriam…* on a member's row in Band → Leden (`/band/leden`)
(any tier but wacht, never themselves). The dialog says what happens, that
a second lid confirms and that the person's own devices can undo it for 30
days. `POST /api/memoriam {member}` records the ask; another lid confirms it
with the same call from the ask in Leden (*Bevestigen*). In a band with no
other lid than the asker, the ask is enough. A lid withdraws a waiting ask
with `DELETE /api/memoriam/{member}`. All three are `lidOnly`.

**What it does.** The member becomes oud-lid (`prev_tier` kept), their ink
layers stay as read-only parts named after them (`band_parts`), open tier
requests and an open departure go, and the admin log gets `band_memoriam`.
Name, recordings, songs, revisions and messages stay. Band → Leden (`/band/leden`) shows a
quiet *in memoriam* by the name instead of the tier pill (`Member.memoriam`).
Nothing asks them anything: as oud-lid they drop out of the planner,
reminders and votes (`formerLids` skips them for waking), and scene-wide the
invallerlijst (`invalTargets`) and the Muzikantkaart directory (`Cards`) skip
an account in memoriam (`InMemoriam`).

**The way back.** Against two lids "burying" a living member, the person's
account gets an alert (`account_alerts` kind `memoriam`, detail the mark's
id) on every device. It stays in the banner with *Klopt niet,
terugdraaien* while it can be undone: `POST
/api/account/memoriam/{id}/undo` (a personal route, so it works as oud-lid)
by that account only, within 30 days of the mark (`MemoriamUndo`; 409
`{late}` after). Undoing restores the tier, drops the parts it made and the
mark, and logs `band_memoriam_undo`. Anyone else gets 404.

**Next of kin** may ask the server's admin to delete the account (§6.7, *At
the request of next of kin*).

| who | may |
|---|---|
| a lid (not the member) | ask, confirm another lid's ask, withdraw a waiting ask |
| invaller, aanhang, oud-lid | nothing (403) |
| the member's own account | undo within 30 days |
| the server admin | delete the account at the request of next of kin, with a note in the audit log |

Tests: `TestMemoriam`, `TestAdminDeleteKin`; e2e `memoriam.mjs`.
### 10.2e Band opheffen: closing a band for good (built Dec 2026)

Band leader's decision, 18 Dec 2026: every lid agrees, the band export is
downloaded first, then 30 days to change their mind, then everything of the
band is wiped. Resting (§10.2b) stays the way to stop for now. Migration 0103
(`band_closures`, `band_closure_votes`, `band_exports`; `workspaces.status_reason`
and `notices.kind` gain `opheffen`, widened in place like `rustend`). Store
`internal/store/bandclose.go`, server `internal/server/bandclose.go`, client
`web/src/app/bandclose.ts` (Band → Instellingen (`/band/instellingen`), under Rusten).

**The journey.** Anna and Bas are the lids of Wolven, Ivo plays as invaller,
Fien follows as aanhang, and Wolven shares a space with Vossen. The band
stops for good.

1. Anna opens Band → Instellingen → Band opheffen (`/band/instellingen#opheffen`). *Wat er gebeurt, en
   voor wie* lists what is wiped and what each group keeps (below). Step 1 is
   *Export downloaden*; until a lid downloaded the band export in the last 24
   hours (`band_exports`, written when the zip finished), *Band opheffen
   voorstellen* stays disabled and `POST` answers 409 `{export}`.
2. Anna proposes (armed). Her proposal is her agreement. The lids read a line
   in their own channel (*Alleen leden*, else the band channel), and every
   other lid gets a bell notice (`notices.kind = opheffen`, `what` = the
   proposal's start), also as a Web Push under *requests* (band leader's
   decision, 18 Dec 2026). It carries only the band (title), that closing was
   proposed, and the path `/band/instellingen#opheffen`. It goes once the lid
   answers or the proposal ends (agreed, refused, undone, or the admin's
   state).
3. Bas sees *Anna stelt voor…* with who agreed and who did not yet. *Niet
   opheffen* by any lid ends the proposal (the lids read that too). *Ik ga
   akkoord* by the last lid starts the 30 days.
4. The band is read-only (`status = readonly, reason = opheffen`). Every tier
   sees the bar with the date (`band_status.closes`, unix ms): lids and
   invallers that everything will be wiped and how to keep their own data,
   aanhang that the band will disappear from their list. Lines go to the band
   channel, the aanhang channel and every space shared with another band.
   Reading, playing and the export keep working.
5. Within the 30 days any lid can *Opheffen terugdraaien*, and the server
   admin can set the band to any other state in Beheer → Bands (`/beheer?tab=bands`) (the bands list shows
   *Wordt opgeheven op …*). Undoing returns the band to what it was: resting
   if it rested, else active. Waking a resting band waits until the closure
   is undone (409 `{closing}`).
6. After the 30 days a sweep (every minute, and at start) deletes the band.

**Who may.** Only a current lid proposes, agrees, says no or undoes (all
`lidOnly`; `POST` and `DELETE` also pass the read-only gate, `restGate`).
A band paused by the admin or by its plan cannot be closed this way (409
`{readonly}`). A resting band can. A lid who joins during the proposal must
agree too; one who leaves no longer counts.

**What is deleted.** After moving the personal files to their owners, the server
deletes everything still carrying the band's `workspace_id` through the
normal deletion paths: the workspace row cascades through every band table
(songs and revisions, setlists, planner, recordings and takes,
Partijen, song files, channels and their messages, the pot, the
agreements, the band page and releases, invites, members). The server deletes media rows and jobs in the same transaction and removes their files after commit. The recording
triggers leave receipts that the server drains at once
(`sweepDeletedRecordings`, the take and part sweeps); copies on operator
storage follow through the placement sweep, as for any deleted recording.
The admin log gets `band_closed` (name and id only). `TestBandClose` walks
every foreign key to `workspaces` and `members` and every `workspace_id`
column for stale links. It tests rollback and owner-only playback after closure.

**What stays, and for whom.**

| who | after the wipe |
|---|---|
| lids and invallers | their account; the band is gone from their list. Their personal library, including never-shared rounds, stays available under Ik → Mijn opnames (`/ik/opnames`). |
| aanhang | the band is gone from their list |
| other bands in a shared space | the space stays; the items the closing band shared and its notes as the band go. Its members' lines stay under the writer's name, without the band (route C, choice 4) |
| other bands' copies of a song | stay theirs |
| Gesprekken and own plein posts | stay the person's, also for someone in no other band, who still reads and writes their Gesprekken (§10.10). The band's own channels go |
| person blocks on its members | stay: a block holds for the account (`blocked_member` becomes NULL; Ik → Instellingen → Contact en blokkeren (`/ik/instellingen#privacy`) lists it under the name it was made with and lifts it by its id) |
| contact requests | an open one from a member goes on from their other band; one from someone in no other band, or to a member of the band, goes |
| RSVPs and *samen spelen* pairs of its members | go |
| shared costs, rooms | the other bands' lines and rooms stay; the band's own share goes |
| crew helpers from other bands | get the generic "ended" notice |

Tests: `TestBandClose`, `TestBandCloseFromRest`, `TestBandCloseWipeKeeps`; e2e `bandclose.mjs`.

## 13. Gig pack data (Dec 2026)

UX in docs/UX.md §4k.

- `events.details` (JSON, migration 0042): load_in, soundcheck, doors,
  set_start, curfew (HH:MM), contact, phone, address, parking, catering,
  notes. Band-internal. The calendar feed (a band token: whoever has the URL
  reads it) and aanhang members get only the public part (times, address,
  parking): never contact, phone, catering or notes.
- `song_files`: PDF attachments per song (BLOB in SQLite, 25 MB, 8 per
  song, must start with `%PDF-`), served inline with `frame-ancestors
  'self'`. A song imported from Word or OpenDocument keeps that original
  too (M48; a zip named `.docx`, or `.odt` naming its own type,
  `store.SongFileMime`), served only as a download with a sandbox CSP; only
  a PDF can be a reading view or be replaced. A band move carries both. Band-only (not in the aanhang allowlist). Not counted in the
  storage plan yet; Litestream backs them up with the database.
  `rev` counts replacements: `PUT /api/songs/{id}/files/{fid}` (*Vervangen*)
  keeps the id with new bytes, so a reading view and the own pen (M30) stay
  attached. The file is served without `Last-Modified` and with
  `X-Akkoord-Rev`.
- `song_readings` (migration 0282, M29): a member's choice to read a song as
  one of its PDFs on Podium and in the set (`GET /api/readings`,
  `PUT /api/songs/{id}/reading {file}`, 0 back to the text). Personal like
  `song_views`: fence-free, kept by a member merge, in the personal export
  (`pdf_leesweergave`, the file name only), removed at account deletion,
  cascades with the attachment, never part of a band move. The song text stays
  the source for scat, transpose, Samen and everyone else.
- **PDF reading view, rendering.** Akkoord draws PDF pages itself, in the
  browser, with its own reader (`web/src/pdf/`, TypeScript, no dependency) on
  a canvas per page. Native `<embed>` has no inline viewer on Android Chrome,
  shows only the first page on iOS and keeps keys (the pedal) inside the
  plugin; server ffmpeg has no PDF decoder; pdf.js would be an npm
  dependency. The reader covers xref tables and streams, object streams,
  repair of damaged files, standard encryption with an empty user password
  (RC4, AES-128, AES-256), Flate, LZW, ASCII85, ASCIIHex, RunLength and CCITT
  G3/G4 (JPEG goes to the browser), embedded TrueType, CFF and Type 1 fonts
  drawn from their outlines, Type 3 fonts, the standard faces with a system
  face, paths, clipping, gradients, images with masks, forms, optional content
  and annotation appearances. What it cannot draw (JBIG2, JPEG 2000 outside
  Safari, soft masks, tiling patterns, a missing non-text font) is a gap: the
  page says *Deze pagina mist iets* with *PDF apart openen* (the browser's
  viewer). Podium draws the shown page and its neighbours only. The offline
  plan keeps the reading-view PDFs of the kept songs (`offlineplan.keptPdfs`);
  the service worker allows `/api/readings` and `/api/songs/{id}/files/{fid}`.
- `stage_plots` (migration 0159): one per band plus edited gig copies.
  `GET /api/stageplot?event=ID` inherits the band plan with the date's
  players. The first edit checks `band_rev`. Further edits check the copy's
  `rev`. A reset on the current revision removes only the gig copy.
  Person spots follow the main role and keep monitor and input edits by
  place, role and channel index. The JSON body (items with kind/label/x/y in
  percent, inputs, note) has a revision number. A save on a stale rev gets
  409 with the current plot. `stage_plot_links`: hashed tokens with a
  public ref, revocable. They are served at the one gig link
  `/optreden/{token}` (below) as server-rendered HTML with
  `default-src 'none'`, no script, no-store, noindex; it shows nothing but
  the plot body and the band name. Links made before the merge,
  `/podiumplan/{token}`, answer 308 to `/optreden/{token}`, so a sound
  engineer's saved link keeps working; a revoked one gets the brief's
  *Deze link werkt niet meer*.
- `event_brief_links` (migration 0105): a read-only page for one confirmed
  gig, for crew or an organiser without an account (UX: the day sheet's
  *Briefing zonder account*). Hashed tokens with a public ref, made and
  revoked by a lid (`/api/planner/events/{id}/briefs`). `/optreden/{token}`
  is server-rendered like the Podiumplan (no script, no-store, noindex, the
  failed-lookup limiter) and built from a fixed list: band name, day, the
  public draaiboek part (times, address, parking) and the place; the contact
  and phone, the catering, the stage plot and the setlist's song titles only
  when ticked (each off by default), and a link to the calendar entry
  (`/optreden/{token}/agenda.ics`, below). Song titles only, never a chart:
  chords with scat are the personal brief's (below). Every `/optreden` page
  gives a chat preview card (Open Graph title and line from what the page
  shows, Akkoord's card image, `twitter:card`). Never song text, the event note,
  draaiboek notes or member lists. Shared stage plots include first-name labels and roles. It answers 404 once revoked, when the gig is no longer confirmed or
  deleted, and after the day following the gig (server time).
  **Personal briefs** (migration 0204, one link per outsider): a link with a
  person (`member_id` of a band member, or only a `person` name for someone
  outside the band, the `role` tapped in the line-up and a typed `fee` in
  cents) is that person's own gig brief, made from a row of the gig's
  line-up for an invaller found outside Akkoord or a quiet member who will
  not open the app. Its page shows the person's part (a member's follows the
  date's line-up live, and per song the song's own Bezetting for that date,
  W86: the date's swap per role (W71) and any decision for a song, so Ivo on
  bass in one song only reads the bass lane open there and folded elsewhere,
  a song without their part says *Dit nummer speel je niet mee* with every
  lane folded, and the head names every part they play that night; when the
  Bezetting has them in no song the line-up's roles stay; off both it says
  so instead), the times, place,
  address, parking, contact and catering, a calendar entry
  (`/optreden/{token}/agenda.ics`: the public draaiboek part only, no note,
  contact or setlist name), the set in order with title, artist, key, capo
  and tempo as the setlist sets them, each chart as the scat sheet
  (`scat.Sheet`, seeded per link and song, rule 1; with *Met echte tekst*
  ticked for this link the band's own sheet, `scat.Text`, §6 W85) read for the person's
  part (W81): in the written key of a transposing part as Blad lezen
  Automatisch reads it (a saxophone without a type stays in concert and
  says so), the song's form first (sections, bars, ×N, where their lane
  plays; `briefForm`, to follow the W78 Vorm reading), their own lane open
  and the other parts folded behind a tap (`<details>`, no script; every
  lane open for a link without a part), the band's reference take
  per song (`/optreden/{token}/referentie/{song}`: only a chapter of a
  recording the whole band sees and never a release master, served as the
  chapter's cut, which the server asks for when the link is made, or the
  original when the take is the whole recording; without ffmpeg only the
  latter), and the fee: the member's invaller fee for this gig
  (`event_invaller_fees`) when there is one, else the typed amount; never
  anyone else's. Open Graph lines give a chat preview (band, day, the
  person's name). One link per person and gig: a new one replaces the old.
  The page asks *Speel je mee?* in a plain form (`POST
  /optreden/{token}/antwoord`, `answer=ja|nee`; the token is the authority,
  the same answer again changes nothing, and it closes after the gig's day;
  `answer` on the link). Someone outside the band who said ja fills the open
  part the link was made for, as a substitute does (`subs` in the planner,
  `eventAsks`), until *Toch niet* or the link is revoked; until then the row
  reads *Briefing: Ruben, nog niet bevestigd* and the part stays open
  (leader's decision, 22 Dec 2026). A member's own link sets that member's
  answer for the date (kan or niet). Each change tells whoever made the link
  in the bell (`event` notice, what `playing`/`notplaying`).
  It dies like every brief link and also when its member leaves the band;
  the sweep then deletes the row, so an outsider's name and fee are kept no
  longer than the link works. Nobody needs to maintain it: the part, fee and
  set are read when the page opens, and the line-up row says which person
  has a link (*Briefing: Ruben*).
  **A rehearsal's briefing** (W33, A1 3F): a confirmed rehearsal gets the
  same personal link from its line-up row, never the crew or room link
  (`store.Briefable`: a gig gets every link, a rehearsal only one person's;
  409 otherwise). Its page reads *Repetitie · {band}*, *Begint {tijd}* in
  place of the draaiboek's times, the place, the part and the set as above,
  no fee (the sheet asks none), and `repetitie.ics`; *Speel je mee?* and a
  member's answer work as for a gig, and the bell says *speelt mee op de
  repetitie van {dag}*.
  **What changed** (S87, migration 0264; A1 proposal 1F): the gig keeps two
  stamps, `set_changed_at` (another setlist linked, or the linked setlist's
  items changed: songs, order, key, capo, tempo, notes, breaks; a rename is
  no change) and `times_changed_at` (the start time or the draaiboek's
  load-in, soundcheck, doors, set start or curfew), set by triggers so every
  write path counts. A brief page opened after a change made after its own
  link says so on top: *Gewijzigd op {dag}: set, tijden* (the set only on a
  link that shows it; a personal brief always shows it). A set change of a
  confirmed or optioned gig from today on tells the band's invallers on
  that gig (on its line-up, or holding a personal brief they did not
  decline): an `event` notice, what `set`, never to the lids or whoever
  changed it, refreshed rather than repeated while unread; push and mail
  follow the person's existing *Afspraken* choice and carry the gig's day
  and who, never a title. The same holds for a set change taken from a
  proposal (`publishDecision`). A brief link may also tick **Wat we van de
  zaal nodig hebben** (`show_needs`): the evening's list of §10.6b as
  counts and kinds, what the room is asked for and what the band brings
  itself (`store.RoomNeedsOf`), never a name, so the room gets one link
  with the times, the stage plot and the needs.
  **One gig link for crew and the room** (migration 0205): `/optreden/{token}`
  is the one address an outsider gets for a gig. It resolves a brief link,
  then a crew task's link (`crew_jobs.invite_hash`), then a stage plot link
  (above). *Gast uitnodigen* on a task (*Taken*) makes the task's link, sent
  to one person: before the task is taken it shows the day, the times, the
  place, address and parking, the task and its instruction, a calendar
  entry, and a form *Je naam · Ik doe dit* (a plain form post to the same
  address, `form-action 'self'`, refused from another origin; no account,
  no script). A name fills the task at once like a confirmed helper
  (`crew_guests`: the job and the name, nothing else) and the band's lids
  get the usual crew notice; then the page also shows the contact the band
  picked for the task, the setlist's titles and, for *Geluid*, the gig's
  stage plan, plus *Ik kan toch niet*. Never song text, member lists or
  contacts, fees, recordings or draaiboek notes. When an account helper
  already has the task the page says it is taken and shows no handover.
  Someone with an account can still sign up in the app with the same token
  (`/ik#crew=…`, the G05 flow, which consumes it). The band sees the name
  with *via de link, zonder account*; *Plek vrijmaken*, accepting someone
  else, *Link vervangen* or *Link intrekken* end the link, as do cancelling
  the task, the gig no longer being a confirmed gig and noon on the day after
  it. Nobody needs to maintain it: the times, place and plan are read when
  the page opens, so a moved gig shows the new time; the standing crew seat
  (K80) stays for an engineer who serves several bands.
  **Camera link** (migration 0220, `live_cameras`; AGENTS.md rule 5, band
  leader's decision 22 Dec 2026): a lid who may go live at the event (or the
  organiser of a personal scene evening) hands that night's camera to a
  named helper without an account, from the event's Live block (*Wie
  filmt?* → *Camera geven aan…*: a name, the night's Live settings shown
  read-only, the contact tick, and the rights and notice ticks where the
  event needs them, set by the maker). At a gig the camera rides on the
  helper's personal brief: one link, `/optreden/{token}`, the brief's own
  token; elsewhere the link is the camera alone. The page (no app bundle,
  only `camera.js`, in the browser's language) shows the day, start, place,
  address, the contact when ticked and four steps, *Camera proberen* (local
  preview only) and, inside the camera window, *Camera aan*. The camera
  window (band leader's decision, 25 Dec 2026) opens two hours before the
  start (without a start time: the day part's usual start, middag 12:00,
  avond 18:00, else 12:00; never before 00:00 of the day) and lasts until the
  end of the evening (06:00 the next morning); before it the page says
  *Op {dag} vanaf {tijd} staat hier Camera aan*. A link that no longer works
  says why and whom to ask: *ingetrokken*, *Het optreden gaat niet door*
  (cancelled), *Live staat uit voor deze avond* (no longer confirmed, Live
  off, the service paused, or the maker may no longer go live there),
  *verlopen*, or *andere telefoon*; each names whom to ask, the maker
  (*Vraag het Lotte.*), and the contact when ticked; *ingetrokken* says *Vraag
  het de band.*, since any lid may withdraw and the page never says who did. The page has the public pages' language row
  (`?lang=`). That
  first tap (a POST) binds the link to the device with an HttpOnly,
  SameSite=Strict cookie scoped to `/optreden/{token}/camera`; only its hash
  and a coarse label (*iPhone, Safari*) are kept. The stream is the maker's
  (`live_streams.streamer`, `camera_id`): plan, probation, rights tick, tray
  and chat; its key goes once to that device and every stop, revoke or
  *Andere telefoon toestaan* ends it (a new start gets a new key). Every use
  re-checks that the maker may still go live there, the event is confirmed
  with Live on and it is inside the camera window; a running stream whose link
  stopped qualifying is stopped by the poller. Any lid sees the night's
  line (*Camera: Lotte · link gedeeld*, *camera aan*, *Lotte is live*,
  *gestopt*, *ingetrokken door …*), may stop, withdraw or allow another
  phone; only the maker sees the viewer count. Lids who watch see *Camera:
  Lotte* in the player and may send one of five fixed hints (*Geen geluid*,
  *Beeld staat scheef*, *Dichterbij*, *Ver weg genoeg*, *Goed zo*; at most
  one per ten seconds per band), which the camera shows for two minutes; the
  helper reads no chat. When nobody maintains it: an unopened link does
  nothing and its line goes after the night; a gig that is cancelled or no
  longer confirmed kills it, a moved gig moves it (it names the event, not a
  date); the sweep deletes the row with the brief the day after, keeping
  nothing of the helper; the video stays private in the maker's tray.
- `lesson_brief_links`, `lesson_brief_takes` (migration 0117): the
  *Lesbrief*, one setlist shared with the pupils and parents of a teacher's
  lesson band, who have no account (Akkoord stays 16+; UX §4s, PERSONAS
  R16). Hashed tokens with a public ref, made and revoked by a lid or a
  coach (rule `lesbrief`, §10.2; a coach only their own links)
  (`/api/setlists/{id}/lesbrief`), with an end date (1 to 366 days).
  `/lesbrief/{token}` is server-rendered like the event brief (no script,
  no-store, noindex, no-referrer, the failed-lookup limiter; `media-src
  'self'` for its audio) and built from a fixed list: the band name, the
  teacher's free *Wanneer* and *Waar*, the confirmed planner dates linked to
  the setlist (day, kind, start, place), and per song the title, artist, key
  and capo and tempo as set on the setlist, the chord chart (`scat.Chart`:
  section headers and chord lines, no sung line) or, when ticked, the scat
  sheet (`scat.Sheet`, seeded per link and song), transposed in Go, and the
  song's grips per instrument. For a song the setlist transposes, the grips
  in the lesson key come from the teacher's browser: the panel moves each
  picked shape with the music modules (`web/src/song/lessongrips.ts`; a
  shape with open strings becomes the library's first grip on that
  instrument) and sends them with the link (`grips_json`, per song and
  transpose); the server checks shape and size only (`sheetReq` limits,
  names must be chord symbols). When the setlist's key changes, *Bijwerken*
  (`PUT /api/setlists/{id}/lesbrief/{ref}`) sends them again; until then the
  page says the grips for the new key are not there yet. A *Probleem melden*
  link goes to the signed-out report form (`/melden?lesbrief=<report_id>`,
  an opaque id, never the token or the ref), only when the server serves
  that form and public pages are on. The notice targets that link's setlist
  (report kind `lesbrief`); an admin's *Verbergen* takes its links offline. Recordings: only
  the maker's own complete uploads, each marked *docent* (their practice
  take) or *les* (a recording of the lesson); a *les* recording needs the
  maker's confirmation that the parents consented, stored as `consent_by`
  and `consent_at`. A lesson-origin upload can only be offered as a lesson.
  Each audio request checks the current origin and consent. The slot number
  is stable after deletion or withdrawal of another take on the same link.
  The page labels them by kind and day only;
  `/lesbrief/{token}/opname/{n}` streams the original. Never lyrics, member
  or pupil names, the setlist's name or item notes, event notes, recording
  names or photos. No column holds pupil data. 404 once revoked or expired.
- `lesson_brief_practice` (migration 0256, H21): the Lesbrief's *practice
  list* for the next lesson. Per link, assignments of fixed choices only: a
  position of the setlist (`item`, so a song that is on the set twice is
  told apart) stored with the song, version and transpose it had when
  saved, a section the public chart shows, an instrument from the one list,
  repetitions (0-20) and a practice tempo (30-300 bpm), and the slot of one
  of the link's own recordings to play along with. Never free text, pupil
  data or attendance (leader, 22 Dec 2026: no attendance at all). On the
  link: `practice_for` (a confirmed planner date of the setlist, or '' for
  the next lesson), `practice_at`, `practice_rev` (a save on an older
  setlist revision answers 409) and `take_slots`, the next audio slot: a
  slot is never reused, so `/opname/{n}` of a removed recording stays 404.
  Consent for a recording of the lesson is kept per selection
  (`lesson_brief_takes.consent_by/at`) and asked again for each one added.
  Only the link's maker adds recordings, from their own complete uploads;
  the maker or the uploader may take one off; any lid may change the list
  or revoke the link. `POST …/lesbrief/voorbeeld` renders the same page
  for the panel (*Zo zien leerlingen het*, a sandboxed frame without
  script, players on the member's own audio route). The page shows the
  list first after when and where: *Oefenen voor dinsdag 5 januari* with
  per assignment the song's number and title, the choices, the take's
  player inside it (with a note when the setlist transposes the song, as
  the take may sound in another key) and a page link to that position's
  chords. **When nobody maintains it:** an assignment whose position no
  longer holds the same song, version and key, or whose section is gone,
  is hidden (the page says one is being checked) and the panel shows
  *Controleer oefenlijst*; after the lesson day the heading reads
  *Oefenlijst van de les van …* and says that no list for the next lesson
  is set; a list without a day shows when it was set. A stale list is
  never shown as this week's. Existing links carry no list until a lid
  opens *Oefenlijst* at the link.
- `lesson_pupils`, `lesson_pupil_takes` (migration 0268, S98): a pupil
  sends a take to the teacher. Off per link until its maker switches
  *Opnames van leerlingen ontvangen* on (`inbox_at`); then the page links
  every assignment and one block to `/lesbrief/{token}/stuur`. The steps
  are pages without script. First send from a device: the name the teacher knows
  the pupil by (at most 30 characters), *16 or older?* (never a date of
  birth), then the pupil's own tick, or under 16 a parent's tick on the
  same device; nothing is kept before it. The consent record holds the
  label, the age answer, who consented, when and the text's version, and a
  hashed receipt token that lives in an HttpOnly cookie for this link's
  path and in the pupil's own link *Jouw opnames* (`…/jij/{receipt}`),
  which plays their takes (listening copy, or an mp3 or wav with its tags
  cut out; the original is served to nobody), shows the teacher's timed
  remarks read only, erases one take or withdraws everything. A take is a
  recording of the link's maker (`origin` les), private, with its pupil
  row: visible to the maker alone and in no list, never shared, helped,
  published, carried by an export, Overdracht, Verhuizen or a leaving
  member, and every recordings route outside open, hear, waveform,
  remarks, seen and delete answers 403. Limits: 64 MiB and 15 minutes a
  take, 5 a day and 10 kept per pupil, 60 and 1 GiB per link,
  `lesson_inbox_mb` per server, 10 new pupils per link a day; a blocked
  device hears that the teacher cannot receive now. **When nobody
  maintains it:** a take goes 4 months after it was sent or with its link
  (revoked, expired, hidden, the band read-only, the maker gone), at the
  latest at the hourly sweep; a consent without a take goes after a week.
  **The teacher's side (S98 P5).** The switch sits under each of the
  maker's own live links in the Lesbrief panel (`PUT …/inbox`; another
  lid's link has none) with *Ingeleverd* per pupil label: assignment, day,
  length, *nieuw*, *Beantwoord* or not, *Weg op*, *Alles van … wissen*,
  *Dit apparaat blokkeren*, and *Alles wissen* when switched off with takes
  left. A take opens on its own page named after the pupil, never inside a
  night, with none of the band's controls; the comment bar reads
  *Leerling ziet dit*, without replies, mentions or a role chip, and
  *Jouw opnames* shows those remarks read only. The bell `lesinbox` goes to
  the maker alone; push and mail say *Nieuwe opname via je lesbrief* and
  never the label. Beheer → Bewaken → Status en back-ups (`/beheer?tab=bewaken&view=status`) shows only *Leerlingopnames · n · size*.
  **Recording in the page (S98 P4).** Once the device has consented, the
  file form loads one self-hosted, content-hashed bundle
  (`web/src/lessonsend/`, `lessonsend.js`) and nothing else: CSP
  `script-src 'self'; connect-src 'self'; media-src 'self' blob:`,
  `Permissions-Policy: microphone=(self)`, the words in the page's
  language in `data-text`. *Opnemen* records with the browser's own
  MediaRecorder (webm/opus, mp4/aac or ogg, whatever the browser makes),
  with a level meter from an AnalyserNode and a clock that stops at
  15:00; *Luister terug* plays the take from a `blob:` address in the
  page, *Opnieuw* drops it, *Versturen* posts it with a progress bar to
  the same `POST …/stuur` as the form, with the browser's measured length
  (`len`). A failed send keeps the take in the page; a refusal shows the
  server's own line. The file picker stays below (*Of kies een bestand*)
  and gets the same progress bar. A denied microphone or a browser
  without MediaRecorder leaves the file picker with *Neem op met je
  telefoon en kies het bestand.* Without script the page is the plain
  form. Length: ffprobe's reading; a webm that carries none (as a
  browser's recording does) or a server without ffprobe takes `len`,
  and over 15 minutes is refused; the waveform job measures it later. The
  steps before consent and *Jouw opnames* load no script. Every request
  goes to this server; no audio leaves the browser before *Versturen*.
- Set times, the set clock and pitch detection (McLeod NSDF) are pure TS
  (`web/src/app/settimes.ts`, `web/src/music/pitch.ts`); the zip reader is
  `web/src/app/zip.ts`, the importers `web/src/song/bulk.ts` and `library.ts`.
  Spreadsheet and OnSong library conversion is local. The importer skips
  database files, resolves selected songs and unambiguous title/artist matches
  in review order, and saves each chosen list through `POST /api/setlists`
  only after all referenced ids are available. An interrupted batch can leave
  successful imports in the band. Existing songs and lists are never updated.

### 10.2f Stil geworden: a bandmate who drifts away (built Dec 2026)

The commonest way someone leaves a band leaves no trace: they stop
answering and stop opening anything, and the band notices only when it has
become a row. When a lid or an invaller has shown no sign of life in their
band for six weeks (`DriftAfter`), the band's other lids get **one quiet
notice** (kind `stil`): "Sanne is stil geworden: niets beantwoord of geopend
sinds 3 november. Vraag hoe het gaat." Migration 0232
adds `members.opened_at`, `members.drift_noticed_at`, `workspaces.used_at`,
`workspaces.used_since`, the table `quiet_told` and the kind. Store:
`internal/store/drift.go`, sweep: `runInvallerSweep`
(`internal/server/invallerend.go`), client: the notice in `talkview.ts`, the
card in `web/src/app/band.ts`.

- **A sign of life** in that band: opening it in a signed-in session
  (`opened_at`, stamped at most daily when `SessionMemberBand` resolves the
  member, so the stamp is read with the session and never written more than
  once a day); an answer in the planner, also by an answer link from a mail or
  one a bandmate filled in because they answered in the group chat (§E12),
  but not the dates a standing weekly answer fills by itself; setting a
  weekly answer; a message, a song revision or a recording; joining the band.
  The migration starts `opened_at` at the account's newest device visit, so
  no spell starts before the feature existed.
- **Only while the band is in use** (leader, 22 Dec 2026). The six weeks
  count only while someone uses the band. `workspaces.used_at` is the last
  time anyone opened it and `used_since` the start of the current stretch of
  use: an opening after `BandPause` (two weeks) without anyone opening the
  band starts a new stretch. A spell is counted from the later of the
  member's last sign of life and `used_since`, so a summer break, a band
  between projects or a server that was off tells nobody about anybody; the
  notice still names the member's own last day.
- **Who counts.** Lids and invallers of a band in use (status active or
  grace; a resting or read-only band is skipped). Not an invaller past
  their end date (also before the sweep ends the period), aanhang, someone
  waiting to get in, or a member In memoriam.
- **Who hears it.** The band's other lids who used the band within the same
  six weeks, so a lid who drifted too is not told about others. Never the
  member. The notice is quiet: in the bell only, never pushed or mailed
  (`alertOf` has no line for it), no count, mark or badge in any list; the
  member list and Overzicht look the same as before.
- **Once per spell.** `drift_noticed_at` records that the current spell was
  told; the sweep tells a spell only when nobody was told after the last sign
  of life. A sign of life ends the spell; six quiet weeks after it tell
  again. The notice's `what` is `<member>:<last sign of life>` (unique per
  lid).
- **What a lid can do.** The notice opens the member's card in Leden
  (`/band/leden?lid=<id>&stil=<day>`) with a *Stil geworden* box: *Vraag hoe
  het gaat* (a Bericht with that member, K50), a lower tier (lid to
  invaller, invaller to aanhang; a second lid may need to agree, §10.2) and
  *Einddatum geven* (an invaller's last day, §10.2c; for a lid it first asks
  invaller). The box shows only on that card, only for a lid, never on the
  member's own card.
- **When nobody maintains it** (builder rule 7). Nothing needs upkeep:
  everything is derived. When no lid acts, nothing else happens: no
  reminder, no tier change, no second notice for the same spell. The notice
  leaves every bell by itself as soon as the member shows a sign of life, or
  is no longer a lid or invaller, so a stale "stil" is never shown as fact.
- **Privacy.** The privacy text names the per-band "last opened" day and
  the one notice. The data export lists `last_opened` per membership and,
  because it is the member's own data (leader, 22 Dec 2026), the days a quiet
  notice went out about them (`quiet_notices`, from `quiet_told`): the day
  only, never who got it. Deleting the account drops those days. The notice
  carries only the name and the day, never what the member did or did not do.

Tests: `TestQuietMember` (fake clock: 41 days nothing, 43 days told once,
never to the member, never pushed, gone when the member answers by mail,
a weekly fill is no sign of life, a new spell told again to the lids who use
the band, past end date and In memoriam never, the member's export lists
each day told and no lid), `TestQuietBandPause` (90 days nobody opened the
band: nothing when it is opened again, 41 days of use nothing, 43 told with
the member's own last day), `TestMemberActiveUsesIndexes`;
e2e `inactive.mjs` (the lid's bell and card at 390 and 1440, no notice after
a whole-band pause, the day in the member's own export), `notify.mjs`
(no local or pushed notification for it).

### Gig assignments

A full member manages tasks for a confirmed *optreden*. Aanhang, Invaller
and full members can apply. An outside musician signs in to an existing
account and previews a private one-use link. The fragment reaches the server
only in a POST body. Store only its digest. Applying consumes it in the same
transaction. No membership, profile listing or RSVP changes. The host can
replace or revoke an unused link. Only a host sees the applicant roster.

An assignment belongs to one event, with one confirmed person and pending
reserves. Check the event revision on creation and the job revision on every
change. A single transaction replaces a confirmed helper. No automatic
promotion. Recheck the account and original membership,
blocks and current assignment on each read. A change of date, day part,
start or venue on the same confirmed gig keeps the helper and reserves.
The job revision advances. Each active applicant gets a bell notice with
the current date and time after an access check. Another change replaces
that notice. An unanswered application still grants no briefing access.
Changing the kind, cancelling, deleting, withdrawing or removing ends
access. Access expires at local noon on the following calendar day.
Moving or restoring an event cannot reopen an expired or cancelled task.

The helper receives only the short instructions, separately entered
contact, call times, ordered song titles and expressly selected shared
photos or videos from the event. Sound also receives the current printable
technical plan including its input list. Each file and range requires
authorization. Unsharing or moving a file removes the selection. Never
include lyrics, a recording, the internal draaiboek or transferable
media and plot links. Existing independent band access still applies.
Personal export contains the applicant's own role, date and decision.
Public calendars, offline sync, stage following and music exports carry no
assignment data. Closing a grant cannot recall previously viewed material.

### Manual participation reminders

A full member can remind the people still missing an answer to a current
planner day and part or an open internal repertoire vote. A unique daily
claim covers all senders and all events in that slot. Count automatic
availability and neutral votes as answers. Exclude the sender, blocked
accounts and opted-out members. Recheck pending actions for badges, bell
and push, including retries. Reminders use generic text, a direct link to
the question and a separate per-device push opt-in. Never disclose a list
of recipients or deliver a reminder for a private conversation.

### Set tempo, personal click and performance details

A set song may have an integer `bpm` in 30–300. Resolve a personal adjustment, then slot, then the pinned or band chart. A missing tempo gives the metronome a labelled 100 starting point only. Key a personal adjustment by song, version and occurrence (set ID, set revision and position). Never send it in Samen. Keep saved charts immutable in the reader and derive the tempo for display and print. The explicit song action edits one Tempo or BPM header with the normal revision check. Offline it stores a member-scoped suggestion for review.

Meespelen → Klik instellen saves the click in the same revisioned text. `Tempo: 120 achtsten` divides each quarter into two, `Tempo: 120 triolen` into three. Other beat units use `dubbel` for two clicks per beat. The subdivision can stand alone if no BPM was written. `Maat: 7/8 3+2+2` accents beats 1, 4 and 6. Defaults are 3+3 for 6/8 and 2+2+3 for 7/8. The meter's own unit still counts the tempo. Subdivisions never change the count-in length, section clock or bar numbers. On Podium the visible beat follows the scheduled main clicks, including count-in, with no mid-song tap.

For an on-device check, start the metronome in Meespelen on each phone and tablet, record the browser, output route and displayed delay, then open Podium and check the accents. The local estimate uses the running audio context's base and output latency in milliseconds. Unsupported output latency is shown as unknown. It is not a measurement of acoustic round-trip delay. Viewport tests only verify the interface and continuity of the beat.

An optional audio click follows playable source time. Offsets are in milliseconds. Use playback rate once when projecting beats onto the audio clock. Seek and loop cancel queued notes. A source change drops the personal grid. Cuts require a fresh alignment.

Migration 0084 stores performance notes, energy and segue alongside each frozen song. A segue belongs to adjacent performances. Editing their order requires a review of invalidated transitions. Keep practice notes private and never seed another set from these annotations. Include shared details in the band export.

## 14. Interface languages (Dec 2026)

The interface speaks Dutch, English, German and French; the onboarding (landing page, Inloggen, invitations, the waiting screen, Ik → Instellingen → Account (`/ik/instellingen#account`) and the Ik menu) came first, then the shell (rail, Ik tabs, Instellingen, search, the song list and bar, Ik → Mijn agenda (`/ik/agenda`), Overleg); the catalogues also cover song work, rehearsals, recording and playback, band administration, the Scene and operator controls. Song text, section labels, chord names, notation, member and band names and anything a member typed never translate (`translate="no"` where chords show).

- **Choice.** Account setting `lang` ('' = automatic). Automatic takes the first of the browser's languages whose primary subtag is one of the four, else English. The choice syncs like every setting, so two members of one band can read different languages. *Taal* in Ik → Instellingen → Weergave (`/ik/instellingen#weergave`) names each language in itself.
- **Public pages (P0-45).** The pages served without the app speak the visitor's language too: a band page (`/p`), its releases and posts, `/uitagenda` and a night's page, `/muzikant`, `/luisteren`, a gig link (`/optreden`: a brief, a personal brief, a task, a stage plot), a lesson brief (`/lesbrief`), `/kijken` and the app's own `/avond`. Order (`internal/server/publiclang.go`): the footer's language switch (`?lang=`), kept in the functional cookie `ak_lang` (this browser, 400 days, set only on a tap, readable by the app shell while signed out); a signed-in visitor's own `lang`; Accept-Language (Dutch when the request names no language, as link-preview fetchers send none or `*`; English when it asks for none of the four). Signed out, the app's own language choice (the landing page, `/avond`) is that same cookie, so the app and the public pages agree. The words are the catalogues' `pub.` keys (and `night.`, `instrument.`), so the same machine-translation workflow and glossary apply; dates, weekdays and fees use the language's forms. Names, bios, posts, notes and song titles stay as typed. Responses carry `Content-Language` and vary on Accept-Language and Cookie. The agenda's and the listening page's RSS and iCal follow the reader's Accept-Language (calendar apps send none: Dutch). Nobody maintains the choice: without a tap the page follows the browser again on the next visit; a tap overrides it until another tap or *Automatisch* in the app clears the cookie.
- **Notifications.** Web Push, local alerts and member e-mail (including the Monday overview and security mail) use the recipient’s explicit account choice at delivery. Without a supported choice, including automatic, these use Dutch. The server reads `lang` once per recipient and batch, uses fixed templates in `internal/server/noticephrases.go` and keeps names, operator notes and links unchanged. The request language never controls a recovery message. Mail to a recipient without an account uses Dutch.
- **Shell markup.** Static text in `web/app.html` (the rail, the Ik tabs, the song bar) stays Dutch in the file and names its key: `data-i18n="rail.liedjes"` for the element's own text (icons and badges stay), `data-i18n-tip`, `-label`, `-ph` and `-title` for attributes. `localize()` applies the catalogue once it has loaded; a unit test checks that each key's Dutch equals the markup. Paths shown to members (search results, "Ik → Instellingen (`/ik/instellingen`) → …") are built from the same keys, so they read as the screen does.
- **Catalogues.** `web/i18n/<lang>.json`, flat keys namespaced by screen, `{name}` placeholders, CLDR plural keys (`_one`, `_many`, `_other`) selected with `Intl.PluralRules`. Dutch is the source and is compiled into `app.js`; the other languages are content-hashed assets fetched before the first render and precached for offline use. The shell sets up its views only once the catalogue is in (`start()` in `main.ts`), and lists the server sends as `[key, Dutch label]` (kinds of evening, what an organiser has) are labelled by the app from its own table. Missing keys fall back to English, then Dutch. `web/src/app/i18n.ts` holds `t()`, `tn()` and the Intl formatters; nothing is translated at runtime by a service.
- **Stable values.** Translate labels when rendering and keep identifiers, routes and the plain-text song format independent of the interface language. The chronicle includes original values alongside the Dutch fallback, so the client can format milestones without parsing names out of sentences. Only known server failure codes select translated explanations. The Dutch source counter guards the app against reintroducing literal copy. Browser checks cover rendered text and accessible names on phones as well.
- **Glossary.** Product names (Vandaag, Liedjes, Repetitie, Invaller, Aanhang, lid, band, herstelcode…) translate through one fixed glossary per language (`web/i18n/glossary/<lang>.json`); the unit test fails when a message uses a term without its translation. Akkoord stays Akkoord.
- **Workflow.** Developers add Dutch keys; the other languages are machine-drafted at development time and shipped marked as machine translations, with "Vertaling verbeteren" in Instellingen sending a suggestion to the admin. The test requires the same keys, placeholders, markup and plural forms in every catalogue. A pseudo-locale (`lang: xx`, accented and 40% longer) exists for layout checks only.
- **First week.** Setlists, the tempo chart, stage controls, the practice list and the chord change trainer read the catalogue when they render. Titles, notes, part names and song text stay as entered. `firstweek.test.ts` counts referenced messages and missing translations by area and language, including the required plural forms. This count measures catalogue coverage. Separate template and browser checks catch untranslated controls and test the flow from a setlist to the stage and an assigned song.
- **Recovery words.** One 2048-word list per language (`internal/invite/words_<lang>.txt`, disjoint), drawn in the page's language. The phrase is read loosely (case, accents, numbering, dashes, commas) and hashed over its words; Dutch phrases stay valid forever, like the share codes (AGENTS rule 6). A word in no list is pointed out by position.
