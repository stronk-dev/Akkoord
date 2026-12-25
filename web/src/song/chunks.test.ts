import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, arranged } from './parse.ts';
import { headRows } from './layout.ts';
import { stageFit } from './stage.ts';
import { units, cut, chordsIn, breaks, screens, screenAt, fitScreen, head, floorOf, encode, decode, screenOfSize, type Env, type Screen } from './chunks.ts';
import { planHead, SCREEN_DIA_MIN } from './strip.ts';
import { sheetReading, samenReading } from './reading.ts';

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
      const scr = set.map(k => S[k]);
      for (const ov of [false, true]) {
        const { chunks, binding } = breaks(e, scr, ov);
        const turns = set.map(k => `${k} ${screens(e, S[k], chunks).length - 1}`).join(', ');
        lines.push(`${name}${ov ? ' +overlap' : ''}: ${chunks.length} chunks · ${encode(chunks)} · size from ${set[binding]} · turns ${turns}`);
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
      const scr = set.map(k => S[k]), { chunks } = breaks(e, scr, ov);
      // Every unit is in a chunk, in order, without gaps.
      assert.equal(chunks[0][0], 0); assert.equal(chunks[chunks.length - 1][1], e.us.length);
      for (let i = 1; i < chunks.length; i++) assert.ok(chunks[i][0] === chunks[i - 1][1] - (ov ? 1 : 0) || chunks[i][0] === chunks[i - 1][1], `${f} contiguous`);
      // Each chunk fits each screen alone, and each screen of every device shows its window.
      for (const s of scr) {
        for (const [i, c] of chunks.entries()) assert.ok(fitScreen(e, s, [c], i === 0).ok, `${f} chunk ${i} fits ${s.w}x${s.h}`);
        const ss = screens(e, s, chunks);
        assert.equal(ss[0][0], 0); assert.equal(ss[ss.length - 1][1], chunks.length);
        for (const [j, [x, y]] of ss.entries()) {
          if (j) assert.equal(x, ss[j - 1][1], `${f} screens follow on`);
          assert.ok(fitScreen(e, s, chunks.slice(x, y), x === 0).ok, `${f} screen ${j} of ${s.w}`);
        }
      }
    }
  }
});

// The leader's fixture: a song that is two pages on a tablet on a stand (1180×820, Podium's
// stage 1180×756) and five on a phone. Before, a phone in the session cut it into phone-sized
// chunks, the tablet showed them as 3 or 4 narrow columns at the floor size and the leader's
// pedal moved one chunk: 6 turns (9 with the overlap line) instead of 1, and a one-page song
// became 4 cramped columns. Now each device turns about as often as alone.
test('chunks: every device turns about as often as its own solo Podium, solo or in Samen', () => {
  const tab = screenOfSize(1180, 756), tel = screenOfSize(390, 707), lap = screenOfSize(1440, 734);
  const solo = (e: Env, s: Screen) => fitScreen(e, s, [[0, e.us.length]], true);
  const pagesAlone = (e: Env, s: Screen) => stageFit(cut(e.secs, e.us, 0, e.us.length).sections, { width: s.w, height: s.h - head(e, s, s.w, [[0, e.us.length]], true).height, margin: s.m, gutter: 32, headRows: 0 }, { minFont: 12, readable: 20, maxFont: 46, step: 1, columns: [1, 2, 3], charWidth: s.cw, lineHeight: 1.2 }, false).pages;
  const e = env('laatste-tram.txt');
  assert.equal(pagesAlone(e, tab), 2, 'the fixture is two pages on the tablet');
  const telAlone = pagesAlone(e, tel);
  for (const [name, set] of Object.entries({ alone: [tab], 'tablet + phone': [tab, tel], 'tablet + tablet': [tab, tab], 'tablet + laptop': [tab, lap], 'phone alone': [tel] })) {
    for (const ov of [false, true]) {
      const { chunks } = breaks(e, set, ov), at = `${name}${ov ? ' +overlap' : ''}`;
      if (set.includes(tab)) assert.equal(screens(e, tab, chunks).length, 2, `${at}: the tablet turns once, as alone`);
      if (set.includes(tel)) assert.ok(screens(e, tel, chunks).length <= 2 * telAlone, `${at}: the phone turns at most twice as often as alone`);
      // A leader's turn lands every follower on a screen that holds the leader's first line.
      for (const [lead, follow] of [[tab, tel], [tel, tab], [tab, lap]] as const) {
        const fs = screens(e, follow, chunks);
        for (const [x] of screens(e, lead, chunks)) { const [fx, fy] = fs[screenAt(fs, x)]; assert.ok(x >= fx && x < fy, `${at}: chunk ${x} in view`) }
      }
    }
  }
  // A one-page song stays one page on the tablet, laid out and sized as alone, with a phone in the session.
  const b = env('bel-maar.txt'), alone = solo(b, tab), { chunks } = breaks(b, [tab, tel]);
  assert.ok(alone.ok);
  const ss = screens(b, tab, chunks);
  assert.equal(ss.length, 1, 'one screen on the tablet');
  const f = fitScreen(b, tab, chunks, true);
  assert.equal(f.font, alone.font, 'the solo text size'); assert.equal(f.columns, alone.columns, 'the solo columns');
  assert.ok(f.font >= floorOf(1));
  // A screen takes the next chunk only while it still fits near its solo size; it never stops short when the next one fits.
  for (const [x, y] of ss.slice(0, -1)) assert.ok(!fitScreen(b, tab, chunks.slice(x, y + 1), x === 0).ok || fitScreen(b, tab, chunks.slice(x, y + 1), x === 0).font < alone.font * 0.9);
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
      const s = S[k], h = head(e, s, s.w, all, true), p = h.plan;
      lines.push(`${f} (${n} chords) at ${k}: ${p.inline ? 'beside the title' : 'under the title'}, ${p.rows} row${p.rows > 1 ? 's' : ''}, diagrams ${Math.round(p.w)} px (${Math.round(p.w / (Math.min(s.w, s.h) / 11) * 100)}%), head ${Math.round(h.height)} px`);
      // The head never pushes a line off: the chunks of this song fit with it.
      const { chunks } = breaks(e, [s]);
      assert.ok(fitScreen(e, s, [chunks[0]], true).ok, `${f} first chunk with head at ${k}`);
    }
  }
  const golden = join(dir, 'heads.golden.txt'), got = lines.join('\n') + '\n';
  if (process.env.UPDATE || !existsSync(golden)) writeFileSync(golden, got);
  assert.equal(got, readFileSync(golden, 'utf8'));
  // Wide: one row beside the title when it fits, never under 70% or SCREEN_DIA_MIN.
  assert.equal(planHead(3, 1144, 65).inline, true);
  assert.ok(planHead(16, 1144, 65).w >= 65 * 0.7 - 1e-9);
  assert.equal(planHead(16, 354, 35).inline, false);
  // A phone never shrinks a diagram below what reads at arm's length on a stand (M59):
  // more rows instead, and the floor follows the member's own diagram size.
  assert.equal(planHead(10, 354, 35).w, SCREEN_DIA_MIN);
  assert.equal(planHead(16, 354, 25).w, SCREEN_DIA_MIN);
  assert.ok(planHead(16, 354, 25).rows > 2);
  assert.equal(planHead(16, 354, 25, false, SCREEN_DIA_MIN * 0.5).w, SCREEN_DIA_MIN * 0.5);
  assert.ok(SCREEN_DIA_MIN >= 56);
});

test('chunks: a song without lines is one empty screen', () => {
  const song = parseSong('Title: Leeg\n'), secs = arranged(song), us = units(secs);
  const e: Env = { secs, us, titleRows: headRows(song), diagrams: () => 0 };
  const { chunks } = breaks(e, [S.tab, S.tel]);
  assert.deepEqual(chunks, []);
  assert.deepEqual(screens(e, S.tab, chunks), [[0, 0]]);
  assert.equal(typeof fitScreen(e, S.tab, [], true).ok, 'boolean');
});

test('Samen: a shortened reading on the leader cuts the band\'s chunks; it only changes what a screen shows (W87)', () => {
  const scr = SETS.jam.map(k => S[k]);
  for (const f of songs()) {
    const band = env(f), { chunks } = breaks(band, scr);
    for (const mode of ['lyrics', 'vorm'] as const) {
      const r = sheetReading(mode, undefined, 'C', 0, 0), samen = samenReading(r, band.secs);
      const lead = { ...band, ...samen };
      assert.equal(encode(breaks(lead, scr).chunks), encode(chunks), `${f}: ${mode} cuts the band's chunks`);
      for (const s of scr) assert.deepEqual(screens(lead, s, chunks), screens(band, s, chunks), `${f}: ${mode} groups the band's screens on ${s.w}`);
      // What the reader sees is still shortened.
      const shown = samen.show!(cut(band.secs, band.us, 0, band.us.length).sections);
      if (mode === 'lyrics') assert.ok(shown.every(x => x.lines.every(l => l.kind !== 'pair' && l.kind !== 'tab')), `${f}: Alleen tekst shows no chords over words`);
    }
  }
  // The reader's own parts still shape the band's sheet (rows stay the band's, lanes are theirs).
  const band = env('zomerregen.txt'), parts = (x: typeof band.secs) => x;
  assert.ok(samenReading(undefined, band.secs, parts).project);
  assert.equal(samenReading(undefined, band.secs).project, undefined);
});
