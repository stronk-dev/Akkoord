import test from 'node:test';
import assert from 'node:assert/strict';
import { meter } from './micmeter.ts';

const tone = (amp: number, cycles = 4) => Float32Array.from({ length: 256 }, (_, i) => amp * Math.sin(cycles * i * Math.PI / 128));

test('mono fallback has one meter and silence never proves stereo', () => {
  const read = meter();
  const silent = read(tone(0), undefined, 0);
  assert.equal(silent.signal, 'quiet');
  assert.equal(silent.left.level, 0);
  assert.equal(silent.right, undefined);
  const mono = read(tone(.5), undefined, 100);
  assert.equal(mono.signal, 'mono');
  assert.equal(mono.left.db, -6);
  assert.ok(mono.left.level < mono.left.peak);
  assert.equal(read(tone(0), tone(0), 200).signal, 'quiet');
});

test('the measured signals may be duplicated, one-sided or different', () => {
  const read = meter();
  assert.equal(read(tone(.6), tone(.6), 0).signal, 'same');
  assert.equal(read(tone(.6), tone(.60001), 50).signal, 'same');
  assert.equal(read(tone(0), tone(.6), 100).signal, 'single');
  const stereo = read(tone(.3), tone(.6, 8), 2000);
  assert.equal(stereo.signal, 'different');
  assert.ok(stereo.right!.level > stereo.left.level);
  assert.equal(stereo.left.db, -10);
  assert.equal(stereo.right!.db, -4);
});

test('right channel peaks and clipping warnings are held independently', () => {
  const read = meter();
  const hot = read(tone(.1), tone(1), 0);
  assert.equal(hot.clipped, true);
  assert.equal(hot.right!.peak, 1);
  assert.equal(hot.left.db, -20);
  assert.equal(read(tone(.1), tone(.01), 1000).right!.db, 0);
  const quiet = read(tone(.1), tone(.01), 1600);
  assert.equal(quiet.right!.db, -40);
  assert.equal(quiet.clipped, true);
  assert.equal(read(tone(.1), tone(.01), 2600).clipped, false);
  assert.equal(read(tone(1.1), tone(.01), 2800).left.peak, 1);
});
