// Import placement accuracy on testdata/align (docs/ANCHORING.md §7). The
// floors are the measured numbers (Dec 2026) rounded down: a change that
// makes placement worse fails here. `node test/aligneval.ts -v` shows misses.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STYLES, importAs, score, slotOf, tabbed, proportional, compact, chartAndLrc, type Style } from './aligneval.ts';
import { respace, untab } from './respace.ts';
import { placeColumn, downbeat, barLength } from './place.ts';
import { stressed } from './stress.ts';
import { syllables, english } from './syllable.ts';
import { readImport, planImport } from './import.ts';
import { parseSong, arranged } from './parse.ts';

const dir = join(import.meta.dirname, '..', '..', '..', 'testdata', 'align');
const truths = readdirSync(dir).filter(f => f.endsWith('.txt')).map(f => readFileSync(join(dir, f), 'utf8'));

// Before this work: mono 100, inline 100, tabs4 95.9, tabs8 35.9, arial 32.4, times 30.0, compact 22.9, lrc 33.5, lrc-words 52.9.
// Before stresses and the bar grid (seven songs, pronouns as pickups): compact 51.8, lrc 51.3, lrc-words 68.0.
// Before the song-level spread (spread.ts; ten songs, three of them written before it as a held-out check): compact, lrc and plain 70.2, fill 38.6.
const FLOOR: Record<Style, number> = { mono: 100, inline: 100, tabs4: 100, tabs8: 100, arial: 99, times: 97, compact: 80, lrc: 80, 'lrc-words': 87, plain: 80, fill: 80 };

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

test('every style keeps every sung line, word for word', () => {
  const sung = (body: string) => arranged(parseSong(body)).flatMap(s => s.lines.flatMap(l => l.kind === 'pair' || l.kind === 'lyric' ? [l.lyric.trim().replace(/\s+/g, ' ')] : []));
  for (const t of truths) for (const s of STYLES) assert.deepEqual(sung(importAs(t, s)), sung(t), `${s}: ${t.split('\n')[0]}`);
});

test('stress: beats on content words, the stressed syllable after a prefix, the rhyme', () => {
  const beats = (text: string, en: boolean) => { const s = syllables(text, en); const st = stressed(text, s, en); return s.filter((_, i) => st[i]).map(x => text.slice(x.col, x.end).trim()) };
  assert.deepEqual(beats('and the river runs away', true), ['ri', 'runs', 'way']);
  assert.deepEqual(beats('Remember me to one who lives there', true), ['mem', 'one', 'lives', 'there']);
  assert.deepEqual(beats('Tegen de wind in, trappen maar door', false), ['Te', 'wind', 'trap', 'door']);
  assert.deepEqual(beats('elke kilometer een kilo meer', false), ['el', 'ki', 'me', 'ki', 'meer']);
  // Untimed: chords spread over the beats; the last of three on the last beat.
  assert.equal(placeColumn({ text: 'Tegen de wind in, trappen maar door' }, 0.5, 0, { en: false }), 18);
  assert.equal(placeColumn({ text: 'Remember me to one who lives there' }, 0, 0, { en: true }), 2);
  assert.equal(placeColumn({ text: 'elke kilometer een kilo meer' }, 2 / 3, 0, { en: false, last: true }), 24);
});

test('bar grid: one tempo from word times, robust to sloppy timing, absent without a fit', () => {
  let seed = 7;
  const jitter = (lrc: string, by: number) => lrc.replace(/<(\d\d):(\d\d\.\d\d)>/g, (_, m, s) => {
    seed = (seed * 16807) % 2147483647;
    const v = Math.max(0, +m * 60 + +s + (seed / 2147483647 * 2 - 1) * by);
    return `<${String(Math.floor(v / 60)).padStart(2, '0')}:${(v % 60).toFixed(2).padStart(5, '0')}>`;
  });
  // Other tempos, word times off by up to 60 ms: still well above the share of the line (about 69%).
  for (const bar of [1.0, 2.4]) for (const by of [0, 0.06]) {
    let right = 0, all = 0;
    for (const t of truths) {
      const { chart, lrc } = chartAndLrc(t, true, bar);
      const r = score(t, planImport(chart, readImport(jitter(lrc, by), 'x.lrc')).body);
      right += r.right; all += r.chords;
    }
    assert.ok(right / all >= 0.75, `bar ${bar} jitter ${by}: ${right}/${all}`);
  }
  const lines = (offsets: number[][]) => offsets.map(o => ({ c: { text: 'la la la la la la', words: o.map((offset, i) => ({ offset, col: 3 * i })) }, n: 2, span: 0 }));
  const even = [0, 0.4, 0.8, 1.2, 1.6, 2.0];
  assert.equal(barLength(lines([even])), null, 'one line is not enough evidence');
  const bar = barLength(lines([even, even, even, even]), true)!;
  assert.ok(bar > 0 && bar < 2.4, 'a steady line yields a bar length');
  assert.equal(barLength([], true), null);
});

test('a last chord after the words lands after them', () => {
  const t = truths.find(t => /Lantaarn/.test(t))!;
  const { chart, lrc } = chartAndLrc(t, true);
  const body = planImport(chart, readImport(lrc, 'x.lrc')).body;
  const i = body.split('\n').findIndex(l => l.startsWith('Kom maar naar huis, kom'));
  const chords = body.split('\n')[i - 1];
  assert.ok(chords.trimEnd().length > body.split('\n')[i].trimEnd().length, chords);
});
