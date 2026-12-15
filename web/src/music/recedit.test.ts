import { test } from 'node:test';
import assert from 'node:assert/strict';
import { History, envelopeOf, snapQuiet, auditionPlan, nearestCut, shuttle, pickLevel, maxZoom, chapterGain, normGain, dbToGain, type Shuttle } from './recedit.ts';

test('History: undo and redo step through snapshots; a new change drops the redo', () => {
  const h = new History();
  let doc = 'a';
  const change = (to: string, key = '', at = 0) => { h.record(doc, key, at); doc = to };
  change('b'); change('c');
  assert.equal(h.canUndo, true);
  doc = h.undo(doc)!; assert.equal(doc, 'b');
  doc = h.undo(doc)!; assert.equal(doc, 'a');
  assert.equal(h.undo(doc), null);
  doc = h.redo(doc)!; assert.equal(doc, 'b');
  change('x');
  assert.equal(h.canRedo, false);
  doc = h.undo(doc)!; assert.equal(doc, 'b');
  doc = h.undo(doc)!; assert.equal(doc, 'a');
});

test('History: typing coalesces into one step; the limit drops the oldest', () => {
  const h = new History(3, 1000);
  let doc = 'T';
  const type = (to: string, at: number) => { h.record(doc, 'title:0', at); doc = to };
  type('Ti', 0); type('Tit', 300); type('Titl', 600); type('Title', 2000);
  assert.equal(h.undo(doc), 'Titl');
  assert.equal(h.undo('Titl'), 'T');
  const small = new History(2);
  for (const s of ['1', '2', '3', '4']) small.record(s);
  assert.equal(small.undo('5'), '4');
  assert.equal(small.undo('4'), '3');
  assert.equal(small.undo('3'), null);
  // the same state twice in a row is one step
  const same = new History();
  same.record('a'); same.record('a');
  assert.equal(same.undo('b'), 'a');
  assert.equal(same.undo('a'), null);
});

test('envelopeOf: the larger of |min| and |max| per pair, 0..1', () => {
  const e = envelopeOf([-64, 32, -10, 127, 0, 0], 2, 10);
  assert.deepEqual([...e.values].map(v => +v.toFixed(3)), [0.5, 0.992, 0]);
  assert.equal(e.start, 2); assert.equal(e.step, 0.1);
});

test('snapQuiet: moves a cut into the nearby silence, nearest when tied', () => {
  // 10 s at 100 bins/s, loud except a quiet dip at 4.2-4.4 s and another at 7 s
  const v = new Float32Array(1000).fill(0.8);
  for (let i = 420; i < 440; i++) v[i] = 0.01;
  for (let i = 695; i < 705; i++) v[i] = 0.01;
  const env = { start: 0, step: 0.01, values: v };
  const s1 = snapQuiet(4.9, env); // the quiet stretch, at its end nearest the cut
  assert.ok(s1 > 4.3 && s1 < 4.4, String(s1));
  assert.ok(Math.abs(snapQuiet(6.0, env) - 7.0) < 0.03, String(snapQuiet(6.0, env)));
  assert.equal(snapQuiet(1.0, env), 1.0); // nothing quieter within 1.5 s
  assert.equal(snapQuiet(4.3, { ...env, step: 2 }), 4.3); // too coarse to say
  // already quiet: stays (no point is clearly quieter)
  assert.equal(snapQuiet(4.31, env), 4.31);
  // an envelope that starts later (a fetched range)
  const part = { start: 4, step: 0.01, values: v.slice(400, 500) };
  const s2 = snapQuiet(4.8, part);
  assert.ok(s2 > 4.2 && s2 < 4.4, String(s2));
});

test('auditionPlan: 3 s before the cut, then 3 s after it, within the recording', () => {
  assert.deepEqual(auditionPlan({ start: 60, end: 75 }, 300), [{ start: 57, end: 60 }, { start: 75, end: 78 }]);
  assert.deepEqual(auditionPlan({ start: 1, end: 20 }, 300), [{ start: 0, end: 1 }, { start: 20, end: 23 }]);
  assert.deepEqual(auditionPlan({ start: 0, end: 20 }, 300), [{ start: 20, end: 23 }]);
  assert.deepEqual(auditionPlan({ start: 290, end: 300 }, 300, 2, 3), [{ start: 288, end: 290 }]);
  assert.equal(nearestCut(50, [{ start: 0, end: 10 }, { start: 60, end: 70 }]), 1);
  assert.equal(nearestCut(5, [{ start: 0, end: 10 }, { start: 60, end: 70 }]), 0);
  assert.equal(nearestCut(5, []), -1);
});

test('shuttle: L faster, J slower then back, K stops', () => {
  let s: Shuttle = { rate: 1, back: 0 };
  let st = shuttle(s, 'l', false);
  assert.deepEqual([st.play, st.rate, st.jump], [true, 1, 0]);
  s = st.state;
  st = shuttle(s, 'l', true); assert.equal(st.rate, 1.5); s = st.state;
  st = shuttle(s, 'l', true); assert.equal(st.rate, 2); s = st.state;
  st = shuttle(s, 'l', true); st = shuttle(st.state, 'l', true); assert.equal(st.rate, 3); s = st.state;
  st = shuttle(s, 'j', true); assert.deepEqual([st.rate, st.jump], [2, 0]); s = st.state;
  st = shuttle(shuttle(shuttle(s, 'j', true).state, 'j', true).state, 'j', true);
  assert.deepEqual([st.rate, st.jump, st.play], [1, -5, true]);
  st = shuttle(st.state, 'j', true); assert.equal(st.jump, -10);
  st = shuttle(st.state, 'j', true); st = shuttle(st.state, 'j', true); st = shuttle(st.state, 'j', true);
  assert.equal(st.jump, -30);
  st = shuttle(st.state, 'k', true);
  assert.deepEqual([st.play, st.rate, st.state.back], [false, 1, 0]);
});

test('pickLevel: the stored overview while it suffices, then the coarsest level that fills the pixels', () => {
  const levels = [{ spp: 256, count: 0 }, { spp: 1024, count: 0 }, { spp: 4096, count: 0 }];
  // 3 h, 4000 overview pairs, 1000 px
  assert.equal(pickLevel(levels, 16000, 10800, 1000, 4000, 10800), null);
  assert.equal(pickLevel(levels, 16000, 1000, 1000, 4000, 10800), 4096); // 3.9 pairs/s * 1000 s
  assert.equal(pickLevel(levels, 16000, 100, 1000, 4000, 10800), 1024);
  assert.equal(pickLevel(levels, 16000, 20, 1000, 4000, 10800), 256);
  assert.equal(pickLevel(levels, 16000, 5, 1000, 4000, 10800), 256); // finest there is
  assert.equal(pickLevel([], 0, 5, 1000, 4000, 10800), null);
  assert.equal(maxZoom(10800), 2700);
  assert.equal(maxZoom(60), 64);
});

test('levels: chapter gain at a moment, and a listening gain for quiet recordings', () => {
  const chs = [{ start: 0, end: 10, gain: -3 }, { start: 10, end: 20 }, { start: 30, end: 40, gain: 6 }];
  assert.deepEqual([chapterGain(5, chs), chapterGain(15, chs), chapterGain(25, chs), chapterGain(35, chs)], [-3, 0, 0, 6]);
  assert.ok(Math.abs(dbToGain(6.0206) - 2) < 1e-3);
  const quiet = Array.from({ length: 200 }, (_, i) => (i % 2 ? 1 : -1) * 16); // peaks at 1/8 of full scale
  assert.equal(normGain(quiet), 4);
  const loud = Array.from({ length: 200 }, (_, i) => (i % 2 ? 1 : -1) * 120);
  assert.equal(normGain(loud), 0.75);
  assert.equal(normGain([]), 1);
  assert.equal(normGain(new Array(200).fill(0)), 1);
});
