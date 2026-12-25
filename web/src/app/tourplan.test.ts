import test from 'node:test';
import assert from 'node:assert/strict';
import { anchorGone, counter, nextPresent, resumeAt, placeCard, overlaps, forward, forYou, nextChapter, union, shadePath } from './tourplan.ts';

test('the counter counts only the steps that are there (round 1 counted a skipped step)', () => {
  const present = [true, false, true];
  assert.deepEqual(counter(present, 0), { n: 1, total: 2 });
  assert.deepEqual(counter(present, 2), { n: 2, total: 2 });
  assert.equal(nextPresent(present, 0, 1), 2);
  assert.equal(nextPresent(present, 2, -1), 0);
  assert.equal(nextPresent(present, 2, 1), -1);
  assert.equal(nextPresent(present, 0, -1), -1);
});

test('resume lands on the stored step, or the next one there', () => {
  assert.equal(resumeAt([true, true, true], 1), 1);
  assert.equal(resumeAt([true, false, true], 1), 2);
  assert.equal(resumeAt([true, true, false], 2), 1);
  assert.equal(resumeAt([true, true], 7), 1);
});

const phone = { w: 390, h: 844, top: 56, bottom: 780 };
const desk = { w: 1440, h: 900, top: 44, bottom: 900 };

test('on a phone the card sits at the bottom, at most 45 %, and never over the ring', () => {
  const card = { w: 374, h: 600 };
  const upper = { left: 20, top: 120, width: 200, height: 44 };
  const p = placeCard(phone, upper, card, true);
  assert.equal(p.height, Math.round(844 * 0.45));
  assert.equal(p.top + p.height, phone.bottom - 8);
  assert.ok(!overlaps(p, upper));
  // The ring in the lower half (the phone bar): the card moves up.
  const bar = { left: 0, top: 780, width: 390, height: 64 };
  const q = placeCard(phone, bar, card, true);
  assert.equal(q.top, phone.top + 8);
  assert.ok(!overlaps(q, bar));
});

test('on a desk the card is 360 px beside the ring, pointing at it', () => {
  const rail = { left: 0, top: 60, width: 88, height: 800 };
  const r = placeCard(desk, rail, { w: 360, h: 260 }, false);
  assert.equal(r.side, 'left');
  assert.equal(r.width, 360);
  assert.ok(r.left >= 88 && !overlaps(r, rail));
  const avatar = { left: 1380, top: 6, width: 50, height: 40 };
  const a = placeCard(desk, avatar, { w: 360, h: 260 }, false);
  assert.equal(a.side, 'right');
  assert.ok(!overlaps(a, avatar) && a.top >= desk.top);
  const wide = { left: 100, top: 100, width: 1240, height: 200 };
  const b = placeCard(desk, wide, { w: 360, h: 260 }, false);
  assert.equal(b.side, 'top');
  assert.ok(!overlaps(b, wide));
  // A notch or rounded corner: the card stays inside the safe area.
  const safe = placeCard({ ...desk, w: 844, h: 390, top: 44, bottom: 369, left: 48, right: 796 }, { left: 700, top: 60, width: 60, height: 40 }, { w: 360, h: 200 }, false);
  assert.ok(safe.left >= 56 && safe.left + safe.width <= 788, JSON.stringify(safe));
});

test('Sla over until tried, then Volgende; Klaar at the end', () => {
  assert.equal(forward('kijk', false, false), 'next');
  assert.equal(forward('probeer', false, false), 'skip');
  assert.equal(forward('probeer', true, false), 'next');
  assert.equal(forward('probeer', false, true), 'skip');
  assert.equal(forward('kijk', false, true), 'done');
});

test('Voor jou keeps the server order of the chapters this client has', () => {
  const order = ['akkoord', 'liedjes', 'band', 'plannen'];
  const have = new Set(['akkoord', 'plannen', 'server']);
  assert.deepEqual(forYou(order, have), ['akkoord', 'plannen']);
  assert.equal(nextChapter(order, have, new Set(), 'akkoord'), 'plannen');
  assert.equal(nextChapter(order, have, new Set(['plannen']), 'akkoord'), '');
  assert.equal(nextChapter(order, have, new Set(), 'server'), 'akkoord');
});

test('one ring around several chips, and a shade with a hole per ring', () => {
  assert.deepEqual(union([{ left: 10, top: 10, width: 20, height: 10 }, { left: 15, top: 40, width: 30, height: 10 }]), { left: 10, top: 10, width: 35, height: 40 });
  assert.equal(union([]), null);
  assert.equal(shadePath(100, 50, [{ left: 10, top: 10, width: 20, height: 10 }], 0), 'M0 0H100V50H0Z M10 10h20v10h-20Z');
});

test('holes that overlap (the ring and the control to try, a menu it opened) stay open: even-odd would fill them again', () => {
  const ring = { left: 10, top: 10, width: 20, height: 10 };
  assert.equal(shadePath(100, 50, [ring, ring], 0), 'M0 0H100V50H0Z M10 10h20v10h-20Z');
  assert.equal(shadePath(100, 50, [ring, { left: 25, top: 15, width: 20, height: 10 }], 0), 'M0 0H100V50H0Z M10 10h35v15h-35Z');
  // Apart they stay two holes; a hole padded into another one joins it.
  assert.equal(shadePath(100, 50, [ring, { left: 60, top: 10, width: 10, height: 10 }], 0), 'M0 0H100V50H0Z M10 10h20v10h-20Z M60 10h10v10h-10Z');
  assert.equal(shadePath(100, 50, [ring, { left: 36, top: 10, width: 10, height: 10 }], 4), 'M0 0H100V50H0Z M6 6h44v18h-44Z');
});

test('a late control on a slow device is not called absent while the page still loads (M71)', () => {
  // Before its own wait: never absent.
  assert.equal(anchorGone({ elapsed: 1000, wait: 2500, reads: 0, quietFor: 1000 }), false);
  // After the wait, a read still in flight or the page still drawing: keep looking.
  assert.equal(anchorGone({ elapsed: 4000, wait: 2500, reads: 1, quietFor: 3000 }), false);
  assert.equal(anchorGone({ elapsed: 4000, wait: 2500, reads: 0, quietFor: 100 }), false);
  // After the wait and still: absent.
  assert.equal(anchorGone({ elapsed: 2600, wait: 2500, reads: 0, quietFor: 600 }), true);
  // A page that never settles: absent at the cap, and a step's longer own wait wins over the cap.
  assert.equal(anchorGone({ elapsed: 12000, wait: 2500, reads: 2, quietFor: 0 }), true);
  assert.equal(anchorGone({ elapsed: 12000, wait: 20000, reads: 0, quietFor: 9000 }), false);
});
