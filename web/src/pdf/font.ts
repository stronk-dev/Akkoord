// PDF fonts (ISO 32000-1 §9.6–9.10): which glyph a character code draws,
// how far it advances, and the text it stands for.
import { PdfDoc } from './doc.ts';
import { Dict, isName, Name, num, Str, Stream, type Obj } from './obj.ts';
import { CFF } from './cff.ts';
import { TrueType } from './truetype.ts';
import { Type1 } from './type1.ts';
import { CMap } from './cmap.ts';
import { nameToUnicode, namedEncoding, standardEncoding, unicodeToName, type Encoding } from './glyphs.ts';
import type { Path } from './path.ts';

export interface Glyph {
  code: number;
  /** Bytes the code took (a single-byte code is a word space candidate). */
  bytes: number;
  /** Advance in text space (glyph width / 1000 for most fonts). */
  w: number;
  /** Vertical writing: the advance downwards and the origin shift. */
  vy?: number; vx?: number; vo?: number;
  unicode: string;
  /** The outline in glyph space, when the font program has one. */
  path: Path | null;
  /** A Type 3 glyph's procedure. */
  proc?: Stream;
}

export interface FallbackFace { family: string; bold: boolean; italic: boolean }

export class PdfFont {
  kind: 'simple' | 'cid' | 'type3' = 'simple';
  /** Glyph space -> text space. */
  fontMatrix = [0.001, 0, 0, 0.001, 0, 0];
  vertical = false;
  /** Drawn with a system face when the font is not embedded (or its program failed). */
  fallback: FallbackFace | null = null;
  /** Type 3 resources. */
  resources: Dict | null = null;
  name = '';
  private cmap: CMap | null = null;
  private toUni: CMap | null = null;
  private enc: Encoding = [];
  private widths = new Map<number, number>();
  private dw = 1000;
  private dw2 = [880, -1000];
  private w2 = new Map<number, [number, number, number]>();
  private tt: TrueType | null = null;
  private cff: CFF | null = null;
  private t1: Type1 | null = null;
  private symbolic = false;
  private cidToGid: Uint16Array | null = null;
  private procs: Dict | null = null;
  private cache = new Map<number, Glyph>();
  missingWidth = 0;
  /** Width of a glyph drawn with the fallback face, in text space (the page measures it). */
  measure: ((ch: string) => number) | null = null;

  readonly doc: PdfDoc; readonly dict: Dict;
  constructor(doc: PdfDoc, dict: Dict) {
    this.doc = doc; this.dict = dict;
    const st = doc.val(dict, 'Subtype');
    const base = doc.val(dict, 'BaseFont');
    this.name = base instanceof Name ? base.n : '';
    const tu = doc.get(dict.get('ToUnicode'));
    if (tu instanceof Stream) try { this.toUni = CMap.parse(doc.streamBytes(tu)) } catch { /* none */ }
    if (isName(st, 'Type0')) this.loadType0();
    else if (isName(st, 'Type3')) this.loadType3();
    else this.loadSimple(isName(st, 'TrueType'));
  }

  // ---------- loading ----------
  private descriptor(d: Dict) { return this.doc.dict(d.get('FontDescriptor')) }
  private program(fd: Dict | null): { kind: 't1' | 'tt' | 'cff' | 'otf'; data: Uint8Array; len1: number } | null {
    if (!fd) return null;
    for (const [k, kind] of [['FontFile', 't1'], ['FontFile2', 'tt'], ['FontFile3', 'cff']] as const) {
      const s = this.doc.get(fd.get(k));
      if (!(s instanceof Stream)) continue;
      try {
        const data = this.doc.streamBytes(s);
        const sub = this.doc.val(s.dict, 'Subtype');
        let kd: 't1' | 'tt' | 'cff' | 'otf' = kind;
        if (kind === 'cff' && isName(sub, 'OpenType')) kd = 'otf';
        // Sniff: writers mislabel programs.
        const tag = String.fromCharCode(...data.subarray(0, 4));
        if (tag === 'OTTO' || tag === 'true' || tag === '\0\x01\0\0' || tag === 'ttcf') kd = tag === 'OTTO' ? 'otf' : 'tt';
        else if (data[0] === 1 && data[1] === 0 && kind !== 't1') kd = 'cff';
        else if (data[0] === 0x25 && data[1] === 0x21) kd = 't1';
        return { kind: kd, data, len1: num(this.doc.val(s.dict, 'Length1')) };
      } catch { return null }
    }
    return null;
  }
  private loadProgram(fd: Dict | null) {
    const p = this.program(fd);
    if (!p) return false;
    try {
      if (p.kind === 't1') { this.t1 = new Type1(p.data, p.len1); this.fontMatrix = this.t1.fontMatrix; return this.t1.glyphs.size > 0 }
      if (p.kind === 'cff') { this.cff = new CFF(p.data); this.fontMatrix = this.cff.fontMatrix; return true }
      this.tt = new TrueType(p.data);
      if (this.tt.cff) { this.cff = this.tt.cff; this.fontMatrix = this.cff.fontMatrix }
      else this.fontMatrix = [1 / this.tt.unitsPerEm, 0, 0, 1 / this.tt.unitsPerEm, 0, 0];
      return true;
    } catch { this.t1 = null; this.cff = null; this.tt = null; return false }
  }
  private face(fd: Dict | null) {
    const n = this.name.replace(/^[A-Z]{6}\+/, '');
    const flags = fd ? num(this.doc.val(fd, 'Flags')) : 0;
    const serif = /times|roman|serif|georgia|garamond|book|minion|palatino|cambria/i.test(n) || (!!(flags & 2) && !/sans|arial|helvet/i.test(n));
    const mono = /courier|mono|consol|typewriter/i.test(n) || !!(flags & 1);
    const bold = /bold|black|heavy|semibold|demi/i.test(n) || (fd ? num(this.doc.val(fd, 'FontWeight')) >= 600 : false);
    const italic = /italic|oblique/i.test(n) || !!(flags & 64);
    this.fallback = { family: mono ? 'Courier New, Courier, monospace' : serif ? 'Times New Roman, Times, serif' : 'Helvetica, Arial, sans-serif', bold, italic };
  }

  private loadSimple(trueType: boolean) {
    const d = this.dict, doc = this.doc;
    const fd = this.descriptor(d);
    this.symbolic = fd ? (num(doc.val(fd, 'Flags')) & 4) !== 0 : false;
    const first = num(doc.val(d, 'FirstChar'));
    const ws = doc.val(d, 'Widths');
    if (Array.isArray(ws)) ws.forEach((w, i) => this.widths.set(first + i, num(doc.get(w))));
    this.missingWidth = fd ? num(doc.val(fd, 'MissingWidth')) : 0;
    const embedded = this.loadProgram(fd);
    if (!embedded) this.face(fd);
    // Encoding: the font's own, then a base encoding, then Differences.
    const e = doc.get(d.get('Encoding'));
    let enc: Encoding | null = null;
    let baseNamed = false;
    const named = (n: Obj | undefined) => n instanceof Name ? namedEncoding(n.n) : null;
    if (e instanceof Name) { enc = named(e); baseNamed = !!enc }
    else if (e instanceof Dict) { enc = named(doc.get(e.get('BaseEncoding'))); baseNamed = !!enc }
    if (!enc) {
      if (this.t1?.encoding) enc = this.t1.encoding.slice();
      else if (this.cff && this.cff.encoding.size) {
        enc = new Array(256);
        const names = new Map([...this.cff.byName].map(([n, g]) => [g, n]));
        for (const [code, g] of this.cff.encoding) enc[code] = names.get(g);
      } else enc = trueType || this.symbolic ? [] : standardEncoding().slice();
    } else enc = enc.slice();
    if (e instanceof Dict) {
      const diff = doc.get(e.get('Differences'));
      if (Array.isArray(diff)) {
        let code = 0;
        for (const x of diff) { const v = doc.get(x); if (typeof v === 'number') code = v; else if (v instanceof Name) enc[code++] = v.n }
      }
    }
    this.enc = enc;
    this.baseNamed = baseNamed;
    if (!embedded && (/Symbol/.test(this.name) || /Dingbats/.test(this.name))) this.symbolic = true;
  }
  private baseNamed = false;

  private loadType0() {
    const doc = this.doc;
    this.kind = 'cid';
    const e = doc.get(this.dict.get('Encoding'));
    if (e instanceof Name) {
      this.cmap = CMap.identity(/-V$/.test(e.n));
      if (!/^Identity-[HV]$/.test(e.n)) this.cmap.identity = true; // predefined CMaps: read as two-byte identity
    } else if (e instanceof Stream) {
      try { this.cmap = CMap.parse(doc.streamBytes(e)) } catch { this.cmap = CMap.identity() }
      if (isName(doc.val(e.dict, 'WMode')) || num(doc.val(e.dict, 'WMode')) === 1) this.cmap.vertical = true;
    } else this.cmap = CMap.identity();
    this.vertical = this.cmap.vertical;
    const kids = doc.get(this.dict.get('DescendantFonts'));
    const cf = Array.isArray(kids) ? doc.dict(kids[0]) : null;
    if (!cf) { this.face(null); return }
    const fd = this.descriptor(cf);
    this.dw = num(doc.val(cf, 'DW'), 1000);
    const W = doc.val(cf, 'W');
    if (Array.isArray(W)) {
      for (let i = 0; i < W.length;) {
        const a = num(doc.get(W[i])), b = doc.get(W[i + 1]);
        if (Array.isArray(b)) { b.forEach((w, k) => this.widths.set(a + k, num(doc.get(w)))); i += 2 }
        else { const c = num(doc.get(W[i + 2])); for (let k = a; k <= num(b) && k - a < 65536; k++) this.widths.set(k, c); i += 3 }
      }
    }
    if (this.vertical) {
      const d2 = doc.val(cf, 'DW2');
      if (Array.isArray(d2) && d2.length === 2) this.dw2 = d2.map(x => num(doc.get(x)));
      const W2 = doc.val(cf, 'W2');
      if (Array.isArray(W2)) for (let i = 0; i < W2.length;) {
        const a = num(doc.get(W2[i])), b = doc.get(W2[i + 1]);
        if (Array.isArray(b)) { for (let k = 0; k + 2 < b.length; k += 3) this.w2.set(a + k / 3, [num(doc.get(b[k])), num(doc.get(b[k + 1])), num(doc.get(b[k + 2]))]); i += 2 }
        else { const v: [number, number, number] = [num(doc.get(W2[i + 2])), num(doc.get(W2[i + 3])), num(doc.get(W2[i + 4]))]; for (let k = a; k <= num(b) && k - a < 65536; k++) this.w2.set(k, v); i += 5 }
      }
    }
    const m = doc.get(cf.get('CIDToGIDMap'));
    if (m instanceof Stream) {
      try { const b = doc.streamBytes(m); this.cidToGid = new Uint16Array(b.length >> 1); for (let i = 0; i < this.cidToGid.length; i++) this.cidToGid[i] = (b[2 * i] << 8) | b[2 * i + 1] } catch { /* identity */ }
    }
    if (!this.loadProgram(fd)) this.face(fd);
  }

  private loadType3() {
    const doc = this.doc;
    this.kind = 'type3';
    const fm = doc.val(this.dict, 'FontMatrix');
    if (Array.isArray(fm) && fm.length === 6) this.fontMatrix = fm.map(x => num(doc.get(x)));
    this.procs = doc.dict(this.dict.get('CharProcs'));
    this.resources = doc.dict(this.dict.get('Resources'));
    const first = num(doc.val(this.dict, 'FirstChar'));
    const ws = doc.val(this.dict, 'Widths');
    if (Array.isArray(ws)) ws.forEach((w, i) => this.widths.set(first + i, num(doc.get(w))));
    const e = doc.dict(this.dict.get('Encoding'));
    const enc: Encoding = [];
    const diff = e ? doc.get(e.get('Differences')) : null;
    if (Array.isArray(diff)) {
      let code = 0;
      for (const x of diff) { const v = doc.get(x); if (typeof v === 'number') code = v; else if (v instanceof Name) enc[code++] = v.n }
    }
    this.enc = enc;
  }

  // ---------- glyphs ----------
  /** The glyphs a string shows. */
  glyphs(s: Str): Glyph[] {
    const out: Glyph[] = [];
    if (this.kind === 'cid') {
      for (const { code, bytes } of this.cmap!.codes(s.b)) out.push(this.glyph(code, bytes));
    } else for (const b of s.b) out.push(this.glyph(b, 1));
    return out;
  }
  private glyph(code: number, bytes: number): Glyph {
    const key = code * 4 + bytes;
    const hit = this.cache.get(key);
    if (hit) return hit;
    const g = this.kind === 'cid' ? this.cidGlyph(code, bytes) : this.kind === 'type3' ? this.t3Glyph(code) : this.simpleGlyph(code);
    this.cache.set(key, g);
    return g;
  }
  private unicodeFor(code: number, name?: string): string {
    const t = this.toUni?.uni.get(code);
    if (t !== undefined) return t;
    if (name) { const u = nameToUnicode(name); if (u) return u }
    if (this.kind === 'simple' && !this.symbolic && code >= 32 && code < 127) return String.fromCharCode(code);
    return '';
  }
  private simpleGlyph(code: number): Glyph {
    const name = this.enc[code];
    let path: Path | null = null;
    if (this.t1) {
      const n = name && this.t1.has(name) ? name : this.t1.encoding?.[code];
      if (n) path = this.t1.outline(n);
    } else if (this.cff) {
      let gid = name ? this.cff.byName.get(name) : undefined;
      if (gid === undefined) gid = this.cff.encoding.get(code);
      if (gid === undefined && this.tt) gid = this.ttGid(code, name);
      if (gid !== undefined) path = this.cff.outline(gid);
    } else if (this.tt) {
      const gid = this.ttGid(code, name);
      path = gid ? this.tt.outline(gid) : [];
    }
    const w = this.widths.get(code) ?? (this.fallback ? this.fallbackWidth(this.unicodeFor(code, name)) : this.missingWidth);
    return { code, bytes: 1, w: w / 1000, unicode: this.unicodeFor(code, name), path };
  }
  private ttGid(code: number, name: string | undefined): number {
    const tt = this.tt!;
    const ms = tt.cmap(3, 1), sym = tt.cmap(3, 0), mac = tt.cmap(1, 0);
    // A named glyph through Unicode, unless the font is symbolic without a base encoding.
    if (name && (!this.symbolic || this.baseNamed)) {
      const u = nameToUnicode(name);
      if (u && ms?.get(u.codePointAt(0)!)) return ms.get(u.codePointAt(0)!)!;
      const pn = tt.names?.get(name);
      if (pn) return pn;
    }
    if (sym) { const g = sym.get(code) ?? sym.get(0xf000 + code) ?? sym.get(0xf100 + code) ?? sym.get(0xf200 + code); if (g) return g }
    if (mac?.get(code)) return mac.get(code)!;
    if (ms) {
      const u = name ? nameToUnicode(name) : String.fromCharCode(code);
      const g = u ? ms.get(u.codePointAt(0)!) : undefined;
      if (g) return g;
      const g2 = ms.get(code) ?? ms.get(0xf000 + code);
      if (g2) return g2;
    }
    if (name) { const pn = tt.names?.get(name); if (pn) return pn }
    // No cmap at all: codes are glyph ids (common in subset fonts).
    if (!tt.cmaps.length) return code;
    return 0;
  }
  private cidGlyph(code: number, bytes: number): Glyph {
    const cid = this.cmap!.lookupCid(code, bytes);
    let path: Path | null = null;
    if (this.cff) {
      const gid = this.cff.byCid ? this.cff.byCid.get(cid) ?? 0 : cid;
      path = this.cff.outline(gid);
    } else if (this.tt) {
      const gid = this.cidToGid ? this.cidToGid[cid] ?? 0 : cid;
      path = this.tt.outline(gid);
    } else if (this.t1) {
      path = null;
    }
    const uni = this.toUni?.uni.get(code) ?? '';
    const w = (this.widths.get(cid) ?? (this.fallback ? this.fallbackWidth(uni) : this.dw)) / 1000;
    const g: Glyph = { code, bytes, w, unicode: uni, path };
    if (this.vertical) {
      const v = this.w2.get(cid);
      g.vy = (v ? v[0] : this.dw2[1]) / 1000;
      g.vx = (v ? v[1] : w * 500) / 1000; g.vo = (v ? v[2] : this.dw2[0]) / 1000;
      if (!v) g.vx = w / 2;
    }
    return g;
  }
  private t3Glyph(code: number): Glyph {
    const name = this.enc[code];
    const proc = name && this.procs ? this.doc.get(this.procs.get(name)) : null;
    const w = this.widths.get(code) ?? 0;
    // Type 3 widths are in glyph space: scale by the font matrix to text space.
    return { code, bytes: 1, w: w * this.fontMatrix[0], unicode: this.unicodeFor(code, name), path: null, proc: proc instanceof Stream ? proc : undefined };
  }
  private fallbackWidth(ch: string): number {
    if (this.measure && ch) return this.measure(ch) * 1000;
    return this.fallback?.family.startsWith('Courier') ? 600 : 500;
  }
  /** Text for a fallback glyph (what fillText draws). */
  static drawText(g: Glyph): string { return g.unicode || (g.code >= 32 && g.code < 127 ? String.fromCharCode(g.code) : '') }
}

export { unicodeToName };
