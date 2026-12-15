import { test } from 'node:test';
import assert from 'node:assert/strict';
import { anchors, layoutPair, transposePair, moveChord, followEdit, spread, fillRuns, sourceCol, editPair, FILL, unfill } from './anchor.ts';
import { lineKeys } from './layout.ts';

// Where each chord sits: the lyric text from its column to the next chord.
const under = (chords: string, lyric: string) => anchors(chords, lyric).map(a => `${a.text}@${unfill(lyric).slice(a.col).split(' ')[0] || '_'}`);

test('anchors: lead, on a letter, on a gap, past the end', () => {
  const a = anchors('C  Am   G  |    F', '  Hello  world');
  assert.deepEqual(a.map(x => [x.text, x.kind, x.word, x.off]), [
    ['C', 'lead', -1, 0], ['Am', 'on', 0, 1], ['G', 'gap', -1, 0], ['|', 'on', 1, 2], ['F', 'trail', -1, 0],
  ]);
});

test('layoutPair keeps anchors by widening at a word boundary', () => {
  // Cmaj7 on "I", D on "love": no room in the text, so the lyric widens before "love".
  const r = layoutPair('I love you', [{ at: 0, text: 'Cmaj7' }, { at: 2, text: 'D' }]);
  assert.deepEqual([r.chords, r.lyric, r.drift], ['Cmaj7 D', 'I     love you', 0]);
  assert.deepEqual(under(r.chords, r.lyric), ['Cmaj7@I', 'D@love']);
  // Inside one word there is no boundary: the later chord slides (saved text never splits words).
  const s = layoutPair('Hallelujah', [{ at: 0, text: 'Am7' }, { at: 2, text: 'G' }]);
  assert.deepEqual([s.chords, s.lyric, s.drift], ['Am7 G', 'Hallelujah', 1]);
  // ...unless a fill character is allowed (derived views): the word is split.
  const f = layoutPair('Hallelujah', [{ at: 0, text: 'Am7' }, { at: 2, text: 'G' }], { fill: FILL });
  assert.deepEqual([f.chords, f.lyric.replaceAll(FILL, '~'), f.drift], ['Am7 G', 'Ha~~llelujah', 0]);
  // Two chords on the same character stay side by side.
  assert.equal(layoutPair('la', [{ at: 0, text: 'Am7' }, { at: 0, text: 'Cmaj7' }]).chords, 'Am7 Cmaj7');
  // room: false never touches the lyric.
  assert.deepEqual(layoutPair('I love', [{ at: 0, text: 'Cmaj7' }, { at: 2, text: 'D' }], { room: false }), { chords: 'Cmaj7 D', lyric: 'I love', cols: [0, 6], drift: 1 });
});

test('transposePair keeps every chord on its syllable', () => {
  // Old transposeLine pushed C# off "cry"; now the lyric widens before it.
  const [c, l] = transposePair('G C', 'I cry', 1, false);
  assert.deepEqual([c, l], ['G# C#', 'I  cry']);
  assert.deepEqual(under(c, l), ['G#@I', 'C#@cry']);
  // Shorter names: columns kept, lyric untouched.
  assert.deepEqual(transposePair('Bb/D  Eb', 'la la la', 1), ['B/Eb  E', 'la la la']);
  // Bar marks and remarks keep their anchors too.
  assert.deepEqual(transposePair('|G  |D/F# |', 'la la la la', 2), ['|A  |E/G# |', 'la la la la']);
  // Round trip: same names and syllables back; the lyric keeps the room it got.
  const [c2, l2] = transposePair(c, l, -1, false);
  assert.deepEqual(under(c2, l2), ['G@I', 'C@cry']);
  assert.equal(l2.replace(/\s+/g, ' '), 'I cry');
  // Inside one word, saved text slides; a view may split the word.
  assert.deepEqual(transposePair('G B', 'Ha-lo', 1, false), ['G# C', 'Ha-lo']);
  const [vc, vl] = transposePair('G B', 'Ha-lo', 1, false, FILL);
  assert.deepEqual([vc, vl.replaceAll(FILL, '~')], ['G# C', 'Ha~-lo']);
});

test('moveChord: to another syllable, others stay', () => {
  assert.deepEqual(moveChord('C     G', 'Hello world', 1, 8), { chords: 'C       G', lyric: 'Hello world', col: 8 });
  // Next to a long chord: the lyric widens so both stay on their syllables.
  const m = moveChord('Cmaj7     D', 'I love you you', 1, 2);
  assert.deepEqual(under(m.chords, m.lyric), ['Cmaj7@I', 'D@love']);
  assert.equal(m.lyric, 'I     love you you');
  // Past another chord: order follows the anchors.
  const x = moveChord('C  G', 'la la la', 0, 6);
  assert.deepEqual(under(x.chords, x.lyric), ['G@la', 'C@la']);
  assert.equal(x.chords, '   G  C');
  assert.equal(moveChord('C', 'la', 0, -3).col, 0, 'clamped at the start');
  // Onto another chord's character: the moved one goes after it, the other stays.
  assert.deepEqual(moveChord('C  G', 'la la la', 0, 3), { chords: '   G C', lyric: 'la la la', col: 5 });
  assert.deepEqual(moveChord('C  G', 'la la la', 1, 0), { chords: 'C G', lyric: 'la la la', col: 2 });
});

test('followEdit: chords follow inserted and deleted words', () => {
  // "Hello world" -> "Hello big world": G stays on "world".
  assert.equal(followEdit('C     G', 11, 6, 0, 4), 'C         G');
  // Typing right at a chord's character moves the chord with it.
  assert.equal(followEdit('C     G', 11, 6, 0, 1), 'C      G');
  // Deleting "big " brings it back.
  assert.equal(followEdit('C         G', 15, 6, 4, 0), 'C     G');
  // A deleted anchor character: the chord goes to the edit point.
  assert.equal(followEdit('C   G', 9, 2, 4, 0), 'C G');
  // Collisions after a deletion slide, they never touch the lyric.
  assert.equal(followEdit('Am  G', 9, 1, 3, 0), 'Am G');
  // Before the edit: untouched. Floating past the end: stays when text is appended.
  assert.equal(followEdit('C       G', 5, 5, 0, 3), 'C       G');
});

test('spread: display names never overlap, valid text is unchanged', () => {
  const id = spread('C   G7  Am', 'la la la la');
  assert.deepEqual([id.chords.map(c => c.col), id.lyric, id.width], [[0, 4, 8], 'la la la la', 11]);
  // A longer displayed name pushes the lyric apart (between words: a space run).
  const s = spread('A A', 'Go cry', t => (t.col ? t.text : 'A#m7'));
  assert.deepEqual(s.chords.map(c => [c.text, c.col]), [['A#m7', 0], ['A', 5]]);
  assert.equal(s.lyric.replaceAll(FILL, '~'), 'Go~~~ cry');
  assert.deepEqual(fillRuns(s.lyric), [[2, 5, false]]);
  // Inside a word: a filler run between letters.
  const w = spread('A A', 'Hallo', t => (t.col ? t.text : 'Asus4'));
  assert.equal(w.lyric.replaceAll(FILL, '~'), 'Ha~~~~llo');
  assert.deepEqual(fillRuns(w.lyric), [[2, 6, true]]);
  assert.equal(sourceCol(w.lyric, 6), 2, 'a displayed column maps back to the text');
  assert.equal(sourceCol(w.lyric, 12), 8);
});

test('line keys ignore view-only fill', () => {
  const [a] = lineKeys([{ kind: 'pair', chords: 'G B', lyric: 'Ha' + FILL + '-lo' }]);
  const [b] = lineKeys([{ kind: 'pair', chords: 'G B', lyric: 'Ha-lo' }]);
  assert.equal(a, b);
});

test('editPair rewrites two lines as one span', () => {
  const src = '[V]\nC  G\nla la\n';
  const e = editPair(src, 1, (c, l) => [c.replace(/\s*G$/, ''), l]);
  assert.ok(e);
  assert.equal(src.slice(0, e!.from) + e!.text + src.slice(e!.to), '[V]\nC\nla la\n');
  assert.equal(editPair(src, 3, () => ['', '']), null, 'no line below');
});
