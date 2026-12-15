import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { pieces, setPieceSize, kindOf, flacInfo, flacFrameAt, ebmlAt, parseAsc, adtsHeader, frameInfo, type ByteSource, type Piece } from './containers.ts';
import { parseWav } from './segment.ts';
import { wavHeader, toPCM16 } from './export.ts';

// Small synthetic tones (4 s, made with ffmpeg's sine source) in each container.
const dir = new URL('../../../testdata/audio/', import.meta.url);
const file = (name: string): ByteSource => {
  const b = new Uint8Array(readFileSync(new URL(name, dir)));
  return { size: b.length, read: async (a, z) => b.slice(a, Math.min(z, b.length)) };
};
async function all(src: ByteSource, from = 0): Promise<Piece[]> {
  const out: Piece[] = [];
  const head = await src.read(0, 1 << 16);
  for await (const p of pieces(src, from, Infinity, parseWav(head, src.size))) out.push(p);
  return out;
}
const tag = (p: Piece) => [...p.bytes.subarray(0, 4)].map(x => x.toString(16).padStart(2, '0')).join('');

for (const [name, kind, magic] of [
  ['tone.mp3', 'mpeg', ''], ['tone.aac', 'mpeg', 'fff1'], ['tone.m4a', 'mp4', 'fff1'], ['tone-frag.m4a', 'mp4', 'fff1'],
  ['tone.flac', 'flac', '664c6143'], ['tone.opus.ogg', 'ogg', '4f676753'], ['tone.vorbis.ogg', 'ogg', '4f676753'], ['tone.webm', 'webm', '1a45dfa3'],
] as const) {
  test(`pieces: ${name} is cut into contiguous, self-contained pieces`, async () => {
    setPieceSize(2048);
    const src = file(name), head = await src.read(0, 4096);
    assert.equal(kindOf(head), kind);
    const ps = await all(src);
    assert.ok(ps.length >= 3, `${ps.length} pieces`);
    assert.ok(ps[0].t0 < 0.1, `starts at ${ps[0].t0}`);
    for (let i = 1; i < ps.length; i++) assert.ok(Math.abs(ps[i].t0 - ps[i - 1].t1) < 1e-6, `piece ${i}: ${ps[i - 1].t1} -> ${ps[i].t0}`);
    const end = ps[ps.length - 1].t1;
    assert.ok(Number.isNaN(end) || Math.abs(end - 4) < 0.1, `ends at ${end}`);
    if (magic) for (const p of ps) assert.ok(tag(p).startsWith(magic), tag(p));
    for (const p of ps) assert.ok(p.pre >= 0 && p.post >= 0 && (Number.isNaN(p.t1) || p.t1 > p.t0));
    // From 2 s on: the first piece covers 2 s, and less is read.
    const late = await all(src, 2);
    assert.ok(late[0].t0 <= 2 && (Number.isNaN(late[0].t1) || late[0].t1 > 2), `from 2 s: ${late[0].t0}..${late[0].t1}`);
    assert.ok(late.length < ps.length, `${late.length} < ${ps.length}`);
    setPieceSize(6 << 20);
  });
}

test('pieces: a WAV in exact frame runs with margins', async () => {
  setPieceSize(8000);
  const rate = 8000, n = rate * 3, x = new Float32Array(n).map((_, i) => Math.sin(i / 10) * 0.5);
  const pcm = toPCM16([x]), h = wavHeader(n, rate, 1), b = new Uint8Array(h.length + pcm.length);
  b.set(h); b.set(pcm, h.length);
  const src: ByteSource = { size: b.length, read: async (a, z) => b.slice(a, z) };
  const ps = await all(src);
  assert.equal(ps.length, 6);
  assert.equal(ps[0].t0, 0); assert.equal(ps[5].t1, 3);
  assert.equal(ps[1].pre, 0.05); assert.equal(ps[1].post, 0.05);
  const f = parseWav(ps[1].bytes, ps[1].bytes.length)!;
  assert.equal(f.dataSize, (4000 + 800) * 2);
  setPieceSize(6 << 20);
});

test('container helpers', () => {
  const asc = parseAsc(new Uint8Array([0x12, 0x10]))!; // AAC LC, 44.1 kHz, stereo
  assert.deepEqual(asc, { aot: 2, sri: 4, ch: 2, rate: 44100 });
  const h = adtsHeader(asc, 100), f = frameInfo(new Uint8Array([...h, ...new Uint8Array(100)]), 0)!;
  assert.deepEqual([f.len, f.rate, f.spf], [107, 44100, 1024]);
  assert.deepEqual(ebmlAt(new Uint8Array([0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]), 0), { id: 0x1f43b675, size: -1, hl: 12 });
  assert.deepEqual(ebmlAt(new Uint8Array([0xe7, 0x82, 0x01, 0x00]), 0), { id: 0xe7, size: 2, hl: 2 });
  const fl = new Uint8Array(readFileSync(new URL('tone.flac', dir))), info = flacInfo(fl)!;
  assert.equal(info.rate, 8000); assert.equal(info.channels, 1);
  assert.equal(flacFrameAt(fl, info.audioStart, info), 0);
  assert.equal(flacFrameAt(fl, info.audioStart + 1, info), -1);
});
