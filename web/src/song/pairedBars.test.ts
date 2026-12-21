import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { repeatedGrid } from './pairedBars.ts';
import { tokenize } from './chord.ts';
import { gridLine } from './gridline.ts';
import { buildProposal, applyProposal } from './proposal.ts';

const pair = ['Am           F', 'Onder aan de kade', '   Dm          E', 'de lampen gaan uit'];
const text = ['Title: Oever', 'Time: 4/4', '', '[Intro]', '| Am | F | Dm | E |', '',
  ...Array.from({ length: 5 }, (_, i) => [`[Couplet ${i+1}]`, ...pair, ...pair, '']).flat(),
  '[Brug]', 'E', 'De klok staat stil', '  Dm', 'de deur is dicht', '', '[Slot]', 'F', 'Tot morgen', ''].join('\r\n');

test('a written intro and 23 chord lines above words offer 23 optional row edits', () => {
  const p = buildProposal(text);
  assert.equal(p.changes.length, 23);
  const group = repeatedGrid(parseSong(text), p.changes)!;
  assert.equal(group.repeats, 10);
  assert.equal(group.ids.length, 20);
  assert.equal(repeatedGrid(parseSong(text.replace('| Am | F |','| Am F |')), p.changes), undefined);
  const part = applyProposal(p, new Map(group.ids.map(id => [id, true])));
  assert.ok(part.includes('[Brug]\r\nE\r\n'));
  assert.equal(buildProposal(part).changes.length, 3);
  assert.ok(p.changes.every(c => c.level === 'Nakijken' && !c.take && c.paired));
  assert.equal(applyProposal(p), text);
  const out = applyProposal(p, new Map(p.changes.map(c => [c.id, true])));
  const before = text.split('\r\n'), after = out.split('\r\n');
  const anchors = (line: string) => tokenize(line).filter(t => t.chord).map(t => [t.chord, t.col]);
  assert.equal(after.length, before.length);
  for (const [i, line] of before.entries()) {
    const change = p.changes.find(c => c.from === i);
    if (!change) { assert.equal(after[i], line); continue }
    assert.ok(after[i].includes('|'));
    assert.equal(change.to, i+1);
    assert.deepEqual(anchors(after[i]), anchors(line));
    assert.equal(gridLine(after[i])?.measures.length, anchors(line).length);
    assert.equal(gridLine(after[i])?.pickup, false);
  }
  assert.equal(buildProposal(out).changes.length, 0);
  assert.equal(buildProposal(text, { sections:[0] }).changes.length, 0);
  assert.equal(buildProposal(text, { sections:[1] }).changes.length, 4);
  assert.equal(buildProposal(text, { rows:[7, 9] }).changes.length, 1);
});

test('tight or decorated rows stay intact and a mixed proposal can include paired chords', () => {
  const base = '[Couplet]\nC G\nKorte dag\nAm  D7\nWolken boven ons\nG  (stop)  D\nEven wachten\n| Em | D |\nNog een dag\n';
  const p = buildProposal(base);
  assert.equal(p.pairedSkipped, 2);
  assert.deepEqual(p.changes.map(c => c.after), [['Am| D7']]);
  const mixed = '[Intro]\nAm D7\n\n'+base;
  assert.equal(buildProposal(mixed).pairedOffer, 1);
  const q = buildProposal(mixed, {}, { includePaired:true });
  assert.equal(q.changes.filter(c => c.paired).length, 1);
  assert.equal(applyProposal(q, new Map(q.changes.filter(c => c.paired).map(c => [c.id,true]))), mixed.replace('Am  D7','Am| D7'));
});
