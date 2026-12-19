import { test } from 'node:test';
import assert from 'node:assert/strict';
import { thumbSvg } from './thumbwave.ts';

test('thumbSvg: nothing without bins', () => {
  assert.equal(thumbSvg(undefined), '');
  assert.equal(thumbSvg([]), '');
});

test('thumbSvg: one mirrored bar per bin, silence still a hairline', () => {
  const s = thumbSvg([0, 99, 200], 'x');
  assert.match(s, /^<svg class="x" viewBox="0 0 8 24"/);
  assert.equal((s.match(/<rect /g) ?? []).length, 3);
  assert.match(s, /<rect x="0" y="11" width="2" height="2"/); // 0 → a 1px half bar
  assert.match(s, /<rect x="3" y="0" width="2" height="24"/); // 99 → full height
  assert.match(s, /<rect x="6" y="0" width="2" height="24"/); // clamped
  assert.match(s, /aria-hidden="true"/);
});
