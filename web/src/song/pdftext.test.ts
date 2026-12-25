import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openPdf, pageText } from '../pdf/pdf.ts';
import { pdfText, pageLines, hasTextLayer } from './pdftext.ts';
import { readDocument } from './bulk.ts';

const pdf = (f: string) => openPdf(new Uint8Array(readFileSync(new URL('../../../testdata/pdf/' + f, import.meta.url))));
async function text(f: string) {
  const doc = pdf(f);
  const pages = [];
  for (let i = 0; i < doc.pages.length; i++) pages.push(await pageText(doc, i));
  return pdfText(pages);
}

test('a text-layer PDF: lines in reading order, chords over the right syllable', async () => {
  const t = await text('sheet.pdf');
  const lines = t.split('\n');
  assert.equal(lines[0], 'Zomerlicht op de kade');
  const chord = lines.findIndex(l => /^G {11}C {8}D$/.test(l));
  assert.ok(chord > 0, t);
  assert.equal(lines[chord + 1], 'Lampen gaan aan langs het water');
  assert.ok(lines.includes('[Couplet 1]'));
  assert.ok(lines.includes('Pagina twee') && lines.includes('[Refrein]'), 'the second page follows');
  assert.ok(hasTextLayer(t));
});

test('embedded fonts and encryption read the same text', async () => {
  assert.equal(await text('rc4.pdf'), await text('sheet.pdf'));
});

test('a scan has no text layer', async () => {
  for (const f of ['scan-g4.pdf', 'scan-jpeg.pdf']) {
    const t = await text(f);
    assert.equal(hasTextLayer(t), false, f);
  }
});

test('the text becomes a song with sections and chords', async () => {
  const s = readDocument('blad.pdf', await text('sheet.pdf'), 'PDF');
  assert.equal(s.title, 'Zomerlicht op de kade');
  assert.equal(s.artist, '', 'a metadata line is no artist');
  assert.equal(s.key, 'G', 'Toonsoort and Tempo on one line become the head');
  assert.match(s.body, /^Title: Zomerlicht op de kade\nToonsoort: G\nTempo: 96\n\n\[Couplet 1\]/);
  assert.ok(s.sections.includes('Couplet 1') && s.sections.includes('Refrein'), String(s.sections));
  assert.match(s.body, /^G {11}C {8}D\nLampen gaan aan langs het water$/m);
});

test('proportional glyphs touching stay one word; a wide gap is a blank line', () => {
  const g = (text: string, x: number, y: number, w = 5) => ({ text, x, y, size: 10, w });
  // "wim" in a proportional font: w wide, i narrow; no spaces may appear inside.
  const lines = pageLines([g('w', 0, 10, 8), g('i', 8, 10, 3), g('m', 11, 10, 8), g('x', 0, 22), g('y', 0, 60)]);
  assert.deepEqual(lines, ['wim', 'x', '', 'y']);
});
