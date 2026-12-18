import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stepOf, reasonNL, etaNL, stateNL, summaryNL } from './work.ts';

test('steps have a name and an explanation', () => {
  for (const k of ['probe', 'peaks', 'proxy', 'short', 'chapter', 'publish', 'parts', 'align', 'mclean', 'mprep', 'mstream']) {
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
