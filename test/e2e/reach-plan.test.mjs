import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { catalogue, changedJourneys, combine, partition, selection } from './reach-plan.mjs';
import { checkPath } from './reach-journeys.mjs';

const all = catalogue();
const map = readFileSync(new URL('./map.txt', import.meta.url), 'utf8');

test('both reach lanes preserve the full ordered catalogue, including the admin without a band', () => {
  const lanes = partition(all);
  assert.equal(lanes.length, 2);
  assert.ok(all.length >= 337);
  const parts = lanes.map((journeys, i) => ({ journeys: journeys.map(result), shard: String(i), pageErrors: [], peakMiB: 500 }));
  const report = combine(all, parts);
  assert.deepEqual(report.journeys, all.map(result));
  assert.equal(report.exclusions, all.filter(j=>j.noPath).length);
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

function result(j) {
  const results = {};
  if (!j.noPath) for (const w of [390,1440]) {
    results['start-'+w] = {ok:true};
    if (j.trigger) results['trigger-'+w] = {ok:true};
  }
  return {id:j.id, noPath:j.noPath, none:j.none, results};
}

test('each exclusion has a one-line reason, separate from a real route', () => {
  const route = {steps:[], goal:'#answer'};
  checkPath('link', route);
  checkPath('device', {noPath:'Needs a second device'});
  for (const bad of [{}, {none:'silent'}, {noPath:''}, {noPath:'  '}, {noPath:'two\nlines'},
      {noPath:true}, {...route,noPath:'already measured'}, {steps:[],goal:' '}, {...route,trigger:{kind:'bell'}}])
    assert.throws(()=>checkPath('gap',bad), /journey gap/);
  const waiting = all.find(j=>j.id==='wacht-status');
  assert.ok(waiting.goal && !waiting.noPath);
});

test('missing widths, silent exclusions and invented measurements fail integration', () => {
  const path = all.find(j=>j.trigger), gap = all.find(j=>j.noPath);
  const submit = (j,row) => combine([j],[{journeys:[row],pageErrors:[]}]);
  const partial = result(path);
  delete partial.results['trigger-390'];
  assert.throws(()=>submit(path,partial), /measurements/);
  assert.throws(()=>submit(path,{...result(path),results:{}}), /measurements/);
  assert.throws(()=>submit(path,{...result(path),noPath:'skipped'}), /exclusion/);
  assert.throws(()=>submit(gap,{...result(gap),noPath:undefined}), /exclusion/);
  assert.throws(()=>submit(gap,{...result(gap),results:{'start-390':{ok:true}}}), /measurements/);
});
