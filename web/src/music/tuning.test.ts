import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseTuning, useTuning, TUNINGS, byId } from './tuning.ts';
import { grips } from './grips.ts';

test('parses common ways to write a tuning', () => {
  const id = (s: string) => parseTuning(s).id;
  assert.equal(id(''), 'std');
  assert.equal(id('E standard'), 'std');
  assert.equal(id('Drop D'), 'dropd');
  assert.equal(id('D A D G B E'), 'dropd');
  assert.equal(id('DADGAD'), 'dadgad');
  assert.equal(id('Open G'), 'openg');
  assert.equal(id('Eb'), 'half');
  assert.equal(id('half step down'), 'half');
  assert.equal(id('halve toon omlaag'), 'half');
  assert.equal(id('Eb Ab Db Gb Bb Eb'), 'half');
  assert.equal(id('D G C F A D'), 'whole');
  assert.equal(parseTuning('C# F# B E G# C#').name, 'Anderhalve toon omlaag');
  assert.equal(parseTuning('C G D G B E').name, 'C G D G B E');
  assert.equal(id('nonsense'), 'std');
});

test('the library follows the tuning and comes back unchanged', () => {
  const std = JSON.stringify(grips(2, 'maj'));
  useTuning(byId('dropd'));
  const d = grips(2, 'maj');
  // Drop D: low string D sounds in a D chord; every grip uses only D chord tones.
  const MIDI = [38, 45, 50, 55, 59, 64];
  for (const g of d) for (let s = 0; s < 6; s++)
    if (g.c.f[s] >= 0) assert.ok([2, 6, 9].includes((MIDI[s] + g.c.f[s]) % 12), `${g.cap} string ${s}`);
  assert.ok(d.some(g => g.c.f[0] === 0), 'uses the open low D');
  useTuning(byId('openg'));
  assert.ok(grips(7, 'maj').some(g => g.c.f.join() === '0,0,0,0,0,0'), 'open G strummed open');
  useTuning(TUNINGS[0]);
  assert.equal(JSON.stringify(grips(2, 'maj')), std);
});
