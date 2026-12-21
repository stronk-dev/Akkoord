import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { fromChordPro, toChordPro, looksLikeChordPro, splitInline } from './chordpro.ts';
import { parseSong } from './parse.ts';
import { NEW_SONG } from './edit.ts';

const root = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata');
const cpDir = join(root, 'chordpro'), songDir = join(root, 'songs');

function golden(file: string, got: string) {
  if (process.env.UPDATE || !existsSync(file)) writeFileSync(file, got);
  assert.equal(got, readFileSync(file, 'utf8'), `${file} differs from golden (UPDATE=1 to accept)`);
}

test('import goldens: testdata/chordpro/*.cho -> *.golden.txt', () => {
  for (const f of readdirSync(cpDir).filter(f => f.endsWith('.cho') && !f.includes('.golden.')))
    golden(join(cpDir, f.replace(/\.cho$/, '.golden.txt')), fromChordPro(readFileSync(join(cpDir, f), 'utf8')));
});

test('export goldens: testdata/songs/*.txt -> testdata/chordpro/*.golden.cho', () => {
  for (const f of readdirSync(songDir).filter(f => f.endsWith('.txt')))
    golden(join(cpDir, f.replace(/\.txt$/, '.golden.cho')), toChordPro(readFileSync(join(songDir, f), 'utf8')));
});

// What a round trip must keep: sections, chord columns, lyrics, header fields, grips.
function shape(src: string) {
  const s = parseSong(src);
  return { title: s.title, artist: s.artist, grips: s.grips, order: s.order, chords: s.chords, sections: s.sections,
    meta: Object.fromEntries(Object.entries(s.meta).filter(([k, v]) => v && k !== 'title' && k !== 'artist')) };
}

test('round trip keeps sections, chord positions and lyrics', () => {
  const srcs = readdirSync(songDir).filter(f => f.endsWith('.txt')).map(f => [f, readFileSync(join(songDir, f), 'utf8')]);
  srcs.push(['fietsbel (imported)', fromChordPro(readFileSync(join(cpDir, 'fietsbel.cho'), 'utf8'))]);
  srcs.push(['new song template', NEW_SONG]);
  for (const [name, x] of srcs) assert.deepEqual(shape(fromChordPro(toChordPro(x))), shape(x), name);
});

test('fietsbel import structure', () => {
  const s = parseSong(fromChordPro(readFileSync(join(cpDir, 'fietsbel.cho'), 'utf8')));
  assert.equal(s.title, 'Fietsbel');
  assert.equal(s.artist, 'De Testband');
  assert.deepEqual([s.meta.key, s.meta.capo, s.meta.tempo, s.meta.time, s.meta.duration, s.meta.credits], ['G', '2', '104', '3/4', '3:05', 'Anna, Bas']);
  assert.deepEqual(s.warnings, []);
  assert.deepEqual(s.grips, [{ name: 'G', frets: [3, 2, 0, 0, 0, 3] }, { name: 'Bm7', frets: [-1, 7, 9, 7, 8, 7] }]);
  assert.deepEqual(s.sections.map(x => x.name), ['Couplet 1', 'Refrein', 'Couplet 2', 'Refrein', 'Riff', 'Outro']);
  assert.deepEqual(s.sections[0].lines.map(l => l.kind), ['pair', 'pair', 'note', 'pair']);
  assert.deepEqual(s.sections[1].lines.map(l => l.kind), ['pair', 'chords']);
  assert.deepEqual(s.sections[3].lines, [], '{chorus} is a repeat: header without body');
  assert.deepEqual(s.sections[4].lines.map(l => l.kind), ['tab', 'tab']);
});

test('inline chords: columns, overlap, chord-only lines', () => {
  assert.deepEqual(splitInline('[Am]la la [G]lie'), ['Am    G', 'la la lie']);
  assert.deepEqual(splitInline('[Am7][Cmaj7]la'), ['Am7 Cmaj7', 'la'], 'touching chords get one space');
  assert.deepEqual(splitInline('la la[G]'), ['     G', 'la la']);
  assert.deepEqual(splitInline('[C]  [G]'), ['C G']);
  assert.deepEqual(splitInline('| [Am]   | [G]  |'), ['| Am | G |']);
  assert.deepEqual(splitInline('geen akkoorden'), ['geen akkoorden']);
});

test('directives', () => {
  const t = fromChordPro('{t: A}\n{st: B}\n{duration: 4:05}\n{meta: tuning Drop D}\n{x_weird: y}\n{start_of_verse: label="Eerste"}\n[C]la\n{end_of_verse}\n{start_of_bridge}\n[D]lo\n{eob}\n');
  assert.equal(t, 'Title: A\nArtist: B\nTuning: Drop D\nDuration: 4:05\n\n[Eerste]\nC\nla\n\n[Brug]\nD\nlo\n');
  // Outside environments a section comment starts a section; blank lines end stanzas.
  const u = fromChordPro('{c: Intro}\n[C] [G]\n\n{c: Chorus}\n[F]ja ja\n\n[G]nee\n');
  assert.deepEqual(parseSong(u).sections.map(s => s.name), ['Intro', 'Chorus', 'Couplet 1']);
  // Notes inside a section stay notes.
  assert.match(fromChordPro('{sov}\n{c: Chorus}\n[C]la\n{eov}'), /> Chorus/);
});

test('looksLikeChordPro', () => {
  assert.ok(looksLikeChordPro(readFileSync(join(cpDir, 'fietsbel.cho'), 'utf8')));
  assert.ok(looksLikeChordPro('[G]Ring ring de [C]bel\nde [D]ketting [G]piept\n'));
  assert.ok(!looksLikeChordPro(NEW_SONG));
  assert.ok(!looksLikeChordPro(readFileSync(join(songDir, 'zomerregen.txt'), 'utf8')));
  assert.ok(!looksLikeChordPro('[Refrein]\nC\nla\n{c: phaser aan}\n'), 'Akkoord reads {c:} itself');
  assert.ok(!looksLikeChordPro('[C]la la\n'), 'one inline line is not enough');
});

test('inline chords keep their characters: long names widen the lyric', () => {
  assert.deepEqual(splitInline('[Cmaj7]I [D]love you'), ['Cmaj7 D', 'I     love you']);
  assert.deepEqual(splitInline('[Am7]Hal[G]le'), ['Am7 G', 'Halle'], 'inside one word the chord slides');
});

test('source keys and link labels survive a ChordPro round trip', () => {
  const src = 'Title: Valse Wals\nISRC: NLXYZ2600001\nMusicBrainz: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee\nBronnen: geen\nLink: https://www.youtube.com/watch?v=abcdefghijk · live\n\n[A]\nC\nla\n';
  const back = parseSong(fromChordPro(toChordPro(src)));
  const s = parseSong(src);
  for (const k of ['isrc', 'musicbrainz', 'sources', 'link']) assert.equal(back.meta[k], s.meta[k], k);
  assert.deepEqual(back.linkLabels, s.linkLabels);
});

test('stacked parts stay below the same lyric, before the next pair', () => {
  const song = [
    '[Couplet]', 'C', 'Hier staat de boot',
    'Bas: op de tel: zacht', 'G|--3--|', 'Drums:', 'HH|x-x-x-|',
    'D', 'Daar wacht de trein', '',
  ].join('\n');
  const cho = [
    '{start_of_verse: Couplet}', '[C]Hier staat de boot', '{end_of_verse}',
    '{start_of_tab-bass: Bas: op de tel: zacht}', 'G|--3--|', '{end_of_tab}',
    '{start_of_tab-drums: Drums}', 'HH|x-x-x-|', '{end_of_tab}',
    '{start_of_verse: Couplet}', '[D]Daar wacht de trein', '{end_of_verse}', '',
  ].join('\n');
  assert.equal(toChordPro(song), cho);
  assert.equal(fromChordPro(cho), song);
  const sections = parseSong(fromChordPro(cho)).sections;
  assert.equal(sections.length, 1);
  assert.deepEqual(sections[0].lanes?.map(l => l.anchor), [1, 1]);
});

test('grids, standalone blanks and repeated section names keep their own positions', () => {
  const song = [
    '[Brug]', 'G', 'De straat is stil', '', 'Blazers: kort', '| F#  A B . | G . . . |',
    'D', 'Er klinkt gefluit', '', '[Brug]', 'Am', 'En even later weer', '',
  ].join('\n');
  const cho = toChordPro(song);
  assert.match(cho, /\{start_of_grid-wind: Blazers: kort\}/);
  const back = fromChordPro(cho);
  assert.equal(back, song);
  assert.equal(parseSong(back).sections[0].lanes?.[0].anchor, undefined);
  const external = cho.replace('\n\n{end_of_bridge}\n', '\n{end_of_bridge}\n\n');
  assert.equal(fromChordPro(external), song);
  assert.equal(fromChordPro('{sov: Deel}\nLinks\n{eov}\n{sov: Deel}\nRechts\n{eov}'), '[Deel]\nLinks\nRechts\n');
});

test('a riff reference exports the actual staff and its tuning once, with its repeat count', () => {
  const staff = ['|--2--|', '|-----|', '|-----|', '|-----|', '|-----|'].join('\n');
  const song = [
    'Title: De wekker', '', '[Intro]', 'Bas (5): Riff A', staff, '',
    '[Refrein]', 'C', 'Zing zacht', 'Bas: Riff A x2', 'D', 'Dan klinkt de klok', '',
  ].join('\n');
  const cho = toChordPro(song);
  assert.ok(cho.includes(['{start_of_tab-bass: Bas (5): Riff A x2}', staff, '{end_of_tab}'].join('\n')));
  const back = fromChordPro(cho);
  assert.equal(back, song.replace('Bas: Riff A x2', 'Bas (5): Riff A x2\n' + staff));
  assert.equal(toChordPro(back), cho);
});

test('custom part, tuning, internal system break and following margin note survive together', () => {
  const song = [
    '[Intro]', 'D', 'De wekker gaat', 'Laag (drop D): zacht', 'G|--3--|', 'D|-----|',
    '', 'G|--1--|', 'D|-----|', '>> Nu kijken', 'G', 'Ik sta op', '',
  ].join('\n');
  const cho = toChordPro(song, ['Laag']);
  assert.match(cho, /\{start_of_tab-part: Laag \(drop D\): zacht\}/);
  assert.equal(fromChordPro(cho, ['Laag']), song);
});

test('older labelled tabs with a separate remark and selector-only grids still import', () => {
  const cho = [
    '{sov: Een}', '[C]Een stap', '{eov}',
    '{start_of_tab-bass: Bas}', '> op de tel', 'G|--2--|', '{end_of_tab}',
    '{sog-horns}', '| F#  A B . | G . . . |', '{eog}',
  ].join('\n');
  assert.equal(fromChordPro(cho), '[Een]\nC\nEen stap\nBas: op de tel\nG|--2--|\nBlazers:\n| F#  A B . | G . . . |\n');
});
