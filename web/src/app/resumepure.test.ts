import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readSpot, writeSpot, resumeKey, worthKeeping, RESUME_AGE } from './resumepure.ts';

const now = 50 * 864e5;
test('the resume key is per band and member', () => {
  assert.equal(resumeKey('4.17'), 'akkoord.resume.4.17');
});
test('a spot reads back with only its known fields', () => {
  const raw = JSON.stringify({ rec: { id: 3, name: 'Take', t: 72.4, at: now - 1000, url: '/x' }, along: { song: 8, title: 'Lied', section: 'Refrein', source: 'metro', t: 30, at: now - 5 }, extra: 1 });
  assert.deepEqual(readSpot(raw, now), { rec: { id: 3, name: 'Take', t: 72.4, at: now - 1000 }, along: { song: 8, title: 'Lied', section: 'Refrein', source: 'metro', t: 30, at: now - 5 } });
});
test('a stale, broken or foreign value offers nothing', () => {
  assert.deepEqual(readSpot(JSON.stringify({ rec: { id: 3, name: 'x', t: 9, at: now - RESUME_AGE - 1 } }), now), {});
  assert.deepEqual(readSpot('{', now), {});
  assert.deepEqual(readSpot(null, now), {});
  assert.deepEqual(readSpot(JSON.stringify({ rec: { id: '3', t: 9, at: now } }), now), {});
});
test('nothing left: the key goes', () => {
  assert.equal(writeSpot({}), null);
  assert.equal(writeSpot({ rec: { id: 1, name: '', t: 5, at: 1 } }), '{"rec":{"id":1,"name":"","t":5,"at":1}}');
});
test('worth keeping: past the first seconds, not at the end', () => {
  assert.ok(!worthKeeping(1, 60));
  assert.ok(worthKeeping(14, 60));
  assert.ok(!worthKeeping(58.5, 60));
  assert.ok(worthKeeping(14, 0));
});
