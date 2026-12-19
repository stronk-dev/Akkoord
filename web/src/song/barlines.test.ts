// Bar lines from timing (AANVULLEN.md §4): golden files in testdata/bars
// (fictional songs; a .json beside a song holds synthetic inputs, else the
// song's own Tempo:, Time:, stamps and Line times are used), plus the rules
// that must always hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyEdits, textInputs, writeBars, type BarInputs, type BarResult, type BarScope } from './barlines.ts';
import { lineKinds, parseSong } from './parse.ts';
import { tokenize } from './chord.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/bars');
const f2 = (x: number) => x.toFixed(2);

/** A readable record of a result: the text, every edit with its bars, every note. */
export function report(r: BarResult): string {
  const out = [`source ${r.source} · meter ${r.meter.beats}/${r.meter.unit} (${r.meter.given ? 'Time:' : 'geschat ' + f2(r.meter.conf)})`, '--- text', r.text, '--- edits'];
  for (const e of r.edits) {
    out.push(`rows ${e.from}-${e.to - 1} ${e.kind} ${e.level}${e.taken ? '' : ' (niet aangevinkt)'} · ${e.why}`);
    for (const b of e.bars) out.push(`  ${b.line}:${b.col}${b.at !== undefined ? ' @' + f2(b.at) : ''} ${b.level} ${f2(b.conf)} ${b.why}`);
  }
  out.push('--- notes');
  for (const n of r.notes) out.push(`row ${n.row} ${n.level}: ${n.why}`);
  return out.join('\n') + '\n';
}

function run(name: string): BarResult {
  const src = readFileSync(join(dir, name + '.txt'), 'utf8');
  const jf = join(dir, name + '.json');
  const j: { inputs?: BarInputs; scope?: BarScope } = existsSync(jf) ? JSON.parse(readFileSync(jf, 'utf8')) : {};
  // Synthetic inputs (analysis, taps) come on top of what the text says (Tempo:, Time:, stamps).
  return writeBars(src, { ...textInputs(src), ...j.inputs }, j.scope ?? {});
}

test('golden bar lines', () => {
  const names = readdirSync(dir).filter(f => f.endsWith('.txt') && !f.endsWith('.golden.txt')).map(f => f.replace(/\.txt$/, ''));
  assert.ok(names.length >= 6);
  for (const name of names) {
    const got = report(run(name));
    const gf = join(dir, name + '.golden.txt');
    if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, got);
    assert.equal(got, readFileSync(gf, 'utf8'), `${name} differs from golden (UPDATE=1 to accept)`);
  }
});

const sungShape = (src: string) => parseSong(src).sections.map(s => s.lines.flatMap(l =>
  l.kind === 'pair' ? [`${l.chords}\n${l.lyric}`] : l.kind === 'lyric' ? [l.lyric] : []));
const chordSeq = (src: string) => parseSong(src).sections.map(s => s.lines.flatMap(l =>
  l.kind === 'chords' || l.kind === 'pair' ? tokenize(l.chords).filter(t => t.chord).map(t => t.text.replace(/\|/g, '')) : []).join(' '));

test('sung lines and the chord lines over them are never written; chords keep their order', () => {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.txt') && !f.endsWith('.golden.txt'))) {
    const name = f.replace(/\.txt$/, ''), src = readFileSync(join(dir, f), 'utf8'), r = run(name);
    assert.deepEqual(sungShape(r.text), sungShape(src), name);
    assert.deepEqual(chordSeq(r.text), chordSeq(src), name);
    // Every edit replaces only chord-only rows or staff rows.
    const kinds = lineKinds(src);
    for (const e of r.edits) for (let i = e.from; i < e.to; i++) assert.ok(['chord', 'tab'].includes(kinds[i].kind), `${name}: row ${i}`);
  }
});

test('a narrowed part changes only its own rows', () => {
  const src = readFileSync(join(dir, 'nachtlampje.txt'), 'utf8');
  const j = JSON.parse(readFileSync(join(dir, 'nachtlampje.json'), 'utf8'));
  const solo = parseSong(src).sections.findIndex(s => s.name === 'Solo');
  const r = writeBars(src, j.inputs, { sections: [solo] });
  assert.deepEqual(r.edits.map(e => e.section), [solo]);
  const a = src.split('\n'), b = r.text.split('\n');
  assert.equal(a.length, b.length);
  const changed = a.flatMap((l, i) => (l === b[i] ? [] : [i]));
  assert.deepEqual(changed, [r.edits[0].from]);
  // A row range outside every chord row changes nothing at all.
  assert.equal(writeBars(src, j.inputs, { rows: [8, 12] }).text, src);
});

test('edits apply one by one; uncertain rows are not taken by default', () => {
  const src = readFileSync(join(dir, 'nachtlampje.txt'), 'utf8');
  const j = JSON.parse(readFileSync(join(dir, 'nachtlampje.json'), 'utf8'));
  const r = writeBars(src, j.inputs);
  const odd = r.edits.find(e => e.level === 'Nakijken')!;
  assert.equal(odd.taken, false);
  assert.equal(odd.bars[0].why, 'hier lijkt een maat korter of langer');
  const taken = applyEdits(src, r.edits, e => e.taken).split('\n');
  assert.equal(taken[odd.from], 'E7');
  assert.equal(applyEdits(src, r.edits), r.text);
  assert.equal(applyEdits(src, []), src);
});

test('carriage returns, long rows and repeats', () => {
  const crlf = 'Tempo: 92\r\n\r\n[Intro]\r\nAm F C G\r\n\r\n[Couplet]\r\nla la\r\n';
  const r = writeBars(crlf);
  assert.equal(r.text, crlf.replace('Am F C G\r', '| Am | F | C | G |\r'));
  // A row of more than eight bars splits at bar lines into rows of four.
  const long = writeBars('[Solo]\nA B C D E F G A B C\n');
  assert.deepEqual(long.edits[0].after, ['| A | B | C | D |', '| E | F | G | A |', '| B | C |']);
  assert.deepEqual(long.edits[0].bars.map(b => b.line), [0, 0, 0, 0, 1, 1, 1, 1, 2, 2]);
  // A repeated row keeps its repeat and is not split.
  assert.deepEqual(writeBars('[Intro]\nAm F x2\n').edits[0].after, ['| Am | F | x2']);
});
