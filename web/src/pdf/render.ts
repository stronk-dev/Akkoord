// The content stream interpreter (ISO 32000-1 §8, §9): graphics state, paths,
// colour, text, images, forms, Type 3 glyphs and annotations' appearances,
// drawn onto a Gfx (a canvas in the app, a recorder in tests).
import { PdfDoc, type Page } from './doc.ts';
import { Cmd, Dict, isName, Lexer, Name, num, Parser, Str, Stream, type Obj } from './obj.ts';
import { colorSpace, fnOf, GRAY, PATTERN, RGBS, CMYK, type ColorSpace } from './color.ts';
import { PdfFont, type Glyph } from './font.ts';
import { readImage, type ImageSpec } from './image.ts';
import { M, L, C, Z, mul, ID, type Path } from './path.ts';

export type Paint = string | Gradient;
export interface Gradient { type: 'axial' | 'radial'; coords: number[]; stops: [number, string][]; m: number[]; extend: [boolean, boolean] }
export interface StrokeStyle { width: number; cap: number; join: number; miter: number; dash: number[]; phase: number }
export interface FallbackText { text: string; family: string; bold: boolean; italic: boolean; advance: number }

export interface Gfx {
  save(): void;
  restore(): void;
  fill(p: Path, m: number[], evenOdd: boolean, paint: Paint, alpha: number): void;
  stroke(p: Path, m: number[], s: StrokeStyle, paint: Paint, alpha: number): void;
  clip(p: Path, m: number[], evenOdd: boolean): void;
  /** An image in the unit square, m: unit square -> device. */
  image(img: ImageSpec, m: number[], alpha: number, fill: string): Promise<void> | void;
  /** A glyph of a font that is not embedded: text in a system face, m: text space -> device. */
  text(t: FallbackText, m: number[], paint: string, alpha: number, mode: number): void;
  /** Width of a string in a system face, in em (for fonts without widths). */
  measure?(t: string, family: string, bold: boolean, italic: boolean): number;
  /** Paint the whole current clip (the sh operator). */
  paint(paint: Paint, alpha: number): void;
}

/** A run of text as placed on the page, in page space (points, y up). */
export interface TextRun { text: string; x: number; y: number; size: number; w: number; font: string; mode: number }

interface GState {
  ctm: number[];
  fillCs: ColorSpace; strokeCs: ColorSpace;
  fill: number[]; stroke: number[];
  fillPat: Paint | null; strokePat: Paint | null;
  lw: number; lc: number; lj: number; ml: number; dash: number[]; phase: number;
  fa: number; sa: number;
  font: PdfFont | null; fs: number; tc: number; tw: number; th: number; tl: number; tr: number; ts: number;
}

const css = (rgb: number[]) => `rgb(${rgb[0]},${rgb[1]},${rgb[2]})`;

export interface RenderOptions {
  /** Device pixels per point. */
  scale: number;
  /** Collects the text (import, M48) instead of or beside drawing. */
  onText?: (r: TextRun) => void;
  /** Stop early (a newer render of the page started). */
  cancelled?: () => boolean;
  /** Skip drawing (text extraction only). */
  noDraw?: boolean;
}

/** The matrix from page space to device pixels, and the device size. */
export function pageMatrix(doc: PdfDoc, page: Page, scale: number) {
  const [x0, y0, x1, y1] = page.box, s = scale;
  const { w, h } = doc.size(page);
  const m = page.rotate === 90 ? [0, s, s, 0, -y0 * s, -x0 * s]
    : page.rotate === 180 ? [-s, 0, 0, s, x1 * s, -y0 * s]
    : page.rotate === 270 ? [0, -s, -s, 0, y1 * s, x1 * s]
    : [s, 0, 0, -s, -x0 * s, y1 * s];
  return { m, width: Math.ceil(w * s), height: Math.ceil(h * s) };
}

export class Renderer {
  private gs: GState;
  private stack: GState[] = [];
  private path: Path = [];
  private cx = 0; private cy = 0; private sx = 0; private sy = 0;
  private pendingClip: boolean | null = null;
  private tm = ID; private tlm = ID;
  private textClip: Path[] = [];
  private fonts = new Map<Obj, PdfFont>();
  private hidden = 0; // depth inside optional content that is off
  private mcStack: boolean[] = [];
  private ops = 0;
  private offGroups = new Set<Obj>();

  readonly doc: PdfDoc; readonly gfx: Gfx; readonly opt: RenderOptions;
  constructor(doc: PdfDoc, gfx: Gfx, opt: RenderOptions) {
    this.doc = doc; this.gfx = gfx; this.opt = opt;
    this.gs = {
      ctm: ID, fillCs: GRAY, strokeCs: GRAY, fill: [0], stroke: [0], fillPat: null, strokePat: null,
      lw: 1, lc: 0, lj: 0, ml: 10, dash: [], phase: 0, fa: 1, sa: 1,
      font: null, fs: 0, tc: 0, tw: 0, th: 1, tl: 0, tr: 0, ts: 0,
    };
    try {
      const root = doc.dict(doc.trailer.get('Root'));
      const oc = root && doc.dict(root.get('OCProperties'));
      const d = oc && doc.dict(oc.get('D'));
      const off = d && doc.val(d, 'OFF');
      if (Array.isArray(off)) for (const r of off) this.offGroups.add(doc.get(r) ?? null);
    } catch { /* no layers */ }
  }

  async page(page: Page) {
    const { m } = pageMatrix(this.doc, page, this.opt.scale);
    this.gs.ctm = m;
    const contents = this.doc.get(page.dict.get('Contents'));
    const parts = Array.isArray(contents) ? contents.map(c => this.doc.get(c)) : [contents];
    const chunks: Uint8Array[] = [];
    for (const p of parts) if (p instanceof Stream) try { chunks.push(this.doc.streamBytes(p)) } catch { this.doc.gaps.add('stream') }
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length + 1, 0));
    let o = 0;
    for (const c of chunks) { all.set(c, o); o += c.length; all[o++] = 10 }
    this.gfx.save();
    await this.run(all, page.resources);
    this.gfx.restore();
    await this.annotations(page, m);
  }

  private async annotations(page: Page, base: number[]) {
    const annots = this.doc.get(page.dict.get('Annots'));
    if (!Array.isArray(annots)) return;
    for (const a of annots) {
      const d = this.doc.dict(a);
      if (!d) continue;
      const flags = num(this.doc.val(d, 'F'));
      if (flags & 2 || flags & 32) continue; // hidden, no view
      if (isName(this.doc.val(d, 'Subtype'), 'Popup') || isName(this.doc.val(d, 'Subtype'), 'Link')) continue;
      const ap = this.doc.dict(d.get('AP'));
      let n = ap ? this.doc.get(ap.get('N')) : null;
      if (n instanceof Dict) { const as = this.doc.val(d, 'AS'); n = as instanceof Name ? this.doc.get(n.get(as.n)) ?? null : null }
      if (!(n instanceof Stream)) continue;
      const rect = this.doc.rect(d.get('Rect'));
      const bbox = this.doc.rect(n.dict.get('BBox'));
      if (!rect || !bbox) continue;
      const mm = this.doc.val(n.dict, 'Matrix');
      const fm = Array.isArray(mm) && mm.length === 6 ? mm.map(x => num(this.doc.get(x))) : ID;
      // Transform the BBox by Matrix, then map it onto Rect (§12.5.5).
      const pts = [[bbox[0], bbox[1]], [bbox[2], bbox[1]], [bbox[0], bbox[3]], [bbox[2], bbox[3]]].map(([x, y]) => [fm[0] * x + fm[2] * y + fm[4], fm[1] * x + fm[3] * y + fm[5]]);
      const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
      const bx0 = Math.min(...xs), by0 = Math.min(...ys), bx1 = Math.max(...xs), by1 = Math.max(...ys);
      const sx = (rect[2] - rect[0]) / ((bx1 - bx0) || 1), sy = (rect[3] - rect[1]) / ((by1 - by0) || 1);
      const A = [sx, 0, 0, sy, rect[0] - bx0 * sx, rect[1] - by0 * sy];
      this.gs = { ...this.gs, ctm: mul(mul(fm, A), base) };
      this.gfx.save();
      try { await this.form(n, true) } catch { /* skip */ }
      this.gfx.restore();
    }
  }

  // ---------- the interpreter ----------
  private async run(data: Uint8Array, res: Dict | null, depth = 0) {
    if (depth > 12) return;
    const lx = new Lexer(data);
    const p = new Parser(lx);
    const args: Obj[] = [];
    for (;;) {
      if (this.opt.cancelled?.()) return;
      const o = p.obj();
      if (o === undefined) break;
      if (!(o instanceof Cmd)) { args.push(o); if (args.length > 64) args.shift(); continue }
      if (o.op === 'BI') { await this.inlineImage(lx, res); args.length = 0; continue }
      try { await this.op(o.op, args, res, depth) } catch { /* one bad operator does not end the page */ }
      args.length = 0;
      if (++this.ops % 4000 === 0) await new Promise(r => setTimeout(r, 0));
    }
  }

  private async op(op: string, a: Obj[], res: Dict | null, depth: number) {
    const g = this.gs, n = (i: number) => num(a[i]);
    switch (op) {
      // graphics state
      case 'q': this.stack.push({ ...g }); this.gfx.save(); if (this.stack.length > 256) this.stack.shift(); break;
      case 'Q': if (this.stack.length) { this.gs = this.stack.pop()!; this.gfx.restore() } break;
      case 'cm': if (a.length >= 6) g.ctm = mul([n(0), n(1), n(2), n(3), n(4), n(5)], g.ctm); break;
      case 'w': g.lw = n(0); break;
      case 'J': g.lc = n(0); break;
      case 'j': g.lj = n(0); break;
      case 'M': g.ml = n(0); break;
      case 'd': g.dash = Array.isArray(a[0]) ? (a[0] as Obj[]).map(x => num(x)) : []; g.phase = n(1); break;
      case 'ri': case 'i': break;
      case 'gs': this.extGState(a[0], res); break;
      // paths
      case 'm': this.cx = this.sx = n(0); this.cy = this.sy = n(1); this.path.push(M, this.cx, this.cy); break;
      case 'l': this.cx = n(0); this.cy = n(1); this.path.push(L, this.cx, this.cy); break;
      case 'c': this.path.push(C, n(0), n(1), n(2), n(3), n(4), n(5)); this.cx = n(4); this.cy = n(5); break;
      case 'v': this.path.push(C, this.cx, this.cy, n(0), n(1), n(2), n(3)); this.cx = n(2); this.cy = n(3); break;
      case 'y': this.path.push(C, n(0), n(1), n(2), n(3), n(2), n(3)); this.cx = n(2); this.cy = n(3); break;
      case 'h': this.path.push(Z); this.cx = this.sx; this.cy = this.sy; break;
      case 're': {
        const x = n(0), y = n(1), w = n(2), h = n(3);
        this.path.push(M, x, y, L, x + w, y, L, x + w, y + h, L, x, y + h, Z);
        this.cx = this.sx = x; this.cy = this.sy = y; break;
      }
      case 'S': this.doStroke(); this.endPath(); break;
      case 's': this.path.push(Z); this.doStroke(); this.endPath(); break;
      case 'f': case 'F': this.doFill(false); this.endPath(); break;
      case 'f*': this.doFill(true); this.endPath(); break;
      case 'B': this.doFill(false); this.doStroke(); this.endPath(); break;
      case 'B*': this.doFill(true); this.doStroke(); this.endPath(); break;
      case 'b': this.path.push(Z); this.doFill(false); this.doStroke(); this.endPath(); break;
      case 'b*': this.path.push(Z); this.doFill(true); this.doStroke(); this.endPath(); break;
      case 'n': this.endPath(); break;
      case 'W': this.pendingClip = false; break;
      case 'W*': this.pendingClip = true; break;
      // colour
      case 'CS': g.strokeCs = colorSpace(this.doc, a[0], res); g.stroke = g.strokeCs.initial.slice(); g.strokePat = null; break;
      case 'cs': g.fillCs = colorSpace(this.doc, a[0], res); g.fill = g.fillCs.initial.slice(); g.fillPat = null; break;
      case 'SC': case 'SCN': this.setColor(false, a, res); break;
      case 'sc': case 'scn': this.setColor(true, a, res); break;
      case 'G': g.strokeCs = GRAY; g.stroke = [n(0)]; g.strokePat = null; break;
      case 'g': g.fillCs = GRAY; g.fill = [n(0)]; g.fillPat = null; break;
      case 'RG': g.strokeCs = RGBS; g.stroke = [n(0), n(1), n(2)]; g.strokePat = null; break;
      case 'rg': g.fillCs = RGBS; g.fill = [n(0), n(1), n(2)]; g.fillPat = null; break;
      case 'K': g.strokeCs = CMYK; g.stroke = [n(0), n(1), n(2), n(3)]; g.strokePat = null; break;
      case 'k': g.fillCs = CMYK; g.fill = [n(0), n(1), n(2), n(3)]; g.fillPat = null; break;
      case 'sh': { const sp = this.shading(this.doc.val(this.doc.dict(res?.get('Shading')), (a[0] as Name)?.n ?? ''), g.ctm); if (sp && !this.hidden && !this.opt.noDraw) this.gfx.paint(sp, g.fa); break }
      // external objects
      case 'Do': await this.xobject(a[0], res, depth); break;
      // text
      case 'BT': this.tm = this.tlm = ID; this.textClip = []; break;
      case 'ET': if (this.textClip.length) { this.gfx.clip(this.textClip.flat(), g.ctm, false); this.textClip = [] } break;
      case 'Tc': g.tc = n(0); break;
      case 'Tw': g.tw = n(0); break;
      case 'Tz': g.th = n(0) / 100; break;
      case 'TL': g.tl = n(0); break;
      case 'Tf': g.font = this.font(a[0], res); g.fs = n(1); break;
      case 'Tr': g.tr = n(0); break;
      case 'Ts': g.ts = n(0); break;
      case 'Td': this.tlm = mul([1, 0, 0, 1, n(0), n(1)], this.tlm); this.tm = this.tlm; break;
      case 'TD': g.tl = -n(1); this.tlm = mul([1, 0, 0, 1, n(0), n(1)], this.tlm); this.tm = this.tlm; break;
      case 'Tm': this.tm = this.tlm = [n(0), n(1), n(2), n(3), n(4), n(5)]; break;
      case 'T*': this.tlm = mul([1, 0, 0, 1, 0, -g.tl], this.tlm); this.tm = this.tlm; break;
      case 'Tj': if (a[0] instanceof Str) await this.show([a[0]], res, depth); break;
      case 'TJ': if (Array.isArray(a[0])) await this.show(a[0] as Obj[], res, depth); break;
      case "'": this.tlm = mul([1, 0, 0, 1, 0, -g.tl], this.tlm); this.tm = this.tlm; if (a[0] instanceof Str) await this.show([a[0]], res, depth); break;
      case '"': g.tw = n(0); g.tc = n(1); this.tlm = mul([1, 0, 0, 1, 0, -g.tl], this.tlm); this.tm = this.tlm; if (a[2] instanceof Str) await this.show([a[2]], res, depth); break;
      case 'd0': case 'd1': break;
      // marked content: optional content that is off is skipped
      case 'BDC': {
        let off = false;
        if (isName(a[0], 'OC') && a[1] instanceof Name) {
          const props = this.doc.dict(res?.get('Properties'));
          const ocg = props ? this.doc.get(props.get(a[1].n)) : null;
          off = this.ocOff(ocg ?? null);
        }
        this.mcStack.push(off); if (off) this.hidden++;
        break;
      }
      case 'BMC': this.mcStack.push(false); break;
      case 'EMC': if (this.mcStack.pop()) this.hidden--; break;
      case 'BX': case 'EX': case 'MP': case 'DP': break;
    }
  }

  private ocOff(ocg: Obj): boolean {
    if (!ocg) return false;
    if (this.offGroups.has(ocg)) return true;
    const d = ocg instanceof Dict ? ocg : null;
    if (d && isName(d.get('Type'), 'OCMD')) {
      const ocgs = this.doc.get(d.get('OCGs'));
      const list = Array.isArray(ocgs) ? ocgs.map(x => this.doc.get(x)) : [ocgs];
      const p = this.doc.val(d, 'P');
      const offs = list.map(x => this.offGroups.has(x ?? null));
      if (isName(p, 'AllOn')) return offs.some(Boolean);
      if (isName(p, 'AnyOff')) return !offs.some(Boolean);
      if (isName(p, 'AllOff')) return !offs.every(Boolean);
      return offs.every(Boolean); // AnyOn
    }
    return false;
  }

  private endPath() {
    if (this.pendingClip !== null) { if (this.path.length) this.gfx.clip(this.path, this.gs.ctm, this.pendingClip); this.pendingClip = null }
    this.path = [];
  }
  private paintOf(fill: boolean): Paint {
    const g = this.gs;
    if (fill ? g.fillPat : g.strokePat) return (fill ? g.fillPat : g.strokePat)!;
    return css((fill ? g.fillCs : g.strokeCs).rgb(fill ? g.fill : g.stroke));
  }
  private doFill(evenOdd: boolean) {
    if (this.hidden || this.opt.noDraw || !this.path.length) return;
    this.gfx.fill(this.path, this.gs.ctm, evenOdd, this.paintOf(true), this.gs.fa);
  }
  private strokeStyle(): StrokeStyle {
    const g = this.gs;
    return { width: g.lw, cap: g.lc, join: g.lj, miter: g.ml, dash: g.dash, phase: g.phase };
  }
  private doStroke() {
    if (this.hidden || this.opt.noDraw || !this.path.length) return;
    this.gfx.stroke(this.path, this.gs.ctm, this.strokeStyle(), this.paintOf(false), this.gs.sa);
  }

  private setColor(fill: boolean, a: Obj[], res: Dict | null) {
    const g = this.gs, cs = fill ? g.fillCs : g.strokeCs;
    if (cs === PATTERN || cs.name === 'Pattern') {
      const name = a[a.length - 1];
      const comps = a.slice(0, -1).map(x => num(x));
      const pat = name instanceof Name ? this.doc.get(this.doc.dict(res?.get('Pattern'))?.get(name.n)) : null;
      let paint: Paint | null = null;
      const pd = pat instanceof Stream ? pat.dict : pat instanceof Dict ? pat : null;
      if (pd) {
        const type = num(this.doc.val(pd, 'PatternType'));
        const pm = this.doc.val(pd, 'Matrix');
        const m = Array.isArray(pm) && pm.length === 6 ? pm.map(x => num(this.doc.get(x))) : ID;
        if (type === 2) paint = this.shading(this.doc.val(pd, 'Shading'), mul(m, this.baseCtm()));
        else if (type === 1) {
          this.doc.gaps.add('tiling');
          // Uncoloured tiling patterns take the given colour; coloured ones a light grey.
          paint = num(this.doc.val(pd, 'PaintType')) === 2 && cs.base ? css(cs.base.rgb(comps)) : 'rgb(200,200,200)';
        }
      }
      if (fill) g.fillPat = paint ?? 'rgb(128,128,128)'; else g.strokePat = paint ?? 'rgb(128,128,128)';
      return;
    }
    const v = a.filter(x => typeof x === 'number') as number[];
    if (fill) { g.fill = v; g.fillPat = null } else { g.stroke = v; g.strokePat = null }
  }
  /** The page's base matrix (patterns live in the page's default space). */
  private baseCtm() { return this.stack.length ? this.stack[0].ctm : this.gs.ctm }

  private shading(o: Obj | undefined, m: number[]): Paint | null {
    const sh = this.doc.get(o);
    const d = sh instanceof Stream ? sh.dict : sh instanceof Dict ? sh : null;
    if (!d) return null;
    const type = num(this.doc.val(d, 'ShadingType'));
    const cs = colorSpace(this.doc, this.doc.get(d.get('ColorSpace')), null);
    const fn = fnOf(this.doc, d.get('Function'));
    const coordsO = this.doc.val(d, 'Coords');
    const coords = Array.isArray(coordsO) ? coordsO.map(x => num(this.doc.get(x))) : [];
    const domO = this.doc.val(d, 'Domain');
    const dom = Array.isArray(domO) ? domO.map(x => num(this.doc.get(x))) : [0, 1];
    const extO = this.doc.val(d, 'Extend');
    const ext: [boolean, boolean] = Array.isArray(extO) ? [extO[0] === true, extO[1] === true] : [false, false];
    if ((type === 2 || type === 3) && fn) {
      const stops: [number, string][] = [];
      for (let i = 0; i <= 16; i++) { const t = i / 16; stops.push([t, css(cs.rgb(fn([dom[0] + t * (dom[1] - dom[0])])))]) }
      return { type: type === 2 ? 'axial' : 'radial', coords, stops, m, extend: ext };
    }
    this.doc.gaps.add('shading');
    if (fn) return css(cs.rgb(fn([0.5])));
    return null;
  }

  private extGState(nm: Obj, res: Dict | null) {
    if (!(nm instanceof Name)) return;
    const d = this.doc.dict(this.doc.dict(res?.get('ExtGState'))?.get(nm.n));
    if (!d) return;
    const g = this.gs;
    for (const [k, v0] of d.m) {
      const v = this.doc.get(v0);
      switch (k) {
        case 'LW': g.lw = num(v, g.lw); break;
        case 'LC': g.lc = num(v); break;
        case 'LJ': g.lj = num(v); break;
        case 'ML': g.ml = num(v, 10); break;
        case 'D': if (Array.isArray(v)) { g.dash = Array.isArray(v[0]) ? (this.doc.get(v[0]) as Obj[]).map(x => num(x)) : []; g.phase = num(v[1]) } break;
        case 'CA': g.sa = num(v, 1); break;
        case 'ca': g.fa = num(v, 1); break;
        case 'Font': if (Array.isArray(v)) { g.font = this.fontFrom(this.doc.get(v[0])); g.fs = num(v[1]) } break;
        case 'SMask': if (v instanceof Dict) this.doc.gaps.add('softmask'); break;
      }
    }
  }

  // ---------- text ----------
  private font(nm: Obj, res: Dict | null): PdfFont | null {
    if (!(nm instanceof Name)) return null;
    const ref = this.doc.dict(res?.get('Font'))?.get(nm.n);
    return this.fontFrom(ref);
  }
  private fontFrom(ref: Obj | undefined): PdfFont | null {
    if (ref === undefined || ref === null) return null;
    const hit = this.fonts.get(ref);
    if (hit) return hit;
    const d = this.doc.dict(ref);
    if (!d) return null;
    let f: PdfFont;
    try { f = new PdfFont(this.doc, d) } catch { return null }
    if (f.fallback) {
      // The standard text faces (and their usual Windows names) look right in a system face;
      // anything else (Symbol, Dingbats, a music font left out) is a gap the page says.
      if (!/^(?:[A-Z]{6}\+)?(?:Times|Helvetica|Courier|Arial|Liberation|Calibri|Cambria|Georgia|Verdana|Tahoma|Garamond|Book ?Antiqua|Palatino|Century)/i.test(f.name)) this.doc.gaps.add('font');
      const fb = f.fallback, gm = this.gfx.measure;
      if (gm) f.measure = ch => gm.call(this.gfx, ch, fb.family, fb.bold, fb.italic);
    }
    this.fonts.set(ref, f);
    return f;
  }

  private async show(items: Obj[], res: Dict | null, depth: number) {
    const g = this.gs, f = g.font;
    if (!f) return;
    const fs = g.fs, th = g.th;
    const mode = g.tr;
    const draw = !this.hidden && !this.opt.noDraw;
    for (const it of items) {
      if (typeof it === 'number') {
        const adj = -it / 1000 * fs;
        this.tm = f.vertical ? mul([1, 0, 0, 1, 0, adj], this.tm) : mul([1, 0, 0, 1, adj * th, 0], this.tm);
        continue;
      }
      if (!(it instanceof Str)) continue;
      const glyphs = f.glyphs(it);
      for (const gl of glyphs) {
        const trm = mul([fs * th, 0, 0, fs, 0, g.ts], this.tm);
        let gm = trm;
        if (f.vertical) gm = mul([1, 0, 0, 1, -(gl.vx ?? gl.w / 2), -(gl.vo ?? 0.88)], trm);
        if (draw) await this.glyph(f, gl, gm, mode, res, depth);
        if (this.opt.onText && gl.unicode) {
          const dev = mul(gm, g.ctm);
          this.opt.onText({ text: gl.unicode, x: dev[4], y: dev[5], size: Math.hypot(dev[2], dev[3]), w: gl.w * Math.hypot(dev[0], dev[1]), font: f.name, mode });
        }
        const space = gl.bytes === 1 && gl.code === 32 ? g.tw : 0;
        if (f.vertical) {
          const ty = (gl.vy ?? -gl.w) * fs + g.tc + space;
          this.tm = mul([1, 0, 0, 1, 0, ty], this.tm);
        } else {
          const tx = (gl.w * fs + g.tc + space) * th;
          this.tm = mul([1, 0, 0, 1, tx, 0], this.tm);
        }
      }
    }
  }
  private async glyph(f: PdfFont, gl: Glyph, trm: number[], mode: number, res: Dict | null, depth: number) {
    const g = this.gs;
    if (f.kind === 'type3') {
      if (!gl.proc || depth > 4) return;
      const saved = this.gs;
      this.gs = { ...g, ctm: mul(mul(f.fontMatrix, trm), g.ctm) };
      this.gfx.save();
      const sp = this.stack.length;
      try { await this.run(this.doc.streamBytes(gl.proc), f.resources ?? res, depth + 1) } catch { /* skip glyph */ }
      while (this.stack.length > sp) { this.stack.pop(); this.gfx.restore() }
      this.gfx.restore();
      this.gs = saved;
      return;
    }
    const m = mul(trm, g.ctm);
    if (gl.path) {
      if (!gl.path.length) return;
      const gm = mul(f.fontMatrix, m);
      if (mode === 0 || mode === 2 || mode === 4 || mode === 6) this.gfx.fill(gl.path, gm, false, this.paintOf(true), g.fa);
      if (mode === 1 || mode === 2 || mode === 5 || mode === 6) {
        // The line width is in user space: scale it into glyph space.
        const s = Math.hypot(f.fontMatrix[0], f.fontMatrix[1]) * Math.hypot(trm[0], trm[1]) || 1;
        this.gfx.stroke(gl.path, gm, { ...this.strokeStyle(), width: g.lw / s }, this.paintOf(false), g.sa);
      }
      if (mode >= 4) this.textClip.push(transformPathTo(gl.path, mul(f.fontMatrix, trm)));
      return;
    }
    if (f.fallback && mode !== 3 && mode !== 7) {
      const text = PdfFont.drawText(gl);
      if (text.trim()) this.gfx.text({ text, ...f.fallback, advance: gl.w }, m, css((g.fillCs).rgb(g.fill)), g.fa, mode);
    }
  }

  // ---------- XObjects ----------
  private async xobject(nm: Obj, res: Dict | null, depth: number) {
    if (!(nm instanceof Name)) return;
    const x = this.doc.get(this.doc.dict(res?.get('XObject'))?.get(nm.n));
    if (!(x instanceof Stream)) return;
    const st = this.doc.val(x.dict, 'Subtype');
    if (isName(st, 'Form')) {
      const oc = this.doc.get(x.dict.get('OC'));
      if (oc && this.ocOff(oc)) return;
      await this.form(x, false, res, depth);
    } else if (isName(st, 'Image')) {
      if (this.hidden || this.opt.noDraw) return;
      await this.drawImage(x.dict, x.raw, res, false);
    }
  }
  private async form(x: Stream, annot: boolean, res: Dict | null = null, depth = 0) {
    const saved = this.gs, sp = this.stack.length;
    const mm = this.doc.val(x.dict, 'Matrix');
    const m = !annot && Array.isArray(mm) && mm.length === 6 ? mm.map(v => num(this.doc.get(v))) : ID;
    this.gs = { ...saved, ctm: mul(m, saved.ctm) };
    this.gfx.save();
    const bbox = this.doc.rect(x.dict.get('BBox'));
    if (bbox) this.gfx.clip([M, bbox[0], bbox[1], L, bbox[2], bbox[1], L, bbox[2], bbox[3], L, bbox[0], bbox[3], Z], this.gs.ctm, false);
    const fres = this.doc.dict(x.dict.get('Resources')) ?? res;
    try { await this.run(this.doc.streamBytes(x), fres, depth + 1) } catch { this.doc.gaps.add('stream') }
    while (this.stack.length > sp) { this.stack.pop(); this.gfx.restore() }
    this.gfx.restore();
    this.gs = saved;
  }
  private async drawImage(dict: Dict, raw: Uint8Array, res: Dict | null, inline: boolean) {
    const m = this.gs.ctm;
    // The image's size on the device decides how many pixels to keep.
    const max = { w: Math.ceil(Math.hypot(m[0], m[1]) * 1.5) + 1, h: Math.ceil(Math.hypot(m[2], m[3]) * 1.5) + 1 };
    const img = readImage(this.doc, { dict, raw, resolve: o => this.doc.get(o) }, res, max, inline);
    if (img.kind === 'none') { this.doc.gaps.add(img.why === 'jbig2' ? 'jbig2' : 'image'); return }
    // Image space: the unit square with y down.
    const um = mul([1, 0, 0, -1, 0, 1], m);
    await this.gfx.image(img, um, this.gs.fa, img.kind === 'mask' ? (this.paintOf(true) as string) : '');
  }
  private async inlineImage(lx: Lexer, res: Dict | null) {
    const d = new Dict();
    const p = new Parser(lx);
    for (;;) {
      const k = p.obj();
      if (k === undefined) return;
      if (k instanceof Cmd && k.op === 'ID') break;
      if (k instanceof Name) { const v = p.obj(); if (v !== undefined) d.m.set(k.n, v instanceof Cmd ? null : v) }
    }
    const b = lx.b;
    let s = lx.p;
    if (b[s] === 32 || b[s] === 10 || b[s] === 13) s++;
    // The data ends at whitespace, "EI", then whitespace or the end.
    let e = s;
    for (; e + 2 <= b.length; e++) {
      if (b[e] === 69 && b[e + 1] === 73 && (e === s || b[e - 1] <= 32) && (e + 2 === b.length || b[e + 2] <= 32 || b[e + 2] === 81)) break;
    }
    const raw = b.subarray(s, Math.max(s, e - (b[e - 1] <= 32 ? 1 : 0)));
    lx.p = Math.min(b.length, e + 2);
    if (this.hidden || this.opt.noDraw) return;
    // Named filters and colour spaces are abbreviated in inline images.
    const ab: Record<string, string> = { AHx: 'ASCIIHexDecode', A85: 'ASCII85Decode', LZW: 'LZWDecode', Fl: 'FlateDecode', RL: 'RunLengthDecode', CCF: 'CCITTFaxDecode', DCT: 'DCTDecode' };
    const f = d.get('F') ?? d.get('Filter');
    if (f instanceof Name && ab[f.n]) d.m.set('F', Name.of(ab[f.n]));
    if (Array.isArray(f)) d.m.set('F', f.map(x => x instanceof Name && ab[x.n] ? Name.of(ab[x.n]) : x));
    await this.drawImage(d, raw, res, true);
  }
}

function transformPathTo(p: Path, m: number[]): Path {
  const out: Path = [];
  for (let i = 0; i < p.length;) {
    const op = p[i++];
    out.push(op);
    const k = op === Z ? 0 : op === C ? 3 : op === 3 ? 2 : 1;
    for (let j = 0; j < k; j++) { const x = p[i++], y = p[i++]; out.push(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]) }
  }
  return out;
}
