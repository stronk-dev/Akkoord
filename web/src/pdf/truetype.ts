// TrueType and OpenType font programs: glyph outlines and character maps.
import { CFF } from './cff.ts';
import { M, L, C, Q, Z, type Path } from './path.ts';

export interface Cmap { pid: number; eid: number; map: Map<number, number> }

export class TrueType {
  unitsPerEm = 1000;
  numGlyphs = 0;
  cmaps: Cmap[] = [];
  /** post table glyph names, when present. */
  names: Map<string, number> | null = null;
  cff: CFF | null = null;
  private loca: number[] = [];
  private glyf: DataView | null = null;
  private cache = new Map<number, Path>();
  readonly dv: DataView;

  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
    this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
    const tag = String.fromCharCode(...b.subarray(0, 4));
    let base = 0;
    if (tag === 'ttcf') base = this.dv.getUint32(12);
    const n = this.dv.getUint16(base + 4);
    const tables = new Map<string, { off: number; len: number }>();
    for (let i = 0; i < n; i++) {
      const r = base + 12 + 16 * i;
      if (r + 16 > b.length) break;
      tables.set(String.fromCharCode(...b.subarray(r, r + 4)), { off: this.dv.getUint32(r + 8), len: this.dv.getUint32(r + 12) });
    }
    const t = (k: string) => { const x = tables.get(k); return x && x.off + x.len <= b.length + 3 ? x : undefined };
    const head = t('head');
    let longLoca = false;
    if (head) { this.unitsPerEm = this.dv.getUint16(head.off + 18) || 1000; longLoca = this.dv.getInt16(head.off + 50) === 1 }
    const maxp = t('maxp');
    if (maxp) this.numGlyphs = this.dv.getUint16(maxp.off + 4);
    const cff = t('CFF ');
    if (cff) this.cff = new CFF(b.subarray(cff.off, cff.off + cff.len));
    const loca = t('loca'), glyf = t('glyf');
    if (loca && glyf) {
      const count = this.numGlyphs || Math.floor(loca.len / (longLoca ? 4 : 2)) - 1;
      for (let i = 0; i <= count; i++) {
        const p = loca.off + i * (longLoca ? 4 : 2);
        if (p + (longLoca ? 4 : 2) > b.length) break;
        this.loca.push(longLoca ? this.dv.getUint32(p) : this.dv.getUint16(p) * 2);
      }
      this.glyf = new DataView(b.buffer, b.byteOffset + glyf.off, Math.min(glyf.len, b.length - glyf.off));
      if (!this.numGlyphs) this.numGlyphs = this.loca.length - 1;
    }
    const cmap = t('cmap');
    if (cmap) try { this.readCmaps(cmap.off) } catch { /* no cmap */ }
    const post = t('post');
    if (post) try { this.readPost(post.off, post.len) } catch { /* no names */ }
  }

  private readCmaps(off: number) {
    const dv = this.dv, n = dv.getUint16(off + 2);
    for (let i = 0; i < n; i++) {
      const pid = dv.getUint16(off + 4 + 8 * i), eid = dv.getUint16(off + 6 + 8 * i), so = off + dv.getUint32(off + 8 + 8 * i);
      const map = new Map<number, number>();
      try {
        const fmt = dv.getUint16(so);
        if (fmt === 0) { for (let c = 0; c < 256; c++) map.set(c, this.b[so + 6 + c]) }
        else if (fmt === 4) {
          const segX2 = dv.getUint16(so + 6), ends = so + 14, starts = ends + segX2 + 2, deltas = starts + segX2, ranges = deltas + segX2;
          for (let s = 0; s < segX2 / 2; s++) {
            const end = dv.getUint16(ends + 2 * s), start = dv.getUint16(starts + 2 * s), delta = dv.getInt16(deltas + 2 * s), ro = dv.getUint16(ranges + 2 * s);
            if (start > end) continue;
            for (let c = start; c <= end && c !== 0xffff; c++) {
              let g: number;
              if (!ro) g = (c + delta) & 0xffff;
              else {
                const p = ranges + 2 * s + ro + 2 * (c - start);
                g = p + 2 <= this.b.length ? dv.getUint16(p) : 0;
                if (g) g = (g + delta) & 0xffff;
              }
              if (g) map.set(c, g);
            }
          }
        } else if (fmt === 6) {
          const first = dv.getUint16(so + 6), count = dv.getUint16(so + 8);
          for (let k = 0; k < count; k++) map.set(first + k, dv.getUint16(so + 10 + 2 * k));
        } else if (fmt === 12) {
          const groups = dv.getUint32(so + 12);
          for (let k = 0; k < groups && k < 100000; k++) {
            const g0 = so + 16 + 12 * k, sc = dv.getUint32(g0), ec = dv.getUint32(g0 + 4), sg = dv.getUint32(g0 + 8);
            for (let c = sc; c <= ec && c - sc < 70000; c++) map.set(c, sg + c - sc);
          }
        }
      } catch { /* a damaged subtable */ }
      this.cmaps.push({ pid, eid, map });
    }
  }
  cmap(pid: number, eid: number): Map<number, number> | undefined { return this.cmaps.find(c => c.pid === pid && c.eid === eid)?.map }

  private readPost(off: number, len: number) {
    const dv = this.dv;
    if (dv.getUint32(off) !== 0x20000) return;
    const n = dv.getUint16(off + 32);
    const idx: number[] = [];
    for (let i = 0; i < n; i++) idx.push(dv.getUint16(off + 34 + 2 * i));
    const extra: string[] = [];
    let p = off + 34 + 2 * n;
    while (p < off + len && p < this.b.length) { const l = this.b[p]; extra.push(String.fromCharCode(...this.b.subarray(p + 1, p + 1 + l))); p += 1 + l }
    const mac = MAC_GLYPHS();
    this.names = new Map();
    idx.forEach((k, gid) => { const name = k < 258 ? mac[k] : extra[k - 258]; if (name && !this.names!.has(name)) this.names!.set(name, gid) });
  }

  /** A glyph's outline in font units. */
  outline(gid: number, depth = 0): Path {
    if (this.cff) return this.cff.outline(gid);
    const hit = this.cache.get(gid);
    if (hit) return hit;
    let path: Path = [];
    try { path = this.read(gid, depth) } catch { path = [] }
    this.cache.set(gid, path);
    return path;
  }
  private read(gid: number, depth: number): Path {
    const g = this.glyf;
    if (!g || gid < 0 || gid + 1 >= this.loca.length) return [];
    const s = this.loca[gid], e = this.loca[gid + 1];
    if (e <= s || s + 10 > g.byteLength) return [];
    const nc = g.getInt16(s);
    if (nc >= 0) return this.simple(g, s, nc);
    if (depth > 8) return [];
    // Composite: transformed components.
    const out: Path = [];
    let p = s + 10;
    for (;;) {
      const flags = g.getUint16(p), cg = g.getUint16(p + 2); p += 4;
      let dx: number, dy: number;
      if (flags & 1) { dx = g.getInt16(p); dy = g.getInt16(p + 2); p += 4 } else { dx = g.getInt8(p); dy = g.getInt8(p + 1); p += 2 }
      if (!(flags & 2)) { dx = 0; dy = 0 }
      let a = 1, b = 0, c = 0, d = 1;
      const f2 = (o: number) => g.getInt16(o) / 16384;
      if (flags & 8) { a = d = f2(p); p += 2 }
      else if (flags & 0x40) { a = f2(p); d = f2(p + 2); p += 4 }
      else if (flags & 0x80) { a = f2(p); b = f2(p + 2); c = f2(p + 4); d = f2(p + 6); p += 8 }
      const sub = this.outline(cg, depth + 1);
      for (let i = 0; i < sub.length;) {
        const op = sub[i++];
        out.push(op);
        const n = op === M || op === L ? 1 : op === C ? 3 : op === Q ? 2 : 0;
        for (let k = 0; k < n; k++) { const x = sub[i++], y = sub[i++]; out.push(a * x + c * y + dx, b * x + d * y + dy) }
      }
      if (!(flags & 0x20)) break;
    }
    return out;
  }
  private simple(g: DataView, s: number, nc: number): Path {
    const ends: number[] = [];
    for (let i = 0; i < nc; i++) ends.push(g.getUint16(s + 10 + 2 * i));
    const n = nc ? ends[nc - 1] + 1 : 0;
    let p = s + 10 + 2 * nc;
    p += 2 + g.getUint16(p); // instructions
    const flags = new Uint8Array(n);
    for (let i = 0; i < n;) {
      const f = g.getUint8(p++);
      flags[i++] = f;
      if (f & 8) { let r = g.getUint8(p++); while (r-- > 0 && i < n) flags[i++] = f }
    }
    const xs = new Array<number>(n), ys = new Array<number>(n);
    let v = 0;
    for (let i = 0; i < n; i++) {
      const f = flags[i];
      if (f & 2) { const d = g.getUint8(p++); v += f & 16 ? d : -d } else if (!(f & 16)) { v += g.getInt16(p); p += 2 }
      xs[i] = v;
    }
    v = 0;
    for (let i = 0; i < n; i++) {
      const f = flags[i];
      if (f & 4) { const d = g.getUint8(p++); v += f & 32 ? d : -d } else if (!(f & 32)) { v += g.getInt16(p); p += 2 }
      ys[i] = v;
    }
    const out: Path = [];
    let start = 0;
    for (const end of ends) {
      const cnt = end - start + 1;
      if (cnt < 1) { start = end + 1; continue }
      const on = (i: number) => (flags[start + (i % cnt)] & 1) === 1;
      const X = (i: number) => xs[start + (i % cnt)], Y = (i: number) => ys[start + (i % cnt)];
      // Start at an on-curve point, or the midpoint of the first two off-curve points.
      let first = -1;
      for (let i = 0; i < cnt; i++) if (on(i)) { first = i; break }
      let sx: number, sy: number;
      if (first < 0) { sx = (X(0) + X(1)) / 2; sy = (Y(0) + Y(1)) / 2; first = 0 } else { sx = X(first); sy = Y(first) }
      out.push(M, sx, sy);
      let cx: number | null = null, cy = 0;
      for (let k = 1; k <= cnt; k++) {
        const i = first + k, x = X(i), y = Y(i);
        if (on(i)) {
          if (cx !== null) { out.push(Q, cx, cy, x, y); cx = null } else out.push(L, x, y);
        } else {
          if (cx !== null) { const mx = (cx + x) / 2, my = (cy + y) / 2; out.push(Q, cx, cy, mx, my) }
          cx = x; cy = y;
        }
      }
      if (cx !== null) out.push(Q, cx, cy, sx, sy);
      out.push(Z);
      start = end + 1;
    }
    return out;
  }
}

let MAC: string[] | null = null;
/** The 258 standard Macintosh glyph names of the post table. */
function MAC_GLYPHS(): string[] {
  return MAC ??= ('.notdef .null nonmarkingreturn space exclam quotedbl numbersign dollar percent ampersand quotesingle parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore grave a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde Adieresis Aring Ccedilla Eacute Ntilde Odieresis Udieresis aacute agrave acircumflex adieresis atilde aring ccedilla eacute egrave ecircumflex edieresis iacute igrave icircumflex idieresis ntilde oacute ograve ocircumflex odieresis otilde uacute ugrave ucircumflex udieresis dagger degree cent sterling section bullet paragraph germandbls registered copyright trademark acute dieresis notequal AE Oslash infinity plusminus lessequal greaterequal yen mu partialdiff summation product pi integral ordfeminine ordmasculine Omega ae oslash questiondown exclamdown logicalnot radical florin approxequal Delta guillemotleft guillemotright ellipsis nonbreakingspace Agrave Atilde Otilde OE oe endash emdash quotedblleft quotedblright quoteleft quoteright divide lozenge ydieresis Ydieresis fraction currency guilsinglleft guilsinglright fi fl daggerdbl periodcentered quotesinglbase quotedblbase perthousand Acircumflex Ecircumflex Aacute Edieresis Egrave Iacute Icircumflex Idieresis Igrave Oacute Ocircumflex apple Ograve Uacute Ucircumflex Ugrave dotlessi circumflex tilde macron breve dotaccent ring cedilla hungarumlaut ogonek caron Lslash lslash Scaron scaron Zcaron zcaron brokenbar Eth eth Yacute yacute Thorn thorn minus multiply onesuperior twosuperior threesuperior onehalf onequarter threequarters franc Gbreve gbreve Idotaccent Scedilla scedilla Cacute cacute Ccaron ccaron dcroat').split(' ');
}
