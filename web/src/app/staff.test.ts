import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as st from './staff.ts';

test('golden signs: heads, stems, rests, marks, bars', () => {
  assert.equal(st.head(10, 20), '<ellipse cx="10" cy="20" rx="6" ry="4.6" transform="rotate(-20 10 20)" fill="var(--st-ink)" stroke="var(--st-ink)" stroke-width="1.8"/>');
  assert.equal(st.head(10, 20, { open: true, fill: 'var(--st-kl)' }), '<ellipse cx="10" cy="20" rx="6" ry="4.6" transform="rotate(-20 10 20)" fill="none" stroke="var(--st-kl)" stroke-width="1.8"/>');
  assert.ok(st.head(1, 2, { dash: '2 2' }).includes('stroke-dasharray="2 2"') && st.head(1, 2, { dash: '2 2' }).includes('fill="none"'), 'a dashed head is open');
  assert.equal(st.stem(16, 20, 22), '<line x1="16" y1="20" x2="16" y2="-2" stroke="var(--st-ink)" stroke-width="1.6"/>');
  assert.equal(st.restQ(10, 30), '<path d="M7 16 l6 7 l-5 5 l6 7 c-5 -2 -8 1 -4 5" fill="none" stroke="var(--st-mut)" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>');
  assert.equal(st.restWhole(20, 10), '<rect x="14" y="10" width="12" height="5.4" fill="var(--st-mut)"/>');
  const mr = st.multiRest(10, 50, 30, 8);
  assert.ok(mr.includes('<rect x="10" y="27.4" width="40" height="5.2"') && mr.includes('>8</text>'), 'multi-bar rest with its count');
  assert.ok(st.rehearsalMark(20, 20, 'B', undefined, true).includes('fill="var(--bg)">B</text>'), 'a filled mark has its letter in the background colour');
  assert.equal(st.finalBar(100, 0, 40), '<line x1="95" y1="0" x2="95" y2="40" stroke="var(--st-ink)" stroke-width="1.2"/><line x1="100" y1="0" x2="100" y2="40" stroke="var(--st-ink)" stroke-width="3.4"/>');
  assert.ok(st.playhead(50, 10, 40).startsWith('<g class="st-now"><line x1="50" y1="10" x2="50" y2="40"'));
  assert.equal(st.fermata(12, 9.5), '<path d="M5 9.5 a7 7 0 0 1 14 0" fill="none" stroke="var(--st-ink)" stroke-width="1.6"/><circle cx="12" cy="7.9" r="1.6" fill="var(--st-ink)"/>');
  assert.equal(st.ring(4.44, 8, 3.26, 'var(--st-oef)'), '<circle cx="4.4" cy="8" r="3.3" fill="none" stroke="var(--st-oef)" stroke-width="1.8"/>');
  assert.equal(st.caesura(30, 40), '<path d="M25 40 l5 -12 M31 40 l5 -12" fill="none" stroke="var(--st-ink)" stroke-width="2" stroke-linecap="round"/>');
  assert.equal((st.lines(0, 100, 10, 6).match(/<line/g) ?? []).length, 5);
  assert.ok(st.lines(0, 100, 10, 6).includes('y1="34"'), 'five lines, the last four spaces down');
});

test('a key signature: two sharps for Bm, two flats for Bb, none for C', () => {
  const bm = st.keySig(0, 10, 6, 'Bm'), bb = st.keySig(0, 10, 6, 'Bb'), c = st.keySig(0, 10, 6, 'C');
  assert.equal((bm.svg.match(/<g stroke=/g) ?? []).length, 2);
  assert.equal((bb.svg.match(/<g fill="none"/g) ?? []).length, 2);
  assert.equal(bm.w, 15);
  assert.deepEqual(c, { svg: '', w: 0 });
  assert.deepEqual(st.keySig(0, 0, 6, 'snel'), { svg: '', w: 0 });
  // F♯ on the top line, C♯ a fourth lower (three steps of half a space).
  assert.ok(bm.svg.includes('y1="3.5" x2="-1" y2="16.5"') && bm.svg.includes('y1="12.5" x2="6.5" y2="25.5"'), bm.svg);
});

test('every visual has a name in words; colours are tokens; motion is gated', () => {
  const s = st.staffSvg(100, 40, 'Zoutwater: 3 van de laatste 8 avonden', st.head(5, 5));
  assert.ok(s.startsWith('<svg viewBox="0 0 100 40" width="100" height="40" role="img" aria-label="Zoutwater: 3 van de laatste 8 avonden"'));
  assert.ok(s.includes('<title>Zoutwater: 3 van de laatste 8 avonden</title>'));
  assert.ok(st.staffSvg(1, 1, 'a "b" <c>', '').includes('aria-label="a &quot;b&quot; &lt;c&gt;"'), 'the words are escaped');
  for (const k of ['klaar', 'oefenen', 'suggestie', 'uitzoeken']) assert.match(st.statusColour(k), /^var\(--st-/);
  assert.equal(st.statusColour('iets'), 'var(--st-mut)');
  assert.match(st.STAFF_CSS, /:root\{--st-ink:var\(--ink\)/);
  assert.match(st.STAFF_CSS, /light-dark\(/, 'the green has a dark variant');
  assert.match(st.STAFF_CSS, /\[data-motion=on\] \.st-draw/);
  assert.match(st.STAFF_CSS, /prefers-reduced-motion:reduce\)\{\[data-motion\] \.st-draw\{animation:none/);
  assert.equal(st.motion(false), 'off');
  assert.equal(st.motion(), 'on', 'no matchMedia in node: allowed');
  for (const sign of [st.head(1, 1), st.restQ(1, 1), st.multiRest(1, 9, 1, 3), st.sharp(1, 1, 4), st.flat(1, 1, 4), st.finalBar(9, 0, 9), st.caesura(5, 5)])
    assert.ok(!/#[0-9a-f]{3,6}\b/i.test(sign), 'no fixed colour in a sign: ' + sign.slice(0, 40));
});
