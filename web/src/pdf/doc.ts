// A PDF document: cross-reference (tables, streams, hybrids, repair by
// scanning), objects in object streams, the page tree with inherited
// attributes, and the standard security handler for files that open
// without a password (ISO 32000-1 §7.5, §7.6, §7.7.3).
import { Cmd, Dict, findLast, findSeq, isName, latin1, Lexer, Name, num, Parser, Ref, Str, Stream, type Obj } from './obj.ts';
import { decode, type Decoded } from './filters.ts';
import { Security } from './crypt.ts';

type Entry = { t: 1; off: number; gen: number } | { t: 2; stm: number; idx: number } | { t: 0 };

export interface Page {
  index: number;
  dict: Dict;
  /** The visible box [x0 y0 x1 y1] (CropBox within MediaBox). */
  box: number[];
  rotate: number;
  resources: Dict;
}

export class PdfError extends Error {
  readonly code: 'encrypted' | 'broken' | 'empty';
  constructor(code: 'encrypted' | 'broken' | 'empty', msg?: string) { super(msg ?? code); this.code = code }
}

export class PdfDoc {
  readonly xref = new Map<number, Entry>();
  trailer = new Dict();
  private cache = new Map<number, Obj>();
  private objStreams = new Map<number, { objs: Map<number, Obj> }>();
  private resolving = new Set<number>();
  pages: Page[] = [];
  sec: Security | null = null;
  /** Things this document uses that the renderer leaves out (a page says so). */
  readonly gaps = new Set<string>();

  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
    if (findSeq(b, '%PDF-', 0, Math.min(b.length, 1024)) < 0) throw new PdfError('broken', 'not a PDF');
    try { this.readXref() } catch { this.repair() }
    if (!this.trailer.get('Root')) this.repair();
    const enc = this.get(this.trailer.get('Encrypt'));
    if (enc instanceof Dict) {
      const id = this.get(this.trailer.get('ID'));
      const first = Array.isArray(id) && id[0] instanceof Str ? id[0].b : new Uint8Array(0);
      this.sec = Security.open(enc, first, o => this.get(o));
      if (!this.sec) throw new PdfError('encrypted');
      this.cache.clear();
    }
    try { this.loadPages() } catch { this.pages = [] }
    if (!this.pages.length) {
      // A damaged page tree: rebuild it from the objects themselves.
      if (this.xref.size) { this.repair(); this.cache.clear(); try { this.loadPages() } catch { /* below */ } }
      if (!this.pages.length) this.pagesByScan();
    }
    if (!this.pages.length) throw new PdfError('empty');
  }

  // ---------- cross-reference ----------
  private readXref() {
    const b = this.b;
    const sx = findLast(b, 'startxref');
    if (sx < 0) throw new Error('no startxref');
    const lx = new Lexer(b, sx + 9);
    let off = lx.token();
    const seen = new Set<number>();
    let first = true;
    while (typeof off === 'number' && off > 0 && off < b.length && !seen.has(off)) {
      seen.add(off);
      const t = this.readSection(off, first);
      first = false;
      const xs = t.get('XRefStm');
      if (typeof xs === 'number' && !seen.has(xs)) { seen.add(xs); try { this.readSection(xs, false) } catch { /* hybrid part missing */ } }
      off = t.get('Prev') as number;
    }
    if (first) throw new Error('no xref');
  }
  /** One xref section at off (a table or a stream); returns its trailer dictionary. */
  private readSection(off: number, first: boolean): Dict {
    const b = this.b;
    const lx = new Lexer(b, off);
    lx.skipWs();
    if (latin1(b, lx.p, lx.p + 4) === 'xref') {
      lx.p += 4;
      for (;;) {
        const s = lx.token();
        if (s instanceof Cmd && s.op === 'trailer') break;
        const n = lx.token();
        if (typeof s !== 'number' || typeof n !== 'number') throw new Error('bad xref');
        for (let i = 0; i < n; i++) {
          const o = lx.token(), g = lx.token(), k = lx.token();
          if (typeof o !== 'number' || typeof g !== 'number' || !(k instanceof Cmd)) throw new Error('bad xref row');
          const id = s + i;
          if (this.xref.has(id)) continue;
          this.xref.set(id, k.op === 'n' && o > 0 ? { t: 1, off: o, gen: g } : { t: 0 });
        }
      }
      const t = new Parser(lx).obj();
      if (!(t instanceof Dict)) throw new Error('bad trailer');
      this.mergeTrailer(t, first);
      return t;
    }
    // An xref stream: "n g obj << /Type /XRef ... >> stream".
    const p = new Parser(lx);
    p.obj(); p.obj(); p.obj();
    const st = p.obj();
    if (!(st instanceof Stream) || !isName(st.dict.get('Type'), 'XRef')) throw new Error('bad xref stream');
    const d = st.dict;
    const W = (d.get('W') as number[]).map(x => num(x));
    const size = num(d.get('Size'));
    const index = (Array.isArray(d.get('Index')) ? d.get('Index') as number[] : [0, size]).map(x => num(x));
    const data = decode(st.raw, d, o => o).data;
    const w = W[0] + W[1] + W[2];
    let pos = 0;
    const field = (n: number, dflt: number) => { if (!n) return dflt; let v = 0; for (let i = 0; i < n; i++) v = v * 256 + data[pos++]; return v };
    for (let k = 0; k + 1 < index.length; k += 2) {
      for (let i = 0; i < index[k + 1] && pos + w <= data.length; i++) {
        const type = field(W[0], 1), f2 = field(W[1], 0), f3 = field(W[2], 0);
        const id = index[k] + i;
        if (this.xref.has(id)) continue;
        this.xref.set(id, type === 1 ? { t: 1, off: f2, gen: f3 } : type === 2 ? { t: 2, stm: f2, idx: f3 } : { t: 0 });
      }
    }
    this.mergeTrailer(d, first);
    return d;
  }
  private mergeTrailer(t: Dict, first: boolean) {
    for (const [k, v] of t.m) if (first || !this.trailer.has(k)) if (!['Prev', 'XRefStm', 'Filter', 'DecodeParms', 'W', 'Index', 'Length', 'Type'].includes(k)) this.trailer.m.set(k, v);
  }
  /** Rebuild the cross-reference by scanning for "n g obj" and the last trailer. */
  private repair() {
    const b = this.b;
    this.xref.clear(); this.cache.clear(); this.objStreams.clear();
    const re = /(\d{1,10})\s+(\d{1,5})\s+obj\b/g;
    // Scan in Latin-1 chunks; offsets are byte offsets.
    const text = latin1(b);
    let m: RegExpExecArray | null;
    const stms: number[] = [];
    while ((m = re.exec(text))) {
      const id = +m[1], gen = +m[2];
      if (m.index > 0 && /[0-9]/.test(text[m.index - 1])) continue;
      this.xref.set(id, { t: 1, off: m.index, gen });
      if (/\/Type\s*\/ObjStm/.test(text.slice(m.index, m.index + 200))) stms.push(id);
    }
    for (const id of stms) {
      try {
        const s = this.get(new Ref(id, 0));
        if (!(s instanceof Stream)) continue;
        const n = num(s.dict.get('N'));
        const data = this.streamBytes(s);
        const lx = new Lexer(data);
        for (let i = 0; i < n; i++) {
          const o = lx.token(); lx.token();
          if (typeof o === 'number' && !this.xref.has(o)) this.xref.set(o, { t: 2, stm: id, idx: i });
        }
      } catch { /* skip */ }
    }
    this.cache.clear();
    let tp = findLast(b, 'trailer');
    while (tp >= 0) {
      try {
        const t = new Parser(new Lexer(b, tp + 7)).obj();
        if (t instanceof Dict && t.get('Root')) { this.trailer = t; return }
      } catch { /* earlier one */ }
      tp = findLast(b, 'trailer', tp);
    }
    // No trailer: an xref stream's dictionary, or the catalog itself.
    for (const [id, e] of this.xref) {
      if (e.t !== 1) continue;
      try {
        const o = this.get(new Ref(id, e.gen));
        const d = o instanceof Stream ? o.dict : o;
        if (d instanceof Dict && isName(d.get('Type'), 'XRef') && d.get('Root')) { this.trailer = d; return }
        if (d instanceof Dict && isName(d.get('Type'), 'Catalog')) { this.trailer = new Dict(); this.trailer.m.set('Root', new Ref(id, e.gen)) }
      } catch { /* skip */ }
    }
  }

  // ---------- objects ----------
  /** Resolve a reference (any other value comes back as it is). */
  get(o: Obj | undefined): Obj | undefined {
    if (!(o instanceof Ref)) return o;
    if (this.cache.has(o.num)) return this.cache.get(o.num);
    if (this.resolving.has(o.num)) return null;
    this.resolving.add(o.num);
    try {
      const v = this.load(o);
      this.cache.set(o.num, v);
      return v;
    } catch {
      this.cache.set(o.num, null);
      return null;
    } finally {
      this.resolving.delete(o.num);
    }
  }
  private load(r: Ref): Obj {
    const e = this.xref.get(r.num);
    if (!e || e.t === 0) return null;
    if (e.t === 2) {
      let os = this.objStreams.get(e.stm);
      if (!os) {
        const s = this.get(new Ref(e.stm, 0));
        os = { objs: new Map() };
        this.objStreams.set(e.stm, os);
        if (s instanceof Stream) {
          const n = num(s.dict.get('N')), first = num(s.dict.get('First'));
          const data = this.streamBytes(s);
          const lx = new Lexer(data);
          const heads: [number, number][] = [];
          for (let i = 0; i < n; i++) { const id = lx.token(), off = lx.token(); if (typeof id === 'number' && typeof off === 'number') heads.push([id, off]) }
          for (const [id, off] of heads) {
            try { os.objs.set(id, new Parser(new Lexer(data, first + off), x => this.get(x) as Obj).obj() ?? null) } catch { /* skip */ }
          }
        }
      }
      return os.objs.get(r.num) ?? null;
    }
    const lx = new Lexer(this.b, e.off);
    const p = new Parser(lx, x => this.get(x) as Obj);
    const id = p.obj(), gen = p.obj(), kw = p.obj();
    if (id !== r.num || !(kw instanceof Cmd) || kw.op !== 'obj') {
      void gen;
      throw new Error('object ' + r.num + ' not at its offset');
    }
    const o = p.obj() ?? null;
    if (this.sec && !(o instanceof Stream && isName(o.dict.get('Type'), 'XRef'))) return this.sec.decryptObj(o, r.num, e.gen);
    if (o instanceof Stream) return new Stream(o.dict, o.raw, r);
    return o;
  }
  /** A dictionary entry, resolved. */
  val(d: Dict | undefined | null, k: string): Obj | undefined { return d ? this.get(d.get(k)) : undefined }
  dict(o: Obj | undefined): Dict | null { const v = this.get(o); return v instanceof Dict ? v : v instanceof Stream ? v.dict : null }

  /** A stream's decoded bytes (the image codecs stop the chain: see streamDecoded). */
  streamBytes(s: Stream): Uint8Array {
    const d = this.streamDecoded(s);
    if (d.codec) throw new Error('codec ' + d.codec);
    return d.data;
  }
  streamDecoded(s: Stream): Decoded {
    return decode(s.raw, s.dict, o => this.get(o));
  }

  // ---------- pages ----------
  private loadPages() {
    const root = this.dict(this.trailer.get('Root'));
    const top = root && this.dict(root.get('Pages'));
    if (!top) throw new Error('no pages');
    const out: Page[] = [];
    const seen = new Set<Dict>();
    const walk = (node: Dict, inh: { res?: Dict; media?: number[]; crop?: number[]; rot?: number }) => {
      if (seen.has(node) || out.length > 5000) return;
      seen.add(node);
      const res = this.dict(node.get('Resources')) ?? inh.res;
      const media = this.rect(node.get('MediaBox')) ?? inh.media;
      const crop = this.rect(node.get('CropBox')) ?? inh.crop;
      const rv = this.get(node.get('Rotate'));
      const rot = typeof rv === 'number' ? rv : inh.rot;
      const kids = this.get(node.get('Kids'));
      if (Array.isArray(kids) && !isName(node.get('Type'), 'Page')) {
        for (const k of kids) { const d = this.dict(k); if (d) walk(d, { res, media, crop, rot }) }
        return;
      }
      out.push(this.page(out.length, node, res, media, crop, rot));
    };
    walk(top, {});
    this.pages = out;
  }
  private page(index: number, dict: Dict, res: Dict | undefined, media: number[] | undefined, crop: number[] | undefined, rot: number | undefined): Page {
    const m = media ?? [0, 0, 612, 792];
    let box = m;
    if (crop) {
      const c = [Math.max(m[0], crop[0]), Math.max(m[1], crop[1]), Math.min(m[2], crop[2]), Math.min(m[3], crop[3])];
      if (c[2] - c[0] > 1 && c[3] - c[1] > 1) box = c;
    }
    let r = ((Math.round((rot ?? 0) / 90) * 90) % 360 + 360) % 360;
    return { index, dict, box, rotate: r, resources: res ?? new Dict() };
  }
  private pagesByScan() {
    const found: Page[] = [];
    for (const [id, e] of [...this.xref].sort((a, b) => a[0] - b[0])) {
      if (e.t === 0) continue;
      const d = this.dict(new Ref(id, 0));
      if (d && isName(d.get('Type'), 'Page')) found.push(this.page(found.length, d, this.dict(d.get('Resources')) ?? undefined, this.rect(d.get('MediaBox')) ?? undefined, this.rect(d.get('CropBox')) ?? undefined, num(this.get(d.get('Rotate')))));
    }
    this.pages = found;
  }
  rect(o: Obj | undefined): number[] | null {
    const a = this.get(o);
    if (!Array.isArray(a) || a.length < 4) return null;
    const v = a.slice(0, 4).map(x => num(this.get(x)));
    return [Math.min(v[0], v[2]), Math.min(v[1], v[3]), Math.max(v[0], v[2]), Math.max(v[1], v[3])];
  }
  /** Page size in points as shown (rotation applied). */
  size(p: Page) {
    const w = p.box[2] - p.box[0], h = p.box[3] - p.box[1];
    return p.rotate % 180 ? { w: h, h: w } : { w, h };
  }
}

export { Name, Ref, Str };
