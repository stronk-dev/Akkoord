// Colour spaces and functions (ISO 32000-1 §8.6, §7.10) to sRGB.
import { PdfDoc } from './doc.ts';
import { Cmd, Dict, isName, Lexer, Name, num, Str, Stream, type Obj } from './obj.ts';

export type RGB = [number, number, number]; // 0..255

export interface ColorSpace {
  name: string;
  n: number;
  /** Components (in their own range) to sRGB. */
  rgb(c: number[]): RGB;
  /** The initial colour (all zero, or 1 for Separation/DeviceN tints... per spec). */
  initial: number[];
  /** Decode default for images. */
  range: number[];
  base?: ColorSpace;
  lookup?: Uint8Array;
  hival?: number;
}

const clamp = (v: number) => v < 0 ? 0 : v > 255 ? 255 : Math.round(v);
export const GRAY: ColorSpace = { name: 'DeviceGray', n: 1, rgb: c => { const v = clamp(c[0] * 255); return [v, v, v] }, initial: [0], range: [0, 1] };
export const RGBS: ColorSpace = { name: 'DeviceRGB', n: 3, rgb: c => [clamp(c[0] * 255), clamp(c[1] * 255), clamp(c[2] * 255)], initial: [0, 0, 0], range: [0, 1, 0, 1, 0, 1] };
export const CMYK: ColorSpace = { name: 'DeviceCMYK', n: 4, rgb: cmykToRgb, initial: [0, 0, 0, 1], range: [0, 1, 0, 1, 0, 1, 0, 1] };
export const PATTERN: ColorSpace = { name: 'Pattern', n: 0, rgb: () => [128, 128, 128], initial: [], range: [] };

export function cmykToRgb(c: number[]): RGB {
  const [C, M, Y, K] = c;
  return [clamp(255 * (1 - Math.min(1, C + K))), clamp(255 * (1 - Math.min(1, M + K))), clamp(255 * (1 - Math.min(1, Y + K)))];
}

function lab(c: number[], wp: number[]): RGB {
  const [L, a, b] = c;
  const fy = (L + 16) / 116, fx = fy + a / 500, fz = fy - b / 200;
  const g = (t: number) => t > 6 / 29 ? t ** 3 : 3 * (6 / 29) ** 2 * (t - 4 / 29);
  const X = wp[0] * g(fx), Y = wp[1] * g(fy), Z = wp[2] * g(fz);
  const r = 3.2406 * X - 1.5372 * Y - 0.4986 * Z, gg = -0.9689 * X + 1.8758 * Y + 0.0415 * Z, bb = 0.0557 * X - 0.204 * Y + 1.057 * Z;
  const s = (v: number) => clamp(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
  return [s(r), s(gg), s(bb)];
}

/** Resolve a colour space by name or array; resources: the page's ColorSpace dictionary. */
export function colorSpace(doc: PdfDoc, o: Obj | undefined, resources: Dict | null, depth = 0): ColorSpace {
  o = doc.get(o);
  if (depth > 8) return GRAY;
  if (o instanceof Name) {
    switch (o.n) {
      case 'DeviceGray': case 'G': case 'CalGray': return GRAY;
      case 'DeviceRGB': case 'RGB': case 'CalRGB': return RGBS;
      case 'DeviceCMYK': case 'CMYK': return CMYK;
      case 'Pattern': return PATTERN;
    }
    const named = resources ? doc.val(doc.dict(resources.get('ColorSpace')), o.n) : undefined;
    if (named !== undefined && named !== null) return colorSpace(doc, named, resources, depth + 1);
    return GRAY;
  }
  if (!Array.isArray(o) || !o.length) return GRAY;
  const kind = doc.get(o[0]);
  const k = kind instanceof Name ? kind.n : '';
  switch (k) {
    case 'CalGray': return GRAY;
    case 'CalRGB': return RGBS;
    case 'Lab': {
      const d = doc.dict(o[1]);
      const wp = d ? (doc.val(d, 'WhitePoint') as Obj[] | undefined)?.map(x => num(doc.get(x))) ?? [0.9505, 1, 1.089] : [0.9505, 1, 1.089];
      const r = d ? (doc.val(d, 'Range') as Obj[] | undefined)?.map(x => num(doc.get(x))) ?? [-100, 100, -100, 100] : [-100, 100, -100, 100];
      return { name: 'Lab', n: 3, rgb: c => lab(c, wp), initial: [0, 0, 0], range: [0, 100, ...r] };
    }
    case 'ICCBased': {
      const s = doc.get(o[1]);
      const d = s instanceof Stream ? s.dict : null;
      const n = d ? num(doc.val(d, 'N'), 3) : 3;
      const alt = d ? doc.get(d.get('Alternate')) : undefined;
      if (alt) { const a = colorSpace(doc, alt, resources, depth + 1); if (a.n === n) return a }
      return n === 1 ? GRAY : n === 4 ? CMYK : RGBS;
    }
    case 'Indexed': case 'I': {
      const base = colorSpace(doc, o[1], resources, depth + 1);
      const hival = num(doc.get(o[2]));
      const l = doc.get(o[3]);
      let lookup = new Uint8Array(0);
      if (l instanceof Str) lookup = l.b;
      else if (l instanceof Stream) try { lookup = doc.streamBytes(l) } catch { /* empty */ }
      const n = base.n;
      return {
        name: 'Indexed', n: 1, initial: [0], range: [0, (1 << 8) - 1], base, lookup, hival,
        rgb: c => {
          const i = Math.max(0, Math.min(hival, Math.round(c[0])));
          const comps: number[] = [];
          for (let k2 = 0; k2 < n; k2++) {
            const v = lookup[i * n + k2] ?? 0;
            const lo = base.range[2 * k2] ?? 0, hi = base.range[2 * k2 + 1] ?? 1;
            comps.push(lo + v / 255 * (hi - lo));
          }
          return base.rgb(comps);
        },
      };
    }
    case 'Separation': case 'DeviceN': {
      const names = doc.get(o[1]);
      const n = k === 'Separation' ? 1 : Array.isArray(names) ? names.length : 1;
      const alt = colorSpace(doc, o[2], resources, depth + 1);
      const fn = fnOf(doc, o[3]);
      // "None" draws nothing visible; "All" is the registration colour (black).
      if (k === 'Separation' && isName(names, 'None')) return { name: 'None', n: 1, rgb: () => [255, 255, 255], initial: [1], range: [0, 1] };
      return { name: k, n, initial: new Array(n).fill(1), range: new Array(2 * n).fill(0).map((_, i) => i % 2), rgb: c => alt.rgb(fn ? fn(c) : [1 - c[0]]) };
    }
    case 'Pattern': return { ...PATTERN, base: o.length > 1 ? colorSpace(doc, o[1], resources, depth + 1) : undefined };
    default: return colorSpace(doc, kind, resources, depth + 1);
  }
}

export type Fn = (x: number[]) => number[];

/** A PDF function (types 0, 2, 3 and 4), or an array of them, as a callable. */
export function fnOf(doc: PdfDoc, o: Obj | undefined, depth = 0): Fn | null {
  o = doc.get(o);
  if (depth > 6) return null;
  if (Array.isArray(o)) {
    const fs = o.map(x => fnOf(doc, x, depth + 1));
    return x => fs.map(f => f ? f(x)[0] : 0);
  }
  const d = o instanceof Stream ? o.dict : o instanceof Dict ? o : null;
  if (!d) return null;
  const arr = (k: string) => { const v = doc.val(d, k); return Array.isArray(v) ? v.map(x => num(doc.get(x))) : null };
  const type = num(doc.val(d, 'FunctionType'));
  const domain = arr('Domain') ?? [0, 1];
  const range = arr('Range');
  const clip = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
  const outClip = (y: number[]) => range ? y.map((v, i) => clip(v, range[2 * i], range[2 * i + 1])) : y;
  if (type === 2) {
    const c0 = arr('C0') ?? [0], c1 = arr('C1') ?? [1], N = num(doc.val(d, 'N'), 1);
    return x => { const t = clip(x[0], domain[0], domain[1]); return outClip(c0.map((a, i) => a + t ** N * (c1[i] - a))) };
  }
  if (type === 3) {
    const fs = ((doc.val(d, 'Functions') as Obj[]) ?? []).map(x => fnOf(doc, x, depth + 1));
    const bounds = arr('Bounds') ?? [], enc = arr('Encode') ?? [];
    return x => {
      const t = clip(x[0], domain[0], domain[1]);
      let i = 0;
      while (i < bounds.length && t >= bounds[i]) i++;
      const lo = i === 0 ? domain[0] : bounds[i - 1], hi = i === bounds.length ? domain[1] : bounds[i];
      const e0 = enc[2 * i] ?? 0, e1 = enc[2 * i + 1] ?? 1;
      const u = hi === lo ? e0 : e0 + (t - lo) * (e1 - e0) / (hi - lo);
      return outClip(fs[i] ? fs[i]!([u]) : [0]);
    };
  }
  if (type === 0 && o instanceof Stream) {
    let data: Uint8Array;
    try { data = doc.streamBytes(o) } catch { return null }
    const size = arr('Size') ?? [2], bps = num(doc.val(d, 'BitsPerSample'), 8);
    const enc = arr('Encode') ?? size.flatMap(s => [0, s - 1]), dec = arr('Decode') ?? range ?? [];
    const nOut = (range?.length ?? 2) / 2;
    const sample = (idx: number) => {
      let bit = idx * bps, v = 0;
      for (let k = 0; k < bps; k++, bit++) v = v * 2 + ((data[bit >> 3] >> (7 - (bit & 7))) & 1);
      return v / (2 ** bps - 1);
    };
    return x => {
      // Multilinear in the first input only (sheets use one-input tints).
      const m = size.length;
      let base = 0, stride = 1;
      const fr: number[] = [];
      const lows: number[] = [];
      for (let i = 0; i < m; i++) {
        const t = clip(x[i] ?? 0, domain[2 * i], domain[2 * i + 1]);
        const e = clip(enc[2 * i] + (t - domain[2 * i]) * (enc[2 * i + 1] - enc[2 * i]) / ((domain[2 * i + 1] - domain[2 * i]) || 1), 0, size[i] - 1);
        const lo = Math.floor(e);
        lows.push(lo); fr.push(e - lo);
        base += lo * stride; stride *= size[i];
      }
      const out: number[] = [];
      for (let j = 0; j < nOut; j++) {
        let v = sample(base * nOut + j);
        if (size[0] > 1 && fr[0] > 0 && lows[0] + 1 < size[0]) v = v + (sample((base + 1) * nOut + j) - v) * fr[0];
        const d0 = dec[2 * j] ?? 0, d1 = dec[2 * j + 1] ?? 1;
        out.push(d0 + v * (d1 - d0));
      }
      return outClip(out);
    };
  }
  if (type === 4 && o instanceof Stream) {
    let code: PsOp[];
    try { code = psParse(doc.streamBytes(o)) } catch { return null }
    return x => { const st = x.slice(); try { psRun(code, st) } catch { /* bad code */ } return outClip(range ? st.slice(-range.length / 2) : st) };
  }
  return null;
}

type PsOp = number | string | { if: PsOp[]; else?: PsOp[] } | PsOp[];
function psParse(b: Uint8Array): PsOp[] {
  const lx = new Lexer(b);
  const block = (): PsOp[] => {
    const out: PsOp[] = [];
    for (;;) {
      const t = lx.token();
      if (t === undefined) return out;
      if (typeof t === 'number') out.push(t);
      else if (t === true || t === false) out.push(t ? 1 : 0);
      else if (t instanceof Cmd) {
        if (t.op === '{') out.push(block());
        else if (t.op === '}') return out;
        else if (t.op === 'if' || t.op === 'ifelse') {
          if (t.op === 'if') { const p = out.pop() as PsOp[]; out.push({ if: p }) }
          else { const e = out.pop() as PsOp[], p = out.pop() as PsOp[]; out.push({ if: p, else: e }) }
        } else out.push(t.op);
      }
    }
  };
  const top = block();
  return Array.isArray(top[0]) ? top[0] as PsOp[] : top;
}
function psRun(code: PsOp[], s: number[]) {
  for (const op of code) {
    if (typeof op === 'number') { s.push(op); continue }
    if (Array.isArray(op)) continue;
    if (typeof op === 'object') { const c = s.pop(); if (c) psRun(op.if, s); else if (op.else) psRun(op.else, s); continue }
    const b = () => s.pop() ?? 0;
    switch (op) {
      case 'add': s.push(b() + b()); break;
      case 'sub': { const y = b(); s.push(b() - y); break }
      case 'mul': s.push(b() * b()); break;
      case 'div': { const y = b(); s.push(b() / (y || 1)); break }
      case 'idiv': { const y = b(); s.push(Math.trunc(b() / (y || 1))); break }
      case 'mod': { const y = b(); s.push(b() % (y || 1)); break }
      case 'neg': s.push(-b()); break;
      case 'abs': s.push(Math.abs(b())); break;
      case 'sqrt': s.push(Math.sqrt(b())); break;
      case 'sin': s.push(Math.sin(b() * Math.PI / 180)); break;
      case 'cos': s.push(Math.cos(b() * Math.PI / 180)); break;
      case 'atan': { const y = b(); s.push((Math.atan2(b(), y) * 180 / Math.PI + 360) % 360); break }
      case 'exp': { const e = b(); s.push(b() ** e); break }
      case 'ln': s.push(Math.log(b())); break;
      case 'log': s.push(Math.log10(b())); break;
      case 'floor': s.push(Math.floor(b())); break;
      case 'ceiling': s.push(Math.ceil(b())); break;
      case 'round': s.push(Math.round(b())); break;
      case 'truncate': case 'cvi': s.push(Math.trunc(b())); break;
      case 'cvr': break;
      case 'dup': s.push(s[s.length - 1] ?? 0); break;
      case 'pop': s.pop(); break;
      case 'exch': { const y = b(), x = b(); s.push(y, x); break }
      case 'copy': { const n = b(); s.push(...s.slice(s.length - n)); break }
      case 'index': { const n = b(); s.push(s[s.length - 1 - n] ?? 0); break }
      case 'roll': {
        const j = b(), n = b();
        if (n > 0 && n <= s.length) { const part = s.splice(s.length - n, n); const k = ((j % n) + n) % n; s.push(...part.slice(n - k), ...part.slice(0, n - k)) }
        break;
      }
      case 'eq': s.push(b() === b() ? 1 : 0); break;
      case 'ne': s.push(b() !== b() ? 1 : 0); break;
      case 'gt': { const y = b(); s.push(b() > y ? 1 : 0); break }
      case 'ge': { const y = b(); s.push(b() >= y ? 1 : 0); break }
      case 'lt': { const y = b(); s.push(b() < y ? 1 : 0); break }
      case 'le': { const y = b(); s.push(b() <= y ? 1 : 0); break }
      case 'and': s.push(b() & b()); break;
      case 'or': s.push(b() | b()); break;
      case 'xor': s.push(b() ^ b()); break;
      case 'not': s.push(b() ? 0 : 1); break;
      case 'true': s.push(1); break;
      case 'false': s.push(0); break;
    }
  }
}
