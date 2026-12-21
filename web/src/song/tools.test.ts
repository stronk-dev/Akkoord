// Gereedschap (AANVULLEN.md §5.3, A5): the spot a tap names, the first tools
// and how their changes join a proposal. Fictional songs from testdata/bars.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chartFromPaste } from './fill.ts';
import { alignRow, sourceHere, barsHere, eraseHere, runTool, spotAt, spotName, transposeHere } from './tools.ts';
import { applyProposal, baseRow, buildProposal, proposalLabel, toolProposal, withTool } from './proposal.ts';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../../../testdata/bars');
const SONG = readFileSync(join(dir, 'zangtijden.txt'), 'utf8');
const rows = SONG.split('\n');
const at = (start: string) => rows.findIndex(l => l.startsWith(start));
const INTRO = at('[Intro'), COUPLET = at('[Couplet'), SOLO = at('[Solo');

test('a tap names a spot: header → section, chord line or its lyric → the sung line, chord row, selection', () => {
  const sec = spotAt(SONG, SOLO)!;
  assert.equal(sec.kind, 'section');
  assert.equal(sec.where, 'Solo');
  assert.deepEqual(sec.scope, { sections: [2] });
  assert.equal(spotName(sec), 'Solo');
  const sung = spotAt(SONG, COUPLET + 2)!;
  assert.equal(sung.kind, 'sung');
  assert.deepEqual(sung.rows, [COUPLET + 1, COUPLET + 3]);
  assert.deepEqual(spotAt(SONG, COUPLET + 1)!.rows, sung.rows);
  const row = spotAt(SONG, INTRO + 1)!;
  assert.equal(row.kind, 'chords');
  assert.equal(spotName(row), `Intro · regel ${INTRO + 2}`);
  const sel = spotAt(SONG, COUPLET + 1, COUPLET + 5)!;
  assert.equal(sel.kind, 'lines');
  assert.deepEqual(sel.scope, { rows: [COUPLET + 1, COUPLET + 5] });
  assert.equal(spotAt(SONG, 0), null, 'a field is no spot');
  assert.equal(spotAt(SONG, INTRO - 1), null, 'nor a blank row');
});

test('Maatstrepen hier: bars on both standalone and paired chord rows', () => {
  const r = barsHere(SONG, spotAt(SONG, INTRO + 1)!);
  assert.deepEqual(r.changes.map(c => c.id), ['tool:bars:3+', `tool:bars:${INTRO + 1}`]);
  assert.equal(r.changes[1].after[0], '| Am7 | Dmaj7 | Am7 | E7sus4 |');
  assert.ok(r.changes.every(c => c.tool === 'Maatstrepen hier'));
  const sung = barsHere(SONG, spotAt(SONG, COUPLET + 2)!);
  assert.equal(sung.changes.length, 1);
  assert.equal(sung.changes[0].take, false);
  assert.deepEqual(sung.changes[0].after, ['Am7             | Dmaj7']);
  assert.equal(sung.changes[0].to, COUPLET + 2);
  // Already barred: nothing to do, and the card says why.
  const barred = SONG.replace('Am7 Dmaj7 Am7 E7sus4\n\n[Couplet', '| Am7 | Dmaj7 | Am7 | E7sus4 |\n\n[Couplet');
  const again = barsHere(barred, spotAt(barred, INTRO + 1)!);
  assert.equal(again.changes.length, 0);
  assert.match(again.note!, /maatstrepen/);
});

test('Wissen: chord rows go (words stay), or only the bar marks; columns over words are kept', () => {
  const src = SONG.replace('Am7               Dmaj7', '|Am7              |Dmaj7');
  const sec = spotAt(src, COUPLET)!;
  const chords = eraseHere(src, sec, 'chords');
  assert.equal(chords.changes.length, 2);
  const out = applyProposal(toolProposal(src, chords.changes)).split('\n');
  assert.ok(out.includes('De stoep is warm, de lucht is grijs') && out.includes('ik tel de druppels op de ruit'), 'the words stay');
  assert.equal(out.length, rows.length - 2);
  const bars = eraseHere(src, sec, 'bars');
  assert.equal(bars.changes.length, 1);
  assert.equal(bars.changes[0].after[0], ' Am7               Dmaj7');
  assert.equal(bars.changes[0].after[0].indexOf('Dmaj7'), src.split('\n')[COUPLET + 1].indexOf('Dmaj7'), 'the chord keeps its syllable');
  const grid = SONG.replace('Am7 Dmaj7 Am7 E7sus4 Am7 Dmaj7 E7sus4', '| Am7 | Dmaj7 | E7sus4 | % |');
  assert.equal(eraseHere(grid, spotAt(grid, SOLO)!, 'bars').changes[0].after[0], 'Am7 Dmaj7 E7sus4');
  assert.equal(eraseHere(SONG, spotAt(SONG, SOLO)!, 'bars').note, 'Hier staan geen maatstrepen.');
  assert.equal(eraseHere(SONG, spotAt(SONG, COUPLET + 2)!, 'chords').changes[0].from, COUPLET + 1, 'a lyric tap erases its chord line');
});

test('Transponeren hier: only the part moves, Key: and the rest stay', () => {
  const r = transposeHere(SONG, spotAt(SONG, SOLO)!, 2);
  assert.equal(r.changes.length, 1);
  assert.equal(r.changes[0].after[0], 'Bm7 Emaj7 Bm7 F#7sus4 Bm7 Emaj7 F#7sus4');
  assert.equal(r.changes[0].tool, 'Getransponeerd +1');
  const out = applyProposal(toolProposal(SONG, r.changes));
  assert.equal(out.split('\n').slice(0, SOLO).join('\n'), rows.slice(0, SOLO).join('\n'), 'everything before the Solo is byte-identical');
  const sung = transposeHere(SONG, spotAt(SONG, COUPLET + 1)!, -2);
  assert.equal(sung.changes[0].after[0].trim().split(/\s+/).join(' '), 'Gm7 Cmaj7');
  assert.equal(transposeHere(SONG, spotAt(SONG, SOLO)!, 0).changes.length, 0);
  assert.equal(runTool(SONG, spotAt(SONG, SOLO)!, 'transpose', { semis: 1 }).changes[0].after[0].split(' ')[0], 'Bbm7');
});

test('Uitlijnen opens on a sung line, not on a chord row', () => {
  assert.deepEqual(alignRow(SONG, spotAt(SONG, COUPLET)!), { row: COUPLET + 1 });
  assert.ok('note' in alignRow(SONG, spotAt(SONG, INTRO + 1)!));
});

test('a tool joins an open proposal: it replaces what it overlaps, keeps the rest; the label names the tool', () => {
  const p = buildProposal(SONG);
  const erase = eraseHere(SONG, spotAt(SONG, SOLO)!, 'chords').changes;
  const q = withTool(p, erase);
  assert.ok(!q.changes.some(c => c.id === `bars:${SOLO + 1}`), 'the solo bars are replaced by the erase');
  assert.ok(q.changes.some(c => c.id === `bars:${INTRO + 1}`), 'the intro bars stay');
  const chosen = new Map([[erase[0].id, true]]);
  assert.equal(proposalLabel(q, chosen), 'Aangevuld: maatstrepen · Intro · Gewist: akkoorden · Solo');
  assert.equal(proposalLabel(toolProposal(SONG, erase)), 'Gewist: akkoorden · Solo');
  // A row of the shown text maps back to the base: after the removed solo row nothing shifts before it.
  const shown = applyProposal(q, chosen).split('\n');
  assert.equal(shown.length, rows.length - 1);
  assert.equal(baseRow(q, chosen, COUPLET + 2), COUPLET + 2);
  const t = transposeHere(SONG, spotAt(SONG, COUPLET)!, 1).changes;
  const added = withTool(toolProposal(SONG, []), [...buildProposal(SONG).changes.filter(c => c.kind === 'field'), ...t]);
  assert.equal(baseRow(added, new Map([['field:time', true]]), SOLO + 1), SOLO, 'an added field shifts the rows below it by one');
});

test('Maatstrepen hier on a staff that does not divide evenly hands off to the tab editor (A10)', () => {
  const src = ['Title: Riff', 'Tempo: 96', 'Time: 4/4', '', '[Riff]', 'e|-----3-----5-----7-----8-----|', 'B|-------------------------------|',
    'G|-------------------------------|', 'D|-------------------------------|', 'A|-------------------------------|', 'E|-------------------------------|', ''].join('\n');
  const r = barsHere(src, spotAt(src, 7)!);
  assert.equal(r.changes.length, 0);
  assert.equal(r.tabEditor, 5);
  assert.match(r.note!, /tab-editor/);
});

const full = ['Title: Duinen', '', '[Couplet]', 'C       G', 'Kleine rivieren', 'G     C', 'bij de duinen', '', '[Brug]', 'F      C', 'Wit zand', ''].join('\n');
const fragment = (lyrics: string) => ({ id: 'paste', label: 'Geplakt', lyrics });
const chart = (body: string) => ({ id: 'paste', label: 'Geplakt', chart: chartFromPaste(body) });

test('rework one sung line even in a complete sheet, with both chords of a short fragment', () => {
  const spot = spotAt(full, 6)!;
  const { changes } = sourceHere(full, spot, chart('A  Em'));
  assert.equal(changes.length, 1);
  const c = changes[0];
  assert.deepEqual(c.before, ['G     C', 'bij de duinen']);
  assert.deepEqual(c.after[0].trim().split(/\s+/), ['A', 'Em']);
  assert.equal(c.after[1], 'bij de duinen');
  assert.equal(c.take, false, 'a doubtful source needs explicit acceptance');
  const review = toolProposal(full, changes);
  assert.equal(applyProposal(review, new Map()), full);
  assert.equal(applyProposal(review, new Map([[c.id, true]])), full.replace('G     C', c.after[0]));
});

test('a lyric fragment replaces the second pair alone, keeping the chords and CRLF', () => {
  const src = full.replaceAll('\n', '\r\n');
  const spot = spotAt(src, 5)!;
  const { changes } = sourceHere(src, spot, fragment('Hier danst de maan'));
  assert.equal(changes.length, 1);
  const c = changes[0];
  assert.equal(c.after[1], 'Hier danst de maan\r');
  assert.deepEqual(c.after[0].trim().split(/\s+/), ['G', 'C']);
  assert.equal(applyProposal(toolProposal(src, changes), new Map()), src.replace(c.before.join('\n'), c.after.join('\n')));
  assert.equal(sourceHere(src, spotAt(src, 4, 6)!, fragment('Geen halve regels')).changes.length, 0);
});

test('a complete record matches the chosen section and never appends unused stanzas', () => {
  const lyrics = fragment('[Couplet]\nMijn eerste reis\nOver de horizon\n\n[Brug]\nDe zon komt boven');
  const { changes } = sourceHere(full, spotAt(full, 8)!, lyrics);
  assert.deepEqual(changes.map(c => [c.from, c.to, c.after[1]]), [[9, 11, 'De zon komt boven']]);
  assert.equal(buildProposal(full, {}, { text: { list: [lyrics], pick: 'paste' } }).changes.some(c => c.to > c.from), false, 'ordinary fill stays gap only');
});

test('selected words use a pasted chart for placement without copying its words or changing the key', () => {
  const { changes } = sourceHere(full, spotAt(full, 3, 7)!, chart('Am   F\nAndere tekst\nF    C\nExtra woorden'));
  assert.equal(changes.length, 2);
  assert.deepEqual(changes.map(c => c.after[1]), ['Kleine rivieren', 'bij de duinen']);
  assert.ok(changes.every(c => c.from >= 3 && c.to <= 7 && c.kind === 'chords'));
});

test('a chord-only row can be repaired and a tab and its chord row stay untouched', () => {
  const base = '[Intro]\nAm F C G\n\n[Solo]\nEm\ne|--0--|\nB|--0--|\nG|--0--|\nD|--2--|\nA|--2--|\nE|--0--|';
  assert.equal(sourceHere(base, spotAt(base, 1)!, chart('D   G')).changes.length, 1);
  for (const source of [chart('D   G'), fragment('Boven het water')]) {
    const res = sourceHere(base, spotAt(base, 3)!, source);
    assert.deepEqual(res.changes, []);
    assert.ok(res.note);
  }
});
