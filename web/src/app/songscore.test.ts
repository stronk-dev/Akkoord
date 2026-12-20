import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rhythmSvg, signatureSvg } from './songscore.ts';

test('a row names its recent evenings, including live performances, without adding a control', () => {
  const svg = rhythmSvg([{kind:'note'}, {kind:'rest',count:4}, {kind:'gig'}], 'Dag & nacht');
  assert.match(svg,/role="img" aria-label="Dag &amp; nacht: Gespeeld op 2 van de laatste 6 avonden, waarvan 1 keer op een optreden"/);
  assert.match(svg,/>4<\/text>/);
  assert.equal(svg.match(/<ellipse/g)?.length, 2);
  assert.doesNotMatch(svg,/button|tabindex|href/);
  assert.equal(rhythmSvg([], 'Stil'), '');
});
test('the header has five staff lines, a final bar and the shown key signature', () => {
  assert.match(signatureSvg('Bm'), /Toonsoort Bm, 2 kruisen/);
  assert.match(signatureSvg('B♭'), /Toonsoort Bb, 2 mollen/);
  assert.equal(signatureSvg('C').match(/<line /g)?.length,7);
  assert.equal(signatureSvg('onbekend'), '');
  assert.equal(signatureSvg(''), '');
});
