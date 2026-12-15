import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transposeTab, transposeTabLines, stringPitches } from './tabs.ts';
import { transposeSource } from './edit.ts';
import { parseTuning } from '../music/tuning.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/tabs');

interface Case { name: string; semis: number[]; maxFret?: number; lines: string[] }
function cases(): Case[] {
  return readdirSync(dir).filter(f => f.endsWith('.txt') && !f.endsWith('.golden.txt')).map(f => {
    const raw = readFileSync(join(dir, f), 'utf8').replace(/\n$/, '').split('\n');
    const head = raw.filter(l => l.startsWith('#')).join('\n');
    const semis = (/semis:\s*(.*)/.exec(head)?.[1] ?? '').trim().split(/\s+/).map(Number);
    const mf = /maxFret:\s*(\d+)/.exec(head);
    return { name: f.replace(/\.txt$/, ''), semis, maxFret: mf ? +mf[1] : undefined, lines: raw.filter(l => !l.startsWith('#')) };
  });
}

/** Sounding pitches of a staff, sorted (a check independent of the layout code). */
function pitches(lines: string[]): number[] {
  const names = lines.map(l => /^\s*([a-gA-G][#b]?)\s*\|/.exec(l)![1]);
  const open = stringPitches(names);
  const out: number[] = [];
  lines.forEach((l, i) => {
    const body = l.slice(l.indexOf('|') + 1).replace(/\|\s*x\d+\s*$/, '|');
    for (const m of body.matchAll(/\d+/g)) out.push(open[i] + +m[0]);
  });
  return out.sort((a, b) => a - b);
}
const frets = (lines: string[]) => lines.flatMap(l => [...l.slice(l.indexOf('|') + 1).replace(/\|\s*x\d+\s*$/, '|').matchAll(/\d+/g)].map(m => +m[0]));
const bars = (l: string) => [...l].flatMap((c, i) => c === '|' ? [i] : []);

test('golden files', () => {
  for (const c of cases()) {
    let got = '';
    for (const n of c.semis) {
      const r = transposeTab(c.lines, n, { maxFret: c.maxFret });
      got += `== ${n > 0 ? '+' : ''}${n}\n${r.lines.join('\n')}\n${r.warnings.map(w => '! ' + w + '\n').join('')}`;
    }
    const gf = join(dir, c.name + '.golden.txt');
    if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, got);
    assert.equal(got, readFileSync(gf, 'utf8'), `${c.name} differs from golden (UPDATE=1 to accept)`);
  }
});

test('every case: pitches move by n (or n±12 with a warning), frets playable, columns aligned', () => {
  for (const c of cases()) for (const n of c.semis) {
    const r = transposeTab(c.lines, n, { maxFret: c.maxFret });
    const before = pitches(c.lines), after = pitches(r.lines);
    assert.equal(after.length, before.length, `${c.name} ${n}: note count`);
    if (!r.warnings.length) assert.deepEqual(after, before.map(p => p + n), `${c.name} ${n}: pitches`);
    else for (const p of after) assert.ok(before.some(q => [n, n - 12, n + 12, 0].includes(p - q)), `${c.name} ${n}: pitch ${p}`);
    for (const f of frets(r.lines)) assert.ok(f >= 0 && f <= (c.maxFret ?? 22), `${c.name} ${n}: fret ${f}`);
    // Bar lines stay in the same columns on every string.
    const b0 = bars(r.lines[0]);
    for (const l of r.lines) assert.deepEqual(bars(l).slice(0, b0.length), b0, `${c.name} ${n}: bars\n${r.lines.join('\n')}`);
  }
});

test('round trip: +n then -n restores the tab when nothing had to move', () => {
  const riff = ['e|-----5-7-8-|', 'B|---8-------|', 'G|-7---------|', 'D|-----------|', 'A|-----------|', 'E|-----------|'];
  for (let n = 1; n <= 12; n++) {
    const up = transposeTab(riff, n);
    if (up.warnings.length) continue;
    assert.deepEqual(transposeTab(up.lines, -n).lines, riff, `+${n}`);
  }
  const multi = readFileSync(join(dir, 'multidigit.txt'), 'utf8').split('\n').filter(l => l && !l.startsWith('#'));
  for (const n of [1, 2, 3, -1, -2]) assert.deepEqual(transposeTab(transposeTab(multi, n).lines, -n).lines, multi, `multidigit ${n}`);
});

test('two-digit frets re-pad every string by the same amount', () => {
  const r = transposeTab(['e|-9-0-|', 'B|-9---|', 'G|-----|', 'D|-----|', 'A|-----|', 'E|-----|'], 1);
  assert.deepEqual(r.lines, ['e|-10-1-|', 'B|-10---|', 'G|------|', 'D|------|', 'A|------|', 'E|------|']);
});

test('an open string below the nut moves to the next lower string', () => {
  const r = transposeTab(['e|-----|', 'B|-----|', 'G|-----|', 'D|-----|', 'A|-0-2-|', 'E|-----|'], -1);
  assert.deepEqual(r.lines, ['e|-----|', 'B|-----|', 'G|-----|', 'D|-----|', 'A|---1-|', 'E|-4---|']);
  assert.deepEqual(r.warnings, []);
});

test('an open chord that cannot keep its strings becomes a movable shape', () => {
  const r = transposeTab(['e|-0-|', 'B|-1-|', 'G|-0-|', 'D|-2-|', 'A|-3-|', 'E|---|'], -1);
  assert.deepEqual(r.warnings, []);
  const f = frets(r.lines);
  assert.ok(Math.max(...f) - Math.min(...f.filter(x => x > 0)) <= 4, r.lines.join('\n'));
});

test('below the lowest string: the bar goes up an octave, with a warning', () => {
  const r = transposeTab(['G|-----|---|', 'D|-----|---|', 'A|-----|---|', 'E|-0-3-|-5-|'], -2);
  assert.deepEqual(r.lines, ['G|-------|---|', 'D|-------|---|', 'A|-------|---|', 'E|-10-13-|-3-|']);
  assert.deepEqual(r.warnings, ['Tab buiten bereik: een octaaf verschoven in maat 1']);
});

test('max fret is configurable', () => {
  const hi = ['e|-20-22-|', 'B|-------|', 'G|-------|', 'D|-------|', 'A|-------|', 'E|-------|'];
  assert.equal(transposeTab(hi, 2).warnings.length, 1);
  assert.deepEqual(transposeTab(hi, 2, { maxFret: 24 }), { lines: ['e|-22-24-|', ...hi.slice(1)], warnings: [] });
});

test('string pitches from names, and from the song tuning', () => {
  assert.deepEqual(stringPitches(['e', 'B', 'G', 'D', 'A', 'E']), [64, 59, 55, 50, 45, 40]);
  assert.deepEqual(stringPitches(['e', 'B', 'G', 'D', 'A', 'D']), [64, 59, 55, 50, 45, 38]);
  assert.deepEqual(stringPitches(['G', 'D', 'A', 'E']), [43, 38, 33, 28]);
  assert.deepEqual(stringPitches(['G', 'D', 'A', 'E', 'B']), [43, 38, 33, 28, 23]);
  assert.deepEqual(stringPitches(['e', 'B', 'G', 'D', 'A', 'E', 'B']), [64, 59, 55, 50, 45, 40, 35]);
  assert.deepEqual(stringPitches(['A', 'E', 'C', 'G']), [69, 64, 60, 67]);
  // Standard names but Tuning: Drop D: the tuning wins.
  assert.deepEqual(stringPitches(['e', 'B', 'G', 'D', 'A', 'E'], parseTuning('Drop D')), [64, 59, 55, 50, 45, 38]);
  // Named strings that disagree with the tuning: the names win.
  assert.deepEqual(stringPitches(['d', 'A', 'G', 'D', 'A', 'D'], parseTuning('Drop D')), [62, 57, 55, 50, 45, 38]);
});

test('two staves without a blank line are two systems', () => {
  const sys = ['e|-3-|', 'B|---|', 'G|---|', 'D|---|', 'A|---|', 'E|---|'];
  assert.deepEqual(transposeTab([...sys, ...sys], 1).lines, [...sys, ...sys].map(l => l.replace('3', '4')));
});

test('transposeTabLines leaves other lines alone', () => {
  const r = transposeTabLines(['Riff:', 'e|-3-|', 'B|---|', '', 'la la 3'], 2);
  assert.deepEqual(r.lines, ['Riff:', 'e|-5-|', 'B|---|', '', 'la la 3']);
});

test('transposeSource moves chords and tabs together, using the Tuning: line', () => {
  const src = 'Title: T\nKey: D\nTuning: Drop D\n\n[Riff]\nD5\ne|---------|\nB|---------|\nG|---------|\nD|-0-------|\nA|-0-------|\nE|-0-0-3-5-|\n';
  const warn: string[] = [];
  const out = transposeSource(src, 2, warn);
  assert.equal(out, 'Title: T\nKey: E\nTuning: Drop D\n\n[Riff]\nE5\ne|---------|\nB|---------|\nG|---------|\nD|-2-------|\nA|-2-------|\nE|-2-2-5-7-|\n');
  assert.deepEqual(warn, []);
  // Drop D's low string is D: down two is below the nut, so that bar goes up an octave.
  transposeSource(src, -2, warn);
  assert.deepEqual(warn, ['Tab buiten bereik: een octaaf verschoven in maat 1']);
});
