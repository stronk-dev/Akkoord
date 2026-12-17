import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { lineTimeline, lineAt, lineProgress, sungAt, takeTimeline } from './linetime.ts';
import { readImport, planImport, savedVocals, lineTimes } from './import.ts';

const near = (a: number, b: number) => Math.abs(a - b) < 1e-6;

test('line times: stamps anchor sections, lines inside share the span by bars', () => {
  const s = parseSong('Title: T\nDuration: 0:40\n\n[Couplet @0:10]\nC       G\neerste regel hier\nAm\ntweede regel\n\n[Refrein @0:20]\nF   G   C   Am\nla la la la\nnog een regel\n\n[Slot @0:40]\nC\n');
  const l = lineTimeline(s);
  assert.deepEqual(l.map(x => x.text), ['eerste regel hier', 'tweede regel', 'la la la la', 'nog een regel']);
  // Couplet 10..20: 2 bars + 1 bar → 10, 16.67
  assert.ok(near(l[0].start, 10) && l[0].timed);
  assert.ok(near(l[1].start, 10 + 10 * 2 / 3) && !l[1].timed);
  assert.ok(near(l[0].end, l[1].start));
  // Refrein 20..40 (the next stamp): 4 bars + 1 bar → 20, 36
  assert.ok(near(l[2].start, 20) && l[2].timed);
  assert.ok(near(l[3].start, 36));
  assert.ok(near(l[3].end, 40));
  assert.deepEqual(l.map(x => x.seq), [0, 0, 1, 1]);
});

test('line times: unstamped sections between stamps are interpolated', () => {
  const s = parseSong('[A @0:00]\nC\nla\n\n[B]\nC G\nlo lo\n\n[C @0:30]\nC\nli\n');
  const l = lineTimeline(s);
  // A (1 bar) and B (2 bars) share 0..30 → B starts at 10.
  assert.ok(near(l[1].start, 10), String(l[1].start));
  assert.equal(l[1].timed, false);
  assert.ok(near(l[2].start, 30));
});

test('line times: a chord-only line takes its bars but is not a sung line', () => {
  const s = parseSong('[Intro @0:00]\nC G Am F\n\n[Couplet @0:08]\nC\nhallo\nG\nwereld\n\n[Eind @0:16]\nC\n');
  const l = lineTimeline(s);
  assert.deepEqual(l.map(x => x.text), ['hallo', 'wereld']);
  assert.ok(near(l[0].start, 8) && near(l[1].start, 12));
});

test('line times: "Line times:" of a timed import wins for vocal lines', () => {
  const s = parseSong('Line times: 5 9.5 21\n\n[Zang 1 @0:05]\nC\neen\nG\ntwee\n\n[Zang 2 @0:20]\nAm\ndrie\n');
  const l = lineTimeline(s);
  assert.deepEqual(l.map(x => [x.text, x.start, x.timed]), [['een', 5, true], ['twee', 9.5, true], ['drie', 21, true]]);
  assert.ok(near(l[0].end, 9.5));
});

test('line times: repeats in Order: get a line per play, in time order', () => {
  const s = parseSong('Order: A, B, A\n\n[A @0:00 @0:20]\nC\nsame\n\n[B @0:10]\nG\nother\n');
  const l = lineTimeline(s);
  assert.deepEqual(l.map(x => [x.text, x.start, x.occ]), [['same', 0, 0], ['other', 10, 0], ['same', 20, 1]]);
});

test('lineAt and lineProgress', () => {
  const s = parseSong('[A @0:00]\nC\neen\nG\ntwee\n\n[B @0:10]\nC\ndrie\n');
  const l = lineTimeline(s);
  assert.equal(lineAt(l, -1), -1);
  assert.equal(lineAt(l, 0), 0);
  assert.equal(lineAt(l, 4.9), 0);
  assert.equal(lineAt(l, 5), 1);
  assert.equal(lineAt(l, 99), 2);
  assert.ok(near(lineProgress(l, 0, 2.5), 0.5));
  assert.equal(lineProgress(l, 0, 99), 1);
});

test('singing pauses in an intro, a solo and an outro, including after seeking back', () => {
  const l = lineTimeline(parseSong('[A @0:05]\nC\neen\n\n[Solo @0:08]\nG\n\n[B @0:20]\nC\ntwee\n\n[Slot @0:25]\nG'));
  assert.deepEqual(sungAt(l, 4), { active: -1, next: 0 });
  assert.deepEqual(sungAt(l, 5), { active: 0, next: 1 });
  assert.deepEqual(sungAt(l, 8), { active: -1, next: 1 });
  assert.deepEqual(sungAt(l, 20), { active: 1, next: 2 });
  assert.deepEqual(sungAt(l, 25), { active: -1, next: 2 });
  assert.deepEqual(sungAt(l, 14), { active: -1, next: 1 });
  const longer = takeTimeline(l, [{ line: 1, rest: 8, at: 35 }])!;
  assert.equal(longer[0].start, 5);
  assert.deepEqual(sungAt(longer, 21), { active: -1, next: 1 });
  assert.equal(longer[1].start, 35);
});

test('a late imported final line still gets a finite turn', () => {
  const l = lineTimeline(parseSong('Line times: 15 19\n\n[Zang 1]\nC\neen\nG\ntwee'));
  assert.equal(sungAt(l, 19.5).active, 1);
  assert.equal(sungAt(l, 30).active, -1);
});

test('take taps shift, interpolate and resume after an unplanned solo without changing the sheet', () => {
  const l = lineTimeline(parseSong('Order: A, B, A, B\n\n[A @0:02 @0:22]\nC\neen\n\n[B @0:12 @0:32]\nG\ntwee'));
  const first = { line: 0, at: 5 }, repeat = { line: 2, at: 29 };
  assert.deepEqual(takeTimeline(l, [first])!.map(x => x.start), [5, 15, 25, 35]);
  assert.deepEqual(takeTimeline(l, [repeat, first])!.map(x => x.start), [5, 17, 29, 39]);
  const adjusted = takeTimeline(l, [first, { ...repeat, rest: 23 }])!;
  assert.deepEqual(adjusted.map(x => x.start), [5, 14, 29, 39]);
  assert.deepEqual(sungAt(adjusted, 25), { active: -1, next: 2 });
  assert.equal(sungAt(adjusted, 29).active, 2);
  assert.equal(sungAt(adjusted, 15).active, 1);
  assert.equal(takeTimeline(l, [first, { line: 2, at: 4 }]), null);
  assert.equal(takeTimeline(l, [{ line: 3, at: 15, rest: 18 }]), null);
  assert.deepEqual(l.map(x => x.start), [2, 12, 22, 32]);
});

// LRCLIB timings (docs/DESIGN.md §4): the cues of syncedLyrics are kept as the
// derived "Line times:" field of the text, and Meezingen reads them back.
const LRCLIB = JSON.stringify({
  trackName: 'Wolkenlied', artistName: 'De Testband', duration: 30,
  syncedLyrics: '[00:03.50]wolken drijven over\n[00:07.25]het dak van ons huis\n[00:12.00]de regen komt later\n[00:16.75]wij blijven thuis',
});

test('LRCLIB cues: stored as Line times on a new song and read back (round trip)', () => {
  const data = readImport(LRCLIB);
  assert.deepEqual(data.cues.map(c => c.at), [3.5, 7.25, 12, 16.75]);
  assert.match(data.body, /^Line times: 3\.5 7\.25 12 16\.75$/m);
  const song = parseSong(data.body);
  assert.deepEqual(lineTimes(song, 4), [3.5, 7.25, 12, 16.75]);
  assert.deepEqual(savedVocals(data.body).cues.map(c => c.at), [3.5, 7.25, 12, 16.75]);
  // Meezingen: every line starts at its cue, all timed.
  const l = lineTimeline(song);
  assert.deepEqual(l.map(x => [x.start, x.timed]), [[3.5, true], [7.25, true], [12, true], [16.75, true]]);
  // A changed line count drops the cues instead of shifting them (rule 3: the text decides).
  assert.equal(lineTimes(parseSong(data.body + '\nnog een regel'), 5), undefined);
});

test('LRCLIB cues: merged into an existing sheet with chords, kept and used', () => {
  const sheet = 'Title: Wolkenlied\nTempo: 120\n\n[Couplet]\nC        G\nwolken drijven over\nAm       F\nhet dak van ons huis\n\n[Refrein]\nF        G\nde regen komt later\nC\nwij blijven thuis\n';
  const body = planImport(sheet, readImport(LRCLIB), { replace: true }).body;
  assert.match(body, /^Line times: 3\.5 7\.25 12 16\.75$/m);
  const l = lineTimeline(parseSong(body), { bpm: 120, beats: 4 });
  assert.deepEqual(l.map(x => x.start), [3.5, 7.25, 12, 16.75]);
});

test('line times: cues "fallback" (a backing track plays) yields to section stamps, "always" (the original) wins', () => {
  const stamped = 'Line times: 5 9.5 21\n\n[Zang 1 @0:04]\nC\neen\nG\ntwee\n\n[Zang 2 @0:20]\nAm\ndrie\n';
  const always = lineTimeline(parseSong(stamped), { cues: 'always' });
  assert.deepEqual(always.map(x => x.start), [5, 9.5, 21]);
  const fallback = lineTimeline(parseSong(stamped), { cues: 'fallback' });
  assert.deepEqual(fallback.map(x => x.start), [4, 12, 20]); // the stamps, interpolated by bars
  // Without stamps the cues are the only timing there is: used in either mode.
  const bare = 'Line times: 5 9.5 21\n\n[Zang 1]\nC\neen\nG\ntwee\n\n[Zang 2]\nAm\ndrie\n';
  assert.deepEqual(lineTimeline(parseSong(bare), { cues: 'fallback', bpm: 120 }).map(x => [x.start, x.timed]), [[5, true], [9.5, true], [21, true]]);
});
