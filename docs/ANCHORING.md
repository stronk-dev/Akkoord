# Anchoring chords to lyrics

The question: how does Akkoord know where to put the chords over the lyrics,
and does that need a marker in the text, drag and drop, or something else?

Short answer: the **column is the anchor**. A chord belongs to the lyric
character directly under its first letter. That stays the rule, because it is
how the band writes (DESIGN §4) and how every chord site exports. What changed
is that Akkoord now *understands* that rule instead of only reproducing two
strings on top of each other. It derives an anchor for every chord, keeps those
anchors when chord names change length, renders around them, and gives the
editor and the sheet tools that move a chord to another syllable by rewriting
the plain text.

## 1. How it works today (before this change)

From source text to sheet, step by step.

| Step | Where | What happens to chord positions |
| --- | --- | --- |
| Parse | `web/src/song/parse.ts` `parseSong` | A chord line (`isChordLine`: only chord tokens and bar marks) followed by a line that is not a header, chord line, label, tab staff or note becomes `{kind:'pair', chords, lyric}`. Both strings are kept verbatim (tabs become 4 spaces, trailing space trimmed). No anchors are computed; the column of a token in `chords` *is* its position. |
| Tokens | `web/src/song/chord.ts` `tokenize` | Whitespace-separated tokens with their column. Chords and bar marks alike. |
| Layout | `web/src/song/layout.ts` | Pure monospace maths. A pair is 2 rows high and `max(chords.length, lyric.length)` characters wide. Lines never wrap: `fit` picks the font and column count so the widest line fits the column; if even `minFont` is too wide, the line is cut off by `overflow:hidden`. |
| Render | `web/src/song/render.ts` `chordLineHtml` | The chord line is printed as a `white-space:pre` row with each chord in a `<b class="ak-c">`, the lyric as a second row. The *displayed* name (`showChord`, for ♯/♭ preference and H notation) replaces the typed one in place, so a longer display name shifts every later chord. |
| Transpose | `chord.ts` `transposeLine`, `edit.ts` `transposeSource` | Every chord line is transposed on its own. A longer name eats the spaces after it but keeps one, so **the next chord is pushed right, off its syllable**; a shorter name is padded so later columns stay. The lyric is never looked at. Used for the editor's ±½ buttons, the song's transpose, and the stage/capo views. |
| ChordPro import | `chordpro.ts` `splitInline` | `[C]` inline chords go to the column of the character they precede. If two chords would touch, the later one moves right to leave one space, again off its syllable. |
| ChordPro export | `chordpro.ts` `inline` | The reverse: each chord is inserted at its column into the lyric. |
| Scat | `internal/scat` (Go) | Already anchor-based: each chord is anchored to a *syllable index* plus an offset (before the text, on syllable *k*, after the text), the scat line is built, and where chord names are wider than the scat syllables under them the scat line is padded (with `-` inside a word). |
| Ink | `ink.ts`, `layout.ts` `lineKeys` | Strokes anchor to a section, a line key and a position in text rows. The key of a pair is its lyric's words (whitespace collapsed, lower-cased), so it survives transposition and layout changes. |
| Editor | `web/src/app/editor.ts` | A transparent textarea over a highlighted copy, same monospace font, so columns line up visually. Nothing shows which syllable a chord is on; you count columns. |
| Old tool | `~/repos/chordTabsToPrintables` | Drew the chord line and the lyric line as whole strings in Courier Prime (bold for chords). No anchoring at all. Its `transpose.py` spec was "keep line width persistent", the same column-eating rule as `transposeLine`. |

### What goes wrong, case by case

- **A chord name is longer than the gap to the next syllable.** In plain text
  two chords need at least one space between them, so `Cmaj7` over `I` and `D`
  over `love` in `I love you` cannot both be written: `D` ends up at column 6,
  on the space before `you`. The writer has to widen the lyric by hand
  (`I     love you`). Nothing tells them that.
- **A transposed chord gets longer** (`G → G#`, `A/C# → Bb/D`). Transposition
  only changes the root and the bass, so a name grows by at most two
  characters, but with one-space gaps (fast changes) that is enough:
  `transposeLine` pushes the next chord right, onto the wrong syllable, and the
  error accumulates along the line. `−1` afterwards does not move it back.
  (`G → G#m7` cannot come from transposing; a longer *quality* only comes from
  editing, see the previous point.)
- **Lines wrap.** They don't: layout shrinks the font instead, and a line
  longer than the column at the minimum font is cut off. That is a deliberate
  choice (a wrapped chord/lyric pair is hard to read on stage) and it stays.
  The only consequence for anchors is that the width of a pair must be
  measured the same way it is rendered.
- **A proportional font.** Not used: sheets and the editor are monospace
  everywhere (`MONO` in `songs.ts`). With a proportional font the column model
  collapses: `iii` and `MMM` are the same three columns but very different
  widths, so every chord drifts. Supporting it needs anchors (see §3).
- **Scat replaces the words.** Already handled server-side by syllable anchors,
  and the result is plain text again. No change needed; the new renderer only
  has to keep drawing valid chords-over-lyrics text the same way.
- **The lyrics are edited and chords silently drift.** Typing `big ` before
  `world` moves `world` four columns right, but the chord above it stays where
  it was, now over the inserted word. Deleting does the opposite. Nothing in
  the editor follows.

## 2. Prior art

Inline formats such as ChordPro anchor a chord to the character it precedes
and lay a line out in chunks, so a long chord pushes the lyric apart instead of
overlapping. Chords-over-lyrics renderers keep the column and let the next
chord drift. Beat-grid tools anchor chords to time instead of text. Anything
that anchors to text anchors to a character, because chords change on
syllables and inside long words (`Hal-le-[F]lu-jah`). Akkoord's scat is the
one place where a coarser anchor (syllable index) is right, because it must
not depend on the letters.

## 3. Recommendation

Keep plain chords-over-lyrics text as the only source of truth, and derive
character anchors from it.

1. **Anchor model** (`web/src/song/anchor.ts`, pure). For a pair, every token
   on the chord line gets an anchor: the lyric index under its first column.
   Kinds: *lead* (before the first word), *on* (on a letter, with its word and
   offset), *gap* (on a space between words, a beat without a syllable),
   *trail* (past the end of the lyric). This is the same information ChordPro
   stores inline, derived instead of written.
2. **Text writer that keeps anchors** (`layoutPair`). Given a lyric and
   (anchor, name) marks it writes a valid chord line and lyric. Where a name is
   too long for the next anchor it **widens the lyric at a word boundary**
   between the two anchors (inserted spaces change no word, so ink keys, scat
   syllables and the ChordPro round trip are unaffected). Only when both
   anchors are inside one word is there no space to widen; then:
   - in saved text the later chord moves right (as before, but now only in
     that one case, and by at most what is needed);
   - in the derived stage/capo view the word is split with a filler character
     that never reaches saved text and renders as a light `-`.

   Used by transposition (editor ±½, the song's transpose button, stage and
   capo views), ChordPro import, and the move operations below.
3. **Anchor-aware rendering** (`spread` in `anchor.ts`, used by `render.ts`
   and `layout.ts`). Each chord is drawn over its anchor with its *displayed*
   name; if a name would run into the next chord, the lyric is spread apart
   (spaces between words, `-` filler inside a word). Layout measures the same
   spread width, so nothing is cut off. This is the chunk model in character
   cells: it is what would let a proportional font work later (replace the
   cell widths with measured ones; layout already isolates widths in
   `charWidth`).
4. **Editor helpers, all of them plain-text edits through the textarea's
   undo stack, so every change is a normal revision:**
   - a visible **anchor tick** on the lyric character each chord belongs to;
   - **Alt+←/→** on a chord (or on its tick in the lyric) moves it one
     character;
   - **drag a chord** in the editor to another column;
   - **drag a chord on the rendered sheet** (preview pane, mouse and touch) to
     another syllable; the text is rewritten, not the sheet;
   - **drift protection** ("Akkoorden volgen", on by default, toggle in the
     editor toolbar): typing or deleting in a lyric line moves the chords
     above it along, so they stay on their syllables.
5. **No new marker syntax.** A marker in the text (`^`, `|`, inline `[C]`)
   would make the band's files unreadable for other tools and for themselves.
   Dragging and nudging produce the same plain text a careful writer would
   type.

### What this deliberately does not do
- No inline ChordPro editing mode. Import and export stay as they are (import
  now widens lyrics instead of drifting).
- No proportional font yet. The renderer is ready for it; layout would need
  measured widths per font.
- No wrapping. Layout keeps shrinking the font instead.
- Scat is unchanged (server-side, syllable anchors, irreversible). The new
  renderer draws scat text exactly as before because scat output never has
  colliding chords.

## 4. Details and invariants

- **Anchor** = `lyric index = chord column`. Tabs are expanded to 4 spaces
  first, as the parser does.
- **Collisions**: a chord needs `name + 1 space` before the next anchor.
- **Ink**: line keys collapse whitespace, so widened lyrics keep their key.
  View-only filler characters are removed before keying. Ink x positions are
  in text rows from the section edge; a lyric widened by a later edit moves
  the words under a stroke, as any edit does.
- **Transposition round trip**: chords return to their original names and
  syllables; spaces inserted on the way up remain (the lyric is a little
  wider). Chord-only lines keep the old `transposeLine` rule.
- **ChordPro**: `{splitInline}` widens the lyric before the next word instead
  of drifting the chord; two chords on the same character (`[Am7][Cmaj7]la`)
  still sit side by side.
- **Drift protection rule**: an edit at lyric index *p* that deletes *d* and
  inserts *n* characters moves every anchor `≥ p + d` by `n − d`; anchors on
  deleted characters move to *p*; anchors before *p* stay. An insertion exactly
  at a chord's anchor moves the chord with its character. Collisions after a
  deletion slide right (no lyric widening while you type).

## 5. Status (Dec 2026)

Implemented: anchor model and text writer (`anchor.ts`, unit tests), pair-aware
transposition everywhere, view-only filler for stage/capo views, anchor-aware
rendering and layout width, ChordPro import, editor ticks, Alt+arrow nudge,
editor drag, sheet drag (mouse and touch), drift protection with a toggle
(`Volgen`, per device). e2e: `test/e2e/anchor.mjs`.

Known limits:
- Two chords inside one word with a name that grows: saved text slides the
  later chord (at most the growth, 1–2 characters); only views split the word.
- A sheet drag with the editor pane closed is saved as a normal revision but
  has no Ctrl+Z (the textarea is hidden, so there is no native undo stack);
  history restores it. Uitlijnen (§6) has its own undo/redo for its changes.
- Drift protection handles typing, deleting, and single-line paste inside a
  lyric line. Word-deletes (Alt+Backspace), IME composition and multi-line
  edits are left to the browser, so chords do not follow those.
- Dragging is not offered on transposed or sounding (capo) views, matching
  the existing rule that grips are chosen on the written chords.
- Proportional fonts: not yet (see §3.3).

## 6. Direct manipulation: dragging, menus and Uitlijnen (Dec 2026)

Aligning chords with the lyrics was hard, and the band needed an easy way to
adjust it by grabbing a chord. Dragging existed (§3.4) but nobody found it. Using it in headless Chromium at
1500, 1024 (iPad) and 390 px (phone) showed why:

1. A chord on the sheet looked *clickable* (pointer cursor, underline), not
   movable. Nothing on screen said it could be dragged.
2. A drop landed on whatever letter was under it ("On-*d*er", the "e" of
   "stenen"): no snapping. On a phone a cell is 7–9 px, so a small wobble
   moved a chord several letters.
3. While dragging only the chord moved; nothing showed which syllable it
   would land on. A hover tooltip could cover the lyric.
4. The context menu on a chord only had grip actions; nothing to move,
   rename or remove it. The editor textarea had no menu at all.
5. No way to shift a whole line or section, or to give verse 2 the timing of
   verse 1. Fixing a verse meant dragging every chord again.
6. On touch, Chrome cancelled the drag (`pointercancel` after the first
   `touchmove`, or right at `touchstart` with the larger paper text): the
   browser took the gesture over because nothing called `preventDefault` on
   the touchmove. iPad drags failed with larger text.
7. Import: the preview was a raw textarea; guessed placements were only a list.

What is built (pure logic in `syllable.ts` and `realign.ts`, unit tested;
UI in `sheetdrag.ts`, `uitlijnen.ts`, `importsheet.ts`):

- **Syllables.** `syllable.ts` ports the scat syllable splitter (Dutch and
  English vowel groups) but keeps columns. A chord's snap target is a
  syllable start; the first syllable of a word starts at the word.
- **Sheet drag.** Movable chords get a grab cursor, a hover tip and, once per
  device, a toast that explains dragging. While dragging the chord snaps to
  syllable starts (Alt: letters) and the target syllable is highlighted. A
  non-passive `touchmove` listener calls `preventDefault` once a drag is on,
  so the browser no longer cancels it.
- **Context menu** on a chord (sheet, editor, both via right click or long
  press): previous / next syllable, start of the line, rename, remove (an
  empty chord line disappears), Uitlijnen.
- **Uitlijnen** (`openAlign(host, row, tok)`). One line, zoomed to fit, chord
  chips over alternately shaded syllables. Drag (mouse, touch), tap a chip
  then a syllable (it then selects the next chip, so a line is tapped through
  left to right), or a syllable then a chip. Keyboard: ←/→ by syllable,
  Alt+←/→ by letter, Shift+←/→ the whole line, Alt+PageDown / PageUp another chip, ↑/↓ line,
  Delete, Ctrl+Z / Ctrl+Y. Buttons: line, section, rename, remove, and *copy
  the alignment* to every section with the same line count and chords per
  line: chord *k* goes to the syllable with the same number (`copyLine`);
  a beat in a gap stays a gap, past the end stays past the end, and the target
  keeps its own chord names. The section and line selectors index the current
  text, including repeated section names, and skip instrumental sections.
  While dragging, the dialog reuses this parsed sheet until the text changes.
  The preview follows the current line in a separate scroll area. *Timing* in
  *Meespelen* changes a performance's time offsets independently of these edits.
- **Host.** Uitlijnen edits a text through `AlignHost { text, apply, editable }`.
  For a song, `apply` is one replaced span in the editor (`applySource`), so
  the normal autosave stores it as a revision on its base; a stale base gets
  the usual 409 and conflict banner. For the import draft it writes the
  preview textarea. Its own undo stack refuses to undo over changes made
  elsewhere.
- Every operation returns plain chords-over-lyrics text via `layoutPair`;
  no markers, nothing in the text that a careful writer would not type.

e2e: `test/e2e/align.mjs` (sheet drag with mouse and touch, menu, Uitlijnen
keyboard / drag / tap / copy / undo / redo, phone, revisions, stale base,
import), `test/e2e/anchor.mjs` (touch drag with the larger paper text).

## 7. Import placement: measured (Dec 2026)

"The automatic alignment when importing lyrics is iffy." To make that
measurable, `testdata/align` holds six truth charts: four originals written
for this, *Oh My Darling, Clementine* and *Scarborough Fair* (traditional,
public domain). 170 chords. `aligneval.ts` derives from each truth the inputs
the importer really gets and runs them through `readImport` / `planImport`:

| Style | Input |
| --- | --- |
| mono | the chart itself (sanity) |
| inline | ChordPro `[C]` inline chords |
| tabs4, tabs8 | chord lines saved with tabs (tab stops 4 or 8) |
| arial, times | typed in a word processor: spaces chosen so chords look right in a proportional font |
| compact | chords listed with single spaces above the words |
| lrc | a chord chart (one chord line per sung line) + LRC with line times |
| lrc-words | the same + enhanced LRC word times |

The LRC timing is synthetic: each chord is a bar of 1.6 s, syllables in a bar
are spread evenly, syllables before the first chord are a quick pickup, a few
bars between sections. Score: chord *k* of a sung line has the same name and
sits on the same syllable (or the same gap, or past the end) as in the truth.
`node test/aligneval.ts -v` prints the table and every miss.

| Style | Before | After |
| --- | ---: | ---: |
| mono | 100 | 100 |
| inline | 100 | 100 |
| tabs4 | 95.9 | 100 |
| tabs8 | 35.9 | 100 |
| arial | 32.4 | 98.8 |
| times | 30.0 | 95.9 |
| compact | 22.9 | 52.4 |
| lrc | 33.5 | 51.8 |
| lrc-words | 52.9 | 68.8 |

What changed:

- **`respace.ts`** (chords-over-lyrics files and pastes). Tabs expand to tab
  stops (4 or 8, whichever puts more chords on syllable starts), not to four
  spaces each. A chart whose columns put many chords inside syllables, while a
  proportional-font reading (Arial-like advance widths) puts them on syllable
  starts, is re-measured that way and snapped to a syllable within one
  letter (`times` shows it works for a font it was not tuned on). A song
  whose multi-chord lines are mostly single-spaced lists, much shorter than
  the words, has its listed chords spread over the syllables. A monospace
  chart is never touched (unit test over the set, and the existing
  `readImport(chart).body === chart` test).
- **`place.ts`** (chart + LRC). Chords spread over *syllables*, not words.
  An unstressed pickup at the start of a line ("and the", "in een"; not
  pronouns) is skipped for the first chord; with word times only when it is
  sung quicker than the rest. With word times every syllable gets a time and
  the chord goes on the syllable being sung at its share of the line (the
  last one that started, because the line's time includes the rest before
  the next line). Without times the last syllable counts as held for three
  beats (set on this set; 2–4 all beat the old split).
- **`align()`**: a chart with one chord line per sung line is paired line by
  line instead of by time share (the time share drifted lines onto the wrong
  lyric).
- **Confidence.** The import preview draws the draft and stripes lines whose
  chords are a guess: lines `respace` spread or could not snap, and the
  review's flags (chords on spaces, several on one word; every estimate when
  the draft has line times). A click opens Uitlijnen on the draft.

Limits: the set is small and the LRC timing is synthetic, so the lrc numbers
say which heuristic is better, not how good an import of a real recording
will be. A chart + lyrics without timing cannot know where a chord falls
inside a line; about half the chords still need a drag, which is why they
are striped. One existing unit expectation (`import.test.ts`, repeat markers)
changed with the new untimed placement.

### 7.1 Stresses and one tempo (Dec 2026)

Chord lists and charts with an LRC were the weak styles. Before is the old
placement on the same seven truths (with Dutch pronouns as pickups). A seventh song,
*Kitchen Radio* (original), was written after the rules below were set and
serves as a held-out check. 197 chords now.

| Style | Before | After | Kitchen Radio alone |
| --- | ---: | ---: | ---: |
| compact | 51.8 | 70.6 | 63 → 81 |
| lrc | 51.3 | 70.6 | 63 → 81 |
| lrc-words | 68.0 | 87.3 | 70 → 100 |

The other styles are unchanged (mono, inline, tabs 100; arial 99.0; times 96.4).

- **`stress.ts`**: which syllables carry a beat. Short function words
  (articles, prepositions, auxiliaries, pronouns) are weak; a content word is
  stressed on its first syllable, or the one after an unstressed prefix
  (*re-MEM-ber*, *with-OUT*, *be-*, *ge-*, *ver-*); long words get a second
  beat two syllables later (*ki-lo-ME-ter*); the last word of a line always
  counts. Without word times chord *k* of *n* goes on the stressed syllable
  at *k/n* of the line's beats, and the last of three or more on the last
  beat (`respace.ts` for chord lists, `place.ts` for a chart plus line
  times).
- **Pickups**: a subject pronoun at the start of a line (*We*, *I*, *You*,
  *ik*, *ze*, *hij*) is a pickup, the first chord goes on the word after it
  (the band's convention; the Dutch truth charts follow it). An unstressed
  prefix of the first word is a pickup too.
- **One tempo** (`place.ts` `barLength`, chart plus enhanced LRC): the song
  has one bar length. It is the one at which the chord changes of all lines
  (one bar per chord, from a first chord after a short pickup) fall on sung
  syllables, preferring stressed ones, with the words fitting the bars and
  the bars ending by the next line. Each chord then goes on the syllable
  sung a whole number of bars after the first, and a last chord more than
  half a bar after the words goes after them. A song that fits no steady
  grid (average miss over 0.3 per change) falls back to the share of the
  line. A unit test checks other tempos (1.0 and 2.4 s bars) and word times
  off by up to 60 ms; both stay above 75%.

Limits: the rules for Dutch stress are crude (*pa-PIER* gets the stress on
*pa*), and a lone chord that changes late in its line (the waltz
*Clementine*) still lands on the first beat. The lrc-words gain depends on
chords changing on the bar; a song with half-bar changes gets the old
placement. The share of the line, with and without word times, remains the
fallback.

### 7.2 Chord lists spread as one song (Dec 2026)

"The automatic alignment when importing lyrics is iffy." A chord list on
words is still the most common source: chords typed with single spaces above
the lines, a chart from one site with the words from another (LRCLIB without
word times, a pasted text), or Aanvullen's *Akkoorden erbij* on a sheet that
has only words. Before this, each of those paths placed every line on its own,
and Aanvullen spread the chords over the syllables by count alone.

`spread.ts` places all lines of a song at once, for all four paths
(`respace.ts`, `planImport` through `align`, `fill.ts`):

- **A steady pace.** Chord *k* of *n* goes near *k/n* of the line, counted in
  syllables from the first chord to the end, the last syllable held for three
  more (a line ends on a long note), and then on the nearest stressed
  syllable: an unstressed one costs 1.5 syllables of distance, after the words
  1.25 (so a tie goes to the last syllable). Of three or more chords the last
  goes on the line's last beat, as before.
- **A shared pickup.** When at least three lines start with a pickup word and
  60% of them agree on its length (*In a | CAV-ern*, *Oh my | DAR-ling*), a
  line that starts with a content word but is longer by exactly that much
  (from the first chord to its last stress, compared with those lines) gets
  the same pickup, if the syllable after it is stressed (*Dwelt a | MI-ner*).
- **A section in one line.** "Verse: G D Em C", "Chorus 2 - C G D G" or
  "[Bridge] Am F" become a section with one chord line (`partLines` in
  `import.ts`). A section whose only chord line has words under several lines
  in the song gets its chords over those lines in order, a short loop
  repeating per line (`loopRows`, the rule of `progression.ts` `spread`);
  Aanvullen reads such a part as the section's progression.
- **"?"**: every placement is a guess, so the lines stay striped in the import
  preview. The chords most likely wrong get a "?" (`unsure`): a first chord on
  an unstressed syllable, a last one not on the last syllable, a middle one
  whose second choice is within 0.75 of the first. On the set about one chord
  in four gets one, of which about 60% is right, against about 90% of the
  rest. The preview draws the "?" on the chord and says how many there are; a
  chord moved in Uitlijnen loses it (`unsureChords` compares the draft with
  the spread). In Aanvullen the chord's mark is Nakijken and shows the "?";
  by the band leader's decision of 20 Dec 2026 such a line is still taken
  when that guess is its only doubt (the 18 Dec rule, a Nakijken line is not
  taken, holds for every other reason).

Three songs were written before any of these rules as a held-out check
(*Amazing Grace*, public domain; *Late Bus* and *Op de markt*, originals).
Two new styles measure the other paths: `plain` (a chord chart plus plain
lyrics as a new song) and `fill` (Aanvullen with a pasted chart without
words on a sheet with only words). 272 chords.

| Style | Before (7 songs) | After (7 songs) | Before (3 held out) | After (3 held out) | Before (all 10) | After (all 10) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| compact | 70.6 | 80.2 | 69.3 | 81.3 | 70.2 | 80.5 |
| lrc | 70.6 | 80.2 | 69.3 | 81.3 | 70.2 | 80.5 |
| plain | 70.6 | 80.2 | 69.3 | 81.3 | 70.2 | 80.5 |
| fill | 39.1 | 80.2 | 37.3 | 81.3 | 38.6 | 80.5 |

The other styles do not change (mono, inline, tabs 100; arial 99.3; times
97.1; lrc-words 87.9). In `fill` every proposed line is taken by default, so
Alles overnemen without a tick gives the same 80.5%.

Tried and left out, each worse on the held-out songs or on the set: a hold
per song chosen by how well its targets land on stresses, a beat between two
stresses four syllables apart, a secondary stress on the last syllable of a
long last word, modal verbs as pickup words, a joint pattern for lines with
the same chords, and a lone chord moved to the end of its line when the next
line starts with it (right for *Clementine*, a guess for most pop charts).

Limits: one chord in five is still wrong, mostly a pickup in a waltz
(*Scarborough Fair*'s chord on "She"), Dutch stress (*lan-TAARN*, *voor-BIJ*)
and lone chords that change late in a line. A loop's split over the lines is
a convention, not knowledge.
