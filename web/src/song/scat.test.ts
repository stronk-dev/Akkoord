// The server's scat text (internal/scat, golden files in testdata/scat) must
// parse into the same structure as the song it came from: same sections, same
// chords in the same pairs, same line kinds; only lyrics and notes differ.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, type Line } from './parse.ts';
import { tokenize } from './chord.ts';
import { partCue } from './cues.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata');
const scatDir = join(root, 'scat');
const inputs = [
  ...readdirSync(scatDir).filter(f => f.endsWith('.txt') && !f.endsWith('.scat.txt')).map(f => join(scatDir, f)),
  ...readdirSync(join(root, 'songs')).filter(f => f.endsWith('.txt')).map(f => join(root, 'songs', f)),
];

// Who sings a line survives (W79, W85): the roles, and each singer by first appearance.
const voiceShape = () => {
  const names = new Map<string, number>();
  return (l: Line) => ('voice' in l && l.voice ? l.voice.map(v => v.startsWith('name:') ? 'n' + (names.get(v) ?? names.set(v, names.size + 1).get(v)) : v).join('+') : '');
};
const shapeWith = (voice: (l: Line) => string) => (l: Line) => (l.kind === 'pair' || l.kind === 'chords'
  ? `${l.kind}:${tokenize(l.chords).filter(t => t.chord).map(t => t.text).join(' ')}`
  : l.kind) + (voice(l) ? '@' + voice(l) : '');
// A part cue is band text and goes along as written (W85): who sings, the keys sound.
const bandCue = (l: Line) => l.kind === 'note' && !!partCue(l.text);

test('scat goldens parse like their source', () => {
  assert.ok(inputs.length >= 6);
  for (const f of inputs) {
    const name = f.split('/').pop()!.replace(/\.txt$/, '');
    const src = parseSong(readFileSync(f, 'utf8'));
    const out = parseSong(readFileSync(join(scatDir, name + '.scat.txt'), 'utf8'));
    assert.equal(out.title, src.title, name);
    assert.deepEqual(out.order, src.order, name);
    assert.deepEqual(out.chords, src.chords, name);
    assert.deepEqual(out.grips, src.grips, name);
    assert.equal(out.meta.notes, undefined, name);
    assert.equal(out.meta.credits, undefined, name);
    assert.equal(out.meta.link, undefined, name);
    for (const k of ['isrc', 'musicbrainz', 'sources', 'cover']) assert.equal(out.meta[k], undefined, name + ' ' + k);
    assert.equal(out.linkLabels, undefined, name);
    assert.deepEqual(out.sections.map(s => s.name), src.sections.map(s => s.name), name);
    const sa = shapeWith(voiceShape()), sb = shapeWith(voiceShape());
    src.sections.forEach((s, i) => {
      // Dropped notes may leave a blank behind; blanks aside, every line keeps its kind and voice.
      const a = s.lines.filter(l => (l.kind !== 'note' || bandCue(l)) && l.kind !== 'blank').map(sa);
      const b = out.sections[i].lines.filter(l => l.kind !== 'blank').map(sb);
      assert.deepEqual(b, a, `${name} [${s.name}]`);
      assert.ok(out.sections[i].lines.every(l => l.kind !== 'note' || bandCue(l)), name);
    });
  }
});
