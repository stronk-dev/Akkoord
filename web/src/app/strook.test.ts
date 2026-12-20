import { test } from 'node:test';
import assert from 'node:assert/strict';
import { strookLayout, strookHtml, offsets, clockLabel, playKey, miniStrook, type StrookLane } from './strook.ts';

const evening: StrookLane = {
  id: 7, label: 'Opname van Sanne', duration: 3 * 3600, clock: 19.5 * 3600,
  segs: [
    { start: 0, end: 600, kind: 'talk' },
    { start: 600, end: 840, kind: 'song', song: 1, title: 'Zoutwater', take: 41 },
    { start: 840, end: 870, kind: 'talk' },
    { start: 870, end: 900, kind: 'song', song: 2, title: 'Kort' },
    { start: 900, end: 2700, kind: 'talk' },
    { start: 2700, end: 2940, kind: 'song', song: 1, title: 'Zoutwater', take: 42 },
  ],
  marks: [610, 2710], comments: [{ at: 650, take: 41 }], photos: [{ at: 1000, id: 3 }],
};

test('horizontal: linear over the width, in order', () => {
  const l = strookLayout([evening], { orient: 'h', width: 1080 });
  assert.equal(l.length, 1080);
  const z = l.items.find(i => i.seg.take === 41)!;
  assert.ok(Math.abs(z.a - 600 / 10800 * 1080) < 0.01 && Math.abs(z.b - 840 / 10800 * 1080) < 0.01);
  for (let k = 1; k < l.items.length; k++) assert.ok(l.items[k].a >= l.items[k - 1].a);
  assert.equal(l.ticks.filter(t => t.kind === 'mark').length, 2);
});

test('vertical: every song at least 44 px, long talk squeezed, monotone', () => {
  const l = strookLayout([evening], { orient: 'v' });
  for (const i of l.items.filter(i => i.seg.kind === 'song')) assert.ok(i.b - i.a >= 44 - 0.01, `${i.seg.title} ${i.b - i.a}`);
  const long = l.items.find(i => i.seg.start === 900)!;
  assert.ok(long.squeezed && long.b - long.a <= 22.01, String(long.b - long.a));
  const short = l.items.find(i => i.seg.start === 840)!;
  assert.ok(!short.squeezed);
  let last = -1;
  for (let t = 0; t <= 10800; t += 60) { const p = l.px(t); assert.ok(p >= last - 1e-9); last = p }
  // A 3-hour evening fits a phone scroll, not a metre of screen.
  assert.ok(l.length < 1200, String(l.length));
});

test('two recordings of one evening: two lanes on one clock', () => {
  const desk: StrookLane = { label: 'Opname van Bram', duration: 1800, clock: 20 * 3600, segs: [{ start: 0, end: 240, kind: 'song', song: 1, title: 'Zoutwater', take: 50 }] };
  assert.deepEqual(offsets([evening, desk]), [0, 1800]);
  assert.deepEqual(offsets([evening, { ...desk, clock: undefined }]), [0, 0]);
  const l = strookLayout([evening, desk], { orient: 'h', width: 1000 });
  assert.equal(l.lanes, 2);
  const b = l.items.find(i => i.lane === 1)!;
  assert.ok(Math.abs(b.a - 1800 / 10800 * 1000) < 0.01);
});

test('time labels: clock or elapsed, never crowded', () => {
  assert.equal(clockLabel(19.5 * 3600, true), '19:30');
  assert.equal(clockLabel(3900, false), '1:05');
  const h = strookLayout([evening], { orient: 'h', width: 400 });
  assert.equal(h.times[0].label, '19:30');
  for (let k = 1; k < h.times.length; k++) assert.ok(h.times[k].at - h.times[k - 1].at >= 40);
});

test('what a block plays: the take, else the visible recording at its start, else nothing', () => {
  assert.equal(playKey(evening, evening.segs[1]), 'take:41');
  assert.equal(playKey(evening, evening.segs[3]), 'rec:7:870');
  assert.equal(playKey({ ...evening, id: undefined }, evening.segs[3]), '');
});

test('markup: buttons for what plays, hatched talk with its minutes, ticks; names escaped', () => {
  const st = { night: 'n', lanes: [{ ...evening, segs: [...evening.segs, { start: 3000, end: 3240, kind: 'song' as const, title: '<b>x', take: 9 }] }] };
  const html = strookHtml(st, strookLayout(st.lanes, { orient: 'h', width: 1200 }), { colour: () => '#123456' });
  assert.match(html, /data-strook-play="take:41"/);
  assert.match(html, /praten 30 min/);
  assert.match(html, /sk-t sk-mark/);
  assert.match(html, /sk-t sk-photo[^>]*data-photo="3"/);
  assert.ok(!html.includes('<b>x') && html.includes('&lt;b&gt;x'));
  const v = strookHtml(st, strookLayout(st.lanes, { orient: 'v' }), { colour: () => '#123456', sections: s => s.take === 41 ? [{ name: 'Brug', at: 95 }] : [] });
  assert.match(v, /sk-v/);
  assert.match(v, /data-strook-play="take:41@95"[^>]*>Brug</);
});

test('section chips: inside a wide block on the wide strip too, never in a narrow one', () => {
  const st = { night: 'n', lanes: [evening] };
  const sections = (s: { take?: number }) => s.take ? [{ name: 'Refrein', at: 20 }] : [];
  const wide = strookHtml(st, strookLayout(st.lanes, { orient: 'h', width: 12000 }), { colour: () => '#123456', sections });
  assert.match(wide, /data-strook-play="take:41@20"[^>]*>Refrein</);
  const narrow = strookHtml(st, strookLayout(st.lanes, { orient: 'h', width: 120 }), { colour: () => '#123456', sections });
  assert.ok(!narrow.includes('sk-chip'));
});

test('mini strip: blocks by length, nothing for nothing', () => {
  assert.equal(miniStrook([], () => '#000'), '');
  const s = miniStrook([{ duration: 100, song: 1 }, { duration: 300, song: 2 }], s => s === 1 ? '#111' : '#222', 101);
  const w = [...s.matchAll(/<rect x="[\d.]+" y="0" width="([\d.]+)"/g)].map(m => +m[1]);
  assert.equal(w.length, 2);
  assert.ok(Math.abs(w[1] / w[0] - 3) < 0.05);
});
