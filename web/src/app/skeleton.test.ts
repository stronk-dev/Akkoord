import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SHAPES, shapeFor, skeletonHtml } from './skeleton.ts';

const BAND_PAGES = ['liedjes', 'setlijsten', 'planner', 'oefenen', 'opnames', 'repetitie', 'overleg', 'scene', 'band', 'ik', 'agenda', 'beheer'];

test('every band page has a shape with a title and blocks', () => {
  for (const v of BAND_PAGES) {
    const s = SHAPES[v];
    assert.ok(s, v);
    assert.ok(s.title && s.main.length > 0, v);
  }
  assert.equal(shapeFor('nope'), SHAPES.liedjes);
});

test('shapes follow the real pages', () => {
  assert.ok(SHAPES.liedjes.side > 0 && SHAPES.liedjes.main.some(b => b.k === 'sheet'));
  assert.ok(SHAPES.planner.main.some(b => b.k === 'grid'));
  assert.ok(SHAPES.opnames.main.some(b => b.k === 'wave'));
  assert.ok(SHAPES.setlijsten.main.some(b => b.k === 'rows'));
});

test('markup: only placeholder blocks, deterministic, no text', () => {
  for (const v of BAND_PAGES) {
    const h = skeletonHtml(v);
    assert.equal(h, skeletonHtml(v));
    assert.ok((h.match(/class="sk /g) ?? []).length >= 8, v);
    assert.equal(h.replace(/<[^>]*>/g, '').trim(), '', v);
  }
  assert.match(skeletonHtml('liedjes'), /class="skside"/);
  assert.doesNotMatch(skeletonHtml('planner'), /class="skside"/);
});
