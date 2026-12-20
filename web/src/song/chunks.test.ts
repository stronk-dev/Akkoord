import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, arranged } from './parse.ts';
import { headRows } from './layout.ts';
import { units, cut, chordsIn, breaks, columns, fitScreen, head, screenCount, screenOf, screenRange, encode, decode, screenOfSize, type Env, type Screen } from './chunks.ts';
import { planHead } from './strip.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/chunks');
const S: Record<string, Screen> = {
  klein: screenOfSize(360, 640),
  tel: screenOfSize(390, 707),
  tab: screenOfSize(1180, 720),
  lap: screenOfSize(1440, 734),
};
const SETS: Record<string, string[]> = { jam: ['tel', 'tab', 'lap'], klein: ['klein', 'tel', 'tab', 'lap'], groot: ['tab', 'lap'], telefoon: ['tel'] };

function env(file: string, grips = true): Env {
  const song = parseSong(readFileSync(join(dir, file), 'utf8')), secs = arranged(song), us = units(secs);
  return { secs, us, titleRows: headRows(song), diagrams: r => grips ? chordsIn(secs, us, r).length : 0 };
}
const songs = () => readdirSync(dir).filter(f => f.endsWith('.txt') && !f.includes('.golden')).sort();

test('chunks: breaks, columns and heads match the golden files', () => {
  for (const f of songs()) {
    const e = env(f), lines: string[] = [`${f}: ${e.us.length} lines`];
    for (const [name, set] of Object.entries(SETS)) {
      const screens = set.map(k => S[k]);
      for (const ov of [false, true]) {
        const { chunks, binding } = breaks(e, screens, ov);
        const cols = set.map(k => `${k} ${columns(e, S[k], chunks)}`).join(', ');
        lines.push(`${name}${ov ? ' +overlap' : ''}: ${chunks.length - 1} turns · ${encode(chunks)} · size from ${set[binding]} · columns ${cols}`);
      }
    }
    const golden = join(dir, f.replace(/\.txt$/, '.golden.txt')), got = lines.join('\n') + '\n';
    if (process.env.UPDATE || !existsSync(golden)) writeFileSync(golden, got);
    assert.equal(got, readFileSync(golden, 'utf8'), f);
  }
});

test('chunks: nothing ever falls off a joined screen, with or without overlap', () => {
  for (const f of songs()) {
    const e = env(f);
    for (const set of Object.values(SETS)) for (const ov of [false, true]) {
      const screens = set.map(k => S[k]), { chunks } = breaks(e, screens, ov);
      // Every unit is in a chunk, in order, without gaps.
      assert.equal(chunks[0][0], 0); assert.equal(chunks[chunks.length - 1][1], e.us.length);
      for (let i = 1; i < chunks.length; i++) assert.ok(chunks[i][0] === chunks[i - 1][1] - (ov ? 1 : 0) || chunks[i][0] === chunks[i - 1][1], `${f} contiguous`);
      // Each chunk fits each screen alone, and each screen of every device shows its window.
      for (const s of screens) {
        for (const [i, c] of chunks.entries()) assert.ok(fitScreen(e, s, [c], i === 0).ok, `${f} chunk ${i} fits ${s.w}x${s.h}`);
        const k = columns(e, s, chunks);
        for (let j = 0; j < screenCount(chunks.length, k); j++) {
          const [x, y] = screenRange(j, chunks.length, k);
          assert.ok(fitScreen(e, s, chunks.slice(x, y), x === 0, 20, k).ok, `${f} screen ${j} of ${s.w}`);
        }
      }
    }
  }
});

test('chunks: a large screen stays until the current chunk is its last one, and always shows the next', () => {
  for (const [n, k] of [[5, 3], [4, 3], [3, 3], [7, 2], [6, 4], [1, 3], [4, 1]]) {
    let changes = 0, prev = screenOf(0, n, k);
    for (let cur = 0; cur < n; cur++) {
      const j = screenOf(cur, n, k), [a, b] = screenRange(j, n, k);
      assert.ok(cur >= a && cur < b, `cur ${cur} in screen ${j} (n ${n}, k ${k})`);
      if (cur < n - 1 && k > 1) assert.ok(cur + 1 < b, `next chunk in view (n ${n}, k ${k}, cur ${cur})`);
      if (j !== prev) changes++;
      prev = j;
    }
    assert.equal(changes, screenCount(n, k) - 1);
  }
});

test('chunks: a cut section continues as "(vervolg)" and keeps its data-seq', () => {
  const e = env('bel-maar.txt');
  const solo = e.us.findIndex(u => e.secs[u.seq].name === 'Solo');
  const c = cut(e.secs, e.us, solo + 4, solo + 8);
  assert.equal(c.sections[0].name, 'Solo (vervolg)');
  assert.equal(c.seqBase, e.us[solo].seq);
  assert.equal(c.sections[0].lines.length, 4);
});

test('chunks: the shared form round-trips and refuses anything else', () => {
  assert.deepEqual(decode(encode([[0, 9], [8, 17], [17, 30]])), [[0, 9], [8, 17], [17, 30]]);
  for (const bad of ['', '0-9,20-30', '9-3', '0-9;rm', '0-9,x', '1-'.repeat(5)]) assert.equal(decode(bad), null, bad);
});

test('head: metadata left, diagrams right on wide screens; wraps, shrinks or moves under the title with many chords', () => {
  const lines: string[] = [];
  for (const f of ['drie-akkoorden.txt', 'acht-akkoorden.txt', 'zestien-akkoorden.txt']) {
    const e = env(f), all: [number, number][] = [[0, e.us.length]], n = e.diagrams(all);
    for (const k of ['tel', 'tab', 'lap']) {
      const s = S[k], h = head(e, s, s.w, all[0], true), p = h.plan;
      lines.push(`${f} (${n} chords) at ${k}: ${p.inline ? 'beside the title' : 'under the title'}, ${p.rows} row${p.rows > 1 ? 's' : ''}, diagrams ${Math.round(p.w)} px (${Math.round(p.w / (Math.min(s.w, s.h) / 11) * 100)}%), head ${Math.round(h.height)} px`);
      // The head never pushes a line off: the chunks of this song fit with it.
      const { chunks } = breaks(e, [s]);
      assert.ok(fitScreen(e, s, [chunks[0]], true).ok, `${f} first chunk with head at ${k}`);
    }
  }
  const golden = join(dir, 'heads.golden.txt'), got = lines.join('\n') + '\n';
  if (process.env.UPDATE || !existsSync(golden)) writeFileSync(golden, got);
  assert.equal(got, readFileSync(golden, 'utf8'));
  // Wide: one row beside the title when it fits, never under 70% or 30 px.
  assert.equal(planHead(3, 1144, 65).inline, true);
  assert.ok(planHead(16, 1144, 65).w >= 65 * 0.7 - 1e-9);
  assert.equal(planHead(16, 354, 35).inline, false);
});
