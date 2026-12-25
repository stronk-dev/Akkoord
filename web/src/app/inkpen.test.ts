import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewPoints, validPreview, penState, penSeen, penAround, paletteDue, dwell, dwellMove, dwellDue, dwellReset, isStroke, penErases, FingerTaps, gum, gumTap, gumUsed, palettePlace, near } from './inkpen.ts';

test('pen around for 15 minutes, palette for 4 seconds', () => {
  const s = penState();
  assert.equal(penAround(s, 0), false);
  assert.equal(paletteDue(s, 0), false);
  penSeen(s, 1000, 10, 20, true);
  assert.deepEqual([s.x, s.y, s.hover], [10, 20, true]);
  assert.equal(paletteDue(s, 4999), true);
  assert.equal(paletteDue(s, 5000), false);
  assert.equal(penAround(s, 1000 + 15 * 60_000 - 1), true);
  assert.equal(penAround(s, 1000 + 15 * 60_000), false);
});

test('dwell: a still hover fires once after 600 ms, movement restarts it', () => {
  const d = dwell();
  assert.equal(dwellDue(d, 5000), false, 'no hover yet');
  dwellMove(d, 0, 100, 100);
  dwellMove(d, 300, 103, 102); // within 6 px: still
  assert.equal(dwellDue(d, 599), false);
  assert.equal(dwellDue(d, 600), true);
  assert.equal(dwellDue(d, 900), false, 'only once');
  dwellMove(d, 1000, 140, 100); // moved: a new dwell
  assert.equal(dwellDue(d, 1500), false);
  assert.equal(dwellDue(d, 1600), true);
  dwellReset(d);
  assert.equal(dwellDue(d, 9000), false);
});

test('tap or stroke, and which pen buttons erase', () => {
  assert.equal(isStroke(0, 0, 3, 2), false);
  assert.equal(isStroke(0, 0, 4, 2), true);
  assert.equal(penErases({ buttons: 1 }), false);
  assert.equal(penErases({ buttons: 32 }), true, 'eraser end');
  assert.equal(penErases({ buttons: 0, button: 5 }), true, 'eraser end, pressed');
  assert.equal(penErases({ buttons: 3 }), true, 'barrel button held');
});

test('two fingers tap: undo; three: redo', () => {
  const f = new FingerTaps();
  f.down(1, 100, 100, 0); f.down(2, 200, 100, 40);
  assert.equal(f.multi, true);
  assert.equal(f.up(1, 120), null);
  assert.equal(f.up(2, 140), 'undo');
  f.down(1, 100, 100, 1000); f.down(2, 200, 100, 1020); f.down(3, 300, 100, 1050);
  f.up(1, 1150); f.up(3, 1160);
  assert.equal(f.up(2, 1170), 'redo');
});

test('no undo for one finger, a pinch, a slow press or a late second finger', () => {
  const f = new FingerTaps();
  f.down(1, 0, 0, 0); assert.equal(f.up(1, 50), null, 'one finger');
  f.down(1, 0, 0, 100); f.down(2, 50, 0, 120); f.move(2, 90, 0); f.up(1, 200);
  assert.equal(f.up(2, 210), null, 'a pinch moves');
  f.down(1, 0, 0, 1000); f.down(2, 50, 0, 1020);
  f.up(1, 1290); assert.equal(f.up(2, 1400), null, 'held too long');
  f.down(1, 0, 0, 2000); f.down(2, 50, 0, 2200); f.up(1, 2250);
  assert.equal(f.up(2, 2260), null, 'the second finger came late');
  f.down(1, 0, 0, 3000); f.down(2, 50, 0, 3010); f.down(3, 90, 0, 3020); f.down(4, 130, 0, 3030);
  f.up(1, 3100); f.up(2, 3100); f.up(3, 3100);
  assert.equal(f.up(4, 3100), null, 'four fingers');
  f.down(1, 0, 0, 4000); f.down(2, 50, 0, 4010); f.up(1, 4100);
  assert.equal(f.up(2, 4120), 'undo', 'a clean tap after the failures still works');
});

test('the gum: one tap once, a double tap locks, a tap on the lock goes back', () => {
  const g = gum();
  assert.equal(gumTap(g, 0), 'once');
  assert.equal(gumUsed(g), true, 'one stroke spends it');
  assert.equal(g.mode, 'off');
  gumTap(g, 1000);
  assert.equal(gumTap(g, 1200), 'locked');
  assert.equal(gumUsed(g), false, 'a locked gum stays');
  assert.equal(gumTap(g, 3000), 'off');
  gumTap(g, 4000);
  assert.equal(gumTap(g, 5000), 'off', 'a slow second tap turns a one-shot gum off');
});

test('the palette sits beside the tip, never under it', () => {
  const W = 1024, H = 768, w = 300, h = 44;
  const a = palettePlace(600, 400, w, h, W, H);
  assert.ok(a.left + w <= 600 - 20, 'left of the tip');
  const b = palettePlace(100, 400, w, h, W, H);
  assert.ok(b.top + h <= 400 - 20, 'above when there is no room on the left');
  const c = palettePlace(100, 30, w, h, W, H);
  assert.ok(c.left >= 100 + 20, 'right when there is no room left or above');
  for (const [x, y] of [[600, 400], [100, 400], [100, 30], [20, 20], [1000, 760]]) {
    const p = palettePlace(x, y, w, h, W, H);
    const inside = x >= p.left && x <= p.left + w && y >= p.top && y <= p.top + h;
    assert.equal(inside, false, `not under the tip at ${x},${y}`);
    assert.ok(p.left >= 8 && p.top >= 0 && p.left + w <= W, 'on screen');
  }
  assert.equal(near({ left: 0, top: 0, right: 100, bottom: 40 }, 110, 50), true);
  assert.equal(near({ left: 0, top: 0, right: 100, bottom: 40 }, 200, 50), false);
});

test('a pinch the browser cancels is never an undo', () => {
  const f = new FingerTaps();
  f.down(1, 0, 0, 0); f.down(2, 50, 0, 20);
  f.cancel(1);
  assert.equal(f.cancel(2), null);
  f.down(1, 0, 0, 1000); f.down(2, 50, 0, 1020); f.up(1, 1100);
  assert.equal(f.up(2, 1110), 'undo');
});

test('live previews retain both ends without pressure, including a one-point mark', () => {
  const points = Array.from({ length: 12000 }, (_, i) => [i * .2, i % 53, .9]);
  const line = previewPoints(points);
  assert.equal(line.length, 256);
  assert.deepEqual(line[0], [0,0]);
  assert.deepEqual(line.at(-1),points.at(-1)!.slice(0,2));
  assert.deepEqual(previewPoints([[4,5,.3]]), [[4,5]]);
  assert.equal(points[0].length,3);
  assert.ok(JSON.stringify(line).length < 14000);
});

test('reject malformed or remote paint in a relayed stroke', () => {
  const st = { id:'stamp', tool:'hl', color:'#f5c400', w:.8, s:'Refrein', o:1, k:'abc', p:[[1,-4]] };
  assert.ok(validPreview(st));
  for (const bad of [{p:[['x',4]]}, {color:'url(https://example.com)'}, {w:Infinity}, {p:[]}, {o:-1}, {p:Array(513).fill([0,1])}])
    assert.equal(validPreview({...st,...bad}),false);
});

test('E31: every pen colour has a dark-stage counterpart, the stored colour is the fallback', async () => {
  const { inkKey, inkPaint, PEN_COLORS } = await import('./inkpen.ts');
  assert.deepEqual(PEN_COLORS.map(c => inkKey('pen', c)), ['0', '1', '2', '3']);
  assert.equal(inkKey('pen', '#1D1A17'), '0');
  assert.equal(inkKey('pen'), '1');
  assert.equal(inkKey('hl', '#f5c400'), 'hl');
  assert.equal(inkKey('pen', '#20409a'), '2', 'a dark blue from elsewhere takes the blue pen');
  assert.equal(inkKey('pen', '#ffe080'), '', 'a light colour reads as it is');
  assert.equal(inkKey('pen', 'red'), '');
  assert.equal(inkPaint('pen', '#2e8b57'), 'var(--ak-ink-3,#2e8b57)');
  assert.equal(inkPaint('hl'), 'var(--ak-ink-hl,#f5c400)');
  assert.equal(inkPaint('pen', '#ffe080'), '#ffe080');
});

test('pens in a one-hue stage light: each pen keeps its own line pattern (M59)', async () => {
  const { inkDash, PEN_COLORS } = await import('./inkpen.ts');
  const dashes = PEN_COLORS.map(c => inkDash('pen', c, 2));
  // The default pen stays solid; the other three each get a pattern of their own.
  assert.equal(inkDash('pen', undefined, 2), '');
  assert.equal(dashes[1], '');
  assert.equal(new Set(dashes).size, 4);
  // The pattern scales with the stroke, so a thick and a thin line read alike.
  assert.deepEqual(inkDash('pen', PEN_COLORS[2], 4).split(' ').map(Number), dashes[2].split(' ').map(n => Number(n) * 2));
  // A gap is wider than the round cap, so it stays visible.
  for (const d of dashes.filter(Boolean)) for (const [i, n] of d.split(' ').map(Number).entries()) if (i % 2) assert.ok(n > 2 * 1.5, d);
  // The highlighter and a light colour from outside the palette keep a solid line.
  assert.equal(inkDash('hl', undefined, 2), '');
  assert.equal(inkDash('pen', '#ffeeaa', 2), '');
  // A dark colour from outside the palette takes the nearest pen's pattern, as it takes its counterpart.
  assert.equal(inkDash('pen', '#2a5aa0', 2), dashes[2]);
});
