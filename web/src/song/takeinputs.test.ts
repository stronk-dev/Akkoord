// Inputs from a take and from Meetikken (AANVULLEN.md A6, A7): synthetic
// peaks and taps for the fictional songs in testdata/bars, checked against
// the same golden texts the bar-line module is pinned by.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { writeBars, type BarInputs } from './barlines.ts';
import {
  addTap, askFirst, bytesFor, netOf, sizeLabel, onsetAt, peakOnsets, spansOnLine, tapInputs, tapSummary, takeInputs, timingInputs, withText,
} from './takeinputs.ts';
import { clicks } from '../music/beat.ts';
import { PulseDetector, ONSET_RATE, tempoOf } from '../music/pulse.ts';
import { makeLine } from '../music/playline.ts';
import type { Block } from './performance.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/bars');
const read = (f: string) => readFileSync(join(dir, f), 'utf8');
const goldenText = (name: string) => {
  const g = read(name + '.golden.txt');
  return g.slice(g.indexOf('--- text\n') + 9, g.indexOf('\n--- edits'));
};

const PER_SEC = 16000 / 256; // the server's finest peak level

/** Server-style peak pairs for a click on every beat (louder on `accent` beats), over `length` seconds. */
function peaksFor(beats: { t: number; loud: boolean }[], length: number, noise = 0): Int8Array {
  const n = Math.ceil(length * PER_SEC), amp = new Float32Array(n).fill(0.08);
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (const b of beats) {
    const i0 = Math.round(b.t * PER_SEC), top = b.loud ? 0.95 : 0.6;
    for (let k = 0; k < 10 && i0 + k < n; k++) amp[i0 + k] = Math.max(amp[i0 + k], top * Math.exp(-k / 3));
  }
  const out = new Int8Array(2 * n);
  for (let i = 0; i < n; i++) {
    const a = Math.min(1, amp[i] + noise * rnd());
    out[2 * i] = -Math.round(a * 127); out[2 * i + 1] = Math.round(a * 127);
  }
  return out;
}

/** The Timing of a synthetic take: blocks from section and line starts. */
function blocksOf(inp: BarInputs): Block[] {
  return (inp.sections ?? []).map(s => {
    const own = (inp.lines ?? []).filter(l => l.seq === s.seq);
    return { seq: s.seq, start: s.start, ...(own.length ? { lines: own.map(l => l.start), ends: own.map(l => l.end ?? -1) } : {}) };
  });
}

test('peak onsets run at the detector rate and rise on clicks', () => {
  const beats = clicks(0, 20, 120, { beats: 4, unit: 4 }, 0.25).map(c => ({ t: c.t, loud: c.accent }));
  const on = peakOnsets(peaksFor(beats, 20), PER_SEC);
  assert.equal(on.length, Math.floor(20 * ONSET_RATE));
  assert.ok(onsetAt(on, 0.25) > 0.3, 'a click is an onset');
  assert.equal(onsetAt(on, 0.5), 0, 'between clicks nothing rises');
  const t = tempoOf(on);
  assert.equal(t.steady?.bpm, 120);
  assert.ok(Math.abs(((t.steady!.phase - 0.25 + 0.25) % 0.5) - 0.25) < 0.03, 'phase on the clicks');
});

test('the detector keeps its result after the tempo refactor', () => {
  // A click train at 100 BPM through PulseDetector itself: the same pulse as tempoOf on its onsets.
  const det = new PulseDetector(), sr = 8192, x = new Float32Array(sr * 20);
  for (const c of clicks(0, 20, 100, { beats: 4, unit: 4 }, 0.1)) for (let k = 0; k < 200; k++) x[Math.round(c.t * sr) + k] = Math.sin(k) * Math.exp(-k / 60);
  det.push(x);
  const p = det.finish();
  assert.equal(p?.bpm, 100);
  assert.deepEqual(tempoOf(det.onsets).steady, p);
});

test('a synthetic take of Nachtlampje gives the golden bars from its peaks, changes and Timing', () => {
  const src = read('nachtlampje.txt'), j = JSON.parse(read('nachtlampje.json')).inputs as BarInputs;
  const length = 73.639;
  const beats = j.beats!.flatMap(s => clicks(s.start, s.end, s.bpm, { beats: 4, unit: 4 }, s.phase).map(c => ({ t: c.t, loud: false })));
  const pairs = peaksFor(beats, length, 0.03);
  const take = takeInputs({ onset: peakOnsets(pairs, PER_SEC), from: 'peaks', changes: j.changes, blocks: blocksOf(j), duration: length });
  assert.deepEqual(take.used, ['akkoordwissels', 'tellen', 'secties', 'regeltijden']);
  assert.equal(take.bpm, 92);
  const bpms = take.inputs.beats!.map(s => s.bpm);
  assert.ok(bpms.includes(92) && bpms.includes(104), 'both tempos found: ' + bpms.join(','));
  assert.equal(take.inputs.accents!.length > 100, true);
  const r = writeBars(src, withText(src, take.inputs));
  assert.equal(r.source, 'analysis');
  assert.equal(r.text, goldenText('nachtlampje'));
  // The 2/4 bar before the chorus stays unticked.
  assert.ok(r.edits.some(e => !e.taken && e.why.includes('korter of langer')));
});

test('a take that is a chapter with a skip: times move onto the play clock', () => {
  // The song starts 30 s into a session; 10 s are skipped at 50 s.
  const take = { start: 30, end: 110, skips: [{ start: 50, end: 60 }] };
  const line = makeLine({ duration: 110, chapters: [], bound: take, skips: take.skips, skipping: true });
  assert.equal(line.length, 70);
  const raw = [{ start: 0, end: 110, bpm: 120, phase: 0.1 }];
  const v = spansOnLine(raw, line);
  assert.equal(v.length, 2);
  assert.deepEqual(v.map(s => [+s.start.toFixed(3), +s.end.toFixed(3)]), [[0, 20], [20, 70]]);
  // A beat at 30.1 s (recording) is at 0.1 s on the play clock; one at 60.1 s at 20.1 s.
  assert.ok(Math.abs(v[0].phase - 0.1) < 1e-9);
  assert.ok(Math.abs(v[1].phase - 0.1) < 1e-9);
  const t = takeInputs({ changes: [{ at: 20, chord: 'G' }, { at: 32, chord: 'C' }, { at: 55, chord: 'D' }, { at: 61, chord: 'E' }], line });
  assert.deepEqual(t.inputs.changes, [{ at: 2, chord: 'C' }, { at: 21, chord: 'E' }], 'outside the chapter and inside a skip dropped');
  assert.equal(t.inputs.duration, 70);
  // Peaks fetched for the chapter only: the curve starts at 30 s; clicks at 120 BPM from 30.1 s.
  const beats = clicks(0, 80, 120, { beats: 4, unit: 4 }, 0.1).map(c => ({ t: c.t, loud: c.accent }));
  const p = takeInputs({ onset: peakOnsets(peaksFor(beats, 80), PER_SEC), onsetStart: 30, line });
  assert.ok(p.inputs.beats!.length >= 2, 'cut at the skip');
  for (const s of p.inputs.beats!) {
    assert.equal(s.bpm, 120);
    assert.ok(Math.abs(((s.phase - 0.1) % 0.5 + 0.75) % 0.5 - 0.25) < 0.02, 'beats stay on the clicks: ' + s.phase);
  }
  assert.ok(p.inputs.beats![0].start < 1 && p.inputs.beats!.at(-1)!.end > 65);
});

test('taps from Meetikken give the golden bars of Wals voor de buren', () => {
  const src = read('getikt.txt'), j = JSON.parse(read('getikt.json')).inputs as BarInputs;
  const tap = tapInputs([...j.taps!].reverse(), { blocks: blocksOf(j), duration: 20.6 });
  assert.deepEqual(tap.inputs.taps, j.taps, 'sorted');
  assert.deepEqual(tap.used, ['getikt', 'secties']);
  const r = writeBars(src, withText(src, tap.inputs));
  assert.equal(r.source, 'taps');
  assert.equal(r.text, goldenText('getikt'));
});

test('a new fictional song: taps in 6/8 asked in Meetikken, no Time: in the text', () => {
  const src = 'Title: Schommelstoel\nArtist: De Testband\n\n[Intro]\nD A D G\n\n[Couplet]\nD              A\nik schommel heen en weer\n\n[Slot]\nG A D\n';
  // A bar of 6/8 at 60 dotted quarters: 2 s. The intro has 4 bars from 1 s; the slot 3 bars from 15 s.
  const taps = [1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21];
  const blocks: Block[] = [{ seq: 0, start: 1 }, { seq: 1, start: 9, lines: [9.1] }, { seq: 2, start: 15 }];
  const tap = tapInputs(taps, { blocks, meter: { beats: 6, unit: 8 }, duration: 21 });
  const r = writeBars(src, withText(src, tap.inputs));
  assert.equal(r.meter.beats, 6);
  assert.equal(r.meter.unit, 8);
  assert.match(r.text, /\[Intro\]\n\| D \| A \| D \| G \|\n/);
  assert.match(r.text, /\[Slot\]\n\| G \| A \| D \|\n/);
  assert.match(r.text, /\nD {14}A\nik schommel heen en weer\n/, 'the sung line and its chords untouched');
  // Time: in the text wins over the meter asked.
  const r2 = writeBars('Time: 3/4\n' + src, withText('Time: 3/4\n' + src, tap.inputs));
  assert.equal(r2.meter.beats, 3);
  assert.equal(r2.meter.given, true);
});

test('Timing blocks: untimed lines and the gap block are left out; the last section ends at the length', () => {
  const t = timingInputs([{ seq: -1, start: 0 }, { seq: 0, start: 2, lines: [3, -1, 5], ends: [4.5, -1, 4] }, { seq: 1, start: 9 }], 12);
  assert.deepEqual(t.sections, [{ seq: 0, start: 2 }, { seq: 1, start: 9, end: 12 }]);
  assert.deepEqual(t.lines, [{ seq: 0, line: 0, start: 3, end: 4.5 }, { seq: 0, line: 2, start: 5 }]);
  assert.deepEqual(timingInputs([]), {});
});

test('the size prompt: every time on mobile data, once per device otherwise', () => {
  assert.equal(netOf({ type: 'cellular' }), 'cellular');
  assert.equal(netOf({ type: 'wifi', saveData: true }), 'cellular');
  assert.equal(netOf({ type: 'wifi' }), 'wifi');
  assert.equal(netOf(undefined), 'unknown');
  assert.equal(askFirst('cellular', true), true);
  assert.equal(askFirst('wifi', false), true);
  assert.equal(askFirst('wifi', true), false);
  assert.equal(askFirst('unknown', true), false);
  assert.equal(bytesFor(60 << 20, 3600, 600, 840), Math.round((60 << 20) * 240 / 3600));
  assert.equal(bytesFor(1000, 10), 1000);
  assert.equal(bytesFor(10 << 20, 0), 10 << 20);
  assert.equal(sizeLabel(4.4 * (1 << 20)), '4 MB');
  assert.equal(sizeLabel(1.25 * (1 << 30)), '1,3 GB');
});

test('taps: bounces ignored, kept sorted, summarised in bars and tempo', () => {
  let t: number[] = [];
  for (const x of [2, 2.05, 4, 3.99, 6, -1]) t = addTap(t, x);
  assert.deepEqual(t, [2, 4, 6]);
  assert.deepEqual(addTap([5, 1], 3), [1, 3, 5]);
  assert.equal(tapSummary([], 4), 'Nog niets getikt');
  assert.equal(tapSummary([1], 4), '1 tik');
  assert.equal(tapSummary([0, 2], 4), '1 maat · ongeveer 120 bpm');
  assert.equal(tapSummary([0, 2.6, 5.2, 7.8], 4), '3 maten · ongeveer 92 bpm');
});
