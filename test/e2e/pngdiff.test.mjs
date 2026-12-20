// The README gallery's change detection: decode and compare PNGs without npm.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { compare, decode, diff, encode } from './pngdiff.mjs';

const W = 64, H = 40;
function canvas(paint = () => [240, 240, 236, 255]) {
  const px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set(paint(x, y), (y * W + x) * 4);
  return px;
}
// A gradient with text-like strokes, so the encoder uses real filters.
const base = (x, y) => (y % 7 === 3 && x % 5 < 3) ? [20, 24, 30, 255] : [200 + (x % 40), 210 - (y % 30), 220, 255];

test('identical images do not differ', () => {
  const a = encode(W, H, canvas(base)), b = encode(W, H, canvas(base));
  assert.equal(compare(a, b), 0);
  const d = decode(a);
  assert.equal(d.width, W); assert.equal(d.height, H);
  assert.deepEqual([...d.rgba.subarray(0, 4)], base(0, 0));
});

test('one pixel differs', () => {
  const px = canvas(base); px.set([255, 0, 0, 255], (10 * W + 10) * 4);
  assert.equal(compare(encode(W, H, canvas(base)), encode(W, H, px)), 1 / (W * H));
});

test('a block differs', () => {
  const px = canvas((x, y) => x >= 8 && x < 24 && y >= 4 && y < 14 ? [0, 90, 200, 255] : base(x, y));
  assert.equal(compare(encode(W, H, canvas(base)), encode(W, H, px)), (16 * 10) / (W * H));
  assert.deepEqual(diff(encode(W, H, canvas(base)), encode(W, H, px)).box, { x: 8, y: 4, w: 16, h: 10 });
});

test('anti-aliasing within the tolerance does not count', () => {
  const px = canvas((x, y) => base(x, y).map((v, i) => i < 3 ? Math.max(0, v - 12) : v));
  assert.equal(compare(encode(W, H, canvas(base)), encode(W, H, px)), 0);
  assert.equal(compare(encode(W, H, canvas(base)), encode(W, H, px), 8), 1);
});

test('a size change counts as entirely changed', () => {
  assert.equal(compare(encode(W, H, canvas()), encode(W, H - 1, new Uint8Array(W * (H - 1) * 4))), 1);
});

test('decodes the tracked palette PNGs like ImageMagick', { skip: spawnSync('magick', ['-version']).error && 'no ImageMagick' }, () => {
  const dir = fileURLToPath(new URL('../../docs/img/', import.meta.url));
  const name = readdirSync(dir).find(n => n.endsWith('-phone-dark.png'));
  const bytes = readFileSync(dir + name), mine = decode(bytes);
  const theirs = execFileSync('magick', [dir + name, '-depth', '8', 'RGBA:-'], { maxBuffer: 64 << 20 });
  assert.equal(theirs.length, mine.rgba.length);
  assert.ok(Buffer.from(mine.rgba).equals(theirs), name + ' decodes differently');
  assert.equal(compare(bytes, bytes), 0);
});
