import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong } from './parse.ts';
import { parseMeter, parseTempo } from '../music/beat.ts';
import { sectionPlan, knownBars, timesOf, cueAt, placeAt, startClock, songTime, withRate, correct, basisText, FALLBACK, type Plan } from './autoscroll.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/autoscroll');
const planOf = (src: string, o: { bpm?: number | null } = {}) => {
  const s = parseSong(src);
  return sectionPlan(s, { bpm: o.bpm !== undefined ? o.bpm : parseTempo(s.meta.tempo), beats: parseMeter(s.meta.time).beats });
};
const show = (p: Plan) => p.cues.map(c => `${c.name}${c.occ ? `#${c.occ + 1}` : ''} ${c.start.toFixed(1)}-${c.end.toFixed(1)} ${c.basis}${c.stamped ? ' @' : ''}`);

test('autoscroll: section plans match the golden files', () => {
  for (const f of readdirSync(dir).filter(x => x.endsWith('.txt') && !x.includes('.golden')).sort()) {
    const p = planOf(readFileSync(join(dir, f), 'utf8'));
    const got = [`${f}: ${p.basis}, ${p.total.toFixed(1)} s, ${basisText(p)}`, ...show(p)].join('\n') + '\n';
    const golden = join(dir, f.replace(/\.txt$/, '.golden.txt'));
    if (process.env.UPDATE || !existsSync(golden)) writeFileSync(golden, got);
    assert.equal(got, readFileSync(golden, 'utf8'), f);
  }
});

test('autoscroll: intro and solo take their bars at the tempo, not a share of the text', () => {
  const p = planOf(readFileSync(join(dir, 'intro-solo-tempo.txt'), 'utf8'));
  const by = (n: string, occ = 0) => p.cues.find(c => c.name === n && c.occ === occ)!;
  // 120 bpm in 4/4: 2 s a bar. Intro: 4 bars, no lyrics.
  assert.equal(by('Intro').end - by('Intro').start, 8);
  // Solo: four bars on the staff, read from the bar lines of its top string.
  assert.equal(by('Solo').end - by('Solo').start, 8);
  // The empty [Refrein] repeats the one above: same length.
  const r = p.cues.filter(c => c.name === 'Refrein');
  assert.equal(r.length, 2);
  assert.equal(r[1].end - r[1].start, r[0].end - r[0].start);
  // "[Outro] x2" plays its four bars twice.
  assert.equal(by('Outro').end - by('Outro').start, 16);
  assert.equal(p.basis, 'bars');
});

test('autoscroll: a repeated chorus from Order: gets a cue per play, in play order', () => {
  const p = planOf(readFileSync(join(dir, 'repeated-chorus-order.txt'), 'utf8'));
  assert.deepEqual(p.cues.map(c => [c.seq, c.name, c.occ]), [[0, 'Couplet', 0], [1, 'Refrein', 0], [2, 'Couplet', 1], [3, 'Refrein', 1], [4, 'Refrein', 2]]);
  // 90 bpm in 3/4: 2 s a bar; Refrein: 4 bars (the sung line sits under them).
  assert.equal(p.cues[1].end - p.cues[1].start, 8);
  for (let i = 1; i < p.cues.length; i++) assert.equal(p.cues[i].start, p.cues[i - 1].end);
});

test('autoscroll: known sections keep bars x tempo, unknown ones share the rest of Duur', () => {
  const p = planOf(readFileSync(join(dir, 'mixed-known-unknown.txt'), 'utf8'));
  const [intro, couplet, refrein, slot] = p.cues;
  assert.equal(intro.basis, 'bars'); assert.equal(intro.end, 9.6); // 4 bars at 100 bpm
  assert.equal(refrein.basis, 'bars');
  assert.equal(couplet.basis, 'length'); assert.equal(slot.basis, 'length');
  assert.ok(Math.abs(p.total - 120) < 1e-9); // the song ends at its Duur
  // Couplet (4 sung lines) gets four times the Slot (1 line).
  assert.ok(Math.abs((couplet.end - couplet.start) - 4 * (slot.end - slot.start)) < 1e-9);
  assert.equal(p.basis, 'mixed');
});

test('autoscroll: stamps win; what does not fit between them is scaled', () => {
  const p = planOf(readFileSync(join(dir, 'stamps-and-gaps.txt'), 'utf8'));
  const c = p.cues;
  assert.equal(c[1].start, 20); assert.ok(c[1].stamped);
  assert.equal(c[3].start, 40); assert.equal(c[5].start, 130); // the second Refrein uses its own time
  // Couplet (4 bars, 8 s) and Brug (20 bars, 40 s) must share 20 s: scaled 1:5.
  assert.ok(Math.abs((c[2].end - c[2].start) - 5 * (c[1].end - c[1].start)) < 1e-9);
  assert.ok(Math.abs(c[2].end - 40) < 1e-9);
  // After the last stamp: the Slot has no bars, so it takes what is left of Duur.
  assert.ok(Math.abs(p.total - 180) < 1e-9);
});

test('autoscroll: without tempo the Duur is spread; without anything 3:30 as before', () => {
  const d = planOf(readFileSync(join(dir, 'duration-only.txt'), 'utf8'));
  assert.equal(d.total, 160); assert.equal(d.basis, 'length');
  const n = planOf(readFileSync(join(dir, 'nothing-known.txt'), 'utf8'));
  assert.equal(n.total, FALLBACK); assert.equal(n.basis, 'guess');
  assert.match(basisText(n), /Duur|Tempo/);
  // A set's tempo for this song overrides the sheet.
  const fast = planOf(readFileSync(join(dir, 'intro-solo-tempo.txt'), 'utf8'), { bpm: 240 });
  assert.equal(fast.cues[0].end, 4);
});

test('autoscroll: knownBars reads bar marks, chords and staves; lyrics alone are unknown', () => {
  const s = parseSong('[A]\n| Am | % | F . . G |\n\n[B]\nalleen tekst\n\n[C]\nC G\nwoord\nwoord\n\n[Slot] x3\n| C | G |\n\n[E]\n> stil\n');
  assert.deepEqual(s.sections.map(knownBars), [3, null, 3, 6, null]);
  assert.equal(timesOf(s.sections[3]), 3);
});

test('autoscroll: position, clock and pedal corrections', () => {
  const p = planOf('Tempo: 60\n\n[A]\n| C | C |\n\n[B]\n| G | G |\n\n[C]\n| F | F |\n'); // 4 s a bar: 8 s a section
  assert.deepEqual(p.cues.map(c => c.start), [0, 8, 16]);
  assert.equal(cueAt(p, -1), 0); assert.equal(cueAt(p, 8), 1); assert.equal(cueAt(p, 99), 2);
  assert.deepEqual(placeAt(p, 12), { i: 1, p: 0.5 });
  let c = startClock(100);
  assert.equal(songTime(c, 104), 4);
  c = withRate(c, 104, 2);
  assert.equal(songTime(c, 105), 6);
  // The player is at B already after 4 s on the clock (half of A played): the clock jumps and speeds up.
  c = correct(p, startClock(0), 4, 1);
  assert.equal(songTime(c, 4), 8);
  assert.equal(c.rate, 1.5); // halfway from 1 to the 2x the player showed
  // Next pressed late (the clock already 2 s into B): jump back to B's start and slow down.
  c = correct(p, startClock(0), 10, 1);
  assert.equal(songTime(c, 10), 8);
  assert.ok(c.rate < 1 && c.rate > 0.8);
  // Previous, or a far jump: only the position changes.
  c = correct(p, startClock(0), 2, 2);
  assert.equal(c.rate, 1); assert.equal(songTime(c, 2), 16);
  // Out of range clamps.
  assert.equal(songTime(correct(p, startClock(0), 0, 9), 0), 16);
});
