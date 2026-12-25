import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { inflate } from './inflate.ts';
import { a85, ahx, lzw, rle, predict } from './filters.ts';
import { Dict, Name } from './obj.ts';
import { md5, rc4, sha256, sha512, aesCbcRaw } from './crypt.ts';
import { openPdf, drawPage, pageText, PdfError } from './pdf.ts';
import { readImage } from './image.ts';
import type { Gfx } from './render.ts';
import { TrueType } from './truetype.ts';
import { M, L, Q, Z } from './path.ts';

const fx = (n: string) => new Uint8Array(readFileSync(new URL('../../../testdata/pdf/' + n, import.meta.url)));
const hex = (b: Uint8Array) => [...b].map(x => x.toString(16).padStart(2, '0')).join('');
const bytes = (s: string) => new TextEncoder().encode(s);

/** A Gfx that writes down what it was asked to draw. */
function recorder() {
  const log: { op: string; arg?: unknown }[] = [];
  const g: Gfx = {
    save: () => log.push({ op: 'save' }), restore: () => log.push({ op: 'restore' }),
    fill: (p, m, eo, paint) => log.push({ op: 'fill', arg: { n: p.length, paint } }),
    stroke: (p, m, s, paint) => log.push({ op: 'stroke', arg: { width: s.width, dash: s.dash, paint } }),
    clip: () => log.push({ op: 'clip' }),
    image: img => { log.push({ op: 'image', arg: img }) },
    text: t => log.push({ op: 'text', arg: t.text }),
    paint: () => log.push({ op: 'paint' }),
  };
  return { g, log };
}

test('inflate matches zlib, and a cut stream gives what came before the cut', () => {
  const src = bytes('Lampen gaan aan langs het water\n'.repeat(200));
  const z = new Uint8Array(deflateSync(src));
  assert.deepEqual(inflate(z), src);
  const part = inflate(z.subarray(0, z.length >> 1));
  assert.ok(part.length > 0 && part.length < src.length);
  assert.deepEqual(part, src.subarray(0, part.length));
});

test('filters: ASCII85, ASCIIHex, RunLength, LZW (the spec example) and the PNG predictor', () => {
  assert.equal(new TextDecoder().decode(a85(bytes('<~87cURD]i,"Ebo80~>'))), 'Hello World!');
  assert.deepEqual([...ahx(bytes('48 65 6c6c 6f>'))], [...bytes('Hello')]);
  assert.deepEqual([...rle(Uint8Array.from([2, 1, 2, 3, 254, 9, 128]))], [1, 2, 3, 9, 9, 9]);
  assert.equal(new TextDecoder().decode(lzw(Uint8Array.from([0x80, 0x0b, 0x60, 0x50, 0x22, 0x0c, 0x0c, 0x85, 0x01]))), '-----A---B');
  const dp = new Dict();
  dp.m.set('Predictor', 12); dp.m.set('Columns', 3);
  // Row 1 "None", row 2 "Up": adds the row above.
  assert.deepEqual([...predict(Uint8Array.from([0, 1, 2, 3, 2, 1, 1, 1]), dp, o => o)], [1, 2, 3, 2, 3, 4]);
});

test('digests and ciphers of the security handler match their published vectors', () => {
  assert.equal(hex(md5(new Uint8Array(0))), 'd41d8cd98f00b204e9800998ecf8427e');
  assert.equal(hex(md5(bytes('abc'))), '900150983cd24fb0d6963f7d28e17f72');
  assert.equal(hex(sha256(bytes('abc'))), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(hex(sha512(bytes('abc'))).slice(0, 32), 'ddaf35a193617abacc417349ae204131');
  assert.equal(hex(sha512(bytes('abc'), 48)).slice(0, 32), 'cb00753f45a35e8bb5a03d699ac65007');
  assert.equal(hex(rc4(bytes('Key'), bytes('Plaintext'))), 'bbf316e8d940af0ad3');
  // FIPS-197 C.1 and C.3.
  const pt = Uint8Array.from({ length: 16 }, (_, i) => i * 0x11);
  const k128 = Uint8Array.from({ length: 16 }, (_, i) => i), k256 = Uint8Array.from({ length: 32 }, (_, i) => i);
  const iv = new Uint8Array(16);
  const c128 = aesCbcRaw(k128, iv, pt, true), c256 = aesCbcRaw(k256, iv, pt, true);
  assert.equal(hex(c128), '69c4e0d86a7b0430d8cdb78070b4c55a');
  assert.equal(hex(c256), '8ea2b7ca516745bfeafc49904b496089');
  assert.deepEqual(aesCbcRaw(k256, iv, c256, false), pt);
});

test('a sheet with fonts that are not embedded: pages, sizes and every glyph drawn in a system face', async () => {
  const doc = openPdf(fx('sheet.pdf'));
  assert.equal(doc.pages.length, 2);
  assert.deepEqual(doc.size(doc.pages[0]), { w: 612, h: 792 });
  const { g, log } = recorder();
  const gaps = await drawPage(doc, 0, g, 1);
  assert.deepEqual(gaps, [], 'base-14 text faces drawn with a system face are no gap');
  const text = log.filter(x => x.op === 'text').map(x => x.arg).join('');
  assert.match(text, /Zomerlicht/);
  assert.match(text, /Lampenga/);
  // The staff (five lines, a stem), the dashed line and the grey box.
  const strokes = log.filter(x => x.op === 'stroke');
  assert.ok(strokes.length >= 7);
  assert.ok(strokes.some(s => (s.arg as { dash: number[] }).dash.length === 2));
  assert.ok(log.some(x => x.op === 'fill' && (x.arg as { paint: string }).paint === 'rgb(204,204,204)'));
});

test('text comes out in reading order with positions from the top left', async () => {
  const doc = openPdf(fx('sheet.pdf'));
  const runs = await pageText(doc, 0);
  const line = (y: number) => runs.filter(r => Math.abs(r.y - y) < 2).map(r => r.text).join('');
  const title = runs.find(r => r.text === 'Z')!;
  assert.ok(Math.abs(title.x - 60) < 0.5 && Math.abs(title.y - 12) < 0.5, `${title.x},${title.y}`);
  assert.equal(line(792 - 700), 'G           C        D');
  assert.equal(line(792 - 686), 'Lampen gaan aan langs het water');
});

test('a password-free locked file (RC4, 128 bit) opens and reads like the plain one', async () => {
  const doc = openPdf(fx('rc4.pdf'));
  assert.ok(doc.sec);
  const t = (await pageText(doc, 1)).map(r => r.text).join('');
  assert.match(t, /laat het licht maar branden/);
});

test('a damaged cross-reference is rebuilt from the objects', async () => {
  const b = fx('sheet.pdf');
  const s = new TextDecoder('latin1').decode(b);
  const at = s.lastIndexOf('startxref');
  const broken = b.slice();
  for (let i = at + 10; i < at + 18; i++) if (broken[i] >= 48 && broken[i] <= 57) broken[i] = 48;
  const doc = openPdf(broken);
  assert.equal(doc.pages.length, 2);
  assert.match((await pageText(doc, 0)).map(r => r.text).join(''), /Zomerlicht/);
});

test('not a PDF, or nothing to show, says so', () => {
  assert.throws(() => openPdf(bytes('hallo')), (e: unknown) => e instanceof PdfError && e.code === 'broken');
});

test('Type 3 glyphs run their own procedures (filled and stroked shapes)', async () => {
  const doc = openPdf(fx('type3.pdf'));
  const { g, log } = recorder();
  await drawPage(doc, 0, g, 1);
  assert.ok(log.filter(x => x.op === 'fill').length >= 2);
  assert.ok(log.filter(x => x.op === 'stroke').length >= 8);
  assert.match((await pageText(doc, 0)).map(r => r.text).join(''), /Hoorn in Es/);
});

test('scans: CCITT G4 decodes to the same pixels as the lossless copy, JPEG goes to the browser', async () => {
  const pix = async (n: string) => {
    const doc = openPdf(fx(n));
    const { g, log } = recorder();
    await drawPage(doc, 0, g, 1);
    return log.find(x => x.op === 'image')!.arg as ReturnType<typeof readImage>;
  };
  const g4 = await pix('scan-g4.pdf'), fl = await pix('scan-flate.pdf'), jp = await pix('scan-jpeg.pdf');
  assert.equal(jp.kind, 'encoded');
  assert.ok(g4.kind === 'rgba' && fl.kind === 'rgba');
  assert.equal(g4.w, 600); assert.equal(fl.w, 600);
  let diff = 0;
  for (let i = 0; i < g4.data.length; i += 4) if (Math.abs(g4.data[i] - fl.data[i]) > 128) diff++;
  assert.ok(diff < 600 * 800 * 0.002, `${diff} pixels differ`);
  // The bar along the top is black in both.
  assert.equal(g4.data[4 * (55 * 600 + 300)], 0);
});

test('a big scan is decimated to the size it is drawn at', () => {
  const doc = openPdf(fx('scan-flate.pdf'));
  const xo = doc.dict(doc.pages[0].resources.get('XObject'))!;
  const [ref] = [...xo.m.values()];
  const s = doc.get(ref) as import('./obj.ts').Stream;
  const img = readImage(doc, { dict: s.dict, raw: s.raw, resolve: o => doc.get(o) }, null, { w: 150, h: 200 });
  assert.ok(img.kind === 'rgba' && img.w === 150 && img.h === 200);
});

/** A one-glyph TrueType font: a square, reached through a format 4 cmap for "A". */
function tinyTrueType(): Uint8Array {
  const glyf = [
    ...i16(1), ...i16(0), ...i16(0), ...i16(100), ...i16(100), // contours, bbox
    ...u16(3), ...u16(0), // end point 3, no instructions
    1, 1, 1, 1, // four on-curve points, long coordinates
    ...i16(0), ...i16(100), ...i16(0), ...i16(-100),
    ...i16(0), ...i16(0), ...i16(100), ...i16(0),
  ];
  const loca = [...u16(0), ...u16(0), ...u16(glyf.length / 2)];
  const cmap = [...u16(0), ...u16(1), ...u16(3), ...u16(1), ...u32(12),
    ...u16(4), ...u16(32), ...u16(0), ...u16(4), ...u16(4), ...u16(1), ...u16(0),
    ...u16(65), ...u16(0xffff), ...u16(0), ...u16(65), ...u16(0xffff), ...i16(1 - 65), ...i16(1), ...u16(0), ...u16(0)];
  const head = new Array(54).fill(0); head.splice(18, 2, ...u16(1000));
  const maxp = [...u32(0x5000), ...u16(2)];
  const tables: [string, number[]][] = [['cmap', cmap], ['glyf', glyf], ['head', head], ['loca', loca], ['maxp', maxp]];
  let off = 12 + 16 * tables.length;
  const dir: number[] = [], body: number[] = [];
  for (const [tag, data] of tables) {
    dir.push(...[...tag].map(c => c.charCodeAt(0)), ...u32(0), ...u32(off), ...u32(data.length));
    const padded = [...data, ...new Array((4 - data.length % 4) % 4).fill(0)];
    body.push(...padded); off += padded.length;
  }
  return Uint8Array.from([...u32(0x10000), ...u16(tables.length), 0, 0, 0, 0, 0, 0, ...dir, ...body]);
}
function u16(v: number) { return [(v >> 8) & 255, v & 255] }
function i16(v: number) { return u16(v & 0xffff) }
function u32(v: number) { return [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255] }

test('TrueType: the cmap leads to the glyph and its contour comes out as a closed path', () => {
  const tt = new TrueType(tinyTrueType());
  assert.equal(tt.unitsPerEm, 1000);
  assert.equal(tt.cmap(3, 1)?.get(65), 1);
  assert.deepEqual(tt.outline(1), [M, 0, 0, L, 100, 0, L, 100, 100, L, 0, 100, L, 0, 0, Z]);
  assert.deepEqual(tt.outline(0), []);
  void Q; void Name;
});
