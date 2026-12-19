# Song import checklist

A checked item has a passing test or a recorded manual check. The goal is a playable draft with a small amount of correction. The original source and previous revision must remain recoverable.

- [x] Search the bundled LMD index by artist and title, preview a timed or plain-text combination and keep an editable chord-only path.
- [x] Repeat separate verse and chorus progressions across a new vocal sheet.
- [x] Rank recording choices by title, artist, duration and timing quality. Check long lists on phone and desktop.
- [x] Read word timing from LRCLIB Lyricsfile and enhanced LRC. Keep line cues and fall back safely.
- [x] Respect stamped sections, different verse lengths, repetitions, pauses and bar counts.
- [x] Place chords on actual words, including short lines, crowded bars and repeat markers.
- [x] Rework a saved vocal arrangement explicitly. Preserve notes, tabs, order, other sections, grip choices and the previous revision.
- [x] Let the player change section boundaries, choose vocal parts, compare and correct a draft before saving.
- [x] Improve local chord estimation, suppress fleeting changes and estimate tempo, beats and key. Check both synthetic signals and a real recording.
- [x] Check a real import layout and the band's existing charts without storing band lyrics in the repo.
- [x] Run unit, browser, privacy and revision tests against the merged app. Verify release separately.
- [x] Restore line timestamps from a matching recording without reflowing a chart. Verify manual alignment and section stamps are untouched.
- [x] Keep alternate, unplayed sections during import. Recognise custom vocal parts when splitting, joining and reopening.
- [x] Check half-tempo errors, swing subdivisions, a tempo change and sustained tones with synthesized audio.
- [x] Persist word timing through import, audio alignment, timing-only transfer and local reflow. Check that public scat is identical with the timing fields present or absent.
- [x] Infer separate beat grids for sustained tempo changes. Retain the single-tempo fallback for steady tracks.
- [x] Flag misplaced and estimated chord positions with jump-to-edit controls.
- [x] Identify repeated progressions, offer playback at each occurrence and preserve all changes in audio-only drafts.

File import, paste and local audio analysis work without an external service. Signed-in members can explicitly request [recording discovery](CATALOGUE.md). LRCLIB search uses the browser. The optional server catalogue remains reachable only while connected to Akkoord. No audio goes to an external provider.

## Where the suggestions come from

| Entry point | Source | Draft |
| --- | --- | --- |
| Liedje zoeken → Opnames zoeken | Recording metadata, local chord index and explicit LRCLIB search | An editable draft with matching chords and lyrics, with the original text still selectable |
| Alleen lokaal | Server indexes and bundled charts | A recording, chord chart or separately credited untimed progression |
| Aanvullen (on a song) | Missing recording links, timing and chart suggestions | Preview a new revision or start a separate song. Tick the links to include. [AANVULLEN.md](AANVULLEN.md) (P30, designed) turns this into one proposal for the whole song, reviewed change by change or per group, with tools for one spot. |
| Zelf een akkoordschema herhalen | One progression and an optional chorus | One, two or four changes per lyric line |
| Zelf een schema maken | Typed title and optional artist, no request | An editable instrumental sheet |
| Audio → akkoorden or a recording attached in the preview | Local audio analysis in the browser | Chord changes, repeated patterns, tempo and key estimates |
| Tekst | Local file or pasted text | Akkoord, ChordPro, LRC, LRCLIB JSON or plain text |
| Meespelen | Local audio or a link to YouTube or Spotify | Local playback follows the file. External playback uses the embedded player when available, with a manual clock as fallback. |

An instrumental search hit opens a draft using the metadata already returned. No lyric request is made. Select a local recording to make a separate chord proposal. Without vocals, the audio duration takes precedence over catalog timing. For a matching existing chart without duration, the user can apply only the duration as a revision. The audio proposal always starts a new sheet.

## Artist and title to sheet

The optional [catalog build](../internal/catalog/data/README.md) runs separately before building the binary. The pinned release yields 31,017 usable MIDI-derived charts. Its data and adaptations are CC BY-SA 4.0, separate from the application code. The catalog contains no lyrics. Its compressed file is ignored by Git and shared across local rebuilds. **On a fresh build machine, run the converter first to include this feature.** A binary built without the catalog still imports lyrics, audio and manual progressions.

Signed-in searches call `POST /api/chord-search`. Only artist and title go to this same-origin endpoint. The picker separates matching artists from other artists with the same title. A match still needs a version check. Opening another artist's chart shows a warning, the source, duration and destination on the editable preview. Back returns to the choices. A missing catalog, a title miss and a failed request have distinct guidance. Manual entry remains available. The selected lyric result determines which artist to match. For new songs, prefer a same-artist draft close in duration to the chosen lyrics. A difference greater than 10 seconds and 8% requires manual selection. An existing sheet keeps its merge and timing options. Catalog and manual proposals are new songs, never automatic revisions.

The estimates come from MIDI arrangements and can differ in harmony, key, intro, repeats or form. Short changes below 480 ms are filtered by default. Timed text uses a duration-scaled timeline with an adjustable global offset, then the same word placement as audio analysis. Plain text receives an approximate distribution by line position with no invented player times. The user can restore the original text, undo a recalculation or edit individual changes before saving.

## Verification and limits

- The golden case in testdata/import preserves a 4/2/4/2 lyric distribution. Synthetic tests cover repeated choruses, user-defined parts, word offsets, inherited and explicit voicings, chord nudging, splits, joins, pulse and chord colours. The public scat test checks both private metadata fields.
- A live 16-result search was inspected at desktop and 375 px phone width. The picker ranks exact title and artist, timing type and known duration. It folds duplicate-looking choices and shows up to three suggestions. All versions remain selectable.
- A read-only rehearsal chart check retained 54 lines, 91 chord symbols in sequence, notes, tabs and play order. A long stretch between refrains needs a musical decision about where vocals continue. The preview suggests checking the adjacent part.
- A local 237 s recording yielded 40 chord changes versus 58 before smoothing, one sub-second interval versus ten, and an estimate of G at 92 BPM. These are diagnostics, not a measured transcription accuracy.

## Release check, 2026-12-15

The merged app passed 186 TypeScript tests, Go tests, vet and browser scenarios. The release build used the schema 13 baseline `d101d99` with chord anchoring and the importer. It passed 162 TypeScript tests, Go tests, vet, browser scenarios and a save/reopen check with a custom vocal section. No rehearsal chart was automatically rewritten.

Schema 16 followed in a separate release. The schema 13 builds above are historical.

### Timing follow-up

The same-schema follow-up passed 167 TypeScript tests, Go tests, vet and the importer browser scenarios. That script digest starts with `a038d0f16811`. A 375 px phone test using 54 original lines, repeated refrains and a custom Break restored the line starts, preserved the rest of the source exactly and reopened with all six vocal parts. A separate sweep of 300 generated charts preserved lyric order, chord sequences, grips and unplayed sections through timing transfer and reflow. A subset of 27 cases runs in the unit suite.

Only offer *Alleen regeltijden overnemen* when each line matches in play order after case, punctuation and whitespace normalisation, the times are complete, and known durations are compatible. Use a matching LRC file or explicitly select a timed version. The timing transfer updates private line and word timing fields. Existing section times are independent. If the older import got those wrong, uncheck *Bestaande starttijden volgen* during reflow. Section times alone cannot reconstruct individual line starts.

A synthetic sweep checked every integer BPM from 60 through 190 on 30-second click tracks with and without a weaker swung subdivision. All 262 estimates matched. A 90 to 120 BPM change yielded no single grid. The follow-up below detects both passages. The local recording still yielded 92 BPM in G. These checks cover known inputs. Half-time ambiguity and musical tempo changes remain possible.

### Word timing, local tempo and progressions

The schema 16 release passed 197 TypeScript tests, Go tests, vet and importer browser checks. The public editor matched `9de19e26dc90`. The app and database passed health and integrity checks after the release. Seven synthetic tempo transitions produced the expected BPM on each side. The two fastest transitions were located one second late.

- A `Word times` group belongs to one sung line in play order. A dash means no word marks. Other groups store a checksum, line duration in milliseconds (zero if unknown) and position@offset pairs separated by colons. Positions count UTF-16 units excluding spaces and punctuation. Offsets are milliseconds relative to the line start. An altered line ignores invalid marks, and mismatched line counts disable the timing set. No provider payload or audio is stored.
- Variable tempo uses eight-second windows every two seconds, with at least three consistent estimates per run. A 30-second test moving from 90 to 120 BPM halfway through yielded two grids meeting at 15 seconds. The `Tempo map` field records the estimated starts and BPM. Local snapping uses each passage's phase and ignores unsupported gaps. The map does not automate the stage metronome.
- Progressions use 3–8 chord changes with at least three distinct symbols, similar relative spacing and non-overlapping occurrences. Audio-only imports name matches *Schema A*, *Schema A 2* and so on. The audio preview also links repetitions when timed lyrics provide the structure. A local recording retained the estimate of 92 BPM in G and yielded four matches of the complete G–B–C–Cm progression.
- Review items explain a concrete spacing issue or missing word timing. The list picks one chord per affected row and updates after corrections. These checks do not certify musical accuracy.

## Still open

- [ ] Validate section counts, actual chord positions and short intentional changes against musician-corrected charts. The choice of recording and unusual form still need review.
- [ ] Evaluate tempo changes, swing and more complex harmony on a broader corpus. Short changes, gradual drift and half-time switches may still be missed. Inversions and extensions are best-effort.
- [ ] Evaluate additional Lyricsfile YAML variants if encountered. The supported block sequence enriches matching lines only. Alternate encodings keep plain or LRC timing. Persisted word timing only covers matched cues.

External OCR, paid transcription, external tab APIs and extra metadata providers are deferred. They would need separate review of rights, data handling and the runtime network rule.
