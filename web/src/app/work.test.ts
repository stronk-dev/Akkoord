import { test } from 'node:test';
import assert from 'node:assert/strict';
import { processingRows, partsStep, stepOf, reasonNL, etaNL, stateNL, summaryNL } from './work.ts';

test('steps have a name and an explanation', () => {
  for (const k of ['probe', 'peaks', 'proxy', 'rlow', 'short', 'chapter', 'publish', 'parts', 'align', 'mclean', 'mprep', 'mstream']) {
    const s = stepOf(k, 'video');
    assert.ok(s.name && s.tip, k);
  }
  assert.equal(stepOf('mprep', 'photo').name, 'Foto klaarmaken');
});

test('reasons in plain Dutch', () => {
  assert.equal(reasonNL('decode'), 'het bestand kon niet gelezen worden');
  assert.equal(reasonNL('timeout'), 'duurde te lang');
  assert.equal(reasonNL(undefined), 'er ging iets mis');
});

test('estimates are rounded words, or nothing', () => {
  assert.equal(etaNL(undefined), '');
  assert.equal(etaNL(60), '± 1 min');
  assert.equal(etaNL(300), '± 5 min');
  assert.equal(etaNL(7200), '± 2 uur');
});

test('state lines', () => {
  assert.equal(stateNL({ id: 1, kind: 'peaks', state: 'running', progress: 0.4, eta_s: 120 }), 'Bezig 40 % · nog ± 2 min');
  assert.equal(stateNL({ id: 1, kind: 'peaks', state: 'running', progress: 0.4 }), 'Bezig 40 %');
  assert.equal(stateNL({ id: 1, kind: 'proxy', state: 'queued', progress: 0, eta_s: 300 }), 'Wacht · klaar over ± 5 min');
  assert.equal(stateNL({ id: 1, kind: 'proxy', state: 'queued', progress: 0, held: true, eta_s: 300 }), 'Wacht tot de verwerking weer beschikbaar is');
  assert.equal(stateNL({ id: 1, kind: 'proxy', state: 'failed', progress: 0, reason: 'decode' }), 'Mislukt: het bestand kon niet gelezen worden');
  assert.equal(stateNL({ id: 1, kind: 'proxy', state: 'done', progress: 1 }), 'Klaar');
  assert.equal(summaryNL([{ id: 1, kind: 'a', state: 'running', progress: 0 }, { id: 2, kind: 'b', state: 'queued', progress: 0 }, { id: 3, kind: 'c', state: 'failed', progress: 0 }]), '2 bezig, 1 mislukt');
  assert.equal(summaryNL([{ id: 1, kind: 'a', state: 'done', progress: 1 }]), 'klaar');
});

test('the processing list uses the authorised Sporen status and distinct timing steps', () => {
  const hidden = { available: false, retry: false, progress: 0 };
  assert.equal(partsStep({ ...hidden, state: 'queued' }), undefined);
  assert.equal(partsStep({ ...hidden, available: true, state: 'deferred' }), undefined);
  assert.equal(partsStep({ ...hidden, state: 'ready' })?.state, 'done');
  assert.equal(partsStep({ ...hidden, state: 'failed' })?.retry, false);
  assert.equal(partsStep({ ...hidden, state: 'failed', available: true, retry: true })?.retry, true);
  assert.equal(stateNL(partsStep({ ...hidden, available: true, state: 'running', progress: .5 })!), 'Bezig 50 %');
  assert.equal(stepOf('align').name, 'Timing inschatten');
  assert.equal(stepOf('align-vocal').name, 'Timing inschatten met zang');
});

test('one line groups matching timing results without masking failures or other passes', () => {
  const mix = { id: 1, kind: 'align', state: 'done' as const, progress: 1 };
  const rows = processingRows([mix, { ...mix, id: 2 }, { ...mix, id: 3, state: 'failed' }, { ...mix, id: 4, kind: 'align-vocal' }]);
  assert.deepEqual(rows.map(x => [x.step.id, x.count]), [[1, 2], [3, 1], [4, 1]]);
});
