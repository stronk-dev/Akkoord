import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSong } from './parse.ts';
import { renameSection, repeatSection, moveSection, duplicateSection } from './sectionedit.ts';

const SONG = `Title: Zomerregen
Key: Am

[Couplet 1 @0:12] rustig
Am        F
Regen op het dak
>> zacht

[Refrein]
F         G
Laat maar komen

[Brug]
Dm
Even stil

[Refrein @1:40]
`;

test('rename: this header gets the name and comment, a repeat follows by name, times stay', () => {
  const next = renameSection(SONG, 8, 'Chorus', 'vol gas')!;
  assert.match(next, /\n\[Chorus\] vol gas\nF/);
  assert.match(next, /\n\[Chorus @1:40\]\n/);
  assert.deepEqual(parseSong(next).sections.map(s => s.name), ['Couplet 1', 'Chorus', 'Brug', 'Chorus']);
});

test('rename keeps start times and can clear a comment', () => {
  const next = renameSection(SONG, 3, 'Couplet 1', '')!;
  assert.match(next, /\n\[Couplet 1 @0:12\]\nAm/);
  assert.equal(parseSong(next).sections[0].remark, undefined);
  assert.equal(renameSection(SONG, 3, 'Couplet 1', 'rustig'), null, 'nothing changed');
  assert.equal(renameSection(SONG, 4, 'X', ''), null, 'not a header');
  assert.equal(renameSection(SONG, 3, '  ', ''), null, 'a name is needed');
});

test('rename follows Order:', () => {
  const src = 'Title: T\nOrder: Couplet, Refrein, Couplet, Refrein\n\n[Couplet]\nAm\n\n[Refrein]\nF\n';
  const next = renameSection(src, 6, 'Chorus', '')!;
  assert.match(next, /^Order: Couplet, Chorus, Couplet, Chorus$/m);
  assert.deepEqual(parseSong(next).warnings, []);
});

test('repeat: an empty header after the section, or a second Order: entry', () => {
  const next = repeatSection(SONG, 8)!;
  assert.match(next, /Laat maar komen\n\n\[Refrein\]\n\n\[Brug\]/);
  assert.deepEqual(parseSong(next).sections.map(s => s.name), ['Couplet 1', 'Refrein', 'Refrein', 'Brug', 'Refrein']);
  const src = 'Title: T\nOrder: Couplet, Refrein\n\n[Couplet]\nAm\n\n[Refrein]\nF\n';
  assert.match(repeatSection(src, 6)!, /^Order: Couplet, Refrein, Refrein$/m);
  assert.equal(repeatSection(SONG, 4), null);
});

test('move: a section swaps with its neighbour, its notes travel with it', () => {
  const up = moveSection(SONG, 8, -1)!;
  assert.deepEqual(parseSong(up).sections.map(s => s.name), ['Refrein', 'Couplet 1', 'Brug', 'Refrein']);
  assert.match(up, /Key: Am\n\n\[Refrein\]\nF         G\nLaat maar komen\n\n\[Couplet 1 @0:12\] rustig\nAm        F\nRegen op het dak\n>> zacht\n\n\[Brug\]/);
  assert.equal(moveSection(up, 3, 1), SONG.replace(/\n$/, '\n'), 'moving back gives the original');
  const last = moveSection(SONG, 12, 1)!;
  assert.deepEqual(parseSong(last).sections.map(s => s.name), ['Couplet 1', 'Refrein', 'Refrein', 'Brug']);
  assert.equal(moveSection(SONG, 3, -1), null, 'the first section cannot go up');
  assert.equal(moveSection(SONG, 16, 1), null, 'the last cannot go down');
});

test('duplicate: a full copy after the section', () => {
  const next = duplicateSection(SONG, 8)!;
  assert.match(next, /\[Refrein\]\nF         G\nLaat maar komen\n\n\[Refrein\]\nF         G\nLaat maar komen\n\n\[Brug\]/);
  assert.equal(duplicateSection(SONG, 4), null);
});
