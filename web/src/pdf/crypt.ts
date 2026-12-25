// The standard security handler (ISO 32000-1 §7.6.3, ISO 32000-2 §7.6.4)
// for files that open without a password: publishers often lock printing or
// editing with an owner password and leave the user password empty. A file
// that needs a password to open is not read (the reader says so).
import { Dict, isName, Name, num, Str, Stream, type Obj } from './obj.ts';

const PAD = Uint8Array.from([0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08, 0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a]);

const cat = (...a: ArrayLike<number>[]) => { const n = a.reduce((s, x) => s + x.length, 0), o = new Uint8Array(n); let p = 0; for (const x of a) { o.set(x as Uint8Array, p); p += x.length } return o };
const eq = (a: Uint8Array, b: Uint8Array, n: number) => { for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false; return true };

type Method = 'rc4' | 'aes' | 'aes256' | 'none';

export class Security {
  readonly key: Uint8Array; readonly stm: Method; readonly str: Method; readonly encryptMeta: boolean;
  private constructor(key: Uint8Array, stm: Method, str: Method, encryptMeta: boolean) { this.key = key; this.stm = stm; this.str = str; this.encryptMeta = encryptMeta }

  static open(enc: Dict, id0: Uint8Array, get: (o: Obj | undefined) => Obj | undefined): Security | null {
    if (!isName(get(enc.get('Filter')), 'Standard')) return null;
    const V = num(get(enc.get('V'))), R = num(get(enc.get('R')));
    const bytes = (k: string) => { const s = get(enc.get(k)); return s instanceof Str ? s.b : new Uint8Array(0) };
    const O = bytes('O'), U = bytes('U');
    const P = num(get(enc.get('P'))) | 0;
    const em = get(enc.get('EncryptMetadata')) !== false;
    let stm: Method = 'rc4', str: Method = 'rc4';
    if (V >= 4) {
      const cf = get(enc.get('CF'));
      const m = (n: Obj | undefined): Method => {
        if (!(n instanceof Name) || n.n === 'Identity') return 'none';
        const f = cf instanceof Dict ? get(cf.get(n.n)) : null;
        const cfm = f instanceof Dict ? get(f.get('CFM')) : null;
        return isName(cfm, 'AESV2') ? 'aes' : isName(cfm, 'AESV3') ? 'aes256' : isName(cfm, 'V2') ? 'rc4' : 'none';
      };
      stm = m(get(enc.get('StmF'))); str = m(get(enc.get('StrF')));
    }
    if (R >= 5) {
      const key = r6Key(new Uint8Array(0), O, U, bytes('UE'), R);
      return key ? new Security(key, stm, str, em) : null;
    }
    const n = R === 2 ? 5 : Math.max(5, Math.min(16, num(get(enc.get('Length')), 40) / 8));
    const tryUser = (pw: Uint8Array) => {
      const key = fileKey(pw, O, P, id0, R, n, em);
      if (R === 2) return eq(rc4(key, PAD), U, 32) ? key : null;
      let x = rc4(key, md5(cat(PAD, id0)));
      for (let i = 1; i <= 19; i++) x = rc4(key.map(b => b ^ i), x);
      return eq(x, U, 16) ? key : null;
    };
    let key = tryUser(new Uint8Array(0));
    if (!key) {
      // The owner password may be empty: it unlocks the user password.
      let h = md5(PAD);
      if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h);
      const ok = h.subarray(0, n);
      let user: Uint8Array;
      if (R === 2) user = rc4(ok, O);
      else { user = O; for (let i = 19; i >= 0; i--) user = rc4(ok.map(b => b ^ i), user) }
      key = tryUser(user);
    }
    return key ? new Security(key, stm, str, em) : null;
  }

  private objKey(num: number, gen: number, aes: boolean) {
    const k = cat(this.key, [num & 255, (num >> 8) & 255, (num >> 16) & 255, gen & 255, (gen >> 8) & 255], aes ? [0x73, 0x41, 0x6c, 0x54] : []);
    return md5(k).subarray(0, Math.min(this.key.length + 5, 16));
  }
  private run(m: Method, data: Uint8Array, n: number, g: number): Uint8Array {
    if (m === 'none') return data;
    if (m === 'aes256') return aesCbcDecrypt(this.key, data);
    if (m === 'aes') return aesCbcDecrypt(this.objKey(n, g, true), data);
    return rc4(this.objKey(n, g, false), data);
  }
  decryptObj(o: Obj, n: number, g: number): Obj {
    const walk = (x: Obj): Obj => {
      if (x instanceof Str) return new Str(this.run(this.str, x.b, n, g));
      if (Array.isArray(x)) return x.map(walk);
      if (x instanceof Dict) { const d = new Dict(); for (const [k, v] of x.m) d.m.set(k, walk(v)); return d }
      return x;
    };
    if (o instanceof Stream) {
      const d = walk(o.dict) as Dict;
      const t = d.get('Type');
      if (isName(t, 'XRef') || (isName(t, 'Metadata') && !this.encryptMeta)) return new Stream(d, o.raw);
      const f = d.get('Filter');
      if (isName(f, 'Crypt') || (Array.isArray(f) && isName(f[0], 'Crypt'))) return new Stream(d, o.raw);
      return new Stream(d, this.run(this.stm, o.raw, n, g));
    }
    return walk(o);
  }
}

function fileKey(pw: Uint8Array, O: Uint8Array, P: number, id0: Uint8Array, R: number, n: number, em: boolean) {
  const p = cat(pw.subarray(0, 32), PAD.subarray(0, 32 - Math.min(32, pw.length)));
  let h = md5(cat(p, O.subarray(0, 32), [P & 255, (P >> 8) & 255, (P >> 16) & 255, (P >>> 24) & 255], id0, R >= 4 && !em ? [255, 255, 255, 255] : []));
  if (R >= 3) for (let i = 0; i < 50; i++) h = md5(h.subarray(0, n));
  return h.subarray(0, n);
}

function r6Key(pw: Uint8Array, O: Uint8Array, U: Uint8Array, UE: Uint8Array, R: number): Uint8Array | null {
  void O;
  const hash = (salt: Uint8Array) => R === 5 ? sha256(cat(pw, salt)) : hash2B(pw, salt, new Uint8Array(0));
  if (U.length < 48 || UE.length < 32) return null;
  if (!eq(hash(U.subarray(32, 40)), U, 32)) return null;
  const k = hash(U.subarray(40, 48));
  return aesCbcRaw(k, new Uint8Array(16), UE.subarray(0, 32), false);
}
function hash2B(pw: Uint8Array, salt: Uint8Array, udata: Uint8Array): Uint8Array {
  let K = sha256(cat(pw, salt, udata));
  for (let i = 0; ; i++) {
    const one = cat(pw, K, udata), K1 = new Uint8Array(one.length * 64);
    for (let r = 0; r < 64; r++) K1.set(one, r * one.length);
    const E = aesCbcRaw(K.subarray(0, 16), K.subarray(16, 32), K1, true);
    let s = 0;
    for (let j = 0; j < 16; j++) s += E[j];
    K = s % 3 === 0 ? sha256(E) : s % 3 === 1 ? sha512(E, 48) : sha512(E, 64);
    if (i >= 63 && E[E.length - 1] <= i - 31) break;
  }
  return K.subarray(0, 32);
}

// ---------- RC4 ----------
export function rc4(key: Uint8Array, data: Uint8Array): Uint8Array {
  const s = new Uint8Array(256);
  for (let i = 0; i < 256; i++) s[i] = i;
  for (let i = 0, j = 0; i < 256; i++) { j = (j + s[i] + key[i % key.length]) & 255; const t = s[i]; s[i] = s[j]; s[j] = t }
  const out = new Uint8Array(data.length);
  for (let k = 0, i = 0, j = 0; k < data.length; k++) {
    i = (i + 1) & 255; j = (j + s[i]) & 255;
    const t = s[i]; s[i] = s[j]; s[j] = t;
    out[k] = data[k] ^ s[(s[i] + s[j]) & 255];
  }
  return out;
}

// ---------- MD5 ----------
const MD5_S = [7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21];
const MD5_K = Array.from({ length: 64 }, (_, i) => Math.floor(Math.abs(Math.sin(i + 1)) * 2 ** 32) >>> 0);
export function md5(data: ArrayLike<number>): Uint8Array {
  const n = data.length, total = ((n + 8) >> 6) + 1 << 6;
  const m = new Uint8Array(total);
  m.set(data as Uint8Array); m[n] = 0x80;
  const bits = n * 8;
  for (let i = 0; i < 8; i++) m[total - 8 + i] = i < 4 ? (bits >>> (8 * i)) & 255 : Math.floor(bits / 2 ** (8 * i)) & 255;
  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = m[off + 4 * i] | (m[off + 4 * i + 1] << 8) | (m[off + 4 * i + 2] << 16) | (m[off + 4 * i + 3] << 24);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) % 16 }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) % 16 }
      else { F = C ^ (B | ~D); g = (7 * i) % 16 }
      F = (F + A + MD5_K[i] + M[g]) >>> 0;
      A = D; D = C; C = B;
      B = (B + ((F << MD5_S[i]) | (F >>> (32 - MD5_S[i])))) >>> 0;
    }
    a0 = (a0 + A) >>> 0; b0 = (b0 + B) >>> 0; c0 = (c0 + C) >>> 0; d0 = (d0 + D) >>> 0;
  }
  const out = new Uint8Array(16);
  [a0, b0, c0, d0].forEach((v, i) => { for (let k = 0; k < 4; k++) out[4 * i + k] = (v >>> (8 * k)) & 255 });
  return out;
}

// ---------- SHA-2 ----------
const K256 = Uint32Array.from([0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
export function sha256(data: Uint8Array): Uint8Array {
  const n = data.length, total = ((n + 8) >> 6) + 1 << 6;
  const m = new Uint8Array(total);
  m.set(data); m[n] = 0x80;
  const bits = n * 8;
  for (let i = 0; i < 8; i++) m[total - 1 - i] = i < 4 ? (bits >>> (8 * i)) & 255 : Math.floor(bits / 2 ** (8 * i)) & 255;
  const H = Uint32Array.from([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const W = new Uint32Array(64);
  const rotr = (x: number, k: number) => (x >>> k) | (x << (32 - k));
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) W[i] = (m[off + 4 * i] << 24) | (m[off + 4 * i + 1] << 16) | (m[off + 4 * i + 2] << 8) | m[off + 4 * i + 3];
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(W[i - 15], 7) ^ rotr(W[i - 15], 18) ^ (W[i - 15] >>> 3), s1 = rotr(W[i - 2], 17) ^ rotr(W[i - 2], 19) ^ (W[i - 2] >>> 10);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 64; i++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) >>> 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) for (let k = 0; k < 4; k++) out[4 * i + k] = (H[i] >>> (24 - 8 * k)) & 255;
  return out;
}
const K512 = ['428a2f98d728ae22', '7137449123ef65cd', 'b5c0fbcfec4d3b2f', 'e9b5dba58189dbbc', '3956c25bf348b538', '59f111f1b605d019', '923f82a4af194f9b', 'ab1c5ed5da6d8118', 'd807aa98a3030242', '12835b0145706fbe', '243185be4ee4b28c', '550c7dc3d5ffb4e2', '72be5d74f27b896f', '80deb1fe3b1696b1', '9bdc06a725c71235', 'c19bf174cf692694', 'e49b69c19ef14ad2', 'efbe4786384f25e3', '0fc19dc68b8cd5b5', '240ca1cc77ac9c65', '2de92c6f592b0275', '4a7484aa6ea6e483', '5cb0a9dcbd41fbd4', '76f988da831153b5', '983e5152ee66dfab', 'a831c66d2db43210', 'b00327c898fb213f', 'bf597fc7beef0ee4', 'c6e00bf33da88fc2', 'd5a79147930aa725', '06ca6351e003826f', '142929670a0e6e70', '27b70a8546d22ffc', '2e1b21385c26c926', '4d2c6dfc5ac42aed', '53380d139d95b3df', '650a73548baf63de', '766a0abb3c77b2a8', '81c2c92e47edaee6', '92722c851482353b', 'a2bfe8a14cf10364', 'a81a664bbc423001', 'c24b8b70d0f89791', 'c76c51a30654be30', 'd192e819d6ef5218', 'd69906245565a910', 'f40e35855771202a', '106aa07032bbd1b8', '19a4c116b8d2d0c8', '1e376c085141ab53', '2748774cdf8eeb99', '34b0bcb5e19b48a8', '391c0cb3c5c95a63', '4ed8aa4ae3418acb', '5b9cca4f7763e373', '682e6ff3d6b2b8a3', '748f82ee5defb2fc', '78a5636f43172f60', '84c87814a1f0ab72', '8cc702081a6439ec', '90befffa23631e28', 'a4506cebde82bde9', 'bef9a3f7b2c67915', 'c67178f2e372532b', 'ca273eceea26619c', 'd186b8c721c0c207', 'eada7dd6cde0eb1e', 'f57d4f7fee6ed178', '06f067aa72176fba', '0a637dc5a2c898a6', '113f9804bef90dae', '1b710b35131c471b', '28db77f523047d84', '32caab7b40c72493', '3c9ebe0a15c9bebc', '431d67c49c100d4c', '4cc5d4becb3e42b6', '597f299cfc657e2a', '5fcb6fab3ad6faec', '6c44198c4a475817'];
let K512B: bigint[] | null = null;
export function sha512(data: Uint8Array, outLen = 64): Uint8Array {
  K512B ??= K512.map(h => BigInt('0x' + h));
  const M64 = (1n << 64n) - 1n;
  const n = data.length, total = ((n + 16) >> 7) + 1 << 7;
  const m = new Uint8Array(total);
  m.set(data); m[n] = 0x80;
  const bits = n * 8;
  for (let i = 0; i < 8; i++) m[total - 1 - i] = i < 4 ? (bits >>> (8 * i)) & 255 : Math.floor(bits / 2 ** (8 * i)) & 255;
  const H = (outLen === 48
    ? ['cbbb9d5dc1059ed8', '629a292a367cd507', '9159015a3070dd17', '152fecd8f70e5939', '67332667ffc00b31', '8eb44a8768581511', 'db0c2e0d64f98fa7', '47b5481dbefa4fa4']
    : ['6a09e667f3bcc908', 'bb67ae8584caa73b', '3c6ef372fe94f82b', 'a54ff53a5f1d36f1', '510e527fade682d1', '9b05688c2b3e6c1f', '1f83d9abfb41bd6b', '5be0cd19137e2179']).map(h => BigInt('0x' + h));
  const rotr = (x: bigint, k: bigint) => ((x >> k) | (x << (64n - k))) & M64;
  const W: bigint[] = new Array(80);
  for (let off = 0; off < total; off += 128) {
    for (let i = 0; i < 16; i++) { let v = 0n; for (let k = 0; k < 8; k++) v = (v << 8n) | BigInt(m[off + 8 * i + k]); W[i] = v }
    for (let i = 16; i < 80; i++) {
      const s0 = rotr(W[i - 15], 1n) ^ rotr(W[i - 15], 8n) ^ (W[i - 15] >> 7n), s1 = rotr(W[i - 2], 19n) ^ rotr(W[i - 2], 61n) ^ (W[i - 2] >> 6n);
      W[i] = (W[i - 16] + s0 + W[i - 7] + s1) & M64;
    }
    let [a, b, c, d, e, f, g, h] = H;
    for (let i = 0; i < 80; i++) {
      const t1 = (h + (rotr(e, 14n) ^ rotr(e, 18n) ^ rotr(e, 41n)) + ((e & f) ^ (~e & M64 & g)) + K512B[i] + W[i]) & M64;
      const t2 = ((rotr(a, 28n) ^ rotr(a, 34n) ^ rotr(a, 39n)) + ((a & b) ^ (a & c) ^ (b & c))) & M64;
      h = g; g = f; f = e; e = (d + t1) & M64; d = c; c = b; b = a; a = (t1 + t2) & M64;
    }
    H[0] = (H[0] + a) & M64; H[1] = (H[1] + b) & M64; H[2] = (H[2] + c) & M64; H[3] = (H[3] + d) & M64;
    H[4] = (H[4] + e) & M64; H[5] = (H[5] + f) & M64; H[6] = (H[6] + g) & M64; H[7] = (H[7] + h) & M64;
  }
  const out = new Uint8Array(64);
  for (let i = 0; i < 8; i++) for (let k = 0; k < 8; k++) out[8 * i + k] = Number((H[i] >> BigInt(56 - 8 * k)) & 255n);
  return out.subarray(0, outLen);
}

// ---------- AES ----------
const SBOX = new Uint8Array(256), INV = new Uint8Array(256);
(() => {
  let p = 1, q = 1;
  do {
    p = p ^ (p << 1) ^ (p & 0x80 ? 0x1b : 0); p &= 255;
    q ^= q << 1; q ^= q << 2; q ^= q << 4; q &= 255; if (q & 0x80) q ^= 0x09;
    const x = q ^ ((q << 1) | (q >> 7)) ^ ((q << 2) | (q >> 6)) ^ ((q << 3) | (q >> 5)) ^ ((q << 4) | (q >> 4));
    SBOX[p] = (x ^ 0x63) & 255;
  } while (p !== 1);
  SBOX[0] = 0x63;
  for (let i = 0; i < 256; i++) INV[SBOX[i]] = i;
})();
const xt = (b: number) => ((b << 1) ^ (b & 0x80 ? 0x1b : 0)) & 255;
const mul = (a: number, b: number) => { let r = 0; while (b) { if (b & 1) r ^= a; a = xt(a); b >>= 1 } return r };
function expand(key: Uint8Array): Uint8Array {
  const nk = key.length / 4, nr = nk + 6, w = new Uint8Array(16 * (nr + 1));
  w.set(key);
  let rcon = 1;
  for (let i = nk; i < 4 * (nr + 1); i++) {
    let t = w.slice(4 * (i - 1), 4 * i);
    if (i % nk === 0) { t = Uint8Array.from([SBOX[t[1]] ^ rcon, SBOX[t[2]], SBOX[t[3]], SBOX[t[0]]]); rcon = xt(rcon) }
    else if (nk > 6 && i % nk === 4) t = t.map(x => SBOX[x]);
    for (let k = 0; k < 4; k++) w[4 * i + k] = w[4 * (i - nk) + k] ^ t[k];
  }
  return w;
}
function encBlock(w: Uint8Array, s: Uint8Array) {
  const nr = w.length / 16 - 1;
  for (let i = 0; i < 16; i++) s[i] ^= w[i];
  for (let r = 1; r <= nr; r++) {
    for (let i = 0; i < 16; i++) s[i] = SBOX[s[i]];
    const t = s.slice();
    for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) s[4 * c + rr] = t[4 * ((c + rr) % 4) + rr];
    if (r < nr) for (let c = 0; c < 4; c++) {
      const a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
      s[4 * c] = xt(a0) ^ xt(a1) ^ a1 ^ a2 ^ a3; s[4 * c + 1] = a0 ^ xt(a1) ^ xt(a2) ^ a2 ^ a3;
      s[4 * c + 2] = a0 ^ a1 ^ xt(a2) ^ xt(a3) ^ a3; s[4 * c + 3] = xt(a0) ^ a0 ^ a1 ^ a2 ^ xt(a3);
    }
    for (let i = 0; i < 16; i++) s[i] ^= w[16 * r + i];
  }
}
function decBlock(w: Uint8Array, s: Uint8Array) {
  const nr = w.length / 16 - 1;
  for (let i = 0; i < 16; i++) s[i] ^= w[16 * nr + i];
  for (let r = nr - 1; r >= 0; r--) {
    const t = s.slice();
    for (let c = 0; c < 4; c++) for (let rr = 0; rr < 4; rr++) s[4 * ((c + rr) % 4) + rr] = t[4 * c + rr];
    for (let i = 0; i < 16; i++) s[i] = INV[s[i]];
    for (let i = 0; i < 16; i++) s[i] ^= w[16 * r + i];
    if (r > 0) for (let c = 0; c < 4; c++) {
      const a0 = s[4 * c], a1 = s[4 * c + 1], a2 = s[4 * c + 2], a3 = s[4 * c + 3];
      s[4 * c] = mul(a0, 14) ^ mul(a1, 11) ^ mul(a2, 13) ^ mul(a3, 9); s[4 * c + 1] = mul(a0, 9) ^ mul(a1, 14) ^ mul(a2, 11) ^ mul(a3, 13);
      s[4 * c + 2] = mul(a0, 13) ^ mul(a1, 9) ^ mul(a2, 14) ^ mul(a3, 11); s[4 * c + 3] = mul(a0, 11) ^ mul(a1, 13) ^ mul(a2, 9) ^ mul(a3, 14);
    }
  }
}
/** CBC without padding: encrypt or decrypt whole blocks. */
export function aesCbcRaw(key: Uint8Array, iv: Uint8Array, data: Uint8Array, encrypt: boolean): Uint8Array {
  const w = expand(key), out = new Uint8Array(data.length - data.length % 16);
  let prev = iv.slice(0, 16);
  for (let off = 0; off < out.length; off += 16) {
    const blk = data.slice(off, off + 16);
    if (encrypt) { for (let i = 0; i < 16; i++) blk[i] ^= prev[i]; encBlock(w, blk); out.set(blk, off); prev = blk }
    else { const c = blk.slice(); decBlock(w, blk); for (let i = 0; i < 16; i++) blk[i] ^= prev[i]; out.set(blk, off); prev = c }
  }
  return out;
}
/** A PDF AES string or stream: a 16-byte IV, then CBC with PKCS#5 padding. */
export function aesCbcDecrypt(key: Uint8Array, data: Uint8Array): Uint8Array {
  if (data.length < 32) return new Uint8Array(0);
  const out = aesCbcRaw(key, data.subarray(0, 16), data.subarray(16), false);
  const pad = out[out.length - 1];
  return pad >= 1 && pad <= 16 ? out.subarray(0, out.length - pad) : out;
}
