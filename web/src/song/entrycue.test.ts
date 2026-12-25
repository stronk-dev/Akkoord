import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sectionHeads, entryOf, setEntry } from './entrycue.ts';
import { parseSong } from './parse.ts';

const SONG = 'Title: T\n[Couplet]\nla\n[Refrein]\nla la\n[Couplet]\nla\n[Refrein]\nla la\n';

test('sections are listed in order, repeats counted', () => {
  assert.deepEqual(sectionHeads(SONG).map(h => [h.name, h.n]), [['Couplet', 1], ['Refrein', 1], ['Couplet', 2], ['Refrein', 2]]);
});

test('Inzet writes one entry note at the chosen section and reads it back', () => {
  const a = setEntry(SONG, 'Bas', 3);
  assert.equal(a, 'Title: T\n[Couplet]\nla\n[Refrein]\nla la\n[Couplet]\nla\n[Refrein]\n> Bas: valt in\nla la\n');
  assert.equal(entryOf(a, 'bas'), 3);
  assert.equal(entryOf(a, 'Toetsen'), -1);
  // Moving it leaves one line; choosing none removes it.
  const b = setEntry(a, 'Bas', 1);
  assert.equal(b.match(/valt in/g)?.length, 1);
  assert.equal(entryOf(b, 'Bas'), 1);
  assert.equal(setEntry(b, 'Bas', -1), SONG);
  assert.equal(setEntry(a, 'Bas', 3), a);
  // It is an ordinary note on the sheet: no lane, no voice, no warning.
  const s = parseSong(a);
  assert.deepEqual(s.sections[3].lines[0], { kind: 'note', text: 'Bas: valt in' });
  assert.deepEqual(s.warnings, []);
});
