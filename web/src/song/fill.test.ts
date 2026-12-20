// Aanvullen A8 (chords into words) and A9 (words under chords): golden files
// in testdata/fill (fictional songs; a .json beside a sheet names the mode,
// the source and an optional scope), plus the rules that must always hold.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chartFromPaste, chartFromProgression, chordsIntoText, textIntoChords, type FillResult } from './fill.ts';
import { applyEdits } from './barlines.ts';
import { tokenize } from './chord.ts';
import type { GapScope } from './gaps.ts';
import type { Progression } from './discovery.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/fill');
const f2 = (x: number) => x.toFixed(2);

interface Case { mode: 'chords' | 'text'; catalogue?: Progression; paste?: string; lyrics?: string; scope?: GapScope }

function run(name: string): { src: string; r: FillResult; c: Case } {
  const src = readFileSync(join(dir, name + '.txt'), 'utf8');
  const c: Case = JSON.parse(readFileSync(join(dir, name + '.json'), 'utf8'));
  const r = c.mode === 'chords'
    ? chordsIntoText(src, c.catalogue ? chartFromProgression(c.catalogue) : chartFromPaste(readFileSync(join(dir, c.paste!), 'utf8')), { scope: c.scope })
    : textIntoChords(src, readFileSync(join(dir, c.lyrics!), 'utf8'), { scope: c.scope });
  return { src, r, c };
}

/** A readable record of a result: the text with the taken changes, every change with its marks, notes, the alternative. */
function report(src: string, r: FillResult): string {
  const out = [`source ${r.source}`];
  if (r.check) out.push(`check ${r.check.verdict} · shift ${r.check.shift}${r.check.cause ? ' · ' + r.check.cause : ''}`);
  out.push('--- text (taken)', applyEdits(src, r.edits, e => e.taken), '--- edits');
  for (const e of r.edits) {
    out.push(`rows ${e.from}-${e.to - 1} ${e.kind} ${e.where || '-'} ${e.level}${e.taken ? '' : ' (niet aangevinkt)'} · ${e.why}${e.dropsBars ? ' · maatstrepen boven zang weg' : ''}`);
    for (const l of e.after) out.push('  | ' + l);
    for (const b of e.bars) out.push(`  ${b.line}:${b.col} ${b.level} ${f2(b.conf)} ${b.why}`);
  }
  out.push('--- notes');
  for (const n of r.notes) out.push(`row ${n.row} ${n.level}: ${n.why}`);
  if (r.unused.length) out.push('unused ' + r.unused.join(', '));
  if (r.shapes) out.push(`--- ${r.shapes.label}`, r.shapes.text);
  return out.join('\n') + '\n';
}

const names = () => readdirSync(dir).filter(f => f.endsWith('.json') && !f.includes('.bron')).map(f => f.replace(/\.json$/, ''));

test('golden fills, both directions', () => {
  const list = names();
  assert.ok(list.length >= 7);
  for (const name of list) {
    const { src, r } = run(name);
    const got = report(src, r);
    const gf = join(dir, name + '.golden.txt');
    if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, got);
    assert.equal(got, readFileSync(gf, 'utf8'), `${name} differs from golden (UPDATE=1 to accept)`);
  }
});

const squash = (s: string) => s.replace(/\r$/, '').trim().replace(/\s+/g, ' ');
const chordsOf = (line: string) => tokenize(line).filter(t => t.chord).map(t => t.text.replace(/[|]/g, ''));

test('A8 only adds a chord row over a word row: the words keep their letters, nothing else changes', () => {
  for (const name of names()) {
    const { src, r, c } = run(name);
    if (c.mode !== 'chords') continue;
    const rows = src.split('\n');
    for (const e of r.edits) {
      assert.deepEqual(e.before, rows.slice(e.from, e.to), name);
      if (e.kind === 'field') { assert.equal(e.from, e.to); continue }
      if (!e.before.length) continue; // chord rows for an empty section
      assert.equal(e.before.length, 1, name);
      assert.equal(e.after.length, 2, name);
      assert.equal(squash(e.after[1]), squash(e.before[0]), `${name}: row ${e.from} keeps its words`);
      assert.equal(e.bars.length, chordsOf(e.after[0]).length, `${name}: a mark per chord`);
    }
  }
});

test('A9 keeps every chord row\'s chords in order and never touches a section that has words', () => {
  for (const name of names()) {
    const { src, r, c } = run(name);
    if (c.mode !== 'text') continue;
    const rows = src.split('\n');
    for (const e of r.edits) {
      assert.deepEqual(e.before, rows.slice(e.from, e.to), name);
      const held = (t: string) => t !== '%' && !/^\.+$/.test(t);
      // A grid row's chord held into the next bar is written once over the words.
      const grid = e.before.some(l => /\|/.test(l));
      const before = e.before.flatMap(l => tokenize(l).map(t => t.text.replace(/[|:]/g, '')).filter(t => t && held(t)))
        .filter((t, i, a) => !grid || t !== a[i - 1]);
      const after = e.after.flatMap(chordsOf);
      if (e.before.length) assert.deepEqual(after, before, `${name}: rows ${e.from}-${e.to - 1}`);
      // No bar mark over a sung line, unless the person keeps them (withBars).
      for (const l of e.after) assert.ok(!/\|/.test(l), `${name}: ${l}`);
      if (e.dropsBars) assert.ok(e.withBars!.some(l => /\|/.test(l)));
    }
  }
});

test('a change with a Nakijken mark is not taken, unless its only doubt is a guessed chord ("?" shown); every other change is', () => {
  const guess = (b: { why: string }) => b.why === 'plek op de lettergreep onzeker';
  for (const name of names()) {
    const { r } = run(name);
    for (const e of [...r.edits, ...(r.shapes?.edits ?? [])]) {
      const hard = e.bars.some(b => b.level === 'Nakijken' && !guess(b)) || (e.level === 'Nakijken' && !e.bars.some(guess));
      assert.equal(e.taken, !hard, `${name}: ${e.from}`);
    }
  }
});

test('a narrowed scope leaves the text outside it byte-identical', () => {
  const src = readFileSync(join(dir, 'herhaling.txt'), 'utf8');
  const chart = chartFromProgression(JSON.parse(readFileSync(join(dir, 'herhaling.json'), 'utf8')).catalogue);
  const whole = chordsIntoText(src, chart);
  const part = chordsIntoText(src, chart, { scope: { sections: [1] } });
  assert.ok(part.edits.length && part.edits.length < whole.edits.length);
  assert.ok(part.edits.every(e => e.section === 1));
  const rows = chordsIntoText(src, chart, { scope: { rows: [7, 9] } });
  assert.deepEqual(rows.edits.map(e => e.from), [7, 8]);
  // Rows outside the edits are the same lines in the same order.
  const kept = src.split('\n').filter((_, i) => !rows.edits.some(e => i >= e.from && i < e.to));
  const out = rows.text.split('\n');
  assert.ok(kept.every(l => out.includes(l)));
  assert.equal(out.length, src.split('\n').length + 2);

  const lyr = readFileSync(join(dir, 'strofen.txt'), 'utf8');
  const words = readFileSync(join(dir, 'strofen.bron.txt'), 'utf8');
  const one = textIntoChords(lyr, words, { scope: { sections: [2] } });
  assert.ok(one.edits.length && one.edits.every(e => e.section === 2));
});

test('A8 never writes into a section that has chords, and a filled sheet gives nothing', () => {
  const src = readFileSync(join(dir, 'herhaling.txt'), 'utf8');
  const chart = chartFromProgression(JSON.parse(readFileSync(join(dir, 'herhaling.json'), 'utf8')).catalogue);
  const once = chordsIntoText(src, chart);
  const again = chordsIntoText(applyEdits(src, once.edits), chart);
  assert.equal(again.edits.length, 0);
});

test('A8 refuses to take a chart that does not fit: proposed, every change to check', () => {
  const src = 'Key: C\n\n[Intro]\nC   F   G   C\nAm   F   G   C\n\n[Couplet]\nhet regent op het dak\nde kat ligt bij het vuur\n';
  const chart: Progression = {
    id: '1', source: 'Chordonomicon', artist: '', title: '', license: 'CC BY-NC 4.0',
    chords: ['C#', 'G', 'C#', 'G', 'F#', 'C', 'F#', 'C'], parts: [{ kind: 'verse', n: 1, chords: ['C#', 'G', 'F#', 'C'] }],
  };
  const r = chordsIntoText(src, chartFromProgression(chart));
  assert.ok(r.check && ['past niet', 'twijfelachtig'].includes(r.check.verdict), r.check?.verdict);
  assert.ok(r.edits.length);
  assert.ok(r.edits.every(e => !e.taken && e.level === 'Nakijken'));
});

test('A8 with Capo: in the sheet writes the shapes for that capo', () => {
  const src = 'Key: A\nCapo: 2\n\n[Couplet]\nde fietsen staan te glimmen\nde goot zingt met ons mee\n';
  const chart: Progression = {
    id: '2', source: 'Chordonomicon', artist: '', title: '', license: '',
    chords: ['A', 'D', 'E', 'A'], parts: [{ kind: 'verse', n: 1, chords: ['A', 'D', 'E', 'A'] }],
  };
  const r = chordsIntoText(src, chartFromProgression(chart));
  assert.equal(r.check!.verdict, 'past');
  assert.deepEqual(r.edits.flatMap(e => chordsOf(e.after[0])), ['G', 'C', 'D', 'G']);
  assert.equal(r.shapes, undefined);
});

test('A8 into words without sections takes the chart as one run of lines', () => {
  const src = 'Title: Zonder secties\nKey: D\n\nhet water klotst tegen de kade\neen meeuw die ruzie zoekt\nhaventje, haventje\nhou me nog even vast\n';
  const r = chordsIntoText(src, chartFromPaste(readFileSync(join(dir, 'extra.bron.txt'), 'utf8')));
  // Four lines of verse, one missing line; the chorus lines are found by their words.
  const byRow = new Map(r.edits.map(e => [e.from, chordsOf(e.after[0]).join(' ')]));
  assert.equal(byRow.get(3), 'D G');
  assert.equal(byRow.get(5), 'G A');
  assert.equal(byRow.get(6), 'Bm A D');
});

test('A9 from pasted text with only line breaks, and refusals', () => {
  const src = 'Title: Kort\n\n[Couplet]\nC   F\nG   C\n';
  const r = textIntoChords(src, 'het stof danst in de zon\nde dakpan tikt een maat\n');
  assert.equal(r.edits.length, 2);
  assert.equal(squash(r.edits[1].after[1]), 'de dakpan tikt een maat');
  assert.throws(() => chartFromPaste('alleen woorden\nen nog meer woorden'), /Geen akkoorden/);
  // A sheet that already has words everywhere gets nothing.
  const full = textIntoChords(applyEdits(src, r.edits), 'het stof danst in de zon\nde dakpan tikt een maat\n');
  assert.equal(full.edits.length, 0);
});

test('carriage returns stay where the sheet had them', () => {
  const src = 'Key: C\r\n\r\n[Couplet]\r\nhet regent op het dak\r\nde kat ligt bij het vuur\r\n';
  const chart: Progression = { id: '3', source: 'Chordonomicon', artist: '', title: '', license: '', chords: ['C', 'F', 'G', 'C'], parts: [{ kind: 'verse', n: 1, chords: ['C', 'F', 'G', 'C'] }] };
  const r = chordsIntoText(src, chartFromProgression(chart));
  for (const e of r.edits) for (const l of e.after) assert.ok(l.endsWith('\r'), JSON.stringify(l));
});
