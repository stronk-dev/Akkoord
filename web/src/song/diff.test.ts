import { test } from 'node:test';
import assert from 'node:assert/strict';
import { lcs, diffWords, diffSong, diffGrips, changed, shape } from './diff.ts';
import type { Grip } from './resolve.ts';

const ops = (s: { op: string }[]) => s.map(x => x.op).join('');

test('lcs: prefix and suffix kept, middle diffed, removals before additions', () => {
  assert.equal(ops(lcs([1, 2, 3, 4], [1, 2, 3, 4])), '====');
  assert.equal(ops(lcs([1, 2, 3], [1, 9, 3])), '=-+=');
  assert.equal(ops(lcs([], [1, 2])), '++');
  assert.equal(ops(lcs([1, 2], [])), '--');
  assert.equal(ops(lcs(['a', 'b', 'c', 'd'], ['a', 'x', 'c', 'y', 'd'])), '=-+=+=');
  // Every '=' pairs equal items, and the script rebuilds b.
  const a = 'the quick brown fox jumps'.split(''), b = 'a quick brown dog jumped'.split('');
  const s = lcs(a, b);
  assert.ok(s.filter(x => x.op === '=').every(x => a[x.i] === b[x.j]));
  assert.equal(s.filter(x => x.op !== '-').map(x => b[x.j]).join(''), b.join(''));
  assert.equal(s.filter(x => x.op !== '+').map(x => a[x.i]).join(''), a.join(''));
});

test('diffWords: parts join back into either line', () => {
  const p = diffWords('Am   G  C', 'Am   F  C');
  assert.deepEqual(p.filter(x => x.op !== '+').map(x => x.text).join(''), 'Am   G  C');
  assert.deepEqual(p.filter(x => x.op !== '-').map(x => x.text).join(''), 'Am   F  C');
  assert.deepEqual(p.filter(x => x.op !== '=').map(x => x.op + x.text), ['-G', '+F']);
});

const A = `Title: Test
Key: Am

[Verse]
Am       G
la la la la
C        F
do re mi fa

[Chorus]
F   G
sing it`;

test('diffSong: identical texts have no changes', () => {
  const d = diffSong(A, A);
  assert.equal(changed(d), false);
  assert.equal(d.length, A.split('\n').length);
});

test('diffSong: a changed chord line is one ~ line marked chord, with the chord swap', () => {
  const B = A.replace('Am       G', 'Am       E7');
  const d = diffSong(A, B);
  const c = d.filter(l => l.op !== '=');
  assert.equal(c.length, 1);
  const l = c[0];
  assert.ok(l.op === '~' && l.chord);
  if (l.op === '~') {
    assert.equal(l.from, 'Am       G'); assert.equal(l.to, 'Am       E7');
    assert.deepEqual(l.parts.filter(p => p.op !== '=').map(p => p.op + p.text), ['-G', '+E7']);
  }
});

test('diffSong: a changed lyric line is ~ but not chord; added and removed lines stay + and -', () => {
  const B = A.replace('do re mi fa', 'do re mi sol').replace('sing it', 'sing it\nagain and again').replace('Key: Am\n', '');
  const d = diffSong(A, B);
  const c = d.filter(l => l.op !== '=');
  assert.deepEqual(c.map(l => l.op), ['-', '~', '+']);
  assert.equal((c[0] as any).text, 'Key: Am');
  assert.ok(c[1].op === '~' && !c[1].chord);
  assert.equal((c[2] as any).text, 'again and again');
});

test('diffSong: unlike lines are not paired', () => {
  const d = diffSong('[V]\nhello world\n', '[V]\ntotally different text\n');
  assert.deepEqual(d.filter(l => l.op !== '=').map(l => l.op), ['-', '+']);
});

test('diffSong: a transposed song changes chord lines only', () => {
  const B = A.replace('Am       G', 'Bm       A').replace('C        F', 'D        G').replace('F   G', 'G   A').replace('Key: Am', 'Key: Bm');
  const d = diffSong(A, B).filter(l => l.op !== '=');
  assert.equal(d.filter(l => l.op === '~' && l.chord).length, 3);
  assert.equal(d.length, 4); // and the Key line
});

const g = (n: string, f: number[], s?: string): Grip => ({ n, b: 1, f, g: [0, 0, 0, 0, 0, 0], ...(s ? { s } : {}) });

test('diffGrips: added, changed and removed, keyed by name and section', () => {
  const from = [g('C', [-1, 3, 2, 0, 1, 0]), g('G', [3, 2, 0, 0, 0, 3]), g('G', [3, 5, 5, 4, 3, 3], 'Chorus')];
  const to = [g('C', [-1, 3, 2, 0, 1, 0]), g('G', [3, 2, 0, 0, 3, 3]), g('D', [-1, -1, 0, 2, 3, 2])];
  const d = diffGrips(from, to)!;
  assert.deepEqual(d.map(c => `${c.op}${c.name}${c.section ? '@' + c.section : ''}`), ['~G', '+D', '-G@Chorus']);
  assert.equal(shape(d[0].from!), '320003');
  assert.equal(shape(d[0].to!), '320033');
  assert.deepEqual(diffGrips(to, to), []);
});

test('diffGrips: unknown grips (null) give no list', () => {
  assert.equal(diffGrips(null, []), null);
  assert.equal(diffGrips([], null), null);
});

test('shape: two-digit frets are spaced', () => {
  assert.equal(shape(g('X', [-1, 10, 12, 12, 11, 10])), 'x 10 12 12 11 10');
});
