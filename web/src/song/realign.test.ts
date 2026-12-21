import { test } from 'node:test';
import assert from 'node:assert/strict';
import { syllables, snapCol, stepCol, english } from './syllable.ts';
import { sectionAt, sectionsOf, matchingSections, stepChord, shiftLine, removeChord, renameChord, copyLine, copyTargets, copySection, shiftSection, removeAt, diffSpan, sylPos, colOf, editRow } from './realign.ts';
import { anchors } from './anchor.ts';

const split = (l: string, en = false) => syllables(l, en).map(s => l.slice(s.col, s.end)).join('|');
// Which syllable each chord sits on: "G@lan" etc.
const on = (chords: string, lyric: string) => anchors(chords, lyric).map(a => {
  const s = syllables(lyric).find(s => a.col >= s.col && a.col < s.end);
  return `${a.text}@${s ? lyric.slice(s.col, s.end).trim() : a.col >= lyric.trimEnd().length ? '>' : '_'}`;
});

test('syllables: Dutch and English splits, same rules as scat', () => {
  assert.equal(split('Onder de lantaarn wacht'), 'On|der|de|lan|taarn|wacht');
  assert.equal(split('piano radio'), 'pi|a|no|ra|di|o');
  assert.equal(split('make love table', true), 'make|love|tab|le');
  assert.equal(split('(oh) 1999 &'), '(oh)|1999|&');
  assert.ok(english(['the night and you']) && !english(['de nacht en jij']));
});

test('snapCol and stepCol move between syllable starts', () => {
  const l = 'Onder de lantaarn';
  assert.equal(snapCol(l, 3), 2); // "e" of On-der -> "der"
  assert.equal(snapCol(l, 1), 0);
  assert.equal(snapCol(l, 5), 6); // the space after Onder -> "de" (tie goes left only when equal distance)
  assert.equal(snapCol(l, 30), 30); // past the end: kept
  assert.equal(stepCol(l, 0, 1), 2);
  assert.equal(stepCol(l, 2, 1), 6);
  assert.equal(stepCol(l, 12, 1), 18); // last syllable -> just past the words
  assert.equal(stepCol(l, 18, -1), 12);
  assert.equal(stepCol(l, 0, -1), 0);
});

test('stepChord and shiftLine keep chords on syllables and the text valid', () => {
  const c = 'G        C', l = 'Onder de lantaarn';
  assert.deepEqual(on(c, l), ['G@On', 'C@lan']);
  const [c1, l1] = stepChord(c, l, 0, 1);
  assert.deepEqual(on(c1, l1), ['G@der', 'C@lan']);
  const [c2] = stepChord(c, l, 1, -1);
  assert.deepEqual(on(c2, l), ['G@On', 'C@de']);
  assert.deepEqual(stepChord(c, l, 0, 1, 'char'), [' G       C', l]);
  const [c3, l3] = shiftLine(c, l, 1);
  assert.deepEqual(on(c3, l3), ['G@der', 'C@taarn']);
  assert.deepEqual(shiftLine(c, l, -1), [c, l], 'blocked at the line start: nothing moves');
});

test('removeChord, renameChord, removeAt', () => {
  assert.equal(removeChord('G   C   D', 1), 'G       D');
  assert.deepEqual(renameChord('G C', 'I cry', 0, 'Gmaj7'), ['Gmaj7 C', 'I     cry']);
  assert.deepEqual(renameChord('|G| C', 'la la', 0, 'Am'), ['|Am| C', 'la  la']);
  const src = '[A]\nG\nla la\n';
  assert.equal(removeAt(src, 1, 0), '[A]\nla la\n', 'an empty chord line goes');
});

test('sylPos/colOf: syllable positions survive other words', () => {
  const a = 'Onder de lantaarn', b = 'Fietsen die voorbij';
  assert.equal(colOf(b, sylPos(a, 9)), 12); // 4th syllable: "lan" -> "voor"
  assert.equal(colOf(b, sylPos(a, 0)), 0);
  assert.equal(colOf(b, sylPos(a, 20)), b.length + 3); // past the end stays past the end
  assert.equal(colOf('x yz', sylPos('ab cd', 2)), 1, 'a gap stays a gap');
});

test('copyLine puts chord k on the same syllable number', () => {
  const r = copyLine('G              C          G', 'Onder de lantaarn wacht ik op jou', 'G C G', 'Fietsen die voorbij gaan, niemand die stopt')!;
  // Model: G on "On" (1st syllable), C on "taarn" (5th), G before "op" (8th, a beat in the gap).
  assert.deepEqual(on(r[0], r[1]), ['G@Fiet', 'C@bij', 'G@mand']);
  // Different chord count: refused.
  assert.equal(copyLine('G C', 'la la', 'G', 'na na'), null);
  // No chord line: takes the model's chords.
  assert.deepEqual(on(...copyLine('   Am', 'la la', null, 'na na')!), ['Am@na']);
});

const SONG = `Title: T

[Couplet 1]
G              C          G
Onder de lantaarn wacht ik op jou
Em             C              D
regen op de stenen, de avond wordt grauw

[Couplet 2]
G    C     G
Fietsen die voorbij gaan, niemand die stopt
Em  C  D
ik tel de minuten, mijn hart dat klopt

[Refrein]
C        D
Kom maar naar huis
`;

test('copyTargets and copySection: verse 1 to verse 2', () => {
  const t = copyTargets(SONG, 3);
  assert.deepEqual(t, [{ row: 8, name: 'Couplet 2', same: true }]);
  const out = copySection(SONG, 2, 8).split('\n');
  assert.deepEqual(on(out[9], out[10]), ['G@Fiet', 'C@bij', 'G@mand']);
  assert.deepEqual(on(out[11], out[12]).map(x => x.split('@')[0]), ['Em', 'C', 'D']);
  assert.deepEqual(out.slice(0, 8), SONG.split('\n').slice(0, 8), 'verse 1 untouched');
});

test('shiftSection moves every line of one section', () => {
  const out = shiftSection(SONG, 15, 1).split('\n');
  assert.deepEqual(on(out[15], out[16]), ['C@maar', 'D@huis']);
  assert.deepEqual(out.slice(0, 15), SONG.split('\n').slice(0, 15));
});

test('editRow and diffSpan give one small edit', () => {
  const next = editRow(SONG, 3, (c, l) => stepChord(c, l, 0, 1));
  const d = diffSpan(SONG, next);
  assert.equal(SONG.slice(0, d.from) + d.text + SONG.slice(d.to), next);
  assert.ok(d.to - d.from < 40);
  assert.equal(editRow(SONG, 4, () => ['x', 'y']), SONG, 'not a chord row: unchanged');
});

test('late repeated sections keep their original row and copy targets on a long sheet', () => {
  const song = 'Title: Langs de kade\n\n[Intro]\nC G Am\n\n' +
    Array.from({length:8},(_,part)=>'[Couplet]\n'+Array.from({length:24},(_,line)=>
      `C             G\nLangs de kade tel ik ${part+1} maal ${line+1}\n`).join('')).join('\n');
  const sections = sectionsOf(song);
  assert.equal(sections.filter(s=>s.pairs.length).length,8);
  const last = sections.at(-1)!;
  const pair = last.pairs.at(-1)!;
  assert.equal(sectionAt(sections,pair.row),last);
  const targets = matchingSections(sections,last);
  assert.equal(targets.length,7);
  assert.deepEqual(targets,copyTargets(song,pair.row));
  const next = editRow(song,pair.row,(ch,ly)=>stepChord(ch,ly,0,1,'syl',false));
  const before = song.split('\n'), after = next.split('\n');
  assert.equal(after[pair.row].indexOf('C'),6);
  assert.deepEqual(after.filter((s,i)=>s!==before[i]),[after[pair.row]]);
});
