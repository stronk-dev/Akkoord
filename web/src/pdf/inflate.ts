// Inflate (RFC 1950/1951) for PDF streams, synchronous and tolerant: a
// truncated or damaged stream gives back what decoded before the damage,
// which is what readers expect of a PDF (many writers end Flate streams early).
// The browser's DecompressionStream is async and throws on such streams.

const LBASE = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
const LEXT = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
const DBASE = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
const DEXT = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
const CLORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

/** A canonical Huffman table: counts per length and symbols in code order. */
interface Huff { count: Uint16Array; sym: Uint16Array }
function huff(lengths: ArrayLike<number>, n: number): Huff {
  const count = new Uint16Array(16), offs = new Uint16Array(16), sym = new Uint16Array(n);
  for (let i = 0; i < n; i++) count[lengths[i]]++;
  count[0] = 0;
  for (let i = 1; i < 16; i++) offs[i] = offs[i - 1] + count[i - 1];
  for (let i = 0; i < n; i++) if (lengths[i]) sym[offs[lengths[i]]++] = i;
  return { count, sym };
}
let FIXED_L: Huff | null = null, FIXED_D: Huff | null = null;
function fixed() {
  if (!FIXED_L) {
    const l = new Uint8Array(288);
    l.fill(8, 0, 144); l.fill(9, 144, 256); l.fill(7, 256, 280); l.fill(8, 280, 288);
    FIXED_L = huff(l, 288);
    FIXED_D = huff(new Uint8Array(30).fill(5), 30);
  }
  return [FIXED_L, FIXED_D!] as const;
}

class Out {
  buf: Uint8Array; n = 0;
  constructor(size: number) { this.buf = new Uint8Array(Math.max(1024, size)) }
  grow(k: number) {
    if (this.n + k <= this.buf.length) return;
    let s = this.buf.length * 2;
    while (s < this.n + k) s *= 2;
    const b = new Uint8Array(s); b.set(this.buf.subarray(0, this.n)); this.buf = b;
  }
}

class EOD extends Error {}

/** Raw deflate data from pos; returns the bytes decoded (up to any damage). */
export function inflateRaw(src: Uint8Array, pos = 0, sizeHint = 0): Uint8Array {
  let bitbuf = 0, bitcnt = 0, p = pos;
  const out = new Out(sizeHint || src.length * 4);
  const bits = (need: number) => {
    while (bitcnt < need) {
      if (p >= src.length) throw new EOD();
      bitbuf |= src[p++] << bitcnt; bitcnt += 8;
    }
    const v = bitbuf & ((1 << need) - 1);
    bitbuf >>>= need; bitcnt -= need;
    return v;
  };
  const decode = (h: Huff) => {
    let code = 0, first = 0, index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = h.count[len];
      if (code - c < first) return h.sym[index + (code - first)];
      index += c; first += c; first <<= 1; code <<= 1;
    }
    throw new EOD(); // bad code
  };
  try {
    for (;;) {
      const last = bits(1), type = bits(2);
      if (type === 0) {
        bitbuf = 0; bitcnt = 0;
        if (p + 4 > src.length) throw new EOD();
        const len = src[p] | (src[p + 1] << 8);
        p += 4;
        const take = Math.min(len, src.length - p);
        out.grow(take); out.buf.set(src.subarray(p, p + take), out.n); out.n += take; p += take;
        if (take < len) throw new EOD();
      } else if (type === 1 || type === 2) {
        let L: Huff, D: Huff;
        if (type === 1) [L, D] = fixed();
        else {
          const nlen = bits(5) + 257, ndist = bits(5) + 1, ncode = bits(4) + 4;
          const cl = new Uint8Array(19);
          for (let i = 0; i < ncode; i++) cl[CLORDER[i]] = bits(3);
          const ch = huff(cl, 19);
          const lens = new Uint8Array(nlen + ndist);
          for (let i = 0; i < nlen + ndist;) {
            const s = decode(ch);
            if (s < 16) lens[i++] = s;
            else {
              let rep = 0, v = 0;
              if (s === 16) { if (!i) throw new EOD(); v = lens[i - 1]; rep = 3 + bits(2) }
              else if (s === 17) rep = 3 + bits(3);
              else rep = 11 + bits(7);
              if (i + rep > nlen + ndist) throw new EOD();
              while (rep--) lens[i++] = v;
            }
          }
          L = huff(lens.subarray(0, nlen), nlen);
          D = huff(lens.subarray(nlen), ndist);
        }
        for (;;) {
          let s = decode(L);
          if (s < 256) { out.grow(1); out.buf[out.n++] = s; continue }
          if (s === 256) break;
          s -= 257;
          if (s >= 29) throw new EOD();
          const len = LBASE[s] + bits(LEXT[s]);
          const ds = decode(D);
          if (ds >= 30) throw new EOD();
          const dist = DBASE[ds] + bits(DEXT[ds]);
          if (dist > out.n) throw new EOD();
          out.grow(len);
          const b = out.buf;
          for (let k = 0; k < len; k++) { b[out.n] = b[out.n - dist]; out.n++ }
        }
      } else throw new EOD();
      if (last) break;
    }
  } catch (e) {
    if (!(e instanceof EOD)) throw e;
  }
  return out.buf.subarray(0, out.n);
}

/** A zlib stream (two header bytes, then raw deflate); a missing header is tolerated. */
export function inflate(src: Uint8Array, sizeHint = 0): Uint8Array {
  const zlib = src.length > 2 && (src[0] & 0x0f) === 8 && ((src[0] << 8) | src[1]) % 31 === 0;
  return inflateRaw(src, zlib ? 2 : 0, sizeHint);
}
