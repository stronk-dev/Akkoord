import test from 'node:test';
import assert from 'node:assert/strict';
import { chartParts, estimateKey, keyCheck, matchText, placeLoop, placeProgression, sectionKind, spread } from './progression.ts';
import { parseSong } from './parse.ts';
import { slotsOf } from './slots.ts';
import type { Progression } from './discovery.ts';
import { isChordLine } from './chord.ts';

// An invented chart in the catalogue's shape: parts with chords, no words.
const chart: Progression = {
  id: '4711', source: 'Chordonomicon', license: 'CC BY-NC 4.0', artist: 'Juni', title: 'Grijze middag', via: 'musicbrainz', match: 'waarschijnlijk',
  chords: ['G', 'G', 'D', 'Em', 'C', 'C', 'D', 'G', 'G', 'D', 'Em', 'C'],
  parts: [{ kind: 'intro', n: 1, chords: ['G'] }, { kind: 'verse', n: 1, chords: ['G', 'D', 'Em', 'C'] }, { kind: 'chorus', n: 1, chords: ['C', 'D', 'G'] }, { kind: 'verse', n: 2, chords: ['G', 'D', 'Em', 'C'] }],
};
const lyrics = 'Title: Grijze middag\nArtist: Juni\n\n[Couplet 1]\nOp de dijk staat de wind\nen de lucht is grijs\n\n[Refrein]\nWe gaan naar huis\n\n[Couplet 2]\nLangs het water\nnaar de stad\n';

test('section names map to the chart part kinds, in Dutch and English', () => {
  assert.deepEqual(['Couplet 2', 'Verse', 'Refrein', 'Chorus', 'Brug', 'Pre-chorus', 'Intro', 'Eigen naam'].map(sectionKind),
    ['verse', 'verse', 'chorus', 'chorus', 'bridge', '', 'intro', '']);
});

test('chords go over the lyric lines of the matching sections, never in a block at the end', () => {
  const { body, plan, unused } = placeProgression(lyrics, chart);
  const song = parseSong(body);
  assert.equal(song.meta['chord source'], 'Chordonomicon · 4711 · CC BY-NC 4.0');
  assert.deepEqual(plan.map(r => [r.section, r.part && r.part.kind + r.part.n, r.action, r.lines]),
    [['Couplet 1', 'verse1', 'over', 2], ['Refrein', 'chorus1', 'over', 1], ['Couplet 2', 'verse2', 'over', 2]]);
  assert.deepEqual(unused.map(p => p.kind), ['intro']);
  const verse = song.sections.find(s => s.name === 'Couplet 1')!;
  assert.deepEqual(verse.lines.filter(l => l.kind === 'pair').map(l => (l as { chords: string }).chords.trim().split(/\s+/)), [['G', 'D'], ['Em', 'C']]);
  // Every lyric line is kept word for word, and nothing follows the last section.
  for (const line of ['Op de dijk staat de wind', 'We gaan naar huis', 'naar de stad']) assert.ok(body.includes(line));
  assert.ok(!/\[Schema\]/.test(body));
  assert.equal(body.trimEnd().split('\n').at(-1), 'naar de stad');
});

test('a section that already has chords is left alone; a section without lyrics gets chord-only lines', () => {
  const body = 'Title: X\n\n[Couplet]\nG   D\nOp de dijk\n\n[Refrein]\n\n[Brug]\nZomaar\n';
  const { body: out, plan } = placeProgression(body, chart);
  assert.deepEqual(plan.map(r => r.action), ['kept', 'inserted', 'none']);
  assert.ok(out.includes('[Refrein]\nC   D   G'));
  assert.ok(out.includes('G   D\nOp de dijk'));
});

test('a song without lyrics gets the chart parts as sections with chord-only lines', () => {
  const { body } = placeProgression('Title: Leeg\nArtist: Juni\n', chart);
  const song = parseSong(body);
  assert.deepEqual(song.sections.map(s => s.name), ['Intro 1', 'Couplet 1', 'Refrein 1', 'Couplet 2']);
  assert.deepEqual(song.chords, ['G', 'D', 'Em', 'C']);
});

test('a chart without parts is one Schema; unnamed sections take the parts in order', () => {
  const flat = { ...chart, parts: undefined };
  assert.deepEqual(chartParts(flat).map(p => p.kind), ['schema']);
  const { plan } = placeProgression('Title: X\n\n[A]\nEen regel\n\n[B]\nNog een regel\n', chart);
  assert.deepEqual(plan.map(r => r.part?.kind + '' + r.part?.n), ['verse1', 'chorus1']);
});

test('spread: evenly in order, a short loop repeats per line', () => {
  assert.deepEqual(spread(['A', 'B', 'C', 'D'], 2), [['A', 'B'], ['C', 'D']]);
  assert.deepEqual(spread(['Am', 'F'], 4), [['Am'], ['F'], ['Am'], ['F']]);
});

test('key check: a chart in another key than the song is flagged, never shown as fine', () => {
  assert.equal(estimateKey(['Bm', 'F#', 'A', 'E', 'G', 'D', 'Em', 'F#', 'Bm']), 'Bm');
  assert.equal(estimateKey(['G', 'D', 'Em', 'C', 'G']), 'G');
  const am = { ...chart, chords: ['Am', 'E7', 'G', 'D', 'F', 'C', 'Dm', 'E7', 'Am'], parts: undefined };
  const own = 'Title: X\nKey: Bm\n\n[Couplet]\nEen regel\n';
  assert.match(keyCheck(am, own).warn, /staat in Am, je toonsoort in Bm/);
  const bm = { ...am, chords: ['Bm', 'F#', 'A', 'E', 'G', 'D', 'Em', 'F#', 'Bm'] };
  assert.equal(keyCheck(bm, own).warn, '');
  // Without a key of its own, charts that disagree are named.
  assert.match(keyCheck(am, 'Title: X\n', [am, bm]).warn, /Bm/);
});

test('the match path is said plainly and only the own link is zeker', () => {
  assert.equal(matchText({ ...chart, via: 'spotify', match: 'zeker' }).label, 'Zeker');
  assert.match(matchText(chart).how, /MusicBrainz/);
  assert.equal(matchText({ ...chart, via: 'title', match: 'twijfel' }).label, 'Twijfel');
});

test('the Akkoorden slot follows the text: a source without chords is "removed", not linked', () => {
  const placed = placeProgression(lyrics, chart).body;
  const slot = (b: string) => slotsOf(parseSong(b)).find(v => v.id === 'chords')!.state;
  assert.equal(slot(placed), 'linked');
  const stripped = placed.split('\n').filter(l => !l.trim() || !isChordLine(l)).join('\n');
  assert.equal(parseSong(stripped).chords.length, 0);
  assert.equal(slot(stripped), 'removed');
  assert.equal(slot(lyrics), 'empty');
});

test('the band\'s own loop: refreinen get the chorus loop, other sections the verse loop, no source line', () => {
  const body = lyrics.replace('[Couplet 2]', '[Brug]');
  const { body: out, plan } = placeLoop(body, ['Am', 'F', 'C', 'G'], ['F', 'G']);
  const song = parseSong(out);
  assert.equal(song.meta['chord source'], undefined);
  assert.deepEqual(plan.map(r => [r.section, r.part!.kind, r.action]), [['Couplet 1', 'verse', 'over'], ['Refrein', 'chorus', 'over'], ['Brug', 'verse', 'over']]);
  const hook = song.sections.find(s => s.name === 'Refrein')!;
  assert.deepEqual(hook.lines.filter(l => l.kind === 'pair').map(l => (l as { chords: string }).chords.trim().split(/\s+/)), [['F', 'G']]);
  // Without a chorus loop the refrein takes the verse loop.
  assert.equal(placeLoop(lyrics, ['Am', 'G']).plan[1].part!.chords.join(' '), 'Am G');
  assert.throws(() => placeLoop(lyrics, ['Xq']), /geen bruikbare akkoorden/);
});
