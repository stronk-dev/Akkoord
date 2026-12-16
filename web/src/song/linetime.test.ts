import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { lineTimeline, lineAt, lineProgress } from './linetime.ts';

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
