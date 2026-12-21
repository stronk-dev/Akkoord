# Aanvullen: complete a sheet from a source or tool

P30 · designed 18 December 2026, revised the same day after the band leader's
answers. Built so far: A1 and A3 (P37: `gaps.ts`, `gridline.ts`,
`downbeat.ts`, `barlines.ts`), A2 and A4 (P38: the proposal, its review in
the editor and bars without audio), the engines of A8 and A9 (P41: `fill.ts`,
§7.1), the take analysis and Meetikken of A6 and A7 (P40: `takeinputs.ts`,
`takeanalysis.ts`, `meetikken.ts`) and the sources in the proposal (P47,
§7.2): *Akkoorden erbij*, *Tekst erbij*, *Maatstrepen uit tellen*, *Bron* per
section, the capo switch and *Aanpassen*. The six tools of A5
(§7.3) are *Maatstrepen hier*, *Wissen*, *Transponeren hier*,
*Uitlijnen*, *Akkoorden hier opnieuw* and *Tekst hier ophalen*. The review list is the diff in the
editor pane at both widths, with the sheet beside or below it showing the
result.

A band rarely starts from nothing and rarely has everything. Usually it has
words and chords but no bar lines in the instrumental parts. Sometimes it has
only the words, or only a chord chart. Sometimes one section is wrong, or the
chart was written for a capo. **Aanvullen** is one action for all of these.
It looks at the whole song, works out what is missing, and makes **one
proposal**. The person reviews it the way a writer reviews suggestions in a
shared document: change by change or group by group, accept, reject or edit in
place, then *Alles overnemen*. A small **tool palette** on the sheet fixes one
spot at a time ("akkoorden hier opnieuw", "maatstrepen hier", "wissen"), each
with an inline preview. Picking a part first stays possible, as a way to narrow
the proposal, not as the way in.

Read with [DESIGN §4](DESIGN.md#4-song-source-format) (the format, bar marks,
tab staves, `Tempo:`, `Time:`, `Line times`, `Word times`, `Tempo map`),
[IMPORT.md](IMPORT.md), [ANCHORING.md](ANCHORING.md),
[TRACKS.md, *Timing a performance*](TRACKS.md#timing-a-performance), [CATALOGUE.md](CATALOGUE.md),
[STEMS.md](STEMS.md), [PRACTICE.md §9](PRACTICE.md) and [UX.md](UX.md) (§4ad, §4ae and
*Bekijken, Proberen and band changes*). The tab staff editor itself is P31
(rendering) and P32 (editing); Aanvullen hands off to it.

## 1. Words

| Word (UI) | Meaning |
|---|---|
| *Aanvullen* | The editing tool: an icon in the text editor's toolbar. It opens the proposal for the whole song. It works on the band's text, never on a personal view. |
| *Voorstel* | The proposal: the sheet with every suggested change marked inline, and the review list beside or below it. |
| *Wijziging* | One suggested change: a chord, a bar line, a sung line, a field (`Tempo:`, `Time:`, `Capo:`), a staff. |
| *Groep* | The changes of one kind in one section: "Refrein · akkoorden (6)". Also a group per kind over the whole song: "Maatstrepen (24)". |
| *Overnemen*, *Weglaten*, *Aanpassen* | Accept, reject, or edit a change or a group in place. |
| *Alles overnemen* | Save every change that is not rejected, except *Nakijken* changes that were not accepted, as one revision. |
| *Alleen een deel* | Narrow the proposal to a section, the selected lines or one bar. |
| *Gereedschap* | The tool palette on the sheet: one fix at the place the person taps or drags over. |
| *Bron* | Where a change came from: LRCLIB, the chord catalogue, the band's take, an audio file, pasted text, *Meetikken*, *Zelf*. Each change shows its source; the source of a group can be swapped. |
| *Zeker*, *Waarschijnlijk*, *Nakijken* | Confidence per change, the same three words as the match check of the catalogue (P29). |

Bronnen stays what it is: **where the song comes from and what plays**
(Luisteren, Koppelen). Aanvullen is **what is on the sheet**. Aanvullen uses
what Bronnen has linked (a Spotify id finds a Chordonomicon chart, the
reference take gives a clock) and sends the person to Bronnen → Koppelen when
a source needs a link that is missing.

## 2. Inventory: what each piece can come from today

Confidence describes the result as the person gets it, before correction.
*Today* names the place in the UI. Rows marked *none* have no path yet.

### 2.1 Tekst (lyrics)

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste or file | Liedjes → *Liedje zoeken* → *Tekst*; on a song *Tekst importeren*. A chord-only chart can take the words as a new revision; *Zangtekst opnieuw indelen* replaces the vocals of selected sections (`planImport`). | Scope from the song: "paste the words of Couplet 2 only" needs the importer opened on that section. | As typed. Placement of the existing chords onto new words is estimated (striped in the preview). |
| LRCLIB | *Tekst importeren* → *Zoeken*; Bronnen → Koppelen → *Tekst of akkoorden zoeken*. Brings line times and sometimes word times. | Per-section fill; a check that the chosen record matches the band's duration before reflowing a section. | Text high. The version may differ (live, radio edit); the duration check catches most. |
| Chord catalogue (LMD, Chordonomicon, ChoCo) | Not applicable: the catalogue holds no lyrics. | Nothing; by design. | n/a |
| Analysis, Partijen | Not offered. Akkoord does no speech recognition. | Nothing; out of scope. | n/a |
| Typing | The editor (*Bewerken* → *Tekst*). | Nothing. | As typed. |

### 2.2 Akkoorden (chord symbols)

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste or file | Importer, plain text or ChordPro. | Scope (one section). | As typed; may be in capo shapes. |
| Chord catalogue | *Liedje zoeken* → *Alleen lokaal*; Bronnen → *Akkoorden uit catalogus*. LMD charts are timed MIDI estimates; Chordonomicon and ChoCo are untimed sequences with part tags, placed by `placeProgression` (spread per line). P29 adds a fit check (*past*, *getransponeerd*, *twijfelachtig*, *past niet*) and previews a transposed chart in the song's key. | Fill only one section; respect a section the band already has. | LMD medium (an arrangement, not the record). Chordonomicon and ChoCo medium for symbols once P29 says *past*, low for positions (no times). |
| Local audio file | Importer → *Audio → akkoorden* (`ChordEstimator`): chord changes, key, tempo, tempo map, repeated patterns. Always a **new** song. | Into an existing sheet or one section; with the band's own words. | Low to medium: triads and some colour, short changes filtered. A diagnostic, not a transcription. |
| The band's take (a recording in Opnames) | none. Analysis runs only on a file picked from the device. | Decode the take in the browser (`recdecode.ts`) and run the same estimator on its span. | As the local file; better when the take is clean. |
| Partijen | none. | Bass part for roots, the rest for quality. | Would raise root accuracy; not measured. |
| A collectie or a typed schema | *Zelf een akkoordschema herhalen* in the importer; Reeks: *Sectie invoegen uit collectie* (PRACTICE §9 C). | Starting this from the song for one section. | As chosen; positions spread evenly (striped). |
| Typing | Editor, chord autocomplete, the chord menu on the sheet. | Nothing. | As typed. |

### 2.3 Akkoordposities (which syllable a chord sits on)

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste | Columns as typed; ChordPro inline is exact. | Nothing. | As typed. |
| Chords plus word times | `place.ts`: stressed syllables, pickup words, `barLength`; the import preview stripes guesses and lists them under *Akkoordposities*. | Reuse on an existing sheet after the words or the chords were filled separately. | Medium to high. |
| Chords plus line times only | Even spread within the line's window. | Nothing new; better once beats exist (§4). | Medium. |
| Untimed | Spread by line position. | Nothing. | Low; always striped. |
| Analysis with timed words | `recordingDraft`: each change to the nearest word mark. New song only. | Into an existing sheet. | Medium. |
| Typing | Drag, *Uitlijnen*, *Uitlijning kopiëren naar*. | Nothing. | As placed. |

### 2.4 Maatstrepen (bar lines)

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste | As typed. A grid line `\| Am7 \| Dmaj7 \|` carries its bars onto the words when reflowed today (`alignment.ts` `paired`); Aanvullen will not, since sung lines get no bar marks (§4). | Nothing. | As typed. |
| Chord catalogue | none. No catalogue source has bars; LMD has times but no downbeats in the chart. | Bars from the chart's change times (§4). | Would be low to medium. |
| Analysis | none. `PulseDetector` gives tempo and beat phase per passage (`Tempo map`), not the bar's first beat or the meter. | Downbeat and meter (§4). | n/a today. |
| Line and word times | none. `barLength` estimates a bar length for chord placement but writes no bar marks. | Evidence for the first beat and the meter (§4); the bars themselves go on chord-only lines and tab staves. | n/a today. |
| Typing | One at a time: *Maatstreep hier invoegen*, *Maatstreep ervoor invoegen*, drag and nudge (`bars.ts`). | A whole section or song at once (the *Maatstrepen hier* tool, §5.3). | As placed. |

### 2.5 Secties en volgorde

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste | Headers as typed, ChordPro environments, `Order:`. | Nothing. | As typed. |
| LRCLIB | Repeated lines become *Refrein*, others *Zang N* (`refrain`). | Nothing. | Medium. |
| Chord catalogue | Chordonomicon and ChoCo part tags (`chartParts`). | Nothing. | Medium. |
| Analysis | Repeated progressions become *Schema A*, *Schema A 2*; other runs *Spel N*. | Nothing for P30. | Low to medium. |
| Alignment job | Section starts per take (`align`, `align-vocal`), reviewed in Timing, kept per source. | Nothing for P30. | Medium; review before saving. |
| Typing | Header drag, arrangement chips. | Nothing. | As placed. |

### 2.6 Toonsoort, capo and stemming

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste | `Key:`, `Capo:`, `Tuning:` when present. | Nothing. | As typed. |
| Chord catalogue | P29 infers a shift and its likely cause (Eb-standaard, D-standaard, Drop C, capo). | Offering *klinkend* or *capo-vormen* when writing it in. | Medium; the cause is a guess, the shift is not. |
| Analysis | `keyOf` writes `Key:` on an audio draft. | A check of an existing sheet against the take ("the take sounds a whole tone lower"). | Medium for major and minor; sounding pitch only, so it cannot tell a capo from a transposition. |
| Typing | Fields; transpose with Proberen. | Nothing. | As typed. |

### 2.7 Tempo en maat

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste | `Tempo:`, `Time:`. | Nothing. | As typed. |
| Analysis | `Tempo:` and `Tempo map:` on an audio draft. | On an existing sheet; meter (`Time:`) is never estimated. | Tempo high on steady material, with half and double ambiguity. Meter: none. |
| Tapping | Metronome tap tempo (`tapTempo`); a personal set tempo needs explicit review to become a revision. | Tapping the first beat of each bar (§4.6). | High when the person taps steadily. |
| Typing | Fields. | Nothing. | As typed. |

### 2.8 Regeltijden en woordtijden

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| LRCLIB or an LRC file | `Line times`, `Word times` in the text; *Alleen regeltijden overnemen* when every sung line matches. These belong to the Origineel or first link. | Per section. | High for the matching recording only. |
| Alignment job | Section and line starts per take (envelope matching, the mix, then the vocals part when Partijen exist), proposed in Timing, saved per source. No word times. | Nothing for P30. | Medium; reviewed. |
| Tapping | Timing editor: taps during playback, per source. | Nothing for P30. | High. |
| Analysis of a file | none. | Nothing for P30. | n/a |

### 2.9 Tab (a staff for a riff)

| Source or tool | Today | Missing | Confidence |
|---|---|---|---|
| Paste | Verbatim; transposes with the chords (`tabs.ts`). | Pasting into a chosen bar of a section. | As typed. |
| Grips | none. The band's grips (`grips.ts`) are diagrams, never written as a staff. | A chord-shape staff from the grips of the chords in scope. | High for the shapes; it is not the riff. |
| Empty staff | none. | A staff skeleton for the scope: string names from `Tuning:`, one cell per bar, bar lines from §4. | n/a (structure only). |
| Analysis, Partijen | none. No note transcription. | Out of scope for P30. | n/a |
| Typing | Editor. | Nothing. | As typed. |

### 2.10 What this shows

1. Every piece has at least one way in, but most ways in start a **new song**
   (audio, catalogue) or work on the **whole song** (LRCLIB merge). The
   common wish is a part of an existing sheet.
2. **Bar lines have no automatic source at all**, although the inputs exist:
   beat phase and tempo (`PulseDetector`), chord change times
   (`ChordEstimator`), word times, line times and section stamps.
3. The band's own takes and Partijen are only a clock today. They could also
   answer *Akkoorden*, *Toonsoort* and *Maatstrepen*.
4. Tab has no help beyond typing; an empty staff with bars and a chord-shape
   staff are cheap and honest.

## 3. Journeys

Each journey starts on the song page, signed in as a lid of the band with edit
rights. Tap counts follow UX §4ae: from `/`, a typed field is one tap, the
final *Alles overnemen* counts. Aanvullen is a **monthly** job: its entry must
be at most 4 taps from `/`, and one level down is fine.

**Reach.** Aanvullen is an editing tool, so it lives in the text editor's
toolbar, not on the song page header. `/` → *Liedjes* → the song (2) →
*Bewerken* (3) → the Aanvullen icon (4), at 1440 and at 390. That is the
monthly budget exactly. While the editor is open, the context menus for a
section, a line, a chord and a bar also have *Aanvullen in ‹Couplet 1›…*,
which opens the same proposal already narrowed to that part.

**The default path is three taps from the song page:** *Bewerken*, the
Aanvullen icon (it opens the proposal for the whole song; Akkoord picks the
best source per piece, §5.2), *Alles overnemen*. When the editor is already
open it is two. Everything else is review: one tap per change or group to accept, reject
or edit, one tap to swap a group's source, one tap to pick a tool.

### J1 · Tekst alleen → akkoorden

*Starting state.* Words in `[Couplet 1]`, `[Refrein]`, `[Couplet 2]` from
LRCLIB with line times; no chords.

1. *Aanvullen*. The proposal has one group per section, *akkoorden*, from the
   best source: the band's reference take when there is one (analysed on this
   device), else the chord catalogue (P29 verdict shown on the group: "past",
   "getransponeerd +2, klinkend gezet").
2. The person scans the sheet. Chords appear inline in the suggestion colour;
   estimated positions are striped. In `[Refrein]` one chord is *Nakijken*.
   They tap it: a card says why ("kort akkoord, 0,4 s") with *Overnemen*,
   *Weglaten*, *Aanpassen* (type a symbol, or drag it to another syllable).
3. *Bron wisselen* on the Couplet 2 group tries the catalogue chart instead,
   for that group only.
4. *Alles overnemen*: one revision *Aangevuld: akkoorden · 3 secties · uit
   take 12 mei, Chordonomicon*. Undo toast 8 s.

Taps from the song page: 3 on the default path (Bewerken, Aanvullen, Alles
overnemen); 5–7 with the review above.

### J2 · Akkoorden alleen → tekst

*Starting state.* A chord-only chart with sections and no words.

1. *Aanvullen*. *Tekst* is missing, and words need a provider, so the proposal
   opens with one card on top: *Tekst zoeken bij LRCLIB* ("stuurt alleen
   artiest en titel"), *Plakken*, *Zelf typen*. Bars and tempo groups, if
   anything is missing there, are already in the list below.
2. *Tekst zoeken bij LRCLIB* → a result (the existing list). The words arrive
   as groups per section, merged under the chords by `planImport`. The chord
   lines above sung lines lose their bar marks (sung lines never have them);
   that is shown as its own group "Maatstrepen boven zang weg", so it can be
   rejected (§8, to confirm 1). Sections the record has but the chart lacks are
   *Nieuw* and not ticked.
3. *Alles overnemen*.

Taps from the song page: 5 (Bewerken, Aanvullen, Zoeken, a result, Alles
overnemen).

### J3 · Tekst en akkoorden, geen maatstrepen (the common case)

*Starting state.* Sung sections with chords over the words, plus an intro,
a solo and an outro written as plain chord rows:

```
Tempo: 92

[Intro]
Am7 Dmaj7 Am7 E7sus4

[Couplet 1]
Am7               Dmaj7
De stoep is warm, de lucht is grijs
   Am7             E7sus4
ik tel de druppels op de ruit

[Solo]
Am7 Dmaj7 Am7 E7sus4 Am7 Dmaj7 E7sus4
```

1. *Aanvullen*. The proposal holds one group *Maatstrepen* per instrumental
   section, plus `Time: 4/4` when it was missing. The plan line says
   "Gebruikt: referentie-opname · regeltijden. Maatsoort geschat: 4/4 (zeker)."
   Sung sections are not touched.
2. The sheet shows:

```
[Intro]
| Am7 | Dmaj7 | Am7 | E7sus4 |

[Solo]
| Am7 | Dmaj7 | Am7 | E7sus4 | Am7 | Dmaj7 | E7sus4 | % |
```

   New bars are in the suggestion colour. The held `E7sus4` in the solo's last
   bar is written `%` (§8, to confirm 2). A bar Akkoord is unsure about is a dashed `?`,
   not ticked (decided).
3. *Alles overnemen*.

Taps from the song page: 3; from `/` 5 at 1440 and at 390.

Without a take or line times the plan line offers *Meetikken* (play the
reference or a link and tap each first beat) next to *Geteld uit Tempo en
Maat*; counted bars are always *Nakijken*.

### J4 · Akkoorden en maatstrepen, geen tekst

*Starting state.* A chart of grid lines, `| Am7 | Dmaj7 | Am7 | E7sus4 |`, per
section, and the words exist nowhere yet.

As J2. In the sung sections the grid becomes chord lines over the words
without bars; instrumental sections keep their grid untouched. The group
"Maatstrepen boven zang weg" makes the loss visible and can be rejected per
section (§8, to confirm 1).

### J5 · Eén sectie klopt niet

*Starting state.* A complete sheet; the chords of `[Brug]` are wrong.

Two ways, both short:
- **Tool.** In the editor, pick *Akkoorden hier opnieuw* in the palette and
  tap the `[Brug]` header. The section shows the new chords inline, old ones
  struck through, with *Overnemen* / *Weglaten* and *Bron* (take, catalogue
  part, file). Outside a proposal *Overnemen* saves at once, with undo. 4 taps
  from the song page (Bewerken, the tool, the header, Overnemen).
- **Narrowed proposal.** In the editor, the header's menu → *Aanvullen in
  Brug…*. Nothing is
  missing, so the proposal asks "Wat wil je opnieuw?" with *Akkoorden* ticked,
  then shows the diff for Brug only. Everything outside Brug is locked and
  byte-identical.

### J6 · Getransponeerde of capo-akkoorden

*Starting state.* A pasted chart in G shapes while the take sounds in A (capo
2), or a catalogue chart in D-standaard shapes.

1. *Aanvullen*. The analysis or the P29 check finds the shift. The group
   "Akkoorden · getransponeerd +2" sits at the top of the list.
2. The sheet shows the **sounding chords** in A (decided). The group card has
   one more button, *Vormen in G met Capo: 2*, which swaps the group to the
   shapes and adds `Capo: 2` (one tap).
3. *Alles overnemen*: text and grips in one revision, as transpose does today.

When the band's own sheet is the one that is off (the take sounds a whole tone
lower than `Key:`), the proposal has no chord changes; it shows one card,
*Het liedje klinkt in G op de take. Transponeren naar G?*, which opens the
existing Proberen bar.

### J7 · Een tab ontbreekt voor een riff

*Starting state.* `[Intro]` with `| E5 | G5 A5 | E5 | D5 C5 |` and no staff.

1. In the editor, pick *Tab invoegen* in the palette (B) and tap the intro's
   chord row (in the text or on the sheet).
2. The options line under the palette holds three choices, *Leeg* (the
   default: strings from `Tuning:` or the player's bass, one measure per bar
   of the row, its chords above their measure), *Uit de grepen* (the band's
   grip of each chord as a column where the chord starts) and *Plakken* (a box
   for a staff copied from elsewhere).
3. The choice opens P32's tab editor on that staff, titled *Tab invoegen ·
   Intro*. *Klaar* puts the strings under the chord row as one undoable edit,
   saved like any other edit (a revision). The chord row stays as it was.

Akkoord does not transcribe notes and says so: "Akkoord schrijft geen noten
uit een opname. Met de lus kun je meespelen terwijl je typt." (The loop
button in the tab editor is not built yet.)

### J8 · Eén maat

*Starting state.* A bar on a chord row holds two chords, or a bar is missing.

1. In the editor, pick *Maatstrepen hier* and tap the bar (or drag across
   the row).
2. Inline, the bar opens as beat cells (four in 4/4) with its chords in them.
   Drag a chord to beat 3, tap *Maatstreep hier*, or *Meetikken* with a loop
   over that bar.
3. *Overnemen* on the inline card.

### Summary

| Journey | What the proposal or tool does | Taps from the song page |
|---|---|---|
| J1 Tekst alleen | Chords per section from the take or the catalogue | 3 (default), 5–7 reviewed |
| J2 Akkoorden alleen | Words from LRCLIB or paste, merged | 5 |
| J3 Geen maatstrepen | Bars on chord rows, `Time:` | 3 |
| J4 Geen tekst | As J2; bars over sung lines go, shown as a group | 5 |
| J5 Eén sectie fout | Tool *Akkoorden hier opnieuw* on the section | 4 |
| J6 Capo-akkoorden | Sounding chords; shapes + `Capo:` one tap | 3–4 |
| J7 Riff zonder tab | Tool *Tab invoegen* → P32 editor | 4 plus typing |
| J8 Eén maat | Tool *Maatstrepen hier* on the bar | 4 |

Every count includes *Bewerken*; with the editor already open, subtract one.

## 4. Bar lines from timing

Pure TypeScript in two new modules: `web/src/music/downbeat.ts` (beats, meter
and phase from times, no text) and `web/src/song/barlines.ts` (write bars into
the text for a scope). Both are framework-free, with unit tests and golden
files under `testdata/bars/` built from synthetic click and chord tracks and the
fictional songs in `testdata/songs`.

**Where bars go (band leader's decision, 18 Dec 2026).** Bar marks are written
only on **chord-only lines** (an intro, a solo, an outro, a chord row between
sung lines) and in **typed tab staves**. A sung line never gets bar marks,
timed or not, and neither does the chord line above it. Line and word times are
still used, but only as evidence for the meter and the first beat.

### 4.1 Inputs

```ts
interface BarInputs {
  beats?: TempoSpan[];        // pulse.ts: {start, end, bpm, phase} per steady passage
  taps?: number[];            // Meetikken: first beats, seconds on the same clock
  changes?: Change[];         // estimate.ts: {at, chord}, from analysis of the same audio
  sections: { seq: number; start: number; end?: number }[]; // play order, from stamps or the take's Timing
  lines?: { start: number; end?: number; words?: { col: number; offset: number }[] }[]; // sung lines in play order
  meter?: Meter;              // from Time:, when present (beat.ts parseMeter)
  bpm?: number;               // from Tempo:, when nothing better
  duration?: number;          // from Duration:
}
```

All times are playable seconds of one clock (TRACKS.md *Which clock?*).
Line and word times come from the take's saved Timing when the source is a take,
else from `Line times` and `Word times` in the text (the Origineel). Chord
change times come from analysis of the same audio, or are derived from the
sheet: a chord anchored on a syllable takes that syllable's time
(`place.ts` `syllableTimes`, `wordtimes.ts` `restoreWords`).

### 4.2 The beat grid

1. **From analysis.** Expand each `TempoSpan` to beat times with
   `beat.ts` `clicks(start, end, bpm, {beats:1,unit:4}, phase)`. Respect cuts
   with `clickgrid.ts` `pulseRange`.
2. **Half or double.** Try the beat at ×½, ×1 and ×2. Keep the level at which
   the median interval between chord changes is 2, 4 or 8 beats and the tempo
   falls in 60–200. A tie keeps ×1 and lowers the grid confidence.
3. **From taps.** Taps are first beats. Bar length per bar is the tap
   interval; the beats inside are the bar divided by the meter. A missing tap
   (interval near twice the median) is filled; an extra tap (near half) is
   dropped and marked.
4. **Without audio.** Beat k at `origin + k·60/bpm` with `bpm` from `Tempo:`,
   `origin` fitted below. With `Duration:` and section stamps but no tempo,
   bar length = section length ÷ `sectionBars`, per section.

### 4.3 Meter and the first beat

For each meter m in {4, 3, 2, 6} (6 means 6/8 felt as two groups of three
eighths at the eighth level) and each phase p in 0..m−1, score the evidence
that bar starts fall on beats k with k ≡ p (mod m):

- **Chord changes** (weight 1 each): a change within ±¼ beat of a beat k with
  k ≡ p counts 1, on the middle of the bar (k ≡ p + m/2) counts ½, elsewhere 0.
  Harmony usually changes on the first beat.
- **Section starts** (weight 2): a section stamp within ±½ beat of a bar
  start.
- **Stressed line starts** (weight 1): the time of the first stressed syllable
  of a sung line (`place.ts` `downbeat`, then `syllableTimes`) within ±¼ beat
  of a bar start.
- **Accents** (weight ½, when analysis gives onset strength per beat): the
  mean onset strength of beats k ≡ p against the others. `PulseDetector`
  already computes onsets; it exposes them per beat (small addition).
- **The field.** `Time:` fixes m; only p is searched.

Score = explained evidence ÷ total evidence. The best (m, p) wins. Its
**downbeat confidence** is `min(1, score) · (1 − second/best)`, where
`second` is the best score with another phase or meter.

Without any chord or section evidence the meter falls back to `Time:` or 4/4,
and the downbeat confidence is at most ½ (*Nakijken*), so nothing is written
silently.

**Per passage.** The phase is searched again per section and per tempo span
with the global meter. When a section's best phase differs from the global
one, the song has an odd bar (a 2/4 bar before a chorus, a held break). Akkoord
does not shift the grid on its own. It marks the last bar before that section
*Nakijken* with the reason "Hier lijkt een maat korter of langer", and starts
the new section on its own phase.

### 4.4 Bars

A bar is `[d_i, d_{i+1})` for consecutive first beats in a passage. Each bar
gets the chord changes inside it and its beat count. Only the passages of
chord-only lines and tab staves are written; the others serve as evidence.

- **Pickup on a chord row.** Chords that sound before the first bar start of
  their passage, by less than one bar, stay before the first `|`:
  `E7 | Am7 | Dmaj7 |`.
- **Tempo changes.** Each `TempoSpan` has its own grid. At a span boundary the
  phase is searched again. When the boundary falls within half a bar of a
  section start, the new grid starts at the section start; otherwise the bar
  that crosses the boundary is *Nakijken*. A gradual slowing at the end (beats
  stretching more than 8% over the last bars) lowers those bars to
  *Waarschijnlijk*.
- **Held chords.** A chord that lasts several bars keeps one symbol; the held
  bars are written `%` (the format's repeat-bar mark), see §8, to confirm 2.
- **Two chords in one bar.** They share the bar: `| Am F |` for an even split.
  For an uneven split the beats are written with dots, one token per beat:
  `| Am . . F |` (4/4, change on beat 4).
- **Repeats.** A section played twice uses one text. Bars come from the first
  play; the second play is a check: when its bar starts agree within ¼ beat,
  the bars of that section rise one step in confidence, when they disagree they
  fall one step.

### 4.5 Writing the bars into the text

The text stays the source of truth (rule 3). Nothing about confidence goes
into it; the proposal holds that.

- **Chord-only lines** are rewritten as a grid: `| Am7 | Dmaj7 | Am7 | E7sus4 |`.
  Chord order and chord symbols never change. Existing bar marks, repeats
  (`x2`, `|:`, `:|`) and remarks are kept; when they disagree with the grid the
  line is left alone and marked *Nakijken*. A long row may be split at a bar
  line into rows of four or eight bars, never inside a bar.
- **Tab staves.** A staff that has no bar marks gets them only when its
  columns divide evenly into the bars of the passage (the same number of
  columns per bar, within one column). Then `|` is inserted in every string at
  the same column, as `tabs.ts` already keeps verticals aligned. Otherwise the
  staff is left alone and the proposal says *In de tab-editor indelen*, which
  opens P32 on that staff.
- **Sung lines and the chord lines above them** are never written. The `|`
  menu items on them stay as they are for people who type a bar by hand.
- **Scope.** When the proposal is narrowed, only rows inside the part change.
  A test checks that the text outside it is byte-identical.

The output (built in P37) is `{ text, edits, notes, source, meter }`. An edit
is one rewritten row or staff, `{ from, to, before, after, bars, level, why,
taken }`, with every bar's `{ line, col, at, conf, level, why }`. A row is the
unit that is taken or left: leaving out one bar line of a row would merge two
bars and change what the others mean, so a row with a *Nakijken* bar is not
taken by default (`taken: false`) and its bars carry the `?`. One exception
(band leader's decision, 20 Dec 2026): a chord line whose only doubt is a
chord placed by guess on the words (`spread.ts` unsure, "plek op de lettergreep
onzeker") is taken, with the `?` on that chord visible; a line that is
*Nakijken* for any other reason stays untaken. A note is a row
left as it is, with its reason ("heeft al maatstrepen", "bestaande
maatstrepen wijken af van de tellen", "opmerking op de regel: zelf indelen",
"In de tab-editor indelen").

### 4.6 Fallbacks without audio

1. **Line and word times plus `Tempo:`.** The grid is `Tempo:` with an origin
   fitted by least squares to the stressed line starts and the chord change
   times derived from the sheet (a chord anchored on a syllable takes that
   syllable's time). It is placed over the instrumental passages between them.
   Meter from `Time:` or §4.3.
2. **`Tempo:`, `Time:` and `Duration:` or section stamps only.** Bars are
   counted, not timed: one chord per bar unless the section's estimated length
   says two. Every bar is *Nakijken*; the group says "Zonder tijden geteld".
3. **Meetikken.** The person plays the reference, a take or the YouTube or
   Spotify link (whose time bar gives the clock; a blocked player uses the
   manual clock) and taps *1* on each first beat, by key (space) or a big
   button. It reuses the Timing editor's transport and tap handling
   (TRACKS.md, *The timing editor*). Taps give the bars directly; the meter is asked once
   (*4/4*, *3/4*, *6/8*) unless `Time:` says it.

### 4.7 Confidence per bar

```
conf = grid · downbeat · place · agree
```

- `grid`: 1 for taps; for analysis the consistency of the span (share of
  windows that agree, from `PulseDetector`); ½ for a tempo from the field.
- `downbeat`: §4.3, per passage.
- `place`: 1 on a chord-only line; on a tab staff 1 when its columns divide
  evenly, else the staff is not written.
- `agree`: 1.15 when a chord change falls on this bar start, 0.85 when a chord
  change falls within ¼ beat of the bar's middle but not on its start, else 1;
  plus the repeat check of §4.4. Capped at 1.

*Zeker* ≥ 0.8 · *Waarschijnlijk* ≥ 0.5 · *Nakijken* below. Each bar carries a
short reason for its card ("akkoordwissel op tel 1", "tempo wisselt hier",
"hier lijkt een maat korter").

### 4.8 Modules reused

| Module | Used for |
|---|---|
| `music/beat.ts` | `parseMeter`, `clicks`, `barLen`, `position`, `tapTempo` |
| `music/pulse.ts` | `TempoSpan` beat grids; onset strength per beat (small export) |
| `music/estimate.ts` | `ChordEstimator` changes, key and tempo hints |
| `music/clickgrid.ts` | `pulseRange` across cuts; the same grid feeds the personal click afterwards |
| `song/place.ts` | `downbeat`, `syllableTimes`, `stressed`, `barLength` (evidence for the first beat only) |
| `song/alignment.ts` | `grid` (reading an existing chord grid) |
| `song/bars.ts` | `insertBarAt`, `freeCol`, `removeBarAt` on chord-only lines; `moveBoundary` for the tools |
| `song/tabs.ts` | staff columns and string alignment when bars go into a staff |
| `song/timeline.ts`, `song/linetime.ts` | section and line windows from stamps, `Tempo:` and `Duration:` |
| `song/wordtimes.ts` | word marks of the text |
| `app/recdecode.ts` | decoding a band take in the browser, in pieces |
| Timing (`GET /api/songs/{id}/alignments`) | a take's saved or proposed section and line times |

## 5. The UI

### 5.1 What we take from other tools

| Tool | What it does well | What Aanvullen takes |
|---|---|---|
| Google Docs, suggestion mode | Edits show inline in a suggestion colour, with a card in the margin per suggestion: accept or reject, who and when. | Changes inline on the sheet in a suggestion colour; one card per change with *Overnemen* / *Weglaten*. |
| Word, track changes | *Next* and *Previous* change, *Accept all* / *Reject all*, and a filter on the kind of change. | *Volgende* / *Vorige* through the changes, filter chips per kind, *Alles overnemen*. |
| Grammarly | Cards grouped by category, each says *why* in one line; accept with one tap, dismiss a whole category. | Groups per kind and per section, a one-line reason on every card (*Waarom?*), accept or reject a whole group. |
| `git add -p` | Hunk by hunk: yes, no, split a hunk smaller, edit it before staging. | A group can be opened into its single changes; *Aanpassen* edits a change in place before it is taken. |
| GitHub suggested changes | A reviewer proposes the exact replacement; the author batches several into one commit. | All accepted changes go into **one** revision, labelled with what and from where. |
| Figma and Photoshop tool palettes | A short row of tools; one stays active until Esc; one-key shortcuts; a tool options bar for the active tool. | *Gereedschap*: a short palette on the sheet, the active tool stays on until Esc or a second tap, letter shortcuts at 1440, an options line (the source). |
| Photoshop healing brush | Paint over a flaw and it is rebuilt from the material around it. | *Akkoorden hier opnieuw*: drag over a line or tap a section and it is worked out again from the best source, nothing else moves. |
| Lightroom adjustment brush | Local edits as painted masks, shown as an overlay, with a pin that can be selected and changed later. | A tool's result stays marked on the sheet as a region with its card until the proposal is saved, so it can be revisited or undone. |
| MuseScore | Note input keeps every measure full; a measure's duration is always visible. | *Deze maat* shows beat cells; a bar is never over- or underfull on a chord row. |
| Guitar Pro | Over- or underfull measures are marked; entry is per beat with a cursor. | A chord-row bar that does not add up is marked *Nakijken*; the tab work itself goes to P32. |
| Soundslice | Notation synced to a recording by tapping syncpoints while listening; syncpoints can be dragged later. | *Meetikken*: tap the first beat while the take or link plays; a tapped bar can be nudged after. |
| Songsterr | Tab editing with playback of the selection; every edit becomes a revision in a visible history. | Loop the part being fixed; every save is a revision in Geschiedenis (rule 4). |
| Ultimate Guitar | Charts stay plain text with chords inline; readers send corrections that a moderator approves. | The text stays the source of truth; changes arrive as proposals someone approves. |
| Moises | Detects chords, beats and bars from audio and shows them on the timeline. | Analysis of the band's own take for chords, beats and bars, on this device. |
| Chordify | Chords on a grid of beats and bars, an edit mode to change the chord in one beat block, transpose and capo views. | The beat cells of *Deze maat*; sounding chords with a capo view one tap away. |

### 5.2 The proposal

**One entry, in the editor.** Aanvullen is an editing tool (band leader's
decision). Its home is the text editor's toolbar, as one icon button next to
*Uitlijnen*; it is not on the song page header and not in the Voorbereiden
group. Bronnen stays as it is: listening, linking and the recording tracks.

- **Icon.** A new line icon in `icons.ts`, in the same stroke as the others: a
  wand with a small sparkle and plus. The fallback is a puzzle piece. It must
  not look like `bulb` (tips) or `pencil` (edit).
- **Tooltip and label.** Hover tooltip and `aria-label`: *"Aanvullen:
  ontbrekende akkoorden, maatstrepen, tekst of timing voorstellen"*. A badge on
  the icon shows how many pieces are missing ("3"), computed from the text by
  `sheetGaps`, so the button says when it is useful without any request.
- **At 390** the icon is one of the always-visible editor toolbar buttons, not
  under the editor's *Meer*.
- **Narrowing.** While the editor is open, the context menus of a section, a
  line, a chord and a bar have *Aanvullen in ‹deel›…*, which opens the same
  proposal narrowed.

It opens the proposal for the whole song.

**How Akkoord builds it.** `sheetGaps(src)` lists per section what each piece
has (*ontbreekt*, *deels*, *aanwezig*). For every missing piece the best
source that needs no new provider request is chosen: the band's reference take
(analysed on this device), then the times in the text, then the chord
catalogue on the band's server. Pieces that need a provider (words from
LRCLIB) or the person (*Meetikken*, pasting) appear as a card on top that asks
for that one step. The plan line says what was used: "Gebruikt: take 12 mei ·
regeltijden · catalogus. Niet gevonden: tekst."

**Analysing a take needs its audio on this device.** On wifi, after the
person said yes once on this device, the proposal includes the take's analysis
straight away. On mobile data the take is never fetched on its own: the plan
line shows a card *Take van 12 mei analyseren (4,1 MB)*, every time, and the
proposal is built from the other sources until it is tapped.

**The review.**
- The sheet shows every change inline: added chords, bars and words in the
  suggestion colour, removed ones struck through, *Nakijken* ones dashed.
  Tapping one opens its card.
- The list (inspector at 1440, a sheet below the song at 390) holds the
  groups: per section, and in each section per kind (*akkoorden*,
  *maatstrepen*, *tekst*, *timing*, *tab*, *velden*). Filter chips per kind
  over the whole song ("Maatstrepen 24 · Akkoorden 31 · Tekst 0").
- Every change and every group has *Overnemen*, *Weglaten* and *Aanpassen*.
  A group can be opened into its changes. *Bron* on a group swaps its source
  (take, catalogue chart, file, paste) for that group only.
- *Volgende* and *Vorige* (also ↓/↑ or J/K at 1440) step through the changes
  that are not decided yet, *Nakijken* first.
- *Alles overnemen* saves every change that is not rejected, except
  *Nakijken* changes that were not accepted (decided), as one revision with a
  label ("Aangevuld: maatstrepen · Intro, Solo, Outro · akkoorden · Brug · uit
  take 12 mei"). An undo toast follows. A stale base shows the conflict and
  keeps the proposal.
- *Alleen een deel* in the header narrows to a section, the editor selection or
  one bar; the rest of the sheet greys out and is not touched.
- The proposal lives only in this browser tab. Closing it asks once when
  something was decided.

**Edit in place.** *Aanpassen* on a chord opens the existing chord editing
(type a symbol, drag to a syllable, the *Uitlijnen* line view). On a bar it is
the bar nudge of `bars.ts`. On a sung line it is a text field. The edit becomes
the accepted version of that change.

### 5.3 Gereedschap: the tool palette

A short palette that lives with the editor toolbar: a second row under it,
shown while a proposal is open, and toggled on its own with a brush icon next
to the Aanvullen icon (tooltip *"Gereedschap: één plek op het blad
verbeteren"*). Tool icons reuse `icons.ts` where one fits (`chords`, `align`,
`eraser`, `key`) and add `bars` and `tab`. One tool is active at a time; it stays active until
Esc, a second tap on it, or another tool. The options line under the palette
shows what the active tool will use (its source) and can be changed.

| Tool | Key | Tap or drag over | What it does |
|---|---|---|---|
| *Akkoorden hier opnieuw* | A | a line, a section header, lines | Works the chords out again for that part from the chosen source; old chords struck through, new ones inline. |
| *Maatstrepen hier* | M | a chord row, a section, one bar | Bars for that part from the beat grid (§4); on one bar opens the beat cells. Refused on a sung line, with the reason "Zang krijgt geen maatstrepen". |
| *Tekst hier ophalen* | T | a section or lines | Fetches the words for that part from the chosen record (LRCLIB or paste) and merges them under the chords. |
| *Uitlijnen* | U | a sung line | Opens the existing *Uitlijnen* view for that line. |
| *Wissen* | W | a line, a section, bars | Removes chords, bars or both from just that part (the options line says which). Never removes words. |
| *Transponeren hier* | P | a section or lines | ±½ steps for that part only, preview with the changed chords marked. |
| *Tab invoegen* | B | a chord row or a bar | Adds a staff under it (empty, from the grips, or pasted) and opens P32's tab editor on it. |

- **Inline preview.** A tool never writes straight away. The result appears on
  the sheet at that place with a small card: *Overnemen*, *Weglaten*, *Bron*.
  Taken changes join the open proposal; *Alles overnemen* saves them with the
  rest. Used on its own from the editor, a taken change is saved at once as a
  revision with undo (decided).
- **Drag.** At 1440 a drag over lines selects them, like a text selection. At
  390 a long press starts the selection and a drag extends it; a tap on a
  section header takes the whole section.
- **Region markers.** After a tool ran, its part keeps a thin margin marker
  until the proposal is saved, so the person can tap it to see or undo that
  fix.

### 5.4 Relation to the importer, Bronnen and Timing

- **The existing importer feeds it.** Its search (LRCLIB, recordings, the chord
  catalogue), paste, file and audio views become the sources behind *Bron*.
  Its merge, reflow and timing transfer (`planImport`, `timingDraft`,
  `placeProgression`, `placeLoop`) become the engines for *tekst* and
  *akkoorden* changes. Nothing is built twice.
- **Liedjes → *Liedje zoeken*** keeps starting a new song with the importer as
  it is. On an existing song, *Tekst importeren* and Bronnen → Koppelen →
  *Tekst of akkoorden zoeken* and *Akkoorden uit catalogus* open the proposal
  with that kind filtered. The importer's title *Liedje aanvullen* goes away.
- **Bronnen** keeps linking and playing. A source that needs a missing link
  says "Koppel eerst een opname" with *Naar Bronnen*, which opens Koppelen and
  returns to the proposal afterwards.
- **Timing** stays the place for the clock of a take. A *timing* group offers
  *Regeltijden uit LRCLIB* (into the text, for the Origineel) and *Timing van
  een opname* (opens the Timing editor on that source).
- **Proberen.** The proposal uses the Proberen bar (*Terug* left, *Alles
  overnemen* right) and the amber sheet edge, as transpose does.

### 5.5 Wireframe at 1440

```
┌ Liedjes ┬───────────────────────────────────────────────────────────┬ Voorstel ──────────────────────────── × ┐
│         │ ‹ Terug   Voorstel · niets bewaard tot Alles overnemen  [Alles overnemen] │                         │
│         │ Editor: Tekst | Grepen · [Uitlijnen] [✦+ Aanvullen •3] [Gereedschap] ⋯│                                          │
│         │ Gereedschap: [A Akkoorden opnieuw][M Maatstrepen][T Tekst]│ Gebruikt: take 12 mei ·                  │
│         │  [U Uitlijnen][W Wissen][P Transponeren][B Tab]           │ regeltijden. Niet gevonden: tekst Brug.  │
│         │  ↳ Maatstrepen · bron: take 12 mei ▾                     │ (Alles 31) (Maatstrepen 24) (Akkoorden 6) │
│         │┃[Intro]                                                   │ (Velden 1)            ‹ Vorige  Volgende ›│
│         │┃| Am7 | Dmaj7 | Am7 | E7sus4 |          (new bars accent)  │                                          │
│         │┃                                                          │ ▾ Intro                                  │
│         │┃[Couplet 1]                                               │   ☑ Maatstrepen 4 · zeker   ✓ ✗ ✎        │
│         │┃Am7               Dmaj7                                   │ ▾ Couplet 1   niets te doen              │
│         │┃De stoep is warm, de lucht is grijs                       │ ▾ Brug                                   │
│         │┃                                                          │   ☑ Akkoorden 6 · getransponeerd +2,     │
│         │┃[Brug]                                                    │     klinkend gezet  [Vormen + Capo]  ✓ ✗ │
│         │┃~~G~~ A    ~~C~~ D          (old struck, new inline)      │   Bron: take 12 mei ▾                     │
│         │┃wat blijft er over van de nacht                           │ ▾ Solo                                   │
│         │┃                                                          │   ☑ Maatstrepen 8 · 7 zeker              │
│         │┃[Solo]                                                    │   ☐ 1 nakijken: "hier lijkt een maat     │
│         │┃| Am7 | Dmaj7 | Am7 | E7sus4 | Am7 | Dmaj7 | E7sus4 | ?   │     korter"  ✓ ✗ ✎   ▶ vanaf hier        │
│         │┃                                                          │ ▾ Velden   ☑ Time: 4/4                   │
└─────────┴───────────────────────────────────────────────────────────┴──────────────────────────────────────────┘
```

A tool in use at 1440 (*Akkoorden hier opnieuw* dragged over two lines):

```
│┃[Couplet 2]                                   ┌──────────────────────────────┐
│┃░ Am7  ~~F~~ Dmaj7                     ░      │ Akkoorden hier opnieuw       │
│┃░ de fietsen staan te glimmen          ░      │ 2 regels · bron: take 12 mei │
│┃░ ~~C~~ E7sus4                         ░      │ 1 akkoord anders, 1 nakijken │
│┃░ de goot zingt met ons mee            ░      │ [Overnemen] [Weglaten] [Bron]│
│                                                └──────────────────────────────┘
```

### 5.6 Wireframe at 390

```
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ ‹ Terug   [Alles overnemen]  │   │ ‹ Terug   [Alles overnemen]  │
│ Tekst Grepen [⇔] [✦+3] [G] ⋯ │   │ Tekst Grepen [⇔] [✦+3] [G] ⋯ │
│ Voorstel · 31 wijzigingen    │   │ ┃[Couplet 2]                 │
│ (Alles) (Maatstrepen 24) (Ak›│   │ ┃░ Am7  ~~F~~ Dmaj7         │
├──────────────────────────────┤   │ ┃░ de fietsen staan te      │
│┃[Intro]                      │   │ ┃░ glimmen                  │
│┃| Am7 | Dmaj7 | Am7 | E7sus4 |│   │ ┌──────────────────────────┐ │
│┃                             │   │ │ Akkoorden hier opnieuw   │ │
│┃[Brug]                       │   │ │ 1 anders · take 12 mei   │ │
│┃~~G~~ A    ~~C~~ D           │   │ │ [Overnemen] [Weglaten] ▾ │ │
│┃wat blijft er over van de    │   │ └──────────────────────────┘ │
│┃nacht                        │   │                              │
│ ─ Wijzigingen ─────────────  │   │                              │
│ ▸ Intro · maatstrepen 4  ✓ ✗ │   │                              │
│ ▸ Brug · akkoorden 6     ✓ ✗ │   │                              │
│   klinkend · Vormen + Capo   │   │                              │
│ ▸ Solo · 7 zeker, 1 ?    ✓ ✗ │   │                              │
│   ‹ Vorige      Volgende ›   │   ├──────────────────────────────┤
├──────────────────────────────┤   │ [A][M][T][U][W][P][B]  Esc   │
│ [A][M][T][U][W][P][B]  ⋯     │   │ Akkoorden opnieuw · take ▾   │
└──────────────────────────────┘   └──────────────────────────────┘
```

At 390 the editor toolbar keeps *Uitlijnen*, the Aanvullen icon (with its
badge) and the Gereedschap toggle visible. The palette belongs to that
toolbar; on a phone it docks at the bottom of the screen, within thumb reach,
as a row of seven icon buttons. Their names show in a tooltip on long press
and in the options line above the row once one is active. The review list
sits under the sheet; *Volgende* scrolls the sheet to the next change and
opens its card. The sheet keeps the phone's normal fit (lines never wrap in the
real sheet; the wireframe wraps for width). No sideways scroll.

## 6. Privacy and the rules

- **Lyrics stay with the band.** Words, chords and the proposal are worked out
  in the browser. The only server that receives song text is the band's own,
  when a change is saved as a revision. Audio analysis of a take runs in the
  browser on audio fetched from the band's server; no audio or text goes to a
  provider or a machine for Aanvullen.
- **Providers get only artist and title or an id** (AGENTS rule 5): LRCLIB
  search sends the entered artist and title, the pick sends the record id; the
  catalogue search goes to the band's own server with artist, title or the
  song's Spotify id; nothing else is contacted. Every source row says where it
  runs before it runs.
- **Preview before saving.** Nothing is written until *Alles overnemen*, or
  a tool's own *Overnemen* when it is used outside a proposal. Closing the
  proposal discards it.
- **Every apply is a revision** (rule 4), on the base it was computed from,
  labelled with what changed, where and from which source. A stale base shows
  the conflict and keeps the proposal. Undo saves the earlier state as a new
  revision.
- **Text is the source of truth** (rule 3). Bars, chords, words, `Tempo:`,
  `Time:`, `Capo:` and staves are written into the plain text. Confidence and
  reasons live only in the preview.
- **Scat** (rules 1 and 2) is unaffected: the scat view already keeps bar marks
  on chord lines (`internal/scat`), and nothing here adds a field it could leak.
- **Works without external services.** Maatstrepen, the tools, Tab, Meetikken, analysis of
  a file or take, the catalogue on the band's server and paste all work
  offline from providers.

## 7. Build split

Each item is one PR with its own browser script, run remotely with `ONLY=`.

| # | Item | Contents | Browser script |
|---|---|---|---|
| A1 | Gaps and grid tokens | `sheetGaps(src, scope)` (what each piece has per section); `%` and beat dots read by `alignment.ts` `grid` and counted as bars by `timeline.ts` `sectionBars`, with the Go parser (`internal/scat`, the alignment line count) kept in step. Pure, unit tests. | none (unit only) |
| A2 | Proposal and review | `song/proposal.ts` (pure): changes with kind, section, source, confidence and reason; groups; accept, reject, edit; apply to text. The review UI: inline marks, the grouped list, filter chips, *Volgende*/*Vorige*, *Bron* per group, *Alleen een deel*, *Alles overnemen* as one labelled revision, undo, stale base. Entry: the icon in the text editor's toolbar (new `icons.ts` icon, tooltip, `aria-label`, missing-pieces badge) and *Aanvullen in ‹deel›…* in the editor's context menus; nothing on the song page header. First fed by `Time:`/`Tempo:` field gaps. | `aanvullen.mjs` (new), a `reach.mjs` journey |
| A3 | Bars from timing (pure) | `music/downbeat.ts`, `song/barlines.ts`: grid, meter and phase, pickups on chord rows, tempo changes, held chords, two chords per bar, tab staves that divide evenly, confidence, writing. Golden files in `testdata/bars/`. | none (unit and golden) |
| A4 | Bars without audio | *maatstrepen* groups from the text's times and from counting (§4.6), in the proposal. The common case end to end. | `aanvullen.mjs` |
| A5 | Gereedschap | The palette, tap / drag / long-press selection, inline cards, region markers, keys; first tools *Maatstrepen hier*, *Wissen*, *Uitlijnen*, *Transponeren hier*. Outside a proposal a taken change saves at once with undo. | `aanvullen-tools.mjs` (new) |
| A6 | Analysis of a take | Decode the reference or a chosen take in the browser, run `ChordEstimator` and `PulseDetector` on its span, read its Timing; Partijen drums for the pulse and bass for roots when present. The size prompt: every time on mobile data, once per device on wifi. Feeds bars, chords and the key check. | `aanvullen-take.mjs` (new; synthetic take) |
| A7 | Meetikken | Tap first beats while the reference, a take or a link plays, with the Timing editor's transport; also for one bar from *Maatstrepen hier*. | `aanvullen-tap.mjs` (new) |
| A8 | Chords | *akkoorden* groups from the catalogue (with P29), a take's analysis, a collectie or a schema; sounding chords by default with *Vormen + Capo* one tap away; the tool *Akkoorden hier opnieuw*. | `aanvullen.mjs`, `chords.mjs` |
| A9 | Text | *tekst* groups from LRCLIB, paste or a file through `planImport`; the group "Maatstrepen boven zang weg"; *Regeltijden uit LRCLIB*; the tool *Tekst hier ophalen*. | `import.mjs`, `aanvullen.mjs` |
| A10 | Tab | The tool *Tab invoegen* (empty, from the grips, pasted) and bars in staves that divide evenly; hands off to P32's editor. Needs P31 and P32. | `aanvullentab.mjs` (new) |
| A11 | Hand-offs | *Tekst importeren* and Bronnen → *Tekst of akkoorden zoeken* and *Akkoorden uit catalogus* open the editor with the proposal filtered to that kind; the importer's *Liedje aanvullen* title goes; *Naar Bronnen* and back. Fix the stale *Voorbereiden → Aanvullen* wording in UX.md and CATALOGUE.md (it now points at the editor). Bronnen and *Bronnen aanvullen* stay as they are. Docs and changelog. | `sources.mjs`, `import.mjs` |

### 7.1 The engines of A8 and A9 (`web/src/song/fill.ts`)

Pure, no requests; the source is handed in. Both return changes in the
shape of `barlines.ts` `RowEdit` (`kind` `chords`, `lyrics` or `field`), with
a mark per placed chord or unsure line in `bars` for the `?`, and both write
only what `sheetGaps` reports missing, inside the scope.

- `chartFromProgression(p)` (catalogue) and `chartFromPaste(text)` (a pasted
  chart, plain or ChordPro) give a `ChordChart`. `chordsIntoText(src, chart,
  {scope, shift})` matches parts to sections by name, then kind and number
  (the nearest lower one), then order; lines by count, or with a chart that
  has words by syllable count (an extra line borrows the chords of the line
  before and is *Nakijken*); a section the chart lacks is a note. Chords go on
  syllables (the same syllable when the chart's words agree, else spread with
  the rest of the song by `spread.ts`, the weakest guesses marked `?` but
  taken). P29 sets the shift: sounding chords, with
  `shapes` (the chart's shapes plus `Capo:`) for a shift up; *twijfelachtig*
  and *past niet* make every change *Nakijken*; a sheet with `Capo:` gets the
  shapes for that capo.
- `textIntoChords(src, lyrics, {scope, source})` takes an LRCLIB record or
  pasted words (`readImport`), or a pasted chart's words. Stanzas (labels,
  blank lines, pauses) are matched to the sung plays in order by kind, line
  count and the words a section already has. Rows and lines that agree give
  one change per chord row; otherwise one change for the section, to check.
  A repeat that agrees raises the level, one that differs makes it
  *Nakijken*. Bar marks over the words go (`dropsBars`, with `withBars` for
  the group "Maatstrepen boven zang weg"). A stanza no section takes is a new
  section, not ticked; a section without words in the source is a note.
- Not yet: a take's analysis as a chord source, a collectie or schema as
  source, the tools *Akkoorden hier opnieuw* and *Tekst hier ophalen*, and
  *Regeltijden uit LRCLIB*.

### 7.2 The sources in the proposal (P47)

- **Cards on top, only for what is missing.** `buildProposal(src, scope,
  sources)` lists `cards`: *chords* and *lyrics* when `sheetGaps` reports them
  missing or partial in scope. *Akkoorden erbij* searches the band server's
  chord catalogue with the importer's own request (`POST
  /api/catalogue/search`: artist, title and the song's Spotify track when it
  has one), ranked by P29, or takes a pasted chart (`chartFromPaste`). *Tekst
  erbij* searches LRCLIB with the importer's signed-in request (artist and
  title, then `get/<id>`; `lookup.ts` `lrclibSearch`, `lrclibGet`) or takes
  pasted words. Every found chart can then serve as a section's *Bron*.
- **Mapping.** Each `FillEdit` becomes a change of kind `chords`, `lyrics` or
  `field`, with its source name. A doubtful chart (*twijfelachtig*, *past
  niet*) makes every one of its changes *Nakijken* and the card says so.
  `shapes` is the one switch *Vormen met Capo: n* (only while every chart in
  use offers the same capo). `dropsBars` changes form the group *Maatstrepen
  boven zang weg*, with *Weghalen* / *Houden* for all of them and *Maatstrepen
  houden* per change (`drop:<id>` in the choices, `withBars` when kept). Where
  a source writes a row, no bar line is proposed for it; an empty sung section
  takes the words first.
- **Bron per section.** `sources.*.bySection` swaps a section's group to
  another source (the engine runs once more on that section only).
- **Aanpassen.** A change opens as text; the typed rows replace `after` and
  the change is taken (`edited`, `editedRows`).
- **Maatstrepen uit tellen.** On a band song the card offers *Uit de opname*
  (`analyseTake`: the take's Timing and peaks, then the audio only after the
  size prompt) and *Meetikken* (`follow.ts` `meetikken`; `onMeetikken` hands
  the taps to an open proposal, or opens one). `sources.bars` replaces the
  text's inputs (`withText` keeps `Time:` and `Tempo:`), and the plan line
  names what was used (`USED_LABEL`).
- Labels name the sources: *Aangevuld: akkoorden · Couplet, Refrein · Capo: 2
  · uit Chordonomicon*.

### 7.3 Gereedschap (P39)

- **Place.** The *Gereedschap* menu sits next to *Aanvullen* in the editor
  toolbar. The active tool's options appear below the toolbar at a desk,
  at the foot of the editor on a phone. Each tool has a hint and a key
  (M, W, P, U, A, T).
- **Taps.** While a tool is active the editor takes taps instead of typing or
  dragging (no keyboard on a phone): a tap names the row under the finger, a
  drag over lines (or *Op de selectie*) names those rows, Enter applies at the
  caret. On the sheet and in an open review a tap on a row or a section header
  names that spot. A section header takes its section; a chord line and its
  lyric are one sung line (`tools.ts` `spotAt`).
- **Local edits.** *Maatstrepen hier* uses `buildProposal` for the spot
  (the text's times or counted) and refuses a sung line with "Zang krijgt geen
  maatstrepen". *Wissen* takes away the chord rows (with their bars) or only
  the bar marks; over words the columns stay, words are never touched.
  *Transponeren hier* moves the chords and staves of the spot by half tones;
  `Key:` stays. *Uitlijnen* opens the existing line view on the tapped sung
  line.
- **Source repairs.** *Akkoorden hier opnieuw* (A) uses a pasted chart or
  the catalogue. *Tekst hier ophalen* (T) uses pasted words or a record chosen
  explicitly in LRCLIB. The same source cards and network rules apply as in
  Aanvullen. Opening a tool sends nothing. A fragment matching the selected
  lines goes there. A whole source is first matched by section and line,
  keeping any complete pairs outside the selection, staff lines and instrument
  lanes intact. The proposal shows both versions even on a complete sheet.
  Doubtful matches wait for explicit acceptance. The tool leaves the broader
  proposal's source choices in place. A conflict requires choosing the spot
  again on the latest revision.
- **Review.** Outside a proposal a tool opens the review for that spot alone
  (title "Wissen · Brug", Overnemen and Laten per change); the Proberen bar's
  *Overnemen* saves one revision ("Gewist: akkoorden · Brug") with undo, and
  the tool stays active for the next spot. Inside a proposal the tool's
  changes join it, replace the changes they overlap and carry a margin marker
  with the tool's name; *Alles overnemen* saves them with the rest.
- **Esc** or *Klaar* puts the tool away (and leaves a tool's own review).
  Without a tool, taps work as before: the section header keeps its menu with
  *Kanttekening* (P44).
- Not yet: the beat cells of one bar (*Maatstrepen hier* on a bar, with A7's
  Meetikken loop), region markers on the sheet itself (the marker is in the
  review) and long-press selection on the sheet. *Tab invoegen* is §7.4.

### 7.4 Tab invoegen (P42, A10)

**Journey.** Sanne plays guitar in the band (a lid, PERSONAS §2.2). The song
is on *Uitzoeken* (domain 1, step 2). At her desk she has worked out the
intro riff by ear from the band's reference take; the sheet has `[Intro]`
with `| E5 | G5 A5 | E5 | D5 C5 |` and no staff, so the rest of the band only
sees power chords. She wants a staff for that riff at that spot, with the
measures already in place, and nothing else on the sheet touched.

- **On screen.** The song page with the sheet. *Bewerken* opens the editor
  with its toolbar; Gereedschap sits after the Aanvullen icon (at 390: docked
  at the bottom of the editor, five thumb-sized buttons; on a short phone
  behind the brush). The fifth tool is *Tab invoegen* (the `hash` icon of the
  existing Tab button, key B).
- **Taps at 1440**, from the song page (her natural trigger: she is on the
  song, listening): *Bewerken* (1), *Tab invoegen* (2), the intro's chord row
  (3), frets typed in the grid, *Klaar* (4). *Uit de grepen* or *Plakken* is
  one more tap before the row. From `/`: Liedjes and the song first, 6 in all
  (rare, budget ≤ 6; `lid-tab-new` is rare since U70).
- **Taps at 390**, from the list: the row's *Bewerken* (U93) (1), *Tab
  invoegen* in the dock (2), the chord row (3), *Klaar* (4). From the song
  page: *Meer* → *Bewerken* first, 5.
- **Rules.** A tap on a chord row places the staff under it; on a sung line
  under its lyric (the chord line gives the measures); on a section header
  under the section's first chord row, or right under the header when the
  section has none (two empty measures). A tap on a staff, or on a chord row
  with a staff right under it, opens that staff in the tab editor (*Tab
  bewerken*) instead of adding a second. Inside an open proposal the tool says
  "Tab invoegen kan weer na Overnemen of Terug", like *Uitlijnen*.
- **Measures.** One measure per bar of the chord row; `%` repeats the measure
  before; a row without bar lines gives one measure per chord. The slots come
  from `Time:` (eighths by default; the editor switches resolution). The
  chords stand above their measure in the editor for orientation; under a
  chord row they are left out of the text, because the row already holds
  them.
- **From the grips.** For each chord the grip the song uses (`resolve.ts`:
  section, song, the text's grip table, else the library's suggestion),
  written as one column where the chord starts, muted strings `x`. A grip for
  a different number of strings (a bass staff under guitar grips) is left
  out. This is a chord-shape staff, not the riff.
- **Pasted.** The box in the options line takes a staff copied from
  elsewhere; it is read as written (`readGrid`). Text without a staff is
  refused with "Hierin staat geen tab."
- **Bars in staves.** *Maatstrepen hier* on a staff that divides evenly
  writes the bars (A3). On one that does not, it says so and opens the tab
  editor on that staff, where the measures are set by hand.
- **The toolbar's *Tab* button** stays: a new empty staff at the caret, for
  someone typing. The tool is for a tapped spot.

**API** (`web/src/song/tabinsert.ts`, pure, shared with versieringen as short
tab fragments): `rowMeasures(line)` (the measures of a chord row),
`staffLines(spec)` / `staffGrid(spec)` (a fragment from string names, `Time:`,
measures and an optional `grip(chord)`), `readPasted(text)`, `tabPlace(src,
row)` (where a staff for a tapped row goes) and `insertFragment(src, after,
lines)` (any lines on their own rows after a row, with the editor's blank-line
rules). The app side is `editor.ts` `insertTabAt(after, fragment, {underChords,
where})`, which opens the tab editor and inserts on *Klaar*.

### 7.5 Hand-offs (P42, A11)

**Journey.** Bram (a lid, PERSONAS §2.2) has a song with chords but no words
(or the reverse). He used to reach the importer from *Liedacties → Tekst
importeren* or from Bronnen, preview the whole song and merge it. Now the
missing piece is filled where the sheet is edited, section by section, with
the same review as the rest of Aanvullen.

- ***Tekst importeren*** (Liedacties, Voorbereiden) opens *Bewerken* with the
  proposal, the *Tekst erbij* card first and open, the list filtered to
  *Tekst*. From the song page at 1440: *Liedacties* (1), *Tekst importeren*
  (2), *Zoeken* (3), *Gebruiken* (4), *Alles overnemen* (5). At 390 the same
  through *Meer*.
- **Bronnen → Koppelen → *Tekst of akkoorden zoeken…*** opens the same
  proposal with both cards (*Akkoorden erbij*, *Tekst erbij*).
- **Akkoorden uit de catalogus.** In Bronnen's chord preview, next to *In de
  tekst zetten* (unchanged, one tap), *Per sectie nakijken* opens the proposal
  with that chart as the chords' source, filtered to *Akkoorden*, with P29's
  check, *Vormen met Capo* and *Bron* per section.
- **A card brought here on purpose** shows also when nothing is missing, and
  says so: "Overal staat al tekst. Een bron vult alleen aan wat ontbreekt."
- **The whole importer** stays one tap away on the words' card: *Bestand,
  audio of hele tekst…* opens it (a file, audio → chords, reflowing the
  whole text). Its search view on an existing song is titled *Tekst of
  akkoorden zoeken*; the title *Liedje aanvullen* is gone. *Liedjes → Liedje
  zoeken* still starts a new song in the importer.
- ***Naar Bronnen* and back.** *Maatstrepen uit tellen → Uit de opname* on a
  song without a take says "Koppel eerst een opname" with *Naar Bronnen*. That
  leaves the proposal (nothing was saved), opens Bronnen at Luisteren, and a
  *‹ Aanvullen* button at the top of Bronnen opens the proposal again.
- Bronnen and *Bronnen aanvullen* (the slot suggestions) stay as they are.

Order: A1 → A3 → A2 → A4 (the common case with no audio) → A5 → A6 → A7 →
A8 → A9 → A10 → A11. A8 needs P29; A10 needs P31 and P32.

Acceptance for the common case (A4, A6): a synthetic take at 92 BPM in 4/4
with an instrumental pickup, one 2/4 bar before the chorus, a tempo change from
92 to 104 in the last chorus and a chord held for two bars gives bars on every
chord row, the odd bar as an unticked *Nakijken*, the held bar written `%`, no
bar mark on any sung line or the chord line above it, and identical text
outside a narrowed part.

## 8. Choices

### Decided (band leader, 18 December 2026)

- **Bar lines only on chord rows and typed tabs.** Sung lines never get bar
  lines, timed or not, and neither does the chord line above them.
- **Capo charts:** the sounding chords go in the sheet; the shapes with `Capo:`
  are one tap away.
- **A take on a phone:** show the size every time on mobile data; ask once per
  device on wifi.
- **The flow:** the whole song by default, reviewed like suggestions, with
  tools for one spot; picking a part first is a narrowing option.
- **Uncertain changes are not taken.** They stay in the proposal with a `?`
  and the person ticks them. *Alles overnemen* takes everything that was not
  left out and skips them.
- **A tool outside a proposal** saves at once, with undo. Inside an open
  proposal it joins the proposal.
- **Name and place.** Aanvullen is an editing tool: one icon button in the text
  editor's toolbar, with the palette in or next to that toolbar, a clear icon
  and a good tooltip. It is not on the song page header or in Voorbereiden.
  Bronnen (listen, link, recording tracks) and *Bronnen aanvullen* stay as they
  are.

### Recommended, to confirm

These follow the recommendation unless the band leader says otherwise; the
build can start on them.

1. **Een schema met maatstrepen krijgt tekst.** *"Als er tekst onder een
   akkoordschema met maatstrepen komt, verdwijnen de streepjes boven de zang.
   Akkoord laat dat als aparte groep zien, die je per sectie kunt weglaten."*
   Recommended: so. It follows from the decision that sung lines carry no bar
   lines.
2. **Een akkoord dat over de maat doorklinkt.** *"Op een akkoordregel schrijft
   Akkoord `| G | % |`."* Recommended: so; the usual repeat sign, and the chord
   is not counted twice.
3. **Analyse op de server.** *"De server haalt voorlopig geen akkoorden of
   tellen uit een take; dat gebeurt op je eigen apparaat."* Recommended: not
   now; a server job can follow later under the existing machine rule (audio
   out, numbers back).
4. **Eén wijziging in de geschiedenis.** *"Alles overnemen bewaart alles als
   één wijziging, met de secties in de naam."* Recommended: so; undo takes the
   whole step back, and Geschiedenis stays short.
