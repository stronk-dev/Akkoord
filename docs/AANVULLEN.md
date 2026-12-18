# Aanvullen: complete part of a sheet from a source or tool

P30 · designed 18 December 2026 · design only, nothing here is built yet.

A band rarely starts from nothing and rarely has everything. Usually it has
words and chords but no bar lines. Sometimes it has only the words, or only a
chord chart. Sometimes one section is wrong, or the chart was written for a
capo. **Aanvullen** is one action for all of these. The person picks the part of
the sheet to work on, what it lacks, and where that should come from. A preview
shows what changes and how sure Akkoord is. The person keeps it or drops it per
section.

Read with [DESIGN §4](DESIGN.md#4-song-source-format) (the format, bar marks,
tab staves, `Tempo:`, `Time:`, `Line times`, `Word times`, `Tempo map`),
[IMPORT.md](IMPORT.md), [ANCHORING.md](ANCHORING.md), [ALIGNMENT.md](ALIGNMENT.md),
[PERFORMANCE.md](PERFORMANCE.md), [CATALOGUE.md](CATALOGUE.md),
[STEMS.md](STEMS.md), [PRACTICE.md §9](PRACTICE.md) and [UX.md](UX.md) (§4ad, §4ae and
*Bekijken, Proberen and band changes*).

## 1. Words

| Word (UI) | Meaning |
|---|---|
| *Aanvullen* | The action and its panel. It works on the band's text, never on a personal view. |
| *Welk deel?* | The scope: *Hele liedje*, a section (*Couplet 1*), *Geselecteerde regels* or *Deze maat*. |
| *Wat ontbreekt?* | What to fill: *Tekst*, *Akkoorden*, *Maatstrepen*, *Timing*, *Tab*. Key, capo and tempo are part of *Akkoorden* and *Maatstrepen*, not separate choices. |
| *Waarvandaan?* | A source (something that has the answer: LRCLIB, the chord catalogue, the band's take, a pasted text) or a tool (something that works it out: analysis, *Meetikken*, *Zelf invullen*). |
| *Voorstel* | The preview: the sheet with the changes marked, per section *Overnemen* or *Overslaan*. |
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
| Paste | As typed. A grid line `\| Am7 \| Dmaj7 \|` carries its bars onto the words when reflowed (`alignment.ts` `paired`). | Nothing. | As typed. |
| Chord catalogue | none. No catalogue source has bars; LMD has times but no downbeats in the chart. | Bars from the chart's change times (§4). | Would be low to medium. |
| Analysis | none. `PulseDetector` gives tempo and beat phase per passage (`Tempo map`), not the bar's first beat or the meter. | Downbeat and meter (§4). | n/a today. |
| Line and word times | none. `barLength` estimates a bar length for chord placement but writes no bar marks. | Bar marks from it (§4). | n/a today. |
| Typing | One at a time: *Maatstreep hier invoegen*, *Maatstreep ervoor invoegen*, drag and nudge (`bars.ts`). | A whole section at once. | As placed. |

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

Each journey starts on the song page, signed in as a lid of the band, with the
song in edit rights. Tap counts follow UX §4ae: from `/`, a typed field is one
tap, the final *Overnemen* counts. Aanvullen is a **monthly** job: its entry
must be at most 4 taps from `/`, and one level down is fine. Inside the panel
the default path must be at most 3 taps to a saved change.

**Reach.** `/` → *Liedjes* → the song (2). At 1440 *Aanvullen* sits in the
Voorbereiden group of the song bar (3). At 390 it sits under *Meer* in the
same group (4). In the editor it sits in the toolbar next to *Uitlijnen*, and
the editor's selection becomes the scope. On the sheet, the section header
menu and the bar and chord menus have *Aanvullen in ‹Couplet 1›…* and
*Aanvullen in deze maat…*.

**Inside the panel.** Each step is pre-filled from the sheet, so the default
path is: *Voorstel bekijken* (1), *Overnemen* (2). Changing the scope, the
piece or the source costs one tap each.

**The plan line.** Above the button a line says what the source will use and
what it lacks, in plain words: "Gebruikt: take van 12 mei · regeltijden ·
tempo 92. Maatsoort geschat: 4/4." When something is missing it says how to
get it, with a button: "Nog geen regeltijden. *Eerst timing zetten*".

### J1 · Tekst alleen → akkoorden

*Starting state.* A sheet with words in `[Couplet 1]`, `[Refrein]`,
`[Couplet 2]`, imported from LRCLIB with line times. No chords.

1. *Aanvullen* (the panel shows *Akkoorden: ontbreekt* ticked, scope *Hele
   liedje*).
2. *Waarvandaan?* lists, best first:
   - *Akkoordencatalogus* · "op deze server, geen externe vraag" · with the P29
     verdict per chart once searched ("past", "getransponeerd −2").
   - *Uit de take van 12 mei* (only when the band has a take linked to the
     song) · "op dit apparaat geanalyseerd · 4,1 MB laden".
   - *Uit een audiobestand* · "blijft op dit apparaat".
   - *Zelf een schema* · a collectie or typed chords, repeated per section.
3. The person picks the catalogue. The chart list is the existing chord
   search, filtered to the song. *Voorstel bekijken*.
4. The preview puts the chords on the words: positions from line times and,
   after §4, from beats. Estimated positions are striped, as in the import
   preview. Each section row: *Couplet 1 · 8 akkoorden · 6 zeker · 2
   nakijken* with *Overnemen* ticked.
5. *Overnemen*: one revision *Aangevuld: akkoorden · Couplet 1, Refrein,
   Couplet 2 · uit Chordonomicon*. The undo toast stays 8 s.

Taps: song page → saved in 4 (Aanvullen, catalogue, a chart, Overnemen); from
`/` 6 at 1440, 7 at 390. Reaching the panel stays within the monthly budget.

### J2 · Akkoorden alleen → tekst

*Starting state.* A chord-only chart with sections (`[Couplet]`, `[Refrein]`)
and chord lines without words.

1. *Aanvullen* (*Tekst: ontbreekt* ticked).
2. *Waarvandaan?*: *Zoeken bij LRCLIB* ("stuurt alleen artiest en titel"),
   *Plakken of bestand*, *Zelf typen* (opens the editor at the first section).
3. LRCLIB: the artist and title fields come from the song; the result list is
   the existing one. The pick fetches the record by id.
4. The preview is the existing merge (`planImport`): words under the chords,
   each chord on a syllable, the chart's bar grid kept when it has one.
   Sections that the record has but the chart lacks are listed as *Nieuw*,
   unticked.
5. *Overnemen* per section.

Taps from the song page: 4 (Aanvullen, Zoeken, a result, Overnemen).

### J3 · Tekst en akkoorden, geen maatstrepen (the common case)

*Starting state.*

```
Tempo: 92

[Couplet 1]
Am7               Dmaj7
De stoep is warm, de lucht is grijs
   Am7             E7sus4
ik tel de druppels op de ruit
```

1. *Aanvullen*. The panel has *Maatstrepen: ontbreekt* ticked, scope *Hele
   liedje*.
2. *Waarvandaan?* picks the best available source by itself:
   1. *Uit de referentie-opname* (or the newest take linked to the song) when
      there is one: beats, tempo map and chord changes from analysis, section
      and line times from the take's saved Timing or its proposal.
   2. *Uit de regel- en woordtijden* when the text has them, with `Tempo:`.
   3. *Meetikken*: play the reference, a take, or the YouTube or Spotify link,
      and tap each first beat.
   4. *Uit Tempo en Maat* (one chord per bar where nothing better exists).
   The plan line says "Gebruikt: referentie-opname · regeltijden. Maatsoort
   geschat: 4/4 (zeker)."
3. *Voorstel bekijken*. The preview:

```
[Couplet 1]
| Am7              | Dmaj7
  De stoep is warm,  de lucht is grijs
  | Am7            | E7sus4
ik  tel de druppels  op de ruit
```

   The pickup *ik* stays left of the first bar. The words widen at a word gap
   where a bar needs room, so no chord leaves its syllable. New bars are
   drawn in the accent colour. A bar Akkoord is unsure about is drawn as a
   dashed `?` and is not part of the text unless tapped.
4. *Overnemen*.

Taps from the song page: 3 (Aanvullen, Voorstel bekijken, Overnemen); from
`/` 5 at 1440, 6 at 390.

### J4 · Akkoorden en maatstrepen, geen tekst

*Starting state.* A chart of grid lines, `| Am7 | Dmaj7 | Am7 | E7sus4 |`,
per section.

1. *Aanvullen* → *Tekst* is ticked.
2. LRCLIB or paste, as in J2.
3. The preview keeps every bar of the grid and puts words under them
   (`align`, `paired`). A line that starts before the first bar's downbeat
   gets its pickup words left of the first bar, as *ik* in J3. With word times the bars go before the stressed syllable at the
   downbeat; without them, before the word nearest the bar's share of the line,
   marked *Nakijken*.
4. *Overnemen* per section.

### J5 · Eén sectie klopt niet

*Starting state.* A complete sheet, but the band hears that the chords of
`[Brug]` are wrong.

1. On the sheet, the section header menu → *Aanvullen in Brug…*. Scope is
   *Brug*, nothing is ticked yet because nothing is missing.
2. The person ticks *Akkoorden*. The panel says "Brug heeft al akkoorden. Het
   voorstel laat zien wat anders is."
3. *Uit de referentie-opname* or the catalogue, for that section only. For a
   catalogue chart the section is matched by part tag; without a tag the
   person picks which chart part (*Deel 3 van 6*) with a play button when
   there is a take.
4. The preview compares the old and new chords of `[Brug]` only (word diff as
   in Geschiedenis, chord lines bold). Everything outside Brug is locked and
   byte-identical.
5. *Overnemen* or *Overslaan*.

Taps from the song page: 5 (header menu, Aanvullen in Brug, Akkoorden, a
source, Overnemen).

### J6 · Getransponeerde of capo-akkoorden

*Starting state.* A pasted chart in G shapes, while the record sounds in A
(capo 2), or a catalogue chart in D-standaard shapes.

1. *Aanvullen* → *Akkoorden* (ticked when the plan line finds a mismatch:
   "De akkoorden lijken twee halve tonen lager dan de take").
2. The source shows the P29 verdict: *getransponeerd +2 · waarschijnlijk capo 2*.
3. The preview offers two ways to write it, with the first chosen:
   - *Klinkend, in A* (the chords as they sound; the band reads one key).
   - *Vormen in G met Capo: 2* (keeps the shapes, writes `Capo: 2`).
4. *Overnemen* saves the text and the grips in one revision, as transpose does
   today (Proberen, `Getransponeerd`).

When the band's own sheet is the one that is off (the take sounds a whole tone
lower than `Key:`), Aanvullen does not change the chords on its own. It offers
*Transponeren naar G…*, which opens the existing Proberen bar.

### J7 · Een tab ontbreekt voor een riff

*Starting state.* `[Intro]` with `| E5 | G5 A5 | E5 | D5 C5 |` and no staff.

1. On the intro's chord line, the menu → *Aanvullen in Intro…* → tick *Tab*.
2. *Waarvandaan?*:
   - *Lege notenbalk met maatstrepen*: six strings from `Tuning:` (or the
     instrument's), one cell per bar, eight dashes per beat cell.
   - *Uit de grepen*: the band's grips of these chords as columns on the staff.
   - *Plakken*: a tab block, kept verbatim.
3. The preview inserts the staff under the chord line. A loop button plays the
   bar or section from the reference while the person types frets in the
   editor, which opens at the staff.
4. *Overnemen*.

Akkoord does not transcribe notes. The panel says so: "Akkoord schrijft geen
noten uit een opname. Met de lus kun je meespelen terwijl je typt."

### J8 · Eén maat

*Starting state.* A bar that holds two chords, or a missing bar in a line.

1. Long press or right click on a chord or bar → *Aanvullen in deze maat…*.
2. The panel opens with scope *Deze maat* and shows the bar's beats (four
   cells in 4/4) with its chords in them. The person drags a chord to beat 3,
   or taps *Maatstreep hier*. *Meetikken* is offered for one bar with a loop.
3. The preview shows the line. *Overnemen*.

Taps from the sheet: 3 to 4.

### Summary

| Journey | Scope | Fills | Default source | Taps from the song page |
|---|---|---|---|---|
| J1 Tekst alleen | Hele liedje | Akkoorden | Catalogue, else take analysis | 4 |
| J2 Akkoorden alleen | Hele liedje | Tekst | LRCLIB | 4 |
| J3 Geen maatstrepen | Hele liedje | Maatstrepen | Reference take, else times | 3 |
| J4 Geen tekst | Hele liedje | Tekst | LRCLIB | 4 |
| J5 Eén sectie fout | Sectie | Akkoorden | Reference take | 5 |
| J6 Capo-akkoorden | Hele liedje | Akkoorden (key) | P29 shift | 4 |
| J7 Riff zonder tab | Sectie | Tab | Empty staff | 4 plus typing |
| J8 Eén maat | Maat | Maatstrepen, akkoorden | Zelf, Meetikken | 3 to 4 |

## 4. Bar lines from timing

Pure TypeScript in two new modules: `web/src/music/downbeat.ts` (beats, meter
and phase from times, no text) and `web/src/song/barlines.ts` (write bars into
the text for a scope). Both are framework-free, with unit tests and golden
files under `testdata/bars/` built from synthetic click and chord tracks and the
fictional songs in `testdata/songs`.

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

All times are playable seconds of one clock (ALIGNMENT.md *Which clock?*).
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
gets the chord changes inside it, the syllables that start inside it, and its
beat count.

- **Pickup (anacrusis).** A sung line whose first syllables start before the
  first bar start of its line, by less than one bar, and whose first stressed
  syllable falls on that bar start, has a pickup. The bar line goes before the
  stressed syllable; the pickup words stay to its left. A section that starts
  with a pickup keeps its header above the line; its first bar line is the one
  after the pickup. The same rule applies to an instrumental pickup in a
  chord-only line: the chords before the first beat stay before the first `|`.
- **Tempo changes.** Each `TempoSpan` has its own grid. At a span boundary the
  phase is searched again. When the boundary falls within half a bar of a
  section start, the new grid starts at the section start; otherwise the bar
  that crosses the boundary is *Nakijken*. A gradual slowing at the end (beats
  stretching more than 8% over the last bars) lowers those bars to
  *Waarschijnlijk*.
- **Held chords.** A chord that lasts several bars keeps one symbol. Over a
  lyric only the bar lines are added. On a chord-only line the held bars are
  written as `%` (the format's repeat-bar mark), see choice 3.
- **Two chords in one bar.** On a chord-only line they share the bar:
  `| Am F |` for an even split. For an uneven split the beats are written with
  dots, one token per beat: `| Am . . F |` (4/4, change on beat 4). Over a lyric
  the chords stay on their syllables and only the bar lines are added.
- **Repeats.** A section played twice uses one text. Bars come from the first
  play; the second play is a check: when its bar starts agree within ¼ beat,
  the bars of that section rise one step in confidence, when they disagree they
  fall one step.

### 4.5 Writing the bars into the text

The text stays the source of truth (rule 3). Nothing about confidence goes
into it; the preview holds that.

- **Chord-only lines** are rewritten as a grid: `| Am7 | Dmaj7 | Am7 | E7sus4 |`.
  The chord order and the chord symbols are never changed. Existing bar marks,
  repeats (`x2`, `|:`, `:|`) and remarks are kept; when they disagree with the
  grid the line is left alone and marked *Nakijken*.
- **Chord lines over a lyric.** For each bar start d inside the line's window,
  find the syllable sung at d (word marks, else syllables spread over the line
  window, `place.ts`). Insert `|` at `bars.ts` `snapBar(lyric, col)`, using
  `insertBarBefore` when a chord sits on that syllable and `insertBarAt`
  otherwise. `layoutPair` widens the lyric at a word gap when needed, so no
  chord leaves its syllable.
- **Between lines.** A bar start that falls after the last syllable of a line
  and before the next line's first syllable becomes a closing `|` at the end of
  the earlier chord line when it falls within the first half of the gap, else a
  leading `|` on the next chord line (a leading bar takes its own columns, as in
  `alignment.ts` `paired`).
- **Melisma.** When no syllable starts within ¼ beat of d (a word held across
  the bar line), the bar goes before the nearest syllable and that bar is
  *Waarschijnlijk* at best.
- **Scope.** Only rows inside the scope change. A test checks that the text
  outside the scope is byte-identical.

The output is `{ text, bars: { row, col, at, conf, why }[] }`.

### 4.6 Fallbacks without audio

1. **Line and word times plus `Tempo:`.** The grid is `Tempo:` with an origin
   fitted by least squares to the stressed line starts and the chord change
   times derived from the sheet. Meter from `Time:` or §4.3.
2. **`Tempo:`, `Time:` and `Duration:` or section stamps only.** Bars are
   counted, not timed: one chord per bar unless a line's estimated length says
   two. Chord-only lines get a grid; over lyrics a bar goes before each chord.
   Every bar is *Nakijken*; the section row says "Zonder tijden geteld".
3. **Meetikken.** The person plays the reference, a take or the YouTube or
   Spotify link (whose time bar gives the clock; a blocked player uses the
   manual clock) and taps *1* on each first beat, by key (space) or a big
   button. It reuses the Timing editor's transport and tap handling
   (PERFORMANCE.md). Taps give the bars directly; the meter is asked once
   (*4/4*, *3/4*, *6/8*) unless `Time:` says it. Over a lyric it still needs line
   times; without them, *Meetikken* offers *regel* as a second button in the same
   pass, which records line starts as Timing does.

### 4.7 Confidence per bar

```
conf = grid · downbeat · place · agree
```

- `grid`: 1 for taps; for analysis the consistency of the span (share of
  windows that agree, from `PulseDetector`); ½ for a tempo from the field.
- `downbeat`: §4.3, per passage.
- `place`: 1 on a chord-only line; over a lyric 1 when a syllable starts within
  ⅛ beat of d with word marks, falling to ½ at ¼ beat and to ⅓ when syllable
  times were spread over the line.
- `agree`: 1.15 when a chord change falls on this bar start, 0.85 when a chord
  change falls within ¼ beat of the bar's middle but not on its start, else 1;
  plus the repeat check of §4.4. Capped at 1.

*Zeker* ≥ 0.8 · *Waarschijnlijk* ≥ 0.5 · *Nakijken* below. Each bar carries a
short reason for the preview ("akkoordwissel op tel 1", "tussen twee
lettergrepen", "tempo wisselt hier").

### 4.8 Modules reused

| Module | Used for |
|---|---|
| `music/beat.ts` | `parseMeter`, `clicks`, `barLen`, `position`, `tapTempo` |
| `music/pulse.ts` | `TempoSpan` beat grids; onset strength per beat (small export) |
| `music/estimate.ts` | `ChordEstimator` changes, key and tempo hints |
| `music/clickgrid.ts` | `pulseRange` across cuts; the same grid feeds the personal click afterwards |
| `song/place.ts` | `downbeat`, `syllableTimes`, `stressed`, `barLength` |
| `song/alignment.ts` | `grid`, `paired`, `wordColumn` |
| `song/bars.ts` | `snapBar`, `barCols`, `insertBarAt`, `insertBarBefore`, `freeCol` |
| `song/anchor.ts` | `layoutPair` |
| `song/timeline.ts`, `song/linetime.ts` | section and line windows from stamps, `Tempo:` and `Duration:` |
| `song/wordtimes.ts` | word marks of the text |
| `app/recdecode.ts` | decoding a band take in the browser, in pieces |
| Timing (`GET /api/songs/{id}/alignments`) | a take's saved or proposed section and line times |

## 5. The UI

### 5.1 One entry, one engine

- **Aanvullen** sits in the song bar's Voorbereiden group (between *Bewerken*
  and *Bronnen*), in the editor toolbar, and in the sheet menus for a section,
  a line, a chord and a bar. It opens one panel: the inspector at 1440, a full
  screen sheet at 390.
- **The existing importer feeds it.** Its search (LRCLIB, recordings, the chord
  catalogue), paste, file and audio views become the sources behind
  *Waarvandaan?*. Its merge, reflow and timing transfer (`planImport`,
  `timingDraft`, `placeProgression`, `placeLoop`) become the engines behind the
  preview for *Tekst* and *Akkoorden*. Nothing is built twice.
- **Liedjes → *Liedje zoeken*** keeps starting a new song with the importer as
  it is. On an existing song, *Tekst importeren* and Bronnen → Koppelen →
  *Tekst of akkoorden zoeken* and *Akkoorden uit catalogus* open Aanvullen with
  the piece ticked. The importer's title *Liedje aanvullen* goes away.
- **Bronnen** keeps linking and playing. When a source in Aanvullen needs a
  link that is missing, its row says "Koppel eerst een opname" with *Naar
  Bronnen*, which opens Koppelen and returns to Aanvullen afterwards.
- **Timing** stays the place for the clock of a take. Aanvullen → *Timing*
  offers two rows: *Regeltijden uit LRCLIB* (into the text, for the Origineel)
  and *Timing van een opname* (opens the Timing editor on that source).
- **Proberen.** The preview uses the Proberen bar (*Terug* left, *Overnemen*
  right) and the amber sheet edge, as transpose does.

### 5.2 What the person sees, step by step

1. **Welk deel?** Chips: *Hele liedje*, each section by name, *Selectie* (only
   with a selection), *Deze maat* (only from a bar). The chips show the section
   that was tapped or selected as chosen.
2. **Wat ontbreekt?** One row per piece with its state in the scope, computed
   from the text: *ontbreekt*, *deels* (e.g. "3 van 5 secties"), *aanwezig*.
   Missing pieces are ticked.
3. **Waarvandaan?** For the ticked pieces, the sources that can answer them,
   best first, each with what it uses, where it runs ("op dit apparaat", "op de
   server van de band", "vraagt LRCLIB: alleen artiest en titel") and an
   expected confidence. Sources that cannot work say why and how to fix it.
4. **Plan line** and *Voorstel bekijken*.
5. **Voorstel.** The sheet with the changes, the Proberen bar, and per section
   a row with counts per confidence, *Waarom?*, *Overnemen* ticked or not, and a
   play button from that section when there is audio. Bars that are *Nakijken*
   show as a dashed `?` on the sheet and are left out unless tapped.
6. **Overnemen.** One revision for all ticked sections, labelled with what,
   where and from which source. An undo toast. A stale base shows the conflict
   and keeps the proposal open.

### 5.3 Wireframe at 1440

```
┌ Liedjes ┬──────────────────────────────────────────────────────────────┬ Aanvullen ───────────────────── × ┐
│         │ Zomerregen · De Testband                                      │ Welk deel?                         │
│         │ [Podium] [Meespelen]  | [Bewerken] [Aanvullen] [−½ +½] [Bronnen] │ (Hele liedje) (Intro) (Couplet 1)  │
│         │                                                              │ (Refrein) (Couplet 2) (Outro)      │
│         │ [Couplet 1]                                                  │                                    │
│         │ Am7              Dmaj7                                       │ Wat ontbreekt?                     │
│         │ De stoep is warm, de lucht is grijs                          │ ☐ Tekst          aanwezig          │
│         │ Am7                E7sus4                                    │ ☐ Akkoorden      aanwezig          │
│         │ ik tel de druppels op de ruit                                │ ☑ Maatstrepen    ontbreekt         │
│         │                                                              │ ☐ Timing         regeltijden ✓     │
│         │ [Refrein]                                                    │ ☐ Tab            geen              │
│         │ C        G/B      Am7                                        │                                    │
│         │ Zomerregen, zomerregen                                       │ Waarvandaan?                       │
│         │                                                              │ ◉ Referentie-opname (12 mei)       │
│         │                                                              │   op dit apparaat · 4,1 MB         │
│         │                                                              │ ○ Regel- en woordtijden            │
│         │                                                              │ ○ Meetikken                        │
│         │                                                              │ ○ Uit Tempo en Maat (geteld)       │
│         │                                                              │                                    │
│         │                                                              │ Gebruikt: take 12 mei ·            │
│         │                                                              │ regeltijden · tempo 92             │
│         │                                                              │ Maatsoort geschat: 4/4 (zeker)     │
│         │                                                              │           [Voorstel bekijken]      │
└─────────┴──────────────────────────────────────────────────────────────┴────────────────────────────────────┘
```

The preview at 1440:

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ ‹ Terug        Voorstel: maatstrepen uit take 12 mei · niets bewaard tot Overnemen        [Overnemen] │
├────────────────────────────────────────────────────────────────┬─────────────────────────────────────────┤
│ ┃[Couplet 1]                                                    │ Per sectie                              │
│ ┃| Am7            | Dmaj7                                       │ ☑ Intro      4 maten · 4 zeker      ▶   │
│ ┃De stoep is warm, de lucht is grijs                            │ ☑ Couplet 1  8 maten · 7 zeker ·        │
│ ┃| Am7              | E7sus4         ?                          │              1 nakijken  Waarom?   ▶   │
│ ┃ik tel de druppels op de ruit                                  │ ☑ Refrein    8 maten · 8 zeker      ▶   │
│ ┃                                                               │ ☐ Couplet 2  8 maten · 3 nakijken  ▶   │
│ ┃ (amber edge; new bars in accent; ? = nakijken, tap to set)    │ ☑ Outro      3 maten · waarschijnlijk ▶ │
└────────────────────────────────────────────────────────────────┴─────────────────────────────────────────┘
```

### 5.4 Wireframe at 390

```
┌──────────────────────────────┐   ┌──────────────────────────────┐
│ ×  Aanvullen                 │   │ ‹ Terug          [Overnemen] │
│ Welk deel?                   │   │ Maatstrepen · take 12 mei    │
│ (Hele liedje) (Couplet 1)    │   ├──────────────────────────────┤
│ (Refrein) (Couplet 2) ›      │   │┃[Couplet 1]                  │
│                              │   │┃| Am7      | Dmaj7           │
│ Wat ontbreekt?               │   │┃De stoep is warm, de lucht   │
│ ☑ Maatstrepen   ontbreekt    │   │┃is grijs                     │
│ ☐ Akkoorden     aanwezig     │   │┃| Am7       | E7sus4  ?      │
│ ☐ Tekst         aanwezig     │   │┃ik tel de druppels op de ruit│
│ ☐ Timing        regeltijden ✓│   │                              │
│ ☐ Tab           geen         │   │ ─ Per sectie ───────────────  │
│                              │   │ ☑ Couplet 1 · 7 zeker ·      │
│ Waarvandaan?                 │   │   1 nakijken   Waarom?  ▶    │
│ ◉ Referentie-opname          │   │ ☑ Refrein · 8 zeker      ▶   │
│   op dit apparaat · 4,1 MB   │   │ ☐ Couplet 2 · 3 nakijken ▶   │
│ ○ Regel- en woordtijden      │   │                              │
│ ○ Meetikken                  │   │                              │
│                              │   │                              │
│ Maatsoort geschat: 4/4       │   │                              │
│ [ Voorstel bekijken ]        │   │                              │
└──────────────────────────────┘   └──────────────────────────────┘
```

The sheet in the preview uses the phone's normal fit (lines never wrap in the
real sheet; the wireframe wraps for width). The section list sits below the
sheet; the Proberen bar stays at the top. No sideways scroll.

## 6. Privacy and the rules

- **Lyrics stay with the band.** Words, chords and the proposal are worked out
  in the browser. The only server that receives song text is the band's own,
  when *Overnemen* saves a revision. Audio analysis of a take runs in the
  browser on audio fetched from the band's server; no audio or text goes to a
  provider or a machine for Aanvullen.
- **Providers get only artist and title or an id** (AGENTS rule 5): LRCLIB
  search sends the entered artist and title, the pick sends the record id; the
  catalogue search goes to the band's own server with artist, title or the
  song's Spotify id; nothing else is contacted. Every source row says where it
  runs before it runs.
- **Preview before saving.** Nothing is written until *Overnemen*. Closing the
  panel discards the proposal.
- **Every apply is a revision** (rule 4), on the base it was computed from,
  labelled with what changed, where and from which source. A stale base shows
  the conflict and keeps the proposal. Undo saves the earlier state as a new
  revision.
- **Text is the source of truth** (rule 3). Bars, chords, words, `Tempo:`,
  `Time:`, `Capo:` and staves are written into the plain text. Confidence and
  reasons live only in the preview.
- **Scat** (rules 1 and 2) is unaffected: the scat view already keeps bar marks
  on chord lines (`internal/scat`), and nothing here adds a field it could leak.
- **Works without external services.** Maatstrepen, Tab, Meetikken, analysis of
  a file or take, the catalogue on the band's server and paste all work
  offline from providers.

## 7. Build split

Each item is one PR with its own browser script, run remotely with `ONLY=`.

| # | Item | Contents | Browser script |
|---|---|---|---|
| A1 | Gaps and grid tokens | `sheetGaps(src, scope)` (what each piece has per section), `%` and beat dots read by `alignment.ts` `grid` and counted as bars by `timeline.ts` `sectionBars`, with the Go parser (`internal/scat`, the alignment line count) kept in step. Pure, unit tests. | none (unit only) |
| A2 | Panel and preview | The Aanvullen panel (scope, pieces, sources, plan line), the preview on the Proberen bar with per-section *Overnemen*, one labelled revision, undo, stale base. Wired first to *Zelf invullen*. Entry in the song bar, editor toolbar and sheet menus. | `aanvullen.mjs` (new), `reach.mjs` entry |
| A3 | Bars from timing (pure) | `music/downbeat.ts`, `song/barlines.ts`: grid, meter and phase, pickups, tempo changes, held chords, two chords per bar, confidence, writing into the text. Golden files in `testdata/bars/`. | none (unit and golden) |
| A4 | Maatstrepen from the text's times | Source *Regel- en woordtijden* and *Uit Tempo en Maat* in the panel, using A3. | `aanvullen.mjs` (bars, no audio) |
| A5 | Analysis of a take | Decode the reference or a chosen take in the browser, run `ChordEstimator` and `PulseDetector` on its span, read its Timing; feeds Maatstrepen, Akkoorden and the key check. Uses Partijen drums for the pulse and bass for roots when present. | `aanvullen-take.mjs` (new; synthetic take) |
| A6 | Meetikken | Tap first beats (and line starts) while the reference, a take or a link plays, with the Timing editor's transport. | `aanvullen-tap.mjs` (new) |
| A7 | Akkoorden into a scope | Catalogue charts (with P29), a take's analysis, a collectie or a schema into one section or the whole song of an existing sheet; capo or sounding choice. | `aanvullen.mjs`, `chords.mjs` |
| A8 | Tekst into a scope | LRCLIB, paste or file into one section or the whole song, through `planImport` reflow; *Regeltijden uit LRCLIB*. | `import.mjs`, `aanvullen.mjs` |
| A9 | Tab | Empty staff with bars, chord-shape staff from the grips, paste into a bar; loop while typing. | `aanvullen-tab.mjs` (new) |
| A10 | Hand-offs | *Tekst importeren*, Bronnen → *Tekst of akkoorden zoeken* and *Akkoorden uit catalogus* open Aanvullen; the importer's *Liedje aanvullen* title goes; *Naar Bronnen* and back. Docs and changelog. | `sources.mjs`, `import.mjs` |

Order: A1 → A3 → A2 → A4 (the common case end to end with no audio) → A5 → A6 →
A7 → A8 → A9 → A10. A3 depends on P29 only for A7.

Acceptance for the common case (A4, A5): a synthetic take at 92 BPM in 4/4 with
a pickup line, one 2/4 bar before the chorus, a tempo change from 92 to 104 in
the last chorus and a chord held for two bars gives bars in every line, the
odd bar marked *Nakijken*, the held bar written `%` on the intro's chord line,
and identical text outside the scope.

## 8. Open choices

Each has a recommendation; the band leader decides.

1. **De naam.** *"De knop heet Aanvullen. 'Bronnen aanvullen' (links zoeken
   voor veel liedjes tegelijk) heet dan 'Links zoeken'. Goed zo?"*
   Recommended: yes, so one word means one thing.
2. **Onzekere maatstrepen.** *"Zet Akkoord een maatstreep waar het twijfelt?
   (a) Nee, het laat een vraagteken zien en jij tikt hem aan. (b) Ja, en je
   ziet hem gemarkeerd tot je hem bekijkt."* Recommended: (a). The text cannot
   carry a mark, so a written bar looks as sure as any other.
3. **Een akkoord dat over de maat doorklinkt.** *"Op een regel met alleen
   akkoorden: (a) `| G | % |`, (b) `| G | G |`, (c) `| G |   |`?"* Recommended:
   (a), the usual repeat sign, and the akkoord is not counted twice.
4. **Maatstrepen boven de tekst.** *"Ook maatstrepen boven gezongen regels, of
   alleen op regels met akkoorden zonder tekst?"* Recommended: both, but above
   words only when there are regeltijden; without them only on akkoordregels.
5. **Een take analyseren op je telefoon.** *"Om akkoorden of maatstrepen uit een
   take te halen, laadt Akkoord de opname op dit apparaat (bijvoorbeeld 4 MB).
   Elke keer vragen, of één keer per apparaat?"* Recommended: show the size
   each time on mobile data, once per device on wifi.
6. **Analyse op de server.** *"Mag de server (of een rekenmachine van de band)
   akkoorden en tellen uit een take halen, zoals hij nu de timing voorstelt?"*
   Recommended: not now. Start in the browser; a server job can follow under
   the existing machine rule (audio out, numbers back).
7. **Capo-akkoorden.** *"Een schema in capo-vormen: (a) klinkend in de
   toonsoort van de band, (b) de vormen houden en Capo erbij zetten?"*
   Recommended: (a) by default, with (b) one tap away in the preview.
8. **Eén wijziging of per sectie.** *"Overnemen bewaart alle aangevinkte
   secties als één wijziging in de geschiedenis. Of liever één wijziging per
   sectie?"* Recommended: one change per Overnemen, with the sections in its
   label; undo then takes the whole step back.
