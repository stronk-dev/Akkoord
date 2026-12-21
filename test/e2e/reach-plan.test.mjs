import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogue, changedJourneys, combine, partition, selection } from './reach-plan.mjs';

const all = catalogue();
const map = readFileSync(new URL('./map.txt', import.meta.url), 'utf8');

test('both reach lanes preserve the full ordered catalogue, including the admin without a band', () => {
  const lanes = partition(all);
  assert.equal(lanes.length, 2);
  assert.ok(all.length >= 337);
  const parts = lanes.map((journeys, i) => ({ journeys, shard: String(i), pageErrors: [], peakMiB: 500 }));
  assert.deepEqual(combine(all, parts).journeys, all);
  assert.throws(() => combine(all, parts.slice(1)), /Missing/);
  assert.throws(() => combine(all, [...parts, parts[0]]), /duplicate/);
  const single = selection(all, ['adm-no-band']);
  assert.equal(single.length, 1);
  assert.equal(single[0].persona, 'beheerzonderband');
  assert.deepEqual(partition(single), [single]);
  assert.ok(selection(all, ['beheerzonderband']).includes(single[0]));
  assert.throws(() => selection(all, ['nonexistent']), /Unknown/);
});

test('screen selection narrows known changes and falls back on unknown changes', () => {
  const pick = (...scripts) => changedJourneys(all, [['file', scripts]], map);
  assert.ok(pick('adminnoband').some(j => j.id === 'adm-no-band'));
  assert.ok(pick('recfind').some(j => j.id === 'lid-session'));
  assert.ok(pick('recfind').length < all.length);
  assert.equal(pick('unmapped'), all);
  assert.equal(pick('ALL'), all);
  assert.deepEqual(pick('none', '(generated file)'), []);
});
