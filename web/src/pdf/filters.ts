// Stream filters (ISO 32000-1 §7.4). Image codecs the browser decodes
// itself (DCT, JPX) and JBIG2 stop the chain: the caller gets the encoded
// bytes and the filter's name.
import { inflate } from './inflate.ts';
import { ccittDecode } from './ccitt.ts';
import { Dict, Name, num, type Obj } from './obj.ts';

const ALIAS: Record<string, string> = { Fl: 'FlateDecode', LZW: 'LZWDecode', A85: 'ASCII85Decode', AHx: 'ASCIIHexDecode', RL: 'RunLengthDecode', CCF: 'CCITTFaxDecode', DCT: 'DCTDecode' };
export const IMAGE_CODECS = new Set(['DCTDecode', 'JPXDecode', 'JBIG2Decode']);

export interface Decoded { data: Uint8Array; codec?: string; parms?: Dict | null }

/** Apply a stream's filters; resolve: follows references in the filter entries. */
export function decode(raw: Uint8Array, dict: Dict, resolve: (o: Obj | undefined) => Obj | undefined, limit = 1 << 28): Decoded {
  let f = resolve(dict.get('Filter') ?? dict.get('F'));
  let p = resolve(dict.get('DecodeParms') ?? dict.get('DP'));
  const filters = Array.isArray(f) ? f.map(x => resolve(x)) : f ? [f] : [];
  const parms = Array.isArray(p) ? p.map(x => resolve(x)) : [p];
  let data = raw;
  for (let i = 0; i < filters.length; i++) {
    const n = filters[i];
    if (!(n instanceof Name)) continue;
    const name = ALIAS[n.n] ?? n.n;
    const dp = parms[i] instanceof Dict ? parms[i] as Dict : null;
    if (IMAGE_CODECS.has(name)) return { data, codec: name, parms: dp };
    switch (name) {
      case 'FlateDecode': data = predict(inflate(data), dp, resolve); break;
      case 'LZWDecode': data = predict(lzw(data, dp ? num(resolve(dp.get('EarlyChange')), 1) : 1), dp, resolve); break;
      case 'ASCII85Decode': data = a85(data); break;
      case 'ASCIIHexDecode': data = ahx(data); break;
      case 'RunLengthDecode': data = rle(data); break;
      case 'CCITTFaxDecode': data = ccittDecode(data, dp, resolve); break;
      case 'Crypt': break;
      default: throw new Error('filter ' + name);
    }
    if (data.length > limit) throw new Error('stream too large');
  }
  return { data };
}

/** PNG and TIFF predictors. */
export function predict(data: Uint8Array, dp: Dict | null, resolve: (o: Obj | undefined) => Obj | undefined): Uint8Array {
  const pred = dp ? num(resolve(dp.get('Predictor')), 1) : 1;
  if (pred <= 1) return data;
  const colors = num(resolve(dp!.get('Colors')), 1), bpc = num(resolve(dp!.get('BitsPerComponent')), 8), cols = num(resolve(dp!.get('Columns')), 1);
  const bpp = Math.max(1, Math.ceil(colors * bpc / 8)), row = Math.ceil(colors * bpc * cols / 8);
  if (pred === 2) {
    const out = data.slice();
    if (bpc === 8) {
      for (let y = 0; y + row <= out.length; y += row) for (let i = bpp; i < row; i++) out[y + i] = (out[y + i] + out[y + i - bpp]) & 255;
    } else if (bpc === 16) {
      for (let y = 0; y + row <= out.length; y += row) for (let i = 2 * colors; i + 1 < row; i += 2) {
        const v = ((out[y + i] << 8) | out[y + i + 1]) + ((out[y + i - 2 * colors] << 8) | out[y + i - 2 * colors + 1]);
        out[y + i] = (v >> 8) & 255; out[y + i + 1] = v & 255;
      }
    } else {
      // Sub-byte samples: add per component, carrying nothing across components.
      const mask = (1 << bpc) - 1;
      for (let y = 0; y + row <= out.length; y += row) {
        const prev = new Array(colors).fill(0);
        let bitPos = 0;
        for (let x = 0; x < cols; x++) for (let c = 0; c < colors; c++) {
          const byte = y + (bitPos >> 3), shift = 8 - bpc - (bitPos & 7);
          const v = ((out[byte] >> shift) & mask) + prev[c] & mask;
          out[byte] = (out[byte] & ~(mask << shift)) | (v << shift);
          prev[c] = v; bitPos += bpc;
        }
      }
    }
    return out;
  }
  // PNG: one filter-type byte per row.
  const rows = Math.floor(data.length / (row + 1));
  const out = new Uint8Array(rows * row);
  let prev = new Uint8Array(row);
  for (let y = 0; y < rows; y++) {
    const t = data[y * (row + 1)], src = data.subarray(y * (row + 1) + 1, (y + 1) * (row + 1));
    const cur = out.subarray(y * row, (y + 1) * row);
    for (let i = 0; i < row; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, b = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let v = src[i];
      switch (t) {
        case 1: v += a; break;
        case 2: v += b; break;
        case 3: v += (a + b) >> 1; break;
        case 4: { const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; break }
      }
      cur[i] = v;
    }
    prev = cur;
  }
  return out;
}

export function lzw(data: Uint8Array, early = 1): Uint8Array {
  const out: number[] = [];
  let dict: number[][] = [], code = 9, prev: number[] | null = null;
  const reset = () => { dict = []; for (let i = 0; i < 256; i++) dict.push([i]); dict.push([], []); code = 9; prev = null };
  reset();
  let buf = 0, cnt = 0, p = 0;
  for (;;) {
    while (cnt < code && p < data.length) { buf = (buf << 8) | data[p++]; cnt += 8 }
    if (cnt < code) break;
    const c = (buf >>> (cnt - code)) & ((1 << code) - 1);
    cnt -= code; buf &= (1 << cnt) - 1;
    if (c === 256) { reset(); continue }
    if (c === 257) break;
    let entry: number[];
    if (c < dict.length) entry = dict[c];
    else if (prev && c === dict.length) entry = [...prev, prev[0]];
    else break;
    for (const x of entry) out.push(x);
    if (prev && dict.length < 4096) dict.push([...prev, entry[0]]);
    prev = entry;
    if (dict.length > 4096) dict.length = 4096;
    const n = dict.length + early;
    code = n >= 2048 ? 12 : n >= 1024 ? 11 : n >= 512 ? 10 : 9;
  }
  return Uint8Array.from(out);
}

export function a85(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let tup = 0, n = 0;
  let i = 0;
  if (data[0] === 60 && data[1] === 126) i = 2; // <~
  for (; i < data.length; i++) {
    const c = data[i];
    if (c === 126) break; // ~>
    if (c <= 32) continue;
    if (c === 122 && n === 0) { out.push(0, 0, 0, 0); continue }
    if (c < 33 || c > 117) continue;
    tup = tup * 85 + (c - 33); n++;
    if (n === 5) { out.push((tup >>> 24) & 255, (tup >>> 16) & 255, (tup >>> 8) & 255, tup & 255); tup = 0; n = 0 }
  }
  if (n > 1) {
    for (let k = n; k < 5; k++) tup = tup * 85 + 84;
    const b = [(tup >>> 24) & 255, (tup >>> 16) & 255, (tup >>> 8) & 255, tup & 255];
    out.push(...b.slice(0, n - 1));
  }
  return Uint8Array.from(out);
}

export function ahx(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  let hi = -1;
  for (const c of data) {
    if (c === 62) break;
    const v = c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;
    if (v < 0) continue;
    if (hi < 0) hi = v; else { out.push(hi * 16 + v); hi = -1 }
  }
  if (hi >= 0) out.push(hi * 16);
  return Uint8Array.from(out);
}

export function rle(data: Uint8Array): Uint8Array {
  const out: number[] = [];
  for (let i = 0; i < data.length;) {
    const n = data[i++];
    if (n === 128) break;
    if (n < 128) { for (let k = 0; k <= n && i < data.length; k++) out.push(data[i++]) }
    else { const v = data[i++]; for (let k = 0; k < 257 - n; k++) out.push(v) }
  }
  return Uint8Array.from(out);
}
