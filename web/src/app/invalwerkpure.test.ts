import test from 'node:test';
import assert from 'node:assert/strict';
import { groupJobs, depCsv, cell, bandDiffers, type DepJob } from './invalwerkpure.ts';

const job = (id: number, day: string, o: Partial<DepJob> = {}): DepJob => ({ id, day, source: 'band', band: 'De Wolven', ...o });

test('open jobs oldest first, coming soonest first, paid newest first; today counts as played', () => {
  const g = groupJobs([
    job(1, '2026-12-30'), job(2, '2026-11-02', { paid_at: 5 }), job(3, '2026-12-22'), job(4, '2026-10-01'),
    job(5, '2026-12-01', { paid_at: 9 }), job(6, '2027-01-05'),
  ], '2026-12-22');
  assert.deepEqual(g.open.map(j => j.id), [4, 3]);
  assert.deepEqual(g.coming.map(j => j.id), [1, 6]);
  assert.deepEqual(g.paid.map(j => j.id), [5, 2]);
});

test('the band figure shows as a hint only when the own amount differs', () => {
  assert.equal(bandDiffers(job(1, 'x', { own_fee: 16000, band_fee: 15000 })), true);
  assert.equal(bandDiffers(job(1, 'x', { own_fee: 15000, band_fee: 15000 })), false);
  assert.equal(bandDiffers(job(1, 'x', { band_fee: 15000 })), false);
});

test('the CSV: semicolons, the locale decimal sign, no formulas, sorted by day', () => {
  const csv = depCsv([
    job(2, '2027-02-14', { source: 'own', band: 'Partyband; Polder', fee: 18000, note: '=HYPERLINK("x")' }),
    job(1, '2026-12-05', { fee: 12550, paid_at: 3, part: 'basgitaar', place: 'West' }),
  ], ['Datum', 'Band', 'Partij', 'Plek', 'Gage', 'Betaald', 'Bron', 'Notitie'], { paid: 'betaald', open: 'open', own: 'zelf', band: 'via Akkoord' }, ',');
  assert.equal(csv, 'Datum;Band;Partij;Plek;Gage;Betaald;Bron;Notitie\r\n'
    + '2026-12-05;De Wolven;basgitaar;West;125,50;betaald;via Akkoord;\r\n'
    + `2027-02-14;"Partyband; Polder";;;180,00;open;zelf;"'=HYPERLINK(""x"")"\r\n`);
  assert.equal(cell('-12'), '-12');
  assert.equal(cell('+31 6'), "'+31 6");
});
