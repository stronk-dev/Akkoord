import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, arranged, lineKinds } from './parse.ts';
import { headInfo } from './render.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/songs');

test('golden files', () => {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.txt'))) {
    const got = JSON.stringify(parseSong(readFileSync(join(dir, f), 'utf8')), null, 1) + '\n';
    const gf = join(dir, f.replace(/\.txt$/, '.golden.json'));
    if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, got);
    assert.equal(got, readFileSync(gf, 'utf8'), `${f} differs from golden (UPDATE=1 to accept)`);
  }
});

test('zomerregen structure', () => {
  const s = parseSong(readFileSync(join(dir, 'zomerregen.txt'), 'utf8'));
  assert.equal(s.title, 'Zomerregen');
  assert.equal(s.artist, 'De Testband');
  assert.equal(s.meta.key, 'Am');
  assert.deepEqual(s.grips.map(g => g.name), ['Am7', 'Dmaj7', 'E7sus4']);
  assert.deepEqual(s.grips[2].frets, [0, 2, 0, 2, 0, 0]);
  assert.deepEqual(s.sections.map(x => x.name), ['Intro', 'Couplet 1', 'Refrein', 'Couplet 2', 'Outro']);
  assert.deepEqual(s.sections[0].lines.map(l => l.kind), ['chords']);
  assert.deepEqual(s.sections[1].lines.map(l => l.kind), ['pair', 'pair', 'blank', 'pair', 'pair']);
  assert.deepEqual(s.sections[3].lines.map(l => l.kind), ['lyric', 'lyric', 'label', 'chords']);
  assert.deepEqual(s.chords, ['Am7', 'Dmaj7', 'E7sus4', 'C', 'G/B', 'F', 'E']);
  assert.equal(arranged(s).length, 6);
  assert.deepEqual(s.warnings, []);
});

test('no headers: one unnamed section, leading key/values are metadata', () => {
  const s = parseSong('Key: C\n\nC   G\nla la\n');
  assert.equal(s.meta.key, 'C');
  assert.equal(s.sections.length, 1);
  assert.equal(s.sections[0].lines[0].kind, 'pair');
});

test('unknown Order entries and sections left out of Order warn', () => {
  const s = parseSong('Order: A, Nope\n[A]\nC\n[B]\nD\n');
  assert.equal(s.warnings.length, 2);
  assert.match(s.warnings[1], /Niet in Order.*B/);
});

test('real-world shapes: bare headers, "=" grips, tab staff, rules', () => {
  const s = parseSong([
    'Some Song by Someone', '--------------', 'Bm7 = x24232', '',
    'Intro', 'Bm, E, G, Bm x 2', '',
    'Verse 1:', 'Bm        E', 'la la la la', '',
    'Chorus', 'e|--7--|--7--|', 'B|--9--|--7--|', 'G      D', 'la la',
  ].join('\n'));
  assert.equal(s.title, 'Some Song');
  assert.deepEqual(s.grips, [{ name: 'Bm7', frets: [-1, 2, 4, 2, 3, 2] }]);
  assert.deepEqual(s.sections.map(x => x.name), ['Intro', 'Verse 1', 'Chorus']);
  assert.deepEqual(s.sections[2].lines.map(l => l.kind), ['tab', 'tab', 'pair']);
});

test('metadata fields: Dutch and English names, notes and links collect, unknown warns', () => {
  const s = parseSong('Titel: X\nToonsoort: Am\nStemming: Drop D\nNotities: eerste\nOpmerking: tweede\nMaat: 6/8\nhttps://youtu.be/abc\nSpotify: https://open.spotify.com/track/1\nMoeilijkheid: 3\n\n[V]\nAm\nla\n');
  assert.equal(s.title, 'X');
  assert.equal(s.meta.key, 'Am');
  assert.equal(s.meta.tuning, 'Drop D');
  assert.equal(s.meta.notes, 'eerste\ntweede');
  assert.equal(s.meta.time, '6/8');
  assert.equal(s.meta.link, 'https://youtu.be/abc\nhttps://open.spotify.com/track/1');
  assert.equal(s.warnings.length, 1);
  assert.match(s.warnings[0], /Moeilijkheid/);
});

test('performance notes: "> ..." and ChordPro comments, never paired as lyrics', () => {
  const s = parseSong('[Refrein]\n> allemaal stil\nAm\n> gitaar: phaser aan\nla la\n{c: opbouwen}\n');
  assert.deepEqual(s.sections[0].lines, [
    { kind: 'note', text: 'allemaal stil' },
    { kind: 'chords', chords: 'Am' },
    { kind: 'note', text: 'gitaar: phaser aan' },
    { kind: 'lyric', lyric: 'la la' },
    { kind: 'note', text: 'opbouwen' },
  ]);
});

test('source keys: ISRC, MusicBrainz, Bronnen and labelled links', () => {
  const src = ['Valse Wals', 'ISRC: NLXYZ2600001', 'MBID: aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee', 'Bronnen: geen',
    'Link: https://www.youtube.com/watch?v=abcdefghijk · live', 'Deezer: https://www.deezer.com/track/77',
    'https://open.spotify.com/track/1234567890123456789012 · studio', 'Link: https://example.com/a·b', '', '[A]', 'C', 'la'].join('\n');
  const s = parseSong(src);
  assert.deepEqual(s.warnings, []);
  assert.equal(s.title, 'Valse Wals');
  assert.equal(s.meta.isrc, 'NLXYZ2600001');
  assert.equal(s.meta.musicbrainz, 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee');
  assert.equal(s.meta.sources, 'geen');
  assert.equal(s.meta.link, ['https://www.youtube.com/watch?v=abcdefghijk', 'https://www.deezer.com/track/77',
    'https://open.spotify.com/track/1234567890123456789012', 'https://example.com/a·b'].join('\n'));
  assert.deepEqual(s.linkLabels, { 'https://www.youtube.com/watch?v=abcdefghijk': 'live', 'https://open.spotify.com/track/1234567890123456789012': 'studio' });
  assert.equal(parseSong('T\nLink: https://example.com/x\n\n[A]\nC').linkLabels, undefined);
  // Keys stay off the printed sheet: the head shows none of them.
  assert.ok(!/NLXYZ|aaaaaaaa|geen|live|studio/.test(headInfo(s).sub + headInfo(s).title));
  // The head's labels come in the reader's words (a print for a bandmate, E33); Dutch by default.
  const h = parseSong('Titel: X\nToonsoort: Am\nStemming: Drop D\nCapo: 2\n\n[V]\nAm\nla\n');
  assert.match(headInfo(h).sub, /Toonsoort Am · Capo 2 · Stemming Drop D/);
  const en = headInfo(h, { key: 'Key', capo: 'Capo', tuning: 'Tuning', untitled: 'Untitled' });
  assert.match(en.sub, /Key Am · Capo 2 · Tuning Drop D/);
  assert.doesNotMatch(en.sub, /Toonsoort|Stemming/);
  assert.equal(headInfo(parseSong('[A]\nC'), { key: 'Key', capo: 'Capo', tuning: 'Tuning', untitled: 'Untitled' }).title, 'Untitled');
  assert.deepEqual(lineKinds(src).slice(0, 8).map(k => k.kind === 'kv' ? (k.known ? 'kv' : 'unknown') : k.kind), ['text', 'kv', 'kv', 'kv', 'kv', 'kv', 'link', 'kv']);
});
