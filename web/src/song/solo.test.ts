import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, readdirSync, existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseSong, type Line } from './parse.ts';
import { isSoloSection, isSoloLabel, soloTabs, withoutSolo, SOLO_HIDDEN } from './solo.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/solo');
const show = (l: Line) => l.kind === 'pair' ? l.chords.trimEnd() + ' / ' + l.lyric : l.kind === 'chords' ? l.chords : l.kind === 'lyric' ? l.lyric : l.kind === 'blank' ? '' : l.text;

/** What a member with Solonoten: Verbergen sees, section by section. */
function describe(src: string): string {
  let out = '';
  for (const s of parseSong(src).sections) {
    const w = withoutSolo(s);
    out += `== ${w.name}${w.remark ? ' (' + w.remark + ')' : ''}: hides ${soloTabs(s).size} of ${s.lines.filter(l => l.kind === 'tab').length} tab lines\n`;
    for (const l of w.lines) out += `${l.kind.padEnd(6)}| ${show(l)}\n`;
  }
  return out;
}

test('golden: solo notes hidden, riffs and chords kept', () => {
  for (const f of readdirSync(dir).filter(f => f.endsWith('.txt') && !f.endsWith('.golden.txt'))) {
    const got = describe(readFileSync(join(dir, f), 'utf8'));
    const gf = join(dir, f.replace(/\.txt$/, '.golden.txt'));
    if (process.env.UPDATE || !existsSync(gf)) writeFileSync(gf, got);
    assert.equal(got, readFileSync(gf, 'utf8'), `${f} differs from golden (UPDATE=1 to accept)`);
  }
});

test('section names bands write for a solo', () => {
  for (const name of ['Solo', 'Solo 2', 'solo', 'Gitaarsolo', 'Guitar Solo', 'Pianosolo 1', 'Solo outro', 'Sax-solo'])
    assert.ok(isSoloSection({ name }), name);
  for (const name of ['Couplet 1', 'Refrein', 'Riff', 'Intro', 'Tussenspel', 'Consolidatie', ''])
    assert.ok(!isSoloSection({ name }), name);
  assert.ok(isSoloSection({ name: 'Brug', remark: 'gitaarsolo' }));
  assert.ok(!isSoloSection({ name: 'Brug', remark: 'fuzz aan, daarna solo van Bas' }));
});

test('solo labels inside a section', () => {
  const yes = ['Solo', 'Solo:', 'SOLO x2', '(Gitaarsolo)', 'Guitar solo', 'Solo 2:', 'solo gitaar'];
  for (const t of yes) assert.ok(isSoloLabel({ kind: 'lyric', lyric: t }), t);
  assert.ok(isSoloLabel({ kind: 'label', text: 'Solo' }));
  assert.ok(isSoloLabel({ kind: 'note', text: 'solo' }));
  for (const t of ['Ik zing solo vannacht', 'Riff', 'solo voor jou alleen', 'Zingen we samen solo'])
    assert.ok(!isSoloLabel({ kind: 'lyric', lyric: t }), t);
  assert.ok(!isSoloLabel({ kind: 'chords', chords: 'Am Dm' }));
});

test('a section without solo notes is returned as is', () => {
  const s = parseSong('[Riff]\ne|--3--0--|\nB|-----1--|\nG|--------|\nD|--------|\nA|--------|\nE|--------|\n').sections[0];
  assert.equal(withoutSolo(s), s);
  const z = parseSong('[Couplet]\nSolo\nAm Dmaj7 / Am E7\n').sections[0];
  assert.equal(withoutSolo(z), z, 'a solo over chords only hides nothing');
});

test('hiding keeps the parsed lines (rows, kanttekeningen) and never touches the source', () => {
  const src = '[Solo] lang\n| Am | E7 |\ne|-5-8-|\nB|-----|\nG|-----|\nD|-----|\nA|-----|\nE|-----|\n';
  const s = parseSong(src).sections[0], w = withoutSolo(s);
  assert.deepEqual(w.lines.map(l => l.kind), ['chords']);
  assert.equal(w.lines[0], s.lines[0], 'same line objects, so row maps still find them');
  assert.equal(w.remark, 'lang · ' + SOLO_HIDDEN);
  assert.equal(s.lines.filter(l => l.kind === 'tab').length, 6, 'the parsed song is unchanged');
});
