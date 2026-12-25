// CFF font programs (Adobe TN 5176) with Type 2 charstrings (TN 5177):
// FontFile3 /Type1C and /CIDFontType0C, and the CFF table of OpenType fonts.
import { cffStandardStrings, standardEncoding } from './glyphs.ts';
import { M, L, C, Z, type Path } from './path.ts';

interface Index { count: number; get(i: number): Uint8Array }
function index(b: Uint8Array, p: number): [Index, number] {
  const count = (b[p] << 8) | b[p + 1];
  if (!count) return [{ count: 0, get: () => new Uint8Array(0) }, p + 2];
  const os = b[p + 2];
  const off = (i: number) => { let v = 0; const q = p + 3 + i * os; for (let k = 0; k < os; k++) v = v * 256 + b[q + k]; return v };
  const data = p + 3 + (count + 1) * os - 1;
  const end = data + off(count);
  return [{ count, get: (i: number) => i < 0 || i >= count ? new Uint8Array(0) : b.subarray(data + off(i), data + off(i + 1)) }, end];
}
type DictV = Map<number, number[]>;
function dict(b: Uint8Array): DictV {
  const d: DictV = new Map();
  let ops: number[] = [];
  for (let p = 0; p < b.length;) {
    const c = b[p];
    if (c <= 21) {
      let op = c; p++;
      if (c === 12) op = 1200 + b[p++];
      d.set(op, ops); ops = [];
    } else if (c === 28) { ops.push(((b[p + 1] << 24) | (b[p + 2] << 16)) >> 16); p += 3 }
    else if (c === 29) { ops.push((b[p + 1] << 24) | (b[p + 2] << 16) | (b[p + 3] << 8) | b[p + 4]); p += 5 }
    else if (c === 30) {
      let s = ''; p++;
      const nib = '0123456789.EE?-';
      outer: for (;;) {
        const x = b[p++];
        for (const n of [x >> 4, x & 15]) {
          if (n === 15) break outer;
          s += n === 12 ? 'E-' : nib[n];
        }
      }
      ops.push(parseFloat(s) || 0);
    } else if (c >= 32 && c <= 246) { ops.push(c - 139); p++ }
    else if (c >= 247 && c <= 250) { ops.push((c - 247) * 256 + b[p + 1] + 108); p += 2 }
    else if (c >= 251 && c <= 254) { ops.push(-(c - 251) * 256 - b[p + 1] - 108); p += 2 }
    else p++;
  }
  return d;
}
const bias = (n: number) => n < 1240 ? 107 : n < 33900 ? 1131 : 32768;

interface Priv { subrs: Index; dflt: number; nominal: number }

export class CFF {
  /** Glyph id by glyph name (name-keyed fonts). */
  byName = new Map<string, number>();
  /** Glyph id by CID (CID-keyed fonts). */
  byCid: Map<number, number> | null = null;
  /** The font's own encoding: code -> glyph id (name-keyed fonts). */
  encoding = new Map<number, number>();
  fontMatrix = [0.001, 0, 0, 0.001, 0, 0];
  nGlyphs = 0;
  private charStrings!: Index;
  private gsubrs!: Index;
  private priv: Priv = { subrs: { count: 0, get: () => new Uint8Array(0) }, dflt: 0, nominal: 0 };
  private fdPrivs: Priv[] = [];
  private fdSelect: ((g: number) => number) | null = null;
  private cache = new Map<number, Path>();
  private strings!: Index;

  readonly b: Uint8Array;
  constructor(b: Uint8Array) {
    this.b = b;
    let p = b[2];
    const [, a] = index(b, p);
    const [tops, c] = index(b, a);
    const [strings, d] = index(b, c);
    const [gsubrs] = index(b, d);
    this.strings = strings; this.gsubrs = gsubrs;
    const top = dict(tops.get(0));
    const fm = top.get(1207);
    if (fm?.length === 6) this.fontMatrix = fm;
    const csOff = top.get(17)?.[0] ?? 0;
    [this.charStrings] = index(b, csOff);
    this.nGlyphs = this.charStrings.count;
    const pv = top.get(18);
    if (pv?.length === 2) this.priv = this.readPriv(pv[1], pv[0]);
    const cid = top.has(1230);
    const csetOff = top.get(15)?.[0] ?? 0;
    const sids = this.charset(csetOff);
    if (cid) {
      this.byCid = new Map();
      sids.forEach((cidv, g) => this.byCid!.set(cidv, g));
      const fda = top.get(1236)?.[0], fds = top.get(1237)?.[0];
      if (fda) {
        const [fdi] = index(b, fda);
        for (let i = 0; i < fdi.count; i++) {
          const fd = dict(fdi.get(i)), pp = fd.get(18);
          this.fdPrivs.push(pp?.length === 2 ? this.readPriv(pp[1], pp[0]) : this.priv);
        }
      }
      if (fds !== undefined) this.fdSelect = this.readFdSelect(fds);
    } else {
      sids.forEach((sid, g) => { const n = this.sid(sid); if (!this.byName.has(n)) this.byName.set(n, g) });
      const enc = top.get(16)?.[0] ?? 0;
      this.readEncoding(enc, sids);
    }
  }
  private sid(s: number): string {
    const std = cffStandardStrings();
    if (s < std.length) return std[s];
    return String.fromCharCode(...this.strings.get(s - std.length));
  }
  private readPriv(off: number, size: number): Priv {
    const d = dict(this.b.subarray(off, off + size));
    const so = d.get(19)?.[0];
    const subrs = so ? index(this.b, off + so)[0] : { count: 0, get: () => new Uint8Array(0) };
    return { subrs, dflt: d.get(20)?.[0] ?? 0, nominal: d.get(21)?.[0] ?? 0 };
  }
  /** Glyph id -> SID (or CID). */
  private charset(off: number): number[] {
    const n = this.nGlyphs, out = [0];
    const b = this.b;
    if (off === 0) { for (let g = 1; g < n; g++) out.push(g); return out } // ISOAdobe: SID = gid
    if (off <= 2) { for (let g = 1; g < n; g++) out.push(g); return out }
    const fmt = b[off];
    let p = off + 1;
    if (fmt === 0) { while (out.length < n) { out.push((b[p] << 8) | b[p + 1]); p += 2 } }
    else {
      while (out.length < n && p < b.length) {
        const first = (b[p] << 8) | b[p + 1];
        const left = fmt === 1 ? b[p + 2] : (b[p + 2] << 8) | b[p + 3];
        p += fmt === 1 ? 3 : 4;
        for (let k = 0; k <= left && out.length < n; k++) out.push(first + k);
      }
    }
    return out;
  }
  private readEncoding(off: number, sids: number[]) {
    const b = this.b;
    if (off <= 1) {
      // Standard (0) or Expert (1): by glyph name.
      if (off === 0) standardEncoding().forEach((n, code) => { if (n) { const g = this.byName.get(n); if (g !== undefined) this.encoding.set(code, g) } });
      return;
    }
    const fmt = b[off] & 0x7f, sup = b[off] & 0x80;
    let p = off + 1;
    if (fmt === 0) { const n = b[p++]; for (let g = 1; g <= n; g++) this.encoding.set(b[p++], g) }
    else if (fmt === 1) {
      const n = b[p++];
      let g = 1;
      for (let r = 0; r < n; r++) { const first = b[p], left = b[p + 1]; p += 2; for (let k = 0; k <= left; k++) this.encoding.set(first + k, g++) }
    }
    if (sup) {
      const n = b[p++];
      for (let k = 0; k < n; k++) {
        const code = b[p], sid = (b[p + 1] << 8) | b[p + 2]; p += 3;
        const g = sids.indexOf(sid);
        if (g >= 0) this.encoding.set(code, g);
      }
    }
  }
  private readFdSelect(off: number): (g: number) => number {
    const b = this.b, fmt = b[off];
    if (fmt === 0) return g => b[off + 1 + g] ?? 0;
    const n = (b[off + 1] << 8) | b[off + 2];
    const ranges: [number, number][] = [];
    for (let i = 0; i < n; i++) { const q = off + 3 + 3 * i; ranges.push([(b[q] << 8) | b[q + 1], b[q + 2]]) }
    return g => { let fd = 0; for (const [first, f] of ranges) { if (first > g) break; fd = f } return fd };
  }

  outline(gid: number): Path {
    const hit = this.cache.get(gid);
    if (hit) return hit;
    let path: Path = [];
    try { path = this.run(gid) } catch { /* damaged charstring */ }
    this.cache.set(gid, path);
    return path;
  }

  private run(gid: number, seac = 0): Path {
    const cs = this.charStrings.get(gid);
    if (!cs.length) return [];
    const priv = this.fdSelect ? this.fdPrivs[this.fdSelect(gid)] ?? this.priv : this.priv;
    const out: Path = [];
    const st: number[] = [];
    let x = 0, y = 0, stems = 0, open = false, haveWidth = false;
    const trans: number[] = [];
    const lbias = bias(priv.subrs.count), gbias = bias(this.gsubrs.count);
    const move = (dx: number, dy: number) => { if (open) out.push(Z); x += dx; y += dy; out.push(M, x, y); open = true };
    const line = (dx: number, dy: number) => { x += dx; y += dy; out.push(L, x, y) };
    const curve = (a: number, b: number, c: number, d: number, e: number, f: number) => {
      const x1 = x + a, y1 = y + b, x2 = x1 + c, y2 = y1 + d; x = x2 + e; y = y2 + f;
      out.push(C, x1, y1, x2, y2, x, y);
    };
    const width = (even: boolean) => { if (!haveWidth) { if (st.length % 2 === (even ? 1 : 0)) st.shift(); haveWidth = true } };
    let depth = 0;
    const exec = (code: Uint8Array): boolean => {
      if (++depth > 12) return true;
      for (let p = 0; p < code.length;) {
        const v = code[p++];
        if (v >= 32 || v === 28) {
          if (v === 28) { st.push(((code[p] << 24) | (code[p + 1] << 16)) >> 16); p += 2 }
          else if (v <= 246) st.push(v - 139);
          else if (v <= 250) st.push((v - 247) * 256 + code[p++] + 108);
          else if (v <= 254) st.push(-(v - 251) * 256 - code[p++] - 108);
          else { st.push(((code[p] << 24) | (code[p + 1] << 16) | (code[p + 2] << 8) | code[p + 3]) / 65536); p += 4 }
          continue;
        }
        switch (v) {
          case 1: case 3: case 18: case 23: // stems
            width(true); stems += st.length >> 1; st.length = 0; break;
          case 19: case 20: // hintmask, cntrmask
            width(true); stems += st.length >> 1; st.length = 0; p += (stems + 7) >> 3; break;
          case 21: width(true); move(st[0], st[1]); st.length = 0; break;
          case 22: width(false); move(st[0], 0); st.length = 0; break;
          case 4: width(false); move(0, st[0]); st.length = 0; break;
          case 5: for (let i = 0; i + 1 < st.length; i += 2) line(st[i], st[i + 1]); st.length = 0; break;
          case 6: case 7: {
            let h = v === 6;
            for (let i = 0; i < st.length; i++) { if (h) line(st[i], 0); else line(0, st[i]); h = !h }
            st.length = 0; break;
          }
          case 8: for (let i = 0; i + 5 < st.length; i += 6) curve(st[i], st[i + 1], st[i + 2], st[i + 3], st[i + 4], st[i + 5]); st.length = 0; break;
          case 24: { let i = 0; for (; i + 7 < st.length; i += 6) curve(st[i], st[i + 1], st[i + 2], st[i + 3], st[i + 4], st[i + 5]); line(st[i], st[i + 1]); st.length = 0; break }
          case 25: { let i = 0; for (; i + 7 < st.length; i += 2) line(st[i], st[i + 1]); curve(st[i], st[i + 1], st[i + 2], st[i + 3], st[i + 4], st[i + 5]); st.length = 0; break }
          case 26: { let i = 0, dx1 = 0; if (st.length % 2) dx1 = st[i++]; for (; i + 3 < st.length; i += 4) { curve(dx1, st[i], st[i + 1], st[i + 2], 0, st[i + 3]); dx1 = 0 } st.length = 0; break }
          case 27: { let i = 0, dy1 = 0; if (st.length % 2) dy1 = st[i++]; for (; i + 3 < st.length; i += 4) { curve(st[i], dy1, st[i + 1], st[i + 2], st[i + 3], 0); dy1 = 0 } st.length = 0; break }
          case 30: case 31: {
            let h = v === 31;
            for (let i = 0; i + 3 < st.length; i += 4) {
              const last = i + 8 > st.length ? (st.length - i === 5 ? st[i + 4] : 0) : 0;
              if (h) curve(st[i], 0, st[i + 1], st[i + 2], last, st[i + 3]);
              else curve(0, st[i], st[i + 1], st[i + 2], st[i + 3], last);
              h = !h;
            }
            st.length = 0; break;
          }
          case 10: case 29: {
            const n = st.pop()! + (v === 10 ? lbias : gbias);
            const sub = v === 10 ? priv.subrs.get(n) : this.gsubrs.get(n);
            if (exec(sub)) return true;
            break;
          }
          case 11: depth--; return false;
          case 14: {
            width(true);
            if (st.length >= 4 && !seac) {
              // endchar with accent (seac): adx ady bchar achar.
              const [adx, ady, bc, ac] = st.slice(-4);
              const std = standardEncoding();
              const g1 = this.byName.get(std[bc] ?? ''), g2 = this.byName.get(std[ac] ?? '');
              if (g1 !== undefined) out.push(...this.run(g1, 1));
              if (g2 !== undefined) { const acc = this.run(g2, 1); for (let i = 0; i < acc.length;) { const op = acc[i++]; out.push(op); const k = op === Z ? 0 : op === C ? 3 : 1; for (let j = 0; j < k; j++) { out.push(acc[i++] + adx, acc[i++] + ady) } } }
              st.length = 0; open = false;
              return true;
            }
            if (open) out.push(Z);
            open = false;
            return true;
          }
          case 12: {
            const e = code[p++];
            const s = st;
            switch (e) {
              case 35: curve(s[0], s[1], s[2], s[3], s[4], s[5]); curve(s[6], s[7], s[8], s[9], s[10], s[11]); break;
              case 34: { const y0 = y; curve(s[0], 0, s[1], s[2], s[3], 0); curve(s[4], 0, s[5], y0 - y, s[6], 0); break }
              case 36: { const y0 = y; curve(s[0], s[1], s[2], s[3], s[4], 0); curve(s[5], 0, s[6], s[7], s[8], y0 - y - s[7]); break }
              case 37: {
                const x0 = x, y0 = y;
                let dx = 0, dy = 0;
                for (let i = 0; i < 10; i += 2) { dx += s[i]; dy += s[i + 1] }
                const lastX = Math.abs(dx) > Math.abs(dy);
                curve(s[0], s[1], s[2], s[3], s[4], s[5]);
                const ex = lastX ? s[10] : x0 - (x + s[6] + s[8]), ey = lastX ? y0 - (y + s[7] + s[9]) : s[10];
                curve(s[6], s[7], s[8], s[9], ex, ey);
                break;
              }
              case 3: st.push(st.pop()! && st.pop()! ? 1 : 0); break;
              case 4: { const b2 = st.pop()!, a2 = st.pop()!; st.push(a2 || b2 ? 1 : 0); break }
              case 5: st.push(st.pop()! ? 0 : 1); break;
              case 9: st.push(Math.abs(st.pop()!)); break;
              case 10: st.push(st.pop()! + st.pop()!); break;
              case 11: { const b2 = st.pop()!; st.push(st.pop()! - b2); break }
              case 12: { const b2 = st.pop()!; st.push(st.pop()! / (b2 || 1)); break }
              case 14: st.push(-st.pop()!); break;
              case 15: st.push(st.pop()! === st.pop()! ? 1 : 0); break;
              case 18: st.pop(); break;
              case 20: { const i = st.pop()!; trans[i] = st.pop()!; break }
              case 21: st.push(trans[st.pop()!] ?? 0); break;
              case 22: { const v2 = st.pop()!, v1 = st.pop()!, s2 = st.pop()!, s1 = st.pop()!; st.push(v1 <= v2 ? s1 : s2); break }
              case 23: st.push(0.5); break;
              case 24: st.push(st.pop()! * st.pop()!); break;
              case 26: st.push(Math.sqrt(Math.abs(st.pop()!))); break;
              case 27: st.push(st[st.length - 1]); break;
              case 28: { const b2 = st.pop()!, a2 = st.pop()!; st.push(b2, a2); break }
              case 29: { const i = st.pop()!; st.push(st[st.length - 1 - Math.max(0, i)]); break }
              case 30: {
                const j = st.pop()!, n = st.pop()!;
                if (n > 0 && n <= st.length) { const part = st.splice(st.length - n, n); const k = ((j % n) + n) % n; st.push(...part.slice(n - k), ...part.slice(0, n - k)) }
                break;
              }
              default: break;
            }
            if (e === 34 || e === 35 || e === 36 || e === 37) st.length = 0;
            break;
          }
          default: st.length = 0;
        }
      }
      depth--;
      return false;
    };
    exec(cs);
    if (open) out.push(Z);
    return out;
  }
}
