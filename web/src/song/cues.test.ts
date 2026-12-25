import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { partCue, myVoices, sings, playsKeys, soundKey } from './cues.ts';
import { parseSong, type Line } from './parse.ts';
import { lyricsOnly } from './reading.ts';
import { fromChordPro, toChordPro } from './chordpro.ts';
import { mergeLanes } from './laneops.ts';
import { mergeRows } from '../app/songmerge.ts';

// Shared with internal/scat (testdata/cues/cases.json).
const cases: { note: string; cue: null | { part: string; voices?: string[]; sound?: string } }[] =
  JSON.parse(readFileSync(new URL('../../../testdata/cues/cases.json', import.meta.url), 'utf8')).cases;

for (const c of cases) test(`part cue • ${c.note}`, () => {
  const got = partCue(c.note);
  assert.deepEqual(got && { part: got.part, ...(got.voices ? { voices: got.voices } : {}), ...(got.sound ? { sound: got.sound } : {}) }, c.cue);
});

const SONG = `Title: Twee stemmen
[Couplet]
> Zang: lead
C        G
eerste regel hier
tweede regel hier
> Zang: 2e stem
Am       F
derde regel hier

[Refrein]
> Toetsen: orgel
> Zang: samen
C   G
la la la
`;

const voice = (l: Line) => ('voice' in l ? l.voice : undefined);

test('a vocal cue marks the sung lines after it, up to the next cue or the section end', () => {
  const s = parseSong(SONG);
  const [cpl, ref] = s.sections;
  const sung = cpl.lines.filter(l => l.kind === 'pair' || l.kind === 'lyric');
  assert.deepEqual(sung.map(voice), [['lead'], ['lead'], ['2']]);
  assert.deepEqual(ref.lines.filter(l => l.kind === 'pair').map(voice), [['all']]);
  // The cue itself stays a note line: one format, older readers show a pencil note.
  assert.deepEqual(cpl.lines[0], { kind: 'note', text: 'Zang: lead' });
  assert.deepEqual(s.warnings, []);
});

test('a section without a cue starts unmarked, also after a marked one', () => {
  const s = parseSong('[A]\n> Zang: Mila\nla la\n[B]\nla la\n');
  assert.deepEqual(voice(s.sections[0].lines[1]), ['name:mila']);
  assert.equal(voice(s.sections[1].lines[0]), undefined);
});

test('a plain pencil note leaves the lines alone', () => {
  const s = parseSong('[A]\n> allemaal stil\nla la\n> Zang: zachter\nla la\n');
  assert.ok(s.sections[0].lines.every(l => voice(l) === undefined));
});

test('Alleen tekst keeps the cue and the voice of every sung line', () => {
  const [cpl] = lyricsOnly(parseSong(SONG).sections);
  assert.equal(cpl.lines[0].kind, 'note');
  assert.deepEqual(cpl.lines.filter(l => l.kind === 'lyric').map(voice), [['lead'], ['lead'], ['2']]);
});

test('ChordPro carries the cues as comments and reads them back', () => {
  const cho = toChordPro(SONG);
  assert.match(cho, /\{comment: Zang: 2e stem\}/);
  assert.match(cho, /\{comment: Toetsen: orgel\}/);
  const back = parseSong(fromChordPro(cho));
  assert.deepEqual(back.sections[0].lines.filter(l => l.kind === 'pair' || l.kind === 'lyric').map(voice), [['lead'], ['lead'], ['2']]);
  assert.ok(back.sections[1].lines.some(l => l.kind === 'note' && l.text === 'Toetsen: orgel'));
});

test('my voices follow the Bezetting and my name', () => {
  const lead = myVoices(['Zang', 'zang'], 'Mila Jansen');
  assert.ok(lead.has('lead') && lead.has('all') && lead.has('name:mila') && !lead.has('2'));
  const second = myVoices(['Zang 2'], '');
  assert.ok(second.has('2') && second.has('all') && !second.has('lead'));
  assert.ok(myVoices(['Tweede stem']).has('2'));
  assert.ok(myVoices(['Backing']).has('2'));
  const guitarist = myVoices(['Gitaar'], 'Jo');
  assert.ok(!guitarist.has('all') && guitarist.has('name:jo'));
  assert.ok(sings(['2'], second) && !sings(['lead'], second) && sings(['all'], second) && !sings(undefined, second));
});

test('keys players and the key of a personal sound', () => {
  assert.ok(playsKeys(['Toetsen']));
  assert.ok(playsKeys([], 'organ'));
  assert.ok(!playsKeys(['Gitaar'], 'guitar'));
  assert.equal(soundKey('  Warm   Pad '), 'warm pad');
});

test('a keys cue above an instrumental grid stays a cue: the grid is the band\'s, not a keys part', () => {
  const s = parseSong('[Intro]\n> Toetsen: piano\n| G | D | Em | C |\n');
  assert.equal(s.sections[0].lanes, undefined);
  assert.deepEqual(s.sections[0].lines.map(l => l.kind), ['note', 'chords']);
  // A plain part label above a grid is still a part.
  assert.equal(parseSong('[Intro]\nToetsen: piano\n| G | D | Em | C |\n').sections[0].lanes?.[0].part, 'Toetsen');
});

test('revisions and merge: a cue is an ordinary shared line', () => {
  const bass = 'Bas: op de tel\nG|-----|\nD|-----|\nA|-3---|\nE|---3-|';
  const base = '[Couplet]\nC        G\neerste regel hier\n\n' + bass;
  const singer = base.replace('[Couplet]\n', '[Couplet]\n> Zang: 2e stem\n');
  const bassist = base.replace('3---', '5---');
  // A stale save with a cue added on one side and a bass part changed on the other keeps both.
  const merged = mergeLanes(base, bassist, singer)?.mine;
  assert.equal(merged, singer.replace('3---', '5---'));
  assert.deepEqual(voice(parseSong(merged!).sections[0].lines[1]), ['2']);
  // Two edits of the shared text go to the whole-song dialog, where the cue is its own row.
  const rows = mergeRows(base.replace('eerste', 'Eerste'), singer);
  assert.ok(rows.some(r => r.mine === undefined && r.theirs === '> Zang: 2e stem'));
});

// M46: findable cues.
import { cueLints, renameCueName, ENTRY_WORDS } from './cues.ts';

test('an entry note ("Bas: valt in") stays a pencil note, never a voice or a sound', () => {
  assert.equal(partCue('Bas: ' + ENTRY_WORDS), null);
  assert.equal(partCue('Toetsen: valt in'), null);
  assert.equal(partCue('Zang 2: valt in'), null);
  assert.ok(parseSong('[A]\n> Zang: lead\n> Zang 2: valt in\nla la\n').sections[0].lines.filter(l => l.kind === 'lyric').every(l => voice(l)?.[0] === 'lead'));
});

test('a cue written without > is pointed out; a lane label and a real cue are not', () => {
  const text = '[A]\nZang: 2e stem\nla la\n> Zang: lead\nToetsen: orgel\nBas: riff\nZang: dit is gewoon een regel tekst die lang is\n';
  const lints = cueLints(text, new Set([5]), []);
  assert.deepEqual(lints, [{ row: 1, kind: 'marker' }, { row: 4, kind: 'marker' }]);
});

test('a name in a cue that is no member of the band is pointed out', () => {
  const text = '[A]\n> Zang: Mila\nla\n> Zang: Sam + 2e stem\nla\n> Zang: zanger 2\n> Zang: Jo de Wit\n';
  assert.deepEqual(cueLints(text, new Set(), ['Sam Peters', 'Jo']), [{ row: 1, kind: 'name', name: 'Mila' }]);
  assert.deepEqual(cueLints(text, new Set(), []), []);
});

test('renaming a name in cues touches only cue lines', () => {
  const text = '[A]\n> Zang: Mila\nMila zingt hier\n> Zang: Mila en 2e stem\n{c: Zang: Mila}\n> Mila: lead\n';
  const r = renameCueName(text, 'Mila', 'Sam');
  assert.equal(r.lines, 3);
  assert.equal(r.text, '[A]\n> Zang: Sam\nMila zingt hier\n> Zang: Sam en 2e stem\n{c: Zang: Sam}\n> Mila: lead\n');
  assert.equal(renameCueName(text, 'Mila', 'lead').text.split('\n')[1], '> Zang: lead');
});

test('a backing singer sings the second voice and samen, not the lead', () => {
  const v = myVoices(['Zang'], '', ['Zang']);
  assert.ok(v.has('2') && v.has('all') && !v.has('lead'));
  assert.ok(myVoices(['Zang']).has('lead'));
});

test('the Aanwijzing picker writes words the parser reads in every language', () => {
  for (const lang of ['nl', 'en', 'de', 'fr']) {
    const m = JSON.parse(readFileSync(new URL(`../../i18n/${lang}.json`, import.meta.url), 'utf8'));
    const v = m['cues.wordVocals'] + ': ';
    assert.deepEqual(partCue(v + m['cues.wordLead'])?.voices, ['lead'], lang);
    assert.deepEqual(partCue(v + m['cues.wordSecond'])?.voices, ['2'], lang);
    assert.deepEqual(partCue(v + m['cues.wordTogether'])?.voices, ['all'], lang);
    assert.equal(partCue(m['cues.wordKeys'] + ': orgel')?.part, 'keys', lang);
  }
});

// M68: a sound cue for every instrument, and whose it is.
import { cueForMe } from './cues.ts';
test('a sound cue for any instrument; it is the player of that part\'s, not the family\'s', () => {
  const bas = partCue('Bas: clean')!, git = partCue('Gitaar: crunch')!;
  assert.equal(bas.sound, 'clean');
  assert.ok(cueForMe(bas, ['Bas']) && cueForMe(bas, ['basgitaar']) && !cueForMe(bas, ['Gitaar']));
  assert.ok(cueForMe(git, ['guitar']) && !cueForMe(git, ['Bas']) && !cueForMe(git, []));
  assert.ok(cueForMe(partCue('Toetsen: orgel')!, ['piano']));
  assert.ok(!cueForMe(partCue('Zang: lead')!, ['Zang']));
});

test('"> Gitaar: riff A" above a staff stays the guitar lane; without notation it is the guitar\'s sound', () => {
  const s = parseSong('[A]\n> Gitaar: crunch\nla la\nGitaar: riff A\ne|--0--3--|\nB|--------|\n\n', ['Gitaar']);
  assert.equal(s.sections[0].lanes?.length, 1);
  assert.equal(s.sections[0].lanes?.[0].part, 'Gitaar');
  assert.deepEqual(s.sections[0].lines[0], { kind: 'note', text: 'Gitaar: crunch' });
  const t = parseSong('[A]\n> Gitaar: riff A\ne|--0--3--|\nB|--------|\n\n', ['Gitaar']);
  assert.equal(t.sections[0].lanes?.length, 1, 'a > label above a staff is still the lane');
});
