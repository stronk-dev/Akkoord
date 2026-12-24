import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MAX_SECONDS, clock, pickType, fileName, level, percent, fill, refusal, receiptOf } from './pure.ts';

test('the clock reads mm:ss and stops at the cap', () => {
  assert.equal(clock(0), '00:00');
  assert.equal(clock(72.9), '01:12');
  assert.equal(clock(MAX_SECONDS), '15:00');
  assert.equal(clock(-3), '00:00');
  assert.equal(clock(NaN), '00:00');
  assert.equal(MAX_SECONDS, 900);
});

test('the recorder prefers what the server sniffs, else the browser default', () => {
  assert.equal(pickType(t => t === 'audio/mp4'), 'audio/mp4');
  assert.equal(pickType(t => t.startsWith('audio/webm')), 'audio/webm;codecs=opus');
  assert.equal(pickType(() => false), '');
  assert.equal(pickType(() => { throw new Error('old browser') }), '');
});

test('the upload gets a file name that matches the container', () => {
  assert.equal(fileName('audio/webm;codecs=opus'), 'opname.webm');
  assert.equal(fileName('audio/mp4'), 'opname.m4a');
  assert.equal(fileName('audio/ogg;codecs=opus'), 'opname.ogg');
  assert.equal(fileName(''), 'opname.webm');
});

test('the meter is still in silence and moves with sound', () => {
  assert.equal(level([]), 0);
  assert.equal(level(new Array(256).fill(128)), 0);
  const quiet = level(Array.from({ length: 256 }, (_, i) => 128 + Math.round(6 * Math.sin(i / 4))));
  const loud = level(Array.from({ length: 256 }, (_, i) => 128 + Math.round(110 * Math.sin(i / 4))));
  assert.ok(quiet > 0.1 && quiet < loud, `quiet ${quiet} loud ${loud}`);
  assert.ok(loud <= 1);
});

test('progress is a whole percentage', () => {
  assert.equal(percent(0, 0), 0);
  assert.equal(percent(512, 1024), 50);
  assert.equal(percent(2000, 1000), 100);
});

test('words fill their placeholders and keep unknown ones', () => {
  assert.equal(fill('Versturen… {pct}%', { pct: 42 }), 'Versturen… 42%');
  assert.equal(fill('{a} {b}', { a: 1 }), '1 {b}');
});

test('a refusal is read from the page the server sent back', () => {
  assert.equal(refusal('<p class="task">x</p><p class="err" role="alert">Te lang: hooguit 15 minuten.</p><form>'), 'Te lang: hooguit 15 minuten.');
  assert.equal(refusal('<p class="err" role="alert">Trop long&#39;s &amp; plus</p>'), "Trop long's & plus");
  assert.equal(refusal('<h1>Verstuurd</h1>'), '');
});

test('only the pupil\'s own receipt page counts as sent', () => {
  const base = '/lesbrief/abc';
  assert.equal(receiptOf('https://akkoord.example/lesbrief/abc/jij/r1?verstuurd=2', base), '/lesbrief/abc/jij/r1?verstuurd=2');
  assert.equal(receiptOf('https://akkoord.example/lesbrief/abc/stuur', base), '');
  assert.equal(receiptOf('https://akkoord.example/lesbrief/other/jij/r1', base), '');
  assert.equal(receiptOf('', base), '');
});
