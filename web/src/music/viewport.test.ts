import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clampView, zoomAt, panBy, fit, follow, wheel, pinch, windowRect, fromOverview, ticks, tickLabel, xOf, tOf, centerOn, zoomedIn, MIN_SPAN } from './viewport.ts';

const D = 1500;
const near = (a: number, b: number, e = 1e-6) => assert.ok(Math.abs(a - b) <= e, `${a} ≈ ${b}`);

test('clampView: never outside the recording, never narrower than MIN_SPAN', () => {
  assert.deepEqual(clampView({ start: -50, span: 100 }, D), { start: 0, span: 100 });
  assert.deepEqual(clampView({ start: 1450, span: 100 }, D), { start: 1400, span: 100 });
  assert.deepEqual(clampView({ start: 10, span: 0.1 }, D), { start: 10, span: MIN_SPAN });
  assert.deepEqual(clampView({ start: 10, span: 99999 }, D), { start: 0, span: D });
  assert.deepEqual(clampView({ start: NaN, span: NaN }, D), { start: 0, span: D });
  assert.deepEqual(clampView({ start: 0, span: 5 }, 1), { start: 0, span: 1 }, 'a recording shorter than MIN_SPAN');
  assert.deepEqual(clampView({ start: 3, span: 3 }, 0), { start: 0, span: 0 });
});

test('zoomAt keeps the time under the pointer in place', () => {
  const v = { start: 0, span: D }, t = 600;
  const z = zoomAt(v, 4, t, D);
  near(z.span, D / 4);
  near(xOf(t, z, 1000), xOf(t, v, 1000));
  const out = zoomAt(z, 0.01, t, D);
  assert.deepEqual(out, { start: 0, span: D }, 'zooming out stops at everything');
  const deep = zoomAt(v, 1e6, t, D);
  near(deep.span, MIN_SPAN);
  near(tOf(xOf(t, deep, 800), deep, 800), t);
});

test('pan, fit, center and follow', () => {
  const v = { start: 100, span: 60 };
  assert.deepEqual(panBy(v, -500, D), { start: 0, span: 60 });
  assert.deepEqual(panBy(v, 30, D), { start: 130, span: 60 });
  const f = fit({ start: 200, end: 300 }, D, 0.1);
  near(f.start, 190); near(f.span, 120);
  assert.deepEqual(centerOn(v, 1490, D), { start: 1440, span: 60 });
  assert.equal(follow(v, 130, D), v, 'inside: no change');
  assert.deepEqual(follow(v, 170, D), { start: 164, span: 60 });
  assert.equal(zoomedIn(v, D), true); assert.equal(zoomedIn({ start: 0, span: D }, D), false);
});

test('wheel: Ctrl/Cmd or pinch zooms at the pointer; otherwise any direction pans; zoomed out it lets the page scroll', () => {
  const v = { start: 100, span: 100 };
  const z = wheel(v, { dx: 0, dy: -100, zoom: true, shift: false }, 500, 1000, D)!;
  assert.ok(z.span < 100);
  near(tOf(500, z, 1000), 150);
  const down = wheel(v, { dx: 0, dy: 100, zoom: false, shift: false }, 500, 1000, D)!;
  near(down.start, 110, 1e-9);
  const side = wheel(v, { dx: -200, dy: 3, zoom: false, shift: false }, 500, 1000, D)!;
  near(side.start, 80, 1e-9);
  const lines = wheel(v, { dx: 0, dy: 3, zoom: false, shift: false, lines: true }, 500, 1000, D)!;
  assert.ok(lines.start > 104, 'line-mode wheels move a useful amount');
  assert.equal(wheel({ start: 0, span: D }, { dx: 0, dy: 100, zoom: false, shift: false }, 500, 1000, D), null);
  // at the end it stays clamped (and does not throw the view away)
  assert.deepEqual(wheel({ start: 1400, span: 100 }, { dx: 0, dy: 5000, zoom: false, shift: false }, 0, 1000, D), { start: 1400, span: 100 });
});

test('pinch zooms by the finger distance ratio', () => {
  const p = pinch({ start: 0, span: 400 }, 100, 200, 250, 1000, D);
  near(p.span, 200); near(tOf(250, p, 1000), 100);
  assert.deepEqual(pinch({ start: 0, span: 400 }, 0, 200, 250, 1000, D), { start: 0, span: 400 });
});

test('overview window and dragging it', () => {
  assert.deepEqual(windowRect({ start: 750, span: 150 }, D, 1000), { x: 500, w: 100 });
  assert.deepEqual(windowRect({ start: 1499, span: 1 }, D, 1000), { x: 992, w: 8 }, 'at least 8 px, inside');
  const v = fromOverview({ start: 0, span: 150 }, 600, 50, 1000, D);
  near(v.start, 825);
  assert.deepEqual(fromOverview({ start: 0, span: 150 }, 5000, 0, 1000, D), { start: 1350, span: 150 });
});

test('ruler ticks and labels', () => {
  const t = ticks({ start: 0, span: D }, 1000);
  assert.equal(t.step, 120); assert.equal(t.at[0], 0); assert.equal(t.at.at(-1), 1440);
  const f = ticks({ start: 10.05, span: 3 }, 1000);
  assert.equal(f.step, 0.5); assert.equal(f.at[0], 10.5);
  assert.equal(tickLabel(65, 5), '1:05'); assert.equal(tickLabel(3725, 60), '1:02:05'); assert.equal(tickLabel(10.5, 0.5), '0:10.5');
  assert.deepEqual(ticks({ start: 0, span: 0 }, 100), { step: 1, at: [] });
});

test('parseTime and clockT', async () => {
  const { parseTime, clockT } = await import('./viewport.ts');
  assert.equal(parseTime('83'), 83); assert.equal(parseTime('1:23'), 83); assert.equal(parseTime('1:23,4'), 83.4); assert.equal(parseTime('1:02:03.5'), 3723.5);
  assert.equal(parseTime('1:75'), null); assert.equal(parseTime('abc'), null); assert.equal(parseTime(''), null);
  assert.equal(clockT(83.44), '1:23,4'); assert.equal(clockT(3723.5), '1:02:03,5'); assert.equal(clockT(-2), '0:00,0'); assert.equal(clockT(59.96), '1:00,0');
});
