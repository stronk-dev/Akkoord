// A small QR encoder (byte mode, error correction level M, versions 1–9,
// up to 180 bytes): enough for a pairing URL on the waiting device. Pure and
// without DOM, so it is unit-tested against qrencode output (qr.test.ts).
// After the public specification (ISO/IEC 18004) and Nayuki's reference.

// Level M: [EC codewords per block, [blocks, data codewords per block]...]
const BLOCKS: [number, [number, number][]][] = [
  [10, [[1, 16]]], [16, [[1, 28]]], [26, [[1, 44]]], [18, [[2, 32]]], [24, [[2, 43]]],
  [16, [[4, 27]]], [18, [[4, 31]]], [22, [[2, 38], [2, 39]]], [22, [[3, 36], [2, 37]]],
];
const ALIGN: number[][] = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46]];

const gfMul = (x: number, y: number) => {
  let z = 0;
  for (let i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11d); z ^= ((y >>> i) & 1) * x }
  return z;
};
function rsDivisor(degree: number): number[] {
  const r = new Array(degree).fill(0); r[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < r.length; j++) { r[j] = gfMul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1] }
    root = gfMul(root, 2);
  }
  return r;
}
function rsRemainder(data: number[], div: number[]): number[] {
  const r = new Array(div.length).fill(0);
  for (const b of data) {
    const f = b ^ r.shift()!; r.push(0);
    div.forEach((d, i) => { r[i] ^= gfMul(d, f) });
  }
  return r;
}

/** The QR symbol for text (UTF-8), as rows of booleans (true = dark). mask: force one (0–7), for tests. */
export function qr(text: string, mask?: number): boolean[][] {
  const bytes = [...new TextEncoder().encode(text)];
  let v = 0;
  while (v < BLOCKS.length && dataLen(v) * 8 < 12 + bytes.length * 8) v++;
  if (v === BLOCKS.length) throw new Error('too long for a QR code here');
  const version = v + 1, size = 17 + 4 * version;
  // Data bits: byte mode, 8-bit count, the bytes, terminator, padding.
  const bits: number[] = [];
  const put = (val: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1) };
  put(4, 4); put(bytes.length, 8); for (const b of bytes) put(b, 8);
  const cap = dataLen(v) * 8;
  put(0, Math.min(4, cap - bits.length));
  put(0, (8 - bits.length % 8) % 8);
  for (let p = 0xec; bits.length < cap; p ^= 0xec ^ 0x11) put(p, 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(''), 2));
  // Blocks with their error correction, interleaved.
  const [ecLen, groups] = BLOCKS[v], div = rsDivisor(ecLen);
  const blocks: number[][] = [], ecs: number[][] = [];
  let at = 0;
  for (const [n, len] of groups) for (let i = 0; i < n; i++) { const b = data.slice(at, at += len); blocks.push(b); ecs.push(rsRemainder(b, div)) }
  const all: number[] = [];
  const maxLen = Math.max(...blocks.map(b => b.length));
  for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.length) all.push(b[i]);
  for (let i = 0; i < ecLen; i++) for (const e of ecs) all.push(e[i]);

  const m: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const fn: boolean[][] = Array.from({ length: size }, () => new Array(size).fill(false));
  const set = (x: number, y: number, dark: boolean) => { m[y][x] = dark; fn[y][x] = true };
  for (let i = 0; i < size; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0) }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
      const x = cx + dx, y = cy + dy, d = Math.max(Math.abs(dx), Math.abs(dy));
      if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, d !== 2 && d !== 4);
    }
  }
  const al = ALIGN[v], last = al.length - 1;
  al.forEach((x, i) => al.forEach((y, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  const format = (mk: number) => {
    const d = (0 << 3) | mk; // level M = 00
    let r = d;
    for (let i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
    const b = ((d << 10) | r) ^ 0x5412, bit = (i: number) => ((b >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6)); set(8, 8, bit(7)); set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);
  if (version >= 7) {
    let r = version;
    for (let i = 0; i < 12; i++) r = (r << 1) ^ ((r >>> 11) * 0x1f25);
    const b = (version << 12) | r;
    for (let i = 0; i < 18; i++) { const d = ((b >>> i) & 1) === 1, a = size - 11 + i % 3, c = Math.floor(i / 3); set(a, c, d); set(c, a, d) }
  }
  // Codewords in the zigzag.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) for (let j = 0; j < 2; j++) {
      const x = right - j, up = ((right + 1) & 2) === 0, y = up ? size - 1 - vert : vert;
      if (!fn[y][x] && i < all.length * 8) { m[y][x] = ((all[i >>> 3] >>> (7 - (i & 7))) & 1) === 1; i++ }
    }
  }
  const masked = (mk: number) => {
    const out = m.map(r => r.slice());
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (fn[y][x]) continue;
      const flip = [(x + y) % 2 === 0, y % 2 === 0, x % 3 === 0, (x + y) % 3 === 0, (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
        x * y % 2 + x * y % 3 === 0, (x * y % 2 + x * y % 3) % 2 === 0, ((x + y) % 2 + x * y % 3) % 2 === 0][mk];
      if (flip) out[y][x] = !out[y][x];
    }
    const keep = m.map(r => r.slice()), keepFn = fn.map(r => r.slice());
    for (let y = 0; y < size; y++) m[y] = out[y];
    format(mk);
    const res = m.map(r => r.slice());
    for (let y = 0; y < size; y++) { m[y] = keep[y]; fn[y] = keepFn[y] }
    return res;
  };
  if (mask !== undefined) return masked(mask);
  let best: boolean[][] = [], score = Infinity;
  for (let mk = 0; mk < 8; mk++) { const c = masked(mk), s = penalty(c); if (s < score) { score = s; best = c } }
  return best;
}

function dataLen(v: number) { return BLOCKS[v][1].reduce((s, [n, len]) => s + n * len, 0) }

/** The specification's penalty score; the lowest-scoring mask is used. */
export function penalty(m: boolean[][]): number {
  const n = m.length;
  let s = 0, dark = 0;
  const lines = [...m, ...m[0].map((_, x) => m.map(r => r[x]))];
  for (const l of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && l[i] === l[i - 1]) run++;
      else { if (run >= 5) s += run - 2; run = 1 }
    }
    const str = l.map(b => (b ? '1' : '0')).join('');
    for (let i = 0; i + 11 <= n; i++) { const w = str.slice(i, i + 11); if (w === '10111010000' || w === '00001011101') s += 40 }
  }
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (m[y][x]) dark++;
    if (x + 1 < n && y + 1 < n && m[y][x] === m[y][x + 1] && m[y][x] === m[y + 1][x] && m[y][x] === m[y + 1][x + 1]) s += 3;
  }
  return s + 10 * Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n));
}

/** The symbol as an SVG with a 4-module quiet zone. */
export function qrSvg(text: string, px = 220): string {
  const m = qr(text), n = m.length + 8;
  let d = '';
  m.forEach((row, y) => row.forEach((dark, x) => { if (dark) d += `M${x + 4} ${y + 4}h1v1h-1z` }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" width="${px}" height="${px}" shape-rendering="crispEdges" role="img"><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
