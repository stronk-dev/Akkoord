import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { byId } from '../music/instruments.ts';
import { a4, fit, PRINT, type Fit, type Block } from './layout.ts';
import { arranged, kantsOn, parseSong, rowOf, type Line, type Section } from './parse.ts';
import { sheetReading } from './reading.ts';
import { stageFit } from './stage.ts';
import { vormContext, vormNote, vormPages, vormSections, writtenBars } from './vorm.ts';

// What a drummer or a cold reader sees in each projected line, one row per line.
function dump(secs: Section[]): string {
  const out: string[] = [];
  for (const s of secs) {
    out.push(`[${s.name}]${s.remark ? ' ' + s.remark : ''}`);
    if (s.kant) out.push('>> ' + s.kant);
    for (const l of s.lines) {
      const kants = (kantsOn.get(l) ?? []).filter(k => k.from === l).map(k => `  >> ${k.text}`).join('');
      if (l.kind === 'pair') out.push(`${l.chords.trimEnd()}\n${l.lyric}${kants}`);
      else if (l.kind === 'chords') out.push(l.chords.trimEnd() + kants);
      else if (l.kind === 'lyric') out.push(l.lyric + kants);
      else if (l.kind === 'note') out.push('> ' + l.text);
      else if (l.kind === 'blank') out.push('');
      else out.push(l.text + kants);
    }
  }
  return out.join('\n') + '\n';
}

test('drums and percussion read Vorm on Automatisch, anyone may pick it, other parts keep their reading', () => {
  for (const id of ['drums', 'percussion']) {
    const r = sheetReading('auto', byId(id), 'Am', 0, 0)!;
    assert.equal(r.vorm, true, id);
    assert.equal(r.lyrics, undefined);
    assert.equal(r.key, 'Am');
    assert.deepEqual(r.note, { key: 'set.readingVormNote', vars: { n: '4' } });
  }
  assert.equal(sheetReading('vorm', byId('guitar'), 'C', 2, 0)?.vorm, true);
  assert.equal(sheetReading('vorm', undefined, 'C', 2, 0)?.key, 'D');
  assert.equal(sheetReading('auto', byId('piano'), 'C', 0, 0), undefined);
  assert.equal(sheetReading('auto', byId('guitar'), 'C', 0, 0), undefined);
  assert.equal(sheetReading('auto', byId('vocals'), 'C', 0, 0)?.vorm, undefined);
  // A drummer who picked Akkoorden sees the whole sheet.
  assert.equal(sheetReading('chords', byId('drums'), 'C', 0, 0), undefined);
});

test('the count-in follows the time signature, one bar as the click counts it', () => {
  assert.deepEqual(vormNote(''), { key: 'set.readingVormNote', vars: { n: '4' } });
  assert.deepEqual(vormNote('6/8'), { key: 'set.readingVormNote', vars: { n: '6' } });
  assert.deepEqual(vormNote('7/8 3+2+2'), { key: 'set.readingVormNote', vars: { n: '7' } });
  assert.deepEqual(vormNote('rubato'), { key: 'set.readingVormNote', vars: { n: '4' } });
});

test('Vorm keeps heads, bars, hits, notes and the first sung line, and drops the rest of the text and chord names', () => {
  const song = parseSong([
    'Time: 4/4',
    '[Intro] x2',
    '| Am . . . | F . HIT . |',
    '[Couplet]',
    'Am         F',
    'De boot vaart uit',
    'C          G',
    'Het water is stil',
    '> Rustig, alleen ride',
    '[Refrein]',
    '| C | G | Am | F STOP |',
    'Zing het mee',
    '| C | G | F | F |',
    'Nog een keer',
    'e|-----3-----|',
    'B|---1---1---|',
    'G|-0-------0-|',
    'D|-----------|',
    'A|-----------|',
    'E|-----------|',
    '[Slot]',
    'C          G',
    'Daar gaat hij',
    'F          C',
    'Weg over zee',
    '| C | FERMATE |',
  ].join('\n'));
  const out = vormSections(arranged(song));
  const [intro, couplet, refrein, slot] = out;
  assert.deepEqual(out.map(s => s.name), ['Intro', 'Couplet', 'Refrein', 'Slot']);
  // Section heads keep their own ×N and gain the written bars (× N).
  assert.equal(intro.remark, 'x2 · 4 maten');
  assert.equal(intro.lines.length, 1);
  assert.equal((intro.lines[0] as { chords: string }).chords.trim().replace(/\s+/g, ' '), '| . . . | . HIT . |');
  // Without written bars there is no count to give.
  assert.equal(couplet.remark, undefined);
  assert.deepEqual(couplet.lines.map(l => l.kind), ['lyric', 'note']);
  assert.equal((couplet.lines[0] as { lyric: string }).lyric, 'De boot vaart uit');
  // Bar lines stay even on sung lines; only the first sung line keeps its words.
  assert.equal(refrein.remark, '8 maten');
  assert.deepEqual(refrein.lines.map(l => l.kind), ['pair', 'chords']);
  assert.equal((refrein.lines[0] as { lyric: string }).lyric, 'Zing het mee');
  assert.doesNotMatch(dump(out), /Nog een keer|water|Weg over|(?<![A-Z])[A-G]m?\s*\|/);
  assert.match(dump(out), /STOP/);
  // The guitar's tab staff is not the drummer's.
  assert.ok(!refrein.lines.some(l => l.kind === 'tab'));
  // The ending: the last section's cue line and its final hold.
  assert.deepEqual(slot.lines.map(l => l.kind), ['lyric', 'chords']);
  assert.match(dump([slot]), /Daar gaat hij\n\|\s+\|\s+FERMATE \|/);
});

test('source rows survive so a tap and ink still land on the band line', () => {
  const song = parseSong('[Couplet]\n| Am | F HIT |\nDe boot vaart uit\nAm F\nNog een keer');
  const [s] = vormSections(song.sections);
  assert.deepEqual(s.lines.map(l => rowOf.get(l)), [1]);
  const pair = s.lines[0] as Extract<Line, { kind: 'pair' }>;
  assert.equal(pair.kind, 'pair');
  assert.equal(pair.lyric, 'De boot vaart uit');
});

test('drum rows and the drummer’s own lane stay, anchored to their bar line', () => {
  const song = parseSong([
    '[Couplet]',
    '| Am | F |',
    'De boot vaart uit',
    'Drums: groove',
    'HH|x-x-x-x-|x-x-x-x-|',
    'SD|----o---|----o---|',
    'BD|o-------|o---o---|',
    'C  G',
    'Nog een keer',
  ].join('\n'));
  const [s] = vormSections(song.sections);
  const text = dump([s]);
  assert.match(text, /Drums: groove\nHH\|x-x-x-x-\|x-x-x-x-\|\nSD\|/);
  assert.doesNotMatch(text, /Nog een keer/);
  // The lane keeps its own lines, so the measure grid still finds them.
  const lane = song.sections[0].lanes![0];
  assert.ok(lane.lines.every(l => s.lines.includes(l)));
});

test('a kanttekening on a dropped line moves to what is left, or becomes a note', () => {
  const song = parseSong([
    '[Couplet]',
    '>> fuzz aan {',
    'Am F',
    'De boot vaart uit',
    'C G',
    'Het water is stil',
    '>> }',
    'Am F',
    'Nog een regel',
    '>> stop op 4',
  ].join('\n'));
  const [s] = vormSections(song.sections);
  const text = dump([s]);
  assert.match(text, /De boot vaart uit {2}>> fuzz aan/);
  assert.match(text, /> stop op 4/);
  // The band's own lines keep their notes untouched.
  const band = song.sections[0].lines.find(l => l.kind === 'pair' && l.lyric === 'Het water is stil')!;
  assert.equal(kantsOn.get(band)?.[0].text, 'fuzz aan');
});

test('the first sung line follows the section, not the page piece it was cut into', () => {
  const song = parseSong('[Couplet]\nAm F\nEen\nC G\nTwee\n\nAm F\nDrie\nC G\nVier');
  const ctx = vormContext(song.sections);
  const whole = song.sections[0];
  const second = { ...whole, name: 'Couplet (vervolg)', lines: whole.lines.slice(5) };
  const [piece] = vormSections([second], ctx);
  assert.deepEqual(piece.lines, []);
  assert.equal(piece.remark, undefined);
});

test('written bars count measures and repeats; any line without bars leaves the count open', () => {
  const s = (src: string) => parseSong(src).sections[0];
  assert.equal(writtenBars(s('[Intro]\n| C | G |\n| F | C | x2')), 6);
  assert.equal(writtenBars(s('[Intro] x2\n| C | G |')), 4);
  assert.equal(writtenBars(s('[Intro]\n| C | G |\nC G\nla la')), null);
  assert.equal(writtenBars(s('[Intro]\nla la')), null);
});

test('a drum staff that wraps on a phone shows once: the band layout’s repeated rows do not come along', () => {
  const groove = 'x-x-x-x-'.repeat(1);
  const song = parseSong([
    '[Couplet]',
    '| Am | F | C | G | Am | F | C | G |',
    'Drums: groove',
    'HH|' + Array(8).fill(groove).join('|') + '|',
    'SD|' + Array(8).fill('----o---').join('|') + '|',
    'BD|' + Array(8).fill('o-------').join('|') + '|',
    ...Array.from({ length: 12 }, (_, i) => `Am F\nregel ${i} van het couplet`),
  ].join('\n'));
  const secs = arranged(song), frame = { width: 390, height: 760, margin: 18, gutter: 32, headRows: 3.2 };
  const o = { minFont: 12, readable: 20, maxFont: 46, step: 1, columns: [1, 2, 3], charWidth: 0.6, lineHeight: 1.2 };
  const band = stageFit(secs, frame, o, false);
  const labels = (f: Fit & { flow?: Map<Line, { start: number }[]> }) => f.blocks.flatMap(b => b.section.lines)
    .filter(l => l.kind === 'label' && (f.flow?.get(l)?.[0]?.start ?? 0) === 0).length;
  assert.equal(labels(band), 1);
  assert.ok(band.blocks.flatMap(b => b.section.lines).filter(l => l.kind === 'label').length > 1, 'the band’s staff wraps at 390');
  const mine = vormPages(band, vormContext(secs), (sections, page) => stageFit(sections, page ? { ...frame, headRows: 0 } : frame,
    { ...o, minFont: band.font, readable: band.font, maxFont: band.font, columns: [band.columns] }, false));
  assert.equal(labels(mine), 1);
});

// A long song with lyrics on every line: the drummer's Vorm sheet turns where the band's sheet turns.
const long = (() => {
  const lines = ['Title: Lange avond', 'Tempo: 96', ''];
  for (let v = 1; v <= 6; v++) {
    lines.push(`[Couplet ${v}]`, '| Am | F | C | G |');
    for (let i = 0; i < 8; i++) lines.push(`Am       F`, `regel ${v}.${i} van een lang couplet`);
    lines.push(`[Refrein ${v}]`, '| C | G HIT | Am | F STOP |', `zing het refrein ${v}`);
    for (let i = 0; i < 4; i++) lines.push('C        G', `nog een regel ${v}.${i}`);
  }
  return parseSong(lines.join('\n'));
})();

function firstLines(f: Fit): string[] {
  return Array.from({ length: f.pages }, (_, p) => {
    const first = f.placed.filter(x => x.page === p)[0];
    const b: Block = f.blocks[first.block];
    return `${b.name ?? b.section.name}#${b.occ}:${b.keys[0] ?? ''}`;
  });
}

test('Vorm on paper turns on the same lines as the band’s paper, at the band’s size', () => {
  const secs = arranged(long), frame = a4(), o = { ...PRINT, maxPages: 3 };
  const band = fit(secs, frame, o);
  assert.ok(band.pages >= 2, 'the example needs a page turn');
  const ctx = vormContext(secs);
  const mine = vormPages(band, ctx, (sections, page) => fit(sections, page ? { ...frame, headRows: 0 } : frame,
    { ...o, minFont: band.font, readable: band.font, maxFont: band.font, columns: [band.columns] }));
  assert.equal(mine.pages, band.pages);
  assert.equal(mine.font, band.font);
  // Every page opens on the same section; the piece is the same band line.
  const heads = (f: Fit) => Array.from({ length: f.pages }, (_, p) => {
    const b = f.blocks[f.placed.filter(x => x.page === p)[0].block];
    return [b.seq, b.name ?? b.section.name.replace(/ \(vervolg\)$/, '')];
  });
  assert.deepEqual(heads(mine), heads(band));
  assert.deepEqual(firstLines(mine).map(s => s.split(':')[0]), firstLines(band).map(s => s.split(':')[0]));
  // Less text on the same pages.
  const rows = (f: Fit, p: number) => f.placed.filter(x => x.page === p).reduce((a, x) => a + f.blocks[x.block].rows, 0);
  for (let p = 0; p < band.pages; p++) assert.ok(rows(mine, p) < rows(band, p), `page ${p + 1}`);
  // No sung line beyond the first per section reaches the page.
  const words = mine.blocks.flatMap(b => b.section.lines.flatMap(l => 'lyric' in l ? [l.lyric] : []));
  assert.ok(words.every(w => /^(regel \d\.0|zing het refrein)/.test(w)), words.join('|'));
});

test('Vorm on a screen keeps the band’s screens and the timed badge on the first piece only', () => {
  const secs = arranged(long), frame = { width: 390, height: 760, margin: 18, gutter: 32, headRows: 3.2 };
  const o = { minFont: 12, readable: 20, maxFont: 46, step: 1, columns: [1, 2, 3], charWidth: 0.6, lineHeight: 1.2 };
  const band = stageFit(secs, frame, o, false);
  assert.ok(band.pages > 2);
  const ctx = vormContext(secs);
  const mine = vormPages(band, ctx, (sections, page) => stageFit(sections, page ? { ...frame, headRows: 0 } : frame,
    { ...o, minFont: band.font, readable: band.font, maxFont: band.font, columns: [band.columns] }, false));
  assert.equal(mine.pages, band.pages);
  const seqs = (f: Fit) => Array.from({ length: f.pages }, (_, p) => f.blocks[f.placed.filter(x => x.page === p)[0].block].seq);
  assert.deepEqual(seqs(mine), seqs(band));
  assert.ok('flow' in mine && mine.flow instanceof Map);
});

test('golden: a drummer’s Vorm sheet of an original song', () => {
  const dir = new URL('../../../testdata/vorm/', import.meta.url);
  const song = parseSong(readFileSync(new URL('zomeravond.txt', dir), 'utf8'));
  const got = dump(vormSections(arranged(song)));
  const golden = new URL('zomeravond.golden.txt', dir);
  if (process.env.UPDATE) writeFileSync(golden, got);
  assert.equal(got, readFileSync(golden, 'utf8'));
});

// The road map a brief without login draws (W99) is this reading's: play
// order, the bars of one pass (writtenBars without the head's ×N), the head's
// ×N, the rhythm directions on shared chord lines and the lanes. Shared with
// internal/scat (testdata/vorm/roadmap.json, scat.Form).
test('the brief road map is the Vorm reading (testdata/vorm/roadmap.json)', async () => {
  const { tokenize, rhythmMark } = await import('./chord.ts');
  const { timesOf } = await import('./autoscroll.ts');
  const cases: { about: string; src: string; steps: { raw: string; bars: number; times: number; hits?: string[]; lanes?: string[] }[] }[] =
    JSON.parse(readFileSync(new URL('../../../testdata/vorm/roadmap.json', import.meta.url), 'utf8')).cases;
  for (const c of cases) {
    const song = parseSong(c.src);
    const model = new Map<string, Section>();
    for (const s of song.sections) if (s.lines.length && !model.has(s.name.toLowerCase())) model.set(s.name.toLowerCase(), s);
    const step = (s: Section) => {
      const m = s.lines.length ? s : model.get(s.name.toLowerCase()) ?? s, times = timesOf(s);
      const lanes = new Set(m.lanes?.flatMap(l => l.lines));
      const hits = m.lines.filter(l => !lanes.has(l) && (l.kind === 'chords' || l.kind === 'pair'))
        .flatMap(l => tokenize((l as { chords: string }).chords).map(t => rhythmMark(t.text)).filter(Boolean) as string[]);
      const bars = writtenBars(m);
      return { raw: s.name, bars: bars ? bars / timesOf(m) : 0, times, ...(hits.length ? { hits } : {}), ...(m.lanes?.length ? { lanes: m.lanes.map(l => l.part) } : {}) };
    };
    // arranged() picks the last section of a name; the road map plays the first one written.
    const order = song.order.length ? song.order.flatMap(n => song.sections.find(s => s.name.toLowerCase() === n.toLowerCase()) ?? []) : arranged(song);
    assert.deepEqual(order.map(step), c.steps.map(({ raw, bars, times, hits, lanes }) => ({ raw, bars, times, ...(hits ? { hits } : {}), ...(lanes ? { lanes } : {}) })), c.about);
  }
});
