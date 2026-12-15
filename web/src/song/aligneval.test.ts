// Import placement accuracy on testdata/align (docs/ANCHORING.md §7). The
// floors are the measured numbers (Dec 2026) rounded down: a change that
// makes placement worse fails here. `node test/aligneval.ts -v` shows misses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STYLES, importAs, score, slotOf, tabbed, proportional, compact, chartAndLrc, type Style } from './aligneval.ts';
import { respace, untab } from './respace.ts';
import { placeColumn, downbeat } from './place.ts';
import { syllables } from './syllable.ts';
import { readImport } from './import.ts';

const dir = join(import.meta.dirname, '..', '..', '..', 'testdata', 'align');
const truths = readdirSync(dir).filter(f => f.endsWith('.txt')).map(f => readFileSync(join(dir, f), 'utf8'));

// Before this work: mono 100, inline 100, tabs4 95.9, tabs8 35.9, arial 32.4, times 30.0, compact 22.9, lrc 33.5, lrc-words 52.9.
const FLOOR: Record<Style, number> = { mono: 100, inline: 100, tabs4: 100, tabs8: 100, arial: 97, times: 94, compact: 50, lrc: 50, 'lrc-words': 67 };

test('evaluation set: original or public-domain songs, sound truth charts', () => {
  assert.ok(truths.length >= 6);
  for (const t of truths) {
    assert.match(t, /^Artist: .*(testset|Traditional)/m, 'each song says where it comes from');
    assert.equal(score(t, t).right, score(t, t).chords, 'the truth scores 100% against itself');
  }
});

test('import placement accuracy per input style stays at or above the floor', () => {
  for (const s of STYLES) {
    let right = 0, all = 0;
    for (const t of truths) { const r = score(t, importAs(t, s)); right += r.right; all += r.chords }
    const pct = 100 * right / all;
    assert.ok(pct >= FLOOR[s], `${s}: ${pct.toFixed(1)}% < ${FLOOR[s]}%`);
  }
});

test('slots: on a syllable, in a gap, before and after the words', () => {
  assert.deepEqual([0, 2, 5, 6, 20].map(c => slotOf('Onder de', c, false)), ['0', '1', 'g2', '2', 'T']);
  assert.equal(slotOf('  la', 0, false), 'L');
});

test('generators: tabs, proportional fonts, lists, chart plus LRC', () => {
  const t = '[A]\nG       C\nOnder de lantaarn';
  assert.equal(tabbed(t, 8).split('\n')[1], 'G\tC');
  assert.equal(untab('G\tC', 8), 'G       C');
  assert.ok(proportional(t).split('\n')[1].indexOf('C') > 9, 'a proportional font needs more spaces');
  assert.equal(compact(t).split('\n')[1], 'G C');
  const { chart, lrc } = chartAndLrc(t, true);
  assert.match(chart, /\[A\]\nG C/);
  assert.match(lrc, /^\[00:04\.00\]<00:04\.00>Onder <00:/);
});

test('respace: plain monospace charts are left exactly as they are', () => {
  for (const t of truths) assert.deepEqual(respace(t), { body: t, reading: 'mono', doubt: [] });
  const sloppy = 'Title: X\n\n[A]\nG                C\nla la la la\n';
  assert.equal(respace(sloppy).body, sloppy, 'one odd line is not a reason to reinterpret a song');
});

test('respace: tabs, proportional copy-paste and chord lists', () => {
  const t = truths.find(t => /Lantaarn/.test(t))!;
  assert.equal(respace(tabbed(t, 8)).reading, 'tabs8');
  assert.equal(respace(tabbed(t, 4)).reading, 'tabs4');
  const p = respace(proportional(t));
  assert.equal(p.reading, 'proportional');
  const l = respace(compact(t));
  assert.equal(l.reading, 'spread');
  assert.ok(l.doubt.length >= 8 && l.doubt.every(d => l.body.includes(d)), 'every guessed line is flagged for the preview');
  assert.equal(readImport(tabbed(t, 8)).body, t.trimEnd(), 'a tabbed chart imports as the original');
});

test('place: pickups, syllables, word times', () => {
  const s = syllables('and the river runs');
  assert.equal(downbeat('and the river runs', s), 2);
  assert.equal(downbeat('river runs', syllables('river runs')), 0);
  // Untimed: the first chord after the pickup, later ones by syllable.
  assert.equal(placeColumn({ text: 'and the river runs' }, 0, 0), 8);
  // Word times: a slow "Op" is not a pickup; the chord goes on the syllable being sung at its share of the line.
  assert.equal(placeColumn({ text: 'Op het plein', words: [{ offset: 0, col: 0 }, { offset: 2, col: 3 }, { offset: 2.5, col: 7 }] }, 0, 4), 0);
  assert.equal(placeColumn({ text: 'Op het plein', words: [{ offset: 0, col: 0 }, { offset: 2, col: 3 }, { offset: 2.5, col: 7 }] }, 0.5, 4), 3);
  // Quick pickup syllables before a slower line are skipped.
  assert.equal(placeColumn({ text: 'and the river runs away', words: [{ offset: 0, col: 0 }, { offset: 0.2, col: 4 }, { offset: 0.4, col: 8 }, { offset: 1.4, col: 14 }, { offset: 2.4, col: 19 }] }, 0, 4), 8);
});
