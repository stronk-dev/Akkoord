import { test } from 'node:test';
import assert from 'node:assert/strict';
import { line, short, span, type DatasetStatus } from './catstatus.ts';

const T = 1_800_000_000;
const base = (): DatasetStatus => ({id: 'musicbrainz', download: 7e9, disk: 0, rows: 0, last: 0, running: false});

test('a running download shows step, bar, measured bytes and rate, and an estimate after two minutes', () => {
  const d = {...base(), running: true, progress: {phase: 'download', step: 3, steps: 7, done: 2.1e9, total: 6.9e9, rate: 18e6,
    started: T - 600, phase_started: T - 300, moved: T}};
  const l = line(d, T);
  assert.equal(l.state, 'running');
  assert.equal(l.head, 'Bezig · stap 3 van 7 · downloaden');
  assert.equal(l.pct, 30);
  assert.match(l.detail.join(' · '), /2,1 GB van 6,9 GB · 18 MB\/s/);
  assert.match(l.detail.join(' · '), /nog ca\. 4 min/);
  assert.match(l.detail.join(' · '), /bezig sinds 10 min/);
  // Too early for an estimate: no guess.
  d.progress.phase_started = T - 60;
  assert.doesNotMatch(line(d, T).detail.join(), /nog ca\./);
});

test('import reports the share of the archive read, the table and rows; database steps never estimate', () => {
  const p = {phase: 'import', step: 4, steps: 7, done: 38, total: 100, rows: 12_400_000, table: 'recording', rate: 1,
    started: T - 4000, phase_started: T - 3000, moved: T};
  const l = line({...base(), running: true, progress: p}, T);
  assert.equal(l.head, 'Bezig · stap 4 van 7 · importeren (tabel recording)');
  assert.match(l.detail[0], /38 % van het archief gelezen/);
  assert.match(l.detail.join(), /12,4 mln\. regels/);
  const merge = line({...base(), running: true, progress: {...p, phase: 'merge', step: 5, total: 0, done: 1.2e9, moved: T, phase_started: T - 3600}}, T);
  assert.equal(merge.pct, undefined);
  assert.match(merge.detail.join(' · '), /laatste stappen in de database · 1,2 GB geschreven · sinds \d\d:\d\d/);
  assert.doesNotMatch(merge.detail.join(), /nog ca\.|geen nieuwe bytes/);
  // Files that stop growing are named too (the server stops them at 15 min).
  assert.match(line({...base(), running: true, progress: {...p, phase: 'index', done: 1e9, moved: T - 600}}, T).detail.join(), /geen nieuwe bytes sinds 10 min/);
  // A streaming step that is quiet says so (the server stops it at 15 min).
  assert.match(line({...base(), running: true, progress: {...p, moved: T - 300}}, T).detail.join(), /geen nieuwe bytes sinds 5 min/);
});

test('a failure names the step and the cause; network causes offer the connection test', () => {
  const d = {...base(), error: 'Deze server kan ftp.musicbrainz.org niet bereiken (uitgaand verkeer geblokkeerd?).', cause: 'blocked',
    host: 'ftp.musicbrainz.org', failed: T, progress: {phase: 'resolve', step: 1, steps: 7, started: T, phase_started: T, moved: T}};
  const l = line(d, T);
  assert.equal(l.state, 'failed');
  assert.match(l.head, /^Mislukt · .* · tijdens release controleren$/);
  assert.deepEqual(l.detail, [d.error]);
  assert.equal(l.network, true);
  assert.equal(line({...d, cause: 'checksum'}, T).network, false);
});

test('idle and done states and the short note', () => {
  assert.equal(line(base(), T).head, 'Nog niet bijgewerkt');
  assert.match(line({...base(), last: T}, T).head, /^Bijgewerkt /);
  assert.equal(short(base()), '');
  assert.equal(short({...base(), running: true, progress: {phase: 'import', step: 4, steps: 7, done: 1, total: 4, started: T, phase_started: T, moved: T}}),
    'importeren (stap 4 van 7) · 25 %');
  assert.equal(span(30), 'minder dan 1 min');
  assert.equal(span(3600), '1 u');
});
