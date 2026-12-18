import { test } from 'node:test';
import assert from 'node:assert/strict';
import { line, moveWait, short, span, when, type DatasetStatus } from './catstatus.ts';

const T = 1_800_000_000;
const base = (): DatasetStatus => ({id: 'musicbrainz', download: 7e9, disk: 0, rows: 0, last: 0, running: false});

test('a running download shows step, bar, measured bytes and rate, and an estimate after two minutes', () => {
  const d = {...base(), running: true, progress: {phase: 'download', step: 3, steps: 7, done: 2.1e9, total: 6.9e9, rate: 18e6,
    started: T - 600, phase_started: T - 300, moved: T}};
  const l = line(d, T);
  assert.equal(l.state, 'running');
  assert.equal(l.head, 'Bezig: downloaden 30 % · stap 3 van 7');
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
  assert.equal(l.head, 'Bezig: importeren 38 % · stap 4 van 7 (tabel recording)');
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
  assert.equal(l.head, 'Mislukt: ' + d.error);
  assert.match(l.detail[0], /^tijdens release controleren · .*$/);
  assert.equal(l.network, true);
  assert.equal(l.retry, true);
  assert.equal(line({...d, cause: 'checksum'}, T).network, false);
  assert.match(line({...d, next: T + 900}, T).detail[0], /volgende poging om \d\d:\d\d$/);
  assert.match(line({...d, next: T + 86400 * 2}, T).detail[0], /volgende poging op \d+ /);
});

test('a build a restart interrupted says when it continues, with Opnieuw proberen', () => {
  const d = {...base(), error: 'Onderbroken door een herstart tijdens importeren.', cause: 'interrupted', failed: T - 60, next: T + 1200,
    progress: {phase: 'import', step: 4, steps: 7, started: T - 600, phase_started: T - 300, moved: T - 60}};
  const l = line(d, T);
  assert.equal(l.state, 'interrupted');
  assert.match(l.head, /^Onderbroken, gaat verder om \d\d:\d\d$/);
  assert.equal(l.retry, true);
  assert.equal(l.detail[0], d.error);
  assert.equal(line({...d, next: T}, T).head, 'Onderbroken, gaat zo verder');
  assert.equal(when(T + 30, T), '');
});

test('idle and done states and the short note', () => {
  assert.equal(line(base(), T).head, 'Nog niet gebouwd');
  const done = line({...base(), last: T, rows: 12_345_678}, T);
  assert.equal(done.head, 'Klaar · 12,3 mln. opnames');
  assert.match(done.detail[0], /^bijgewerkt /);
  assert.equal(line({...base(), id: 'choco', last: T, rows: 1200}, T).head, 'Klaar · 1.200 akkoordenschema’s');
  assert.equal(short(base()), '');
  assert.equal(short({...base(), running: true, progress: {phase: 'import', step: 4, steps: 7, done: 1, total: 4, started: T, phase_started: T, moved: T}}),
    'importeren (stap 4 van 7) · 25 %');
  assert.equal(span(30), 'minder dan 1 min');
  assert.equal(span(3600), '1 u');
});

test('a move names what it waits for on the target', () => {
  const on = () => true;
  const run = {...base(), running: true, progress: {phase: 'import', step: 4, steps: 7, done: 86, total: 100, started: T, phase_started: T, moved: T}};
  assert.equal(moveWait([run], on, T), 'importeren 86 %');
  assert.equal(moveWait([{...base(), error: 'x', cause: 'interrupted', next: T}], on, T), 'onderbroken, gaat zo verder');
  assert.match(moveWait([{...base(), error: 'x', cause: 'blocked', next: T + 900}], on, T), /^mislukt, volgende poging om \d\d:\d\d$/);
  assert.equal(moveWait([base()], on, T), 'nog niet begonnen');
  assert.equal(moveWait([{...base(), rows: 2, last: T}], on, T), '');
  assert.equal(moveWait([run], () => false, T), '');
});
