// CCITT Group 3 and 4 fax decoding (ITU-T T.4, T.6; ISO 32000-1 §7.4.6),
// the usual codec of black-and-white scans of sheet music.
import { Dict, num, type Obj } from './obj.ts';

// Run-length codes: [run, bit string].
const WT = '00110101 000111 0111 1000 1011 1100 1110 1111 10011 10100 00111 01000 001000 000011 110100 110101 101010 101011 0100111 0001100 0001000 0010111 0000011 0000100 0101000 0101011 0010011 0100100 0011000 00000010 00000011 00011010 00011011 00010010 00010011 00010100 00010101 00010110 00010111 00101000 00101001 00101010 00101011 00101100 00101101 00000100 00000101 00001010 00001011 01010010 01010011 01010100 01010101 00100100 00100101 01011000 01011001 01011010 01011011 01001010 01001011 00110010 00110011 00110100';
const WM = '11011 10010 010111 0110111 00110110 00110111 01100100 01100101 01101000 01100111 011001100 011001101 011010010 011010011 011010100 011010101 011010110 011010111 011011000 011011001 011011010 011011011 010011000 010011001 010011010 011000 010011011';
const BT = '0000110111 010 11 10 011 0011 0010 00011 000101 000100 0000100 0000101 0000111 00000100 00000111 000011000 0000010111 0000011000 0000001000 00001100111 00001101000 00001101100 00000110111 00000101000 00000010111 00000011000 000011001010 000011001011 000011001100 000011001101 000001101000 000001101001 000001101010 000001101011 000011010010 000011010011 000011010100 000011010101 000011010110 000011010111 000001101100 000001101101 000011011010 000011011011 000001010100 000001010101 000001010110 000001010111 000001100100 000001100101 000001010010 000001010011 000000100100 000000110111 000000111000 000000100111 000000101000 000001011000 000001011001 000000101011 000000101100 000001011010 000001100110 000001100111';
const BM = '0000001111 000011001000 000011001001 000001011011 000000110011 000000110100 000000110101 0000001101100 0000001101101 0000001001010 0000001001011 0000001001100 0000001001101 0000001110010 0000001110011 0000001110100 0000001110101 0000001110110 0000001110111 0000001010010 0000001010011 0000001010100 0000001010101 0000001011010 0000001011011 0000001100100 0000001100101';
const XM = '00000001000 00000001100 00000001101 000000010010 000000010011 000000010100 000000010101 000000010110 000000010111 000000011100 000000011101 000000011110 000000011111';

type Table = Map<number, number>; // (len << 16 | code) -> run
function table(term: string, make: string): Table {
  const t: Table = new Map();
  const add = (bits: string, run: number) => t.set((bits.length << 16) | parseInt(bits, 2), run);
  term.split(' ').forEach((b, i) => add(b, i));
  make.split(' ').forEach((b, i) => add(b, 64 * (i + 1)));
  XM.split(' ').forEach((b, i) => add(b, 1792 + 64 * i));
  return t;
}
let WHITE: Table | null = null, BLACK: Table | null = null;

class Bits {
  p = 0; // bit position
  readonly b: Uint8Array;
  constructor(b: Uint8Array) { this.b = b }
  get end() { return this.p >= this.b.length * 8 }
  bit(): number {
    if (this.p >= this.b.length * 8) { this.p++; return 0 }
    const v = (this.b[this.p >> 3] >> (7 - (this.p & 7))) & 1;
    this.p++;
    return v;
  }
  peek(n: number): number { const s = this.p; let v = 0; for (let i = 0; i < n; i++) v = (v << 1) | this.bit(); this.p = s; return v }
  align() { this.p = (this.p + 7) & ~7 }
}

class Bad extends Error {}

function run(bs: Bits, t: Table): number {
  let total = 0;
  for (;;) {
    let code = 0, len = 0, r: number | undefined;
    while (len < 14) {
      code = (code << 1) | bs.bit(); len++;
      r = t.get((len << 16) | code);
      if (r !== undefined) break;
    }
    if (r === undefined || bs.p > bs.b.length * 8 + 16) throw new Bad();
    total += r;
    if (r < 64) return total;
  }
}

/** Decode to packed 1-bit rows (pixel 0 is black unless BlackIs1). */
export function ccittDecode(data: Uint8Array, dp: Dict | null, resolve: (o: Obj | undefined) => Obj | undefined): Uint8Array {
  WHITE ??= table(WT, WM); BLACK ??= table(BT, BM);
  const g = (k: string, d: number | boolean) => { const v = dp ? resolve(dp.get(k)) : undefined; return v === undefined || v === null ? d : v };
  const K = num(g('K', 0)), cols = num(g('Columns', 1728)) | 0, rowsWanted = num(g('Rows', 0)) | 0;
  const align = g('EncodedByteAlign', false) === true, blackIs1 = g('BlackIs1', false) === true;
  const rowBytes = (cols + 7) >> 3;
  const out: Uint8Array[] = [];
  const bs = new Bits(data);
  let ref: number[] = [cols, cols];
  const maxRows = rowsWanted || 100000;
  const skipEol = () => {
    // Fill zeros then 000000000001; with mixed coding a tag bit follows (read by the caller).
    const s = bs.p;
    let zeros = 0;
    while (!bs.end && bs.peek(1) === 0 && zeros < 64) { bs.p++; zeros++ }
    if (zeros >= 11 && bs.peek(1) === 1) { bs.p++; return true }
    bs.p = s;
    return false;
  };
  try {
    while (out.length < maxRows && !bs.end) {
      if (align && K < 0) bs.align();
      let eols = 0;
      if (K >= 0) { if (align) { const s = bs.p; if (!skipEol()) { bs.align(); if (!skipEol()) bs.p = s; else eols++ } else eols++ } }
      while (skipEol()) { eols++; if (eols >= 2 && (K < 0 || eols >= 6)) break }
      if (K < 0 && eols >= 2) break; // EOFB
      if (K >= 0 && eols >= 6) break; // RTC
      if (bs.end) break;
      let twoD = K < 0;
      if (K > 0) twoD = bs.bit() === 0;
      const line: number[] = [];
      if (twoD) {
        let a0 = -1, color = 0;
        while (a0 < cols) {
          // b1: first change on the reference line right of a0 to the opposite colour.
          let i = 0;
          while (i < ref.length && (ref[i] <= a0 || (i & 1) !== color)) i++;
          // When a0 is -1 any change at 0 or later counts.
          const b1 = i < ref.length ? ref[i] : cols, b2 = i + 1 < ref.length ? ref[i + 1] : cols;
          if (bs.bit()) { // V0
            line.push(b1); a0 = b1; color ^= 1; continue;
          }
          if (bs.bit()) { // 01x: VR1 / VL1
            const d = bs.bit() ? 1 : -1;
            const a1 = Math.max(0, Math.min(cols, b1 + d)); line.push(a1); a0 = a1; color ^= 1; continue;
          }
          if (bs.bit()) { // 001: horizontal
            const s = Math.max(0, a0);
            const r1 = run(bs, color ? BLACK : WHITE), r2 = run(bs, color ? WHITE : BLACK);
            const a1 = Math.min(cols, s + r1), a2 = Math.min(cols, a1 + r2);
            line.push(a1, a2); a0 = a2; continue;
          }
          if (bs.bit()) { a0 = b2; continue } // 0001: pass
          if (bs.bit()) { // 00001x: VR2 / VL2
            const a1 = Math.max(0, Math.min(cols, b1 + (bs.bit() ? 2 : -2))); line.push(a1); a0 = a1; color ^= 1; continue;
          }
          if (bs.bit()) { // 000001x: VR3 / VL3
            const a1 = Math.max(0, Math.min(cols, b1 + (bs.bit() ? 3 : -3))); line.push(a1); a0 = a1; color ^= 1; continue;
          }
          throw new Bad(); // extension or EOL in the middle of a row
        }
      } else {
        let a0 = 0, color = 0;
        while (a0 < cols) {
          const r = run(bs, color ? BLACK : WHITE);
          a0 = Math.min(cols, a0 + r);
          line.push(a0); color ^= 1;
        }
      }
      // Normalise: changes strictly increasing, then two sentinels.
      const ch: number[] = [];
      for (const x of line) {
        const v = Math.min(cols, x);
        if (ch.length && v < ch[ch.length - 1]) ch.push(ch[ch.length - 1]); else ch.push(v);
      }
      out.push(paint(ch, cols, rowBytes, blackIs1));
      ref = [...ch, cols, cols];
    }
  } catch (e) {
    if (!(e instanceof Bad)) throw e;
  }
  const rows = rowsWanted || out.length;
  const res = new Uint8Array(rows * rowBytes).fill(blackIs1 ? 0 : 255);
  for (let y = 0; y < Math.min(rows, out.length); y++) res.set(out[y], y * rowBytes);
  return res;
}

function paint(ch: number[], cols: number, rowBytes: number, blackIs1: boolean): Uint8Array {
  const row = new Uint8Array(rowBytes).fill(blackIs1 ? 0 : 255);
  let x = 0, black = false;
  const set = (from: number, to: number) => {
    for (let p = from; p < to; p++) {
      const m = 0x80 >> (p & 7);
      if (blackIs1) row[p >> 3] |= m; else row[p >> 3] &= ~m;
    }
  };
  for (const c of ch) {
    const to = Math.min(cols, c);
    if (black && to > x) set(x, to);
    x = Math.max(x, to); black = !black;
  }
  if (black && x < cols) set(x, cols);
  return row;
}
