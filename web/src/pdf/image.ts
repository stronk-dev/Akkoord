// Image XObjects and inline images (ISO 32000-1 §8.9) to pixels for the page.
// Large scans are decimated while decoding to the size they are drawn at, so a
// 600 dpi page does not cost a phone hundreds of megabytes.
import { PdfDoc } from './doc.ts';
import { Dict, isName, num, Stream, type Obj } from './obj.ts';
import { colorSpace, GRAY, type ColorSpace } from './color.ts';
import { decode } from './filters.ts';

export type ImageSpec =
  /** Straight RGBA pixels. */
  | { kind: 'rgba'; w: number; h: number; data: Uint8ClampedArray }
  /** A stencil: alpha only, painted in the fill colour. */
  | { kind: 'mask'; w: number; h: number; alpha: Uint8ClampedArray }
  /** Encoded bytes the browser decodes (JPEG, JPEG 2000), with an optional soft mask and inversion. */
  | { kind: 'encoded'; mime: string; data: Uint8Array; w: number; h: number; invert: boolean; smask?: { w: number; h: number; alpha: Uint8ClampedArray } }
  | { kind: 'none'; why: string };

interface Src { dict: Dict; raw: Uint8Array; resolve: (o: Obj | undefined) => Obj | undefined }

/** Decode an image; max: the largest pixel size worth keeping in each direction. */
export function readImage(doc: PdfDoc, s: Src, resources: Dict | null, max: { w: number; h: number }, isInline = false): ImageSpec {
  const d = s.dict, g = (k: string, ab?: string) => s.resolve(d.get(k) ?? (isInline && ab ? d.get(ab) : undefined));
  const w = num(g('Width', 'W')) | 0, h = num(g('Height', 'H')) | 0;
  if (w <= 0 || h <= 0 || w * h > 1e9) return { kind: 'none', why: 'size' };
  const mask = g('ImageMask', 'IM') === true;
  let bpc = mask ? 1 : num(g('BitsPerComponent', 'BPC'), 8);
  const csObj = g('ColorSpace', 'CS');
  let cs: ColorSpace = mask ? GRAY : colorSpace(doc, inlineCs(csObj), resources);
  const decArr = g('Decode', 'D');
  let decodeArr = Array.isArray(decArr) ? decArr.map(x => num(s.resolve(x))) : null;
  let dec;
  try { dec = decode(s.raw, isInline ? inlineFilters(d) : d, s.resolve) } catch (e) { return { kind: 'none', why: String((e as Error).message) } }
  if (dec.codec === 'JBIG2Decode') return { kind: 'none', why: 'jbig2' };
  const smask = smaskOf(doc, s, max);
  if (dec.codec === 'DCTDecode' || dec.codec === 'JPXDecode') {
    const invert = !!decodeArr && decodeArr[0] === 1 && decodeArr[1] === 0 && cs.n !== 4;
    return { kind: 'encoded', mime: dec.codec === 'DCTDecode' ? 'image/jpeg' : 'image/jp2', data: dec.data, w, h, invert, smask: smask ?? undefined };
  }
  if (dec.codec) return { kind: 'none', why: dec.codec };
  const data = dec.data;
  // A decimation step so the pixels drawn are about the size shown.
  const step = Math.max(1, Math.floor(Math.min(w / Math.max(1, max.w), h / Math.max(1, max.h))));
  const ow = Math.ceil(w / step), oh = Math.ceil(h / step);
  const ncomp = mask ? 1 : cs.n;
  const rowBits = w * ncomp * bpc, rowBytes = (rowBits + 7) >> 3;
  const maxV = (1 << bpc) - 1;
  const sample = (row: number, idx: number): number => {
    const off = row * rowBytes;
    if (bpc === 8) return data[off + idx] ?? 0;
    if (bpc === 16) return ((data[off + 2 * idx] ?? 0) << 8 | (data[off + 2 * idx + 1] ?? 0)) >> 8;
    const bit = idx * bpc, byte = data[off + (bit >> 3)] ?? 0;
    return (byte >> (8 - bpc - (bit & 7))) & maxV;
  };
  const top = bpc === 16 ? 255 : maxV;
  if (mask) {
    // Default decode [0 1]: sample 0 paints.
    const paintOn = decodeArr && decodeArr[0] === 1 ? 1 : 0;
    const alpha = new Uint8ClampedArray(ow * oh);
    for (let y = 0; y < oh; y++) for (let x = 0; x < ow; x++) {
      // Any painted sample in the step x step block paints (thin staff lines survive decimation).
      let on = false;
      for (let yy = y * step; yy < Math.min(h, (y + 1) * step) && !on; yy++) for (let xx = x * step; xx < Math.min(w, (x + 1) * step); xx++) if (sample(yy, xx) === paintOn) { on = true; break }
      alpha[y * ow + x] = on ? 255 : 0;
    }
    return { kind: 'mask', w: ow, h: oh, alpha };
  }
  if (cs.name === 'Indexed' && !decodeArr) decodeArr = [0, maxV];
  if (!decodeArr) decodeArr = cs.range.slice(0, 2 * ncomp);
  const out = new Uint8ClampedArray(ow * oh * 4);
  // Colour key masking: an array of ranges in sample values.
  const mk = g('Mask');
  const key = Array.isArray(mk) ? mk.map(x => num(s.resolve(x))) : null;
  const comps = new Array<number>(ncomp), raw = new Array<number>(ncomp);
  const cacheable = ncomp === 1 && bpc <= 8;
  const lut = cacheable ? new Map<number, [number, number, number]>() : null;
  for (let y = 0; y < oh; y++) {
    const sy = Math.min(h - 1, y * step + (step >> 1));
    for (let x = 0; x < ow; x++) {
      const sx = Math.min(w - 1, x * step + (step >> 1));
      for (let c = 0; c < ncomp; c++) {
        let v = sample(sy, sx * ncomp + c);
        if (ncomp === 1 && step > 1 && cs.name !== 'Indexed') {
          // Grey scans: average the block, so thin staff lines stay as grey lines.
          let sum = 0, n = 0;
          for (let yy = y * step; yy < Math.min(h, (y + 1) * step); yy++) for (let xx = x * step; xx < Math.min(w, (x + 1) * step); xx++) { sum += sample(yy, xx); n++ }
          v = sum / n;
        }
        raw[c] = v;
        const lo = decodeArr[2 * c] ?? 0, hi = decodeArr[2 * c + 1] ?? 1;
        comps[c] = lo + v * (hi - lo) / top;
      }
      let rgb: [number, number, number];
      if (lut) { const hit = lut.get(raw[0]); if (hit) rgb = hit; else { rgb = cs.rgb(comps); lut.set(raw[0], rgb) } }
      else rgb = cs.rgb(comps);
      const o = 4 * (y * ow + x);
      out[o] = rgb[0]; out[o + 1] = rgb[1]; out[o + 2] = rgb[2]; out[o + 3] = 255;
      if (key && raw.every((v, c) => v >= key[2 * c] && v <= key[2 * c + 1])) out[o + 3] = 0;
    }
  }
  if (smask) applyAlpha(out, ow, oh, smask);
  else if (mk instanceof Stream) {
    const m = readImage(doc, { dict: mk.dict, raw: mk.raw, resolve: s.resolve }, null, { w: ow, h: oh });
    if (m.kind === 'mask') applyAlpha(out, ow, oh, { w: m.w, h: m.h, alpha: m.alpha.map(a => 255 - a) as Uint8ClampedArray });
  }
  void bpc;
  return { kind: 'rgba', w: ow, h: oh, data: out };
}

function applyAlpha(out: Uint8ClampedArray, w: number, h: number, a: { w: number; h: number; alpha: Uint8ClampedArray }) {
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const ax = Math.min(a.w - 1, Math.floor(x * a.w / w)), ay = Math.min(a.h - 1, Math.floor(y * a.h / h));
    out[4 * (y * w + x) + 3] = Math.min(out[4 * (y * w + x) + 3], a.alpha[ay * a.w + ax]);
  }
}

function smaskOf(doc: PdfDoc, s: Src, max: { w: number; h: number }) {
  const sm = s.resolve(s.dict.get('SMask'));
  if (!(sm instanceof Stream)) return null;
  const img = readImage(doc, { dict: sm.dict, raw: sm.raw, resolve: s.resolve }, null, max);
  if (img.kind !== 'rgba') return null;
  const alpha = new Uint8ClampedArray(img.w * img.h);
  for (let i = 0; i < alpha.length; i++) alpha[i] = img.data[4 * i];
  return { w: img.w, h: img.h, alpha };
}

const ABBR: Record<string, string> = { G: 'DeviceGray', RGB: 'DeviceRGB', CMYK: 'DeviceCMYK', I: 'Indexed' };
function inlineCs(o: Obj | undefined): Obj | undefined {
  return o;
  void ABBR;
}
function inlineFilters(d: Dict): Dict {
  const out = new Dict();
  for (const [k, v] of d.m) out.m.set(k === 'F' ? 'Filter' : k === 'DP' ? 'DecodeParms' : k, v);
  return out;
}

export const isImage = (s: Stream) => isName(s.dict.get('Subtype'), 'Image');
