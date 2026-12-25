// CMaps (Adobe TN 5099, 5014): character codes of composite fonts to CIDs,
// and ToUnicode maps of any font to text.
import { Lexer, Str, Cmd, Name, latin1 } from './obj.ts';

export interface CodeRange { bytes: number; lo: number; hi: number }

export class CMap {
  ranges: CodeRange[] = [];
  /** code -> CID (encoding CMaps) */
  cid = new Map<number, number>();
  cidRanges: [number, number, number, number][] = []; // lo hi cid bytes
  /** code -> text (ToUnicode) */
  uni = new Map<number, string>();
  vertical = false;
  identity = false;

  static identity(vertical = false): CMap {
    const c = new CMap();
    c.identity = true; c.vertical = vertical;
    c.ranges = [{ bytes: 2, lo: 0, hi: 0xffff }];
    return c;
  }

  static parse(data: Uint8Array): CMap {
    const c = new CMap();
    const lx = new Lexer(data);
    const toks: (number | Name | Str | Cmd | boolean | null)[] = [];
    const strNum = (s: Str) => { let v = 0; for (const b of s.b) v = v * 256 + b; return v };
    const utf16 = (s: Str) => { let o = ''; for (let i = 0; i + 1 < s.b.length; i += 2) o += String.fromCharCode((s.b[i] << 8) | s.b[i + 1]); if (s.b.length % 2) o += String.fromCharCode(s.b[s.b.length - 1]); return o };
    const inc = (s: string, k: number) => s.slice(0, -1) + String.fromCharCode(s.charCodeAt(s.length - 1) + k);
    for (;;) {
      const t = lx.token();
      if (t === undefined) break;
      if (t instanceof Cmd) {
        const op = t.op;
        if (op === 'endcodespacerange') {
          for (let i = 0; i + 1 < toks.length; i += 2) { const a = toks[i], b = toks[i + 1]; if (a instanceof Str && b instanceof Str) c.ranges.push({ bytes: a.b.length, lo: strNum(a), hi: strNum(b) }) }
        } else if (op === 'endcidrange') {
          for (let i = 0; i + 2 < toks.length; i += 3) { const a = toks[i], b = toks[i + 1], v = toks[i + 2]; if (a instanceof Str && b instanceof Str && typeof v === 'number') c.cidRanges.push([strNum(a), strNum(b), v, a.b.length]) }
        } else if (op === 'endcidchar') {
          for (let i = 0; i + 1 < toks.length; i += 2) { const a = toks[i], v = toks[i + 1]; if (a instanceof Str && typeof v === 'number') c.cid.set(strNum(a), v) }
        } else if (op === 'endbfchar') {
          for (let i = 0; i + 1 < toks.length; i += 2) { const a = toks[i], v = toks[i + 1]; if (a instanceof Str) c.uni.set(strNum(a), v instanceof Str ? utf16(v) : v instanceof Name ? v.n : '') }
        } else if (op === 'endbfrange') {
          for (let i = 0; i + 2 < toks.length; i += 3) {
            const a = toks[i], b = toks[i + 1], v = toks[i + 2];
            if (!(a instanceof Str) || !(b instanceof Str)) continue;
            const lo = strNum(a), hi = Math.min(strNum(b), lo + 65535);
            if (v instanceof Str) { const base = utf16(v); for (let k = 0; k <= hi - lo; k++) c.uni.set(lo + k, base ? inc(base, k) : '') }
            else if (Array.isArray(v)) { /* handled below */ }
          }
        } else if (op === 'usecmap') {
          const n = toks[toks.length - 1];
          if (n instanceof Name && /-V$/.test(n.n)) c.vertical = true;
        } else if (op === 'def') {
          const k = toks[toks.length - 2], v = toks[toks.length - 1];
          if (k instanceof Name && k.n === 'WMode' && v === 1) c.vertical = true;
        } else if (op === '[') {
          // bfrange with an array of destinations: lo hi [ <a> <b> ... ]
          const arr: Str[] = [];
          for (;;) { const x = lx.token(); if (x === undefined || (x instanceof Cmd && x.op === ']')) break; if (x instanceof Str) arr.push(x) }
          const b = toks[toks.length - 1], a = toks[toks.length - 2];
          if (a instanceof Str && b instanceof Str) { const lo = strNum(a); arr.forEach((s, k) => c.uni.set(lo + k, utf16(s))); toks.length -= 2; continue }
        }
        if (op.startsWith('end') || op === 'begincodespacerange' || op === 'begincidrange' || op === 'begincidchar' || op === 'beginbfchar' || op === 'beginbfrange') toks.length = 0;
        continue;
      }
      toks.push(t);
      if (toks.length > 300000) break;
    }
    if (!c.ranges.length) c.ranges = [{ bytes: 2, lo: 0, hi: 0xffff }];
    void latin1;
    return c;
  }

  /** Split a string's bytes into codes by the codespace ranges. */
  codes(b: Uint8Array): { code: number; bytes: number }[] {
    const out: { code: number; bytes: number }[] = [];
    const maxLen = Math.max(...this.ranges.map(r => r.bytes));
    for (let i = 0; i < b.length;) {
      let v = 0, hit = 0;
      for (let n = 1; n <= maxLen && i + n <= b.length; n++) {
        v = v * 256 + b[i + n - 1];
        if (this.ranges.some(r => r.bytes === n && v >= r.lo && v <= r.hi)) { hit = n; break }
      }
      if (!hit) {
        // No range matched: take the shortest range's length.
        const n = Math.min(...this.ranges.map(r => r.bytes), b.length - i);
        v = 0; for (let k = 0; k < n; k++) v = v * 256 + b[i + k];
        hit = n;
      }
      out.push({ code: v, bytes: hit });
      i += hit;
    }
    return out;
  }
  lookupCid(code: number, bytes: number): number {
    if (this.identity) return code;
    const d = this.cid.get(code);
    if (d !== undefined) return d;
    for (const [lo, hi, cid, n] of this.cidRanges) if (n === bytes && code >= lo && code <= hi) return cid + code - lo;
    return 0;
  }
}
