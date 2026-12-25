// PDF objects and the lexer/parser (ISO 32000-1 §7.2–7.3).

export class Name {
  private static all = new Map<string, Name>();
  readonly n: string;
  private constructor(n: string) { this.n = n }
  static of(n: string): Name {
    let x = Name.all.get(n);
    if (!x) Name.all.set(n, x = new Name(n));
    return x;
  }
}
export class Ref { readonly num: number; readonly gen: number; constructor(num: number, gen: number) { this.num = num; this.gen = gen } }
/** A string's bytes (literal or hex). */
export class Str { readonly b: Uint8Array; constructor(b: Uint8Array) { this.b = b } }
/** An operator in a content stream, or a bare keyword. */
export class Cmd { readonly op: string; constructor(op: string) { this.op = op } }
export class Dict {
  readonly m = new Map<string, Obj>();
  get(k: string): Obj | undefined { return this.m.get(k) }
  has(k: string) { return this.m.has(k) }
}
export class Stream {
  readonly dict: Dict; readonly raw: Uint8Array; readonly ref?: Ref;
  constructor(dict: Dict, raw: Uint8Array, ref?: Ref) { this.dict = dict; this.raw = raw; this.ref = ref }
}
export type Obj = null | boolean | number | Name | Str | Ref | Dict | Stream | Obj[] | Cmd;

export const isName = (o: unknown, n?: string): o is Name => o instanceof Name && (n == null || o.n === n);
export const num = (o: unknown, d = 0): number => typeof o === 'number' && isFinite(o) ? o : d;

/** Latin-1 text of bytes (names, keywords, PDFDocEncoding close enough for ASCII). */
export function latin1(b: Uint8Array, s = 0, e = b.length): string {
  let out = '';
  for (let i = s; i < e; i += 4096) out += String.fromCharCode(...b.subarray(i, Math.min(e, i + 4096)));
  return out;
}
/** A PDF text string: UTF-16BE with a BOM, UTF-8 with a BOM, else PDFDocEncoding (Latin-1 here). */
export function textOf(s: Obj | undefined): string {
  if (!(s instanceof Str)) return '';
  const b = s.b;
  if (b[0] === 0xfe && b[1] === 0xff) {
    let out = '';
    for (let i = 2; i + 1 < b.length; i += 2) out += String.fromCharCode((b[i] << 8) | b[i + 1]);
    return out;
  }
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return new TextDecoder().decode(b.subarray(3));
  return latin1(b);
}

// Character classes: 1 whitespace, 2 delimiter, 0 regular.
const CLS = new Uint8Array(256);
for (const c of [0, 9, 10, 12, 13, 32]) CLS[c] = 1;
for (const c of '()<>[]{}/%') CLS[c.charCodeAt(0)] = 2;
const isWs = (c: number) => CLS[c] === 1;
const isReg = (c: number) => CLS[c] === 0;
const hexv = (c: number) => c >= 48 && c <= 57 ? c - 48 : c >= 65 && c <= 70 ? c - 55 : c >= 97 && c <= 102 ? c - 87 : -1;

const END_ARRAY = new Cmd(']'), END_DICT = new Cmd('>>');

export class Lexer {
  readonly b: Uint8Array; p: number;
  constructor(b: Uint8Array, p = 0) { this.b = b; this.p = p }
  skipWs() {
    const b = this.b;
    while (this.p < b.length) {
      const c = b[this.p];
      if (isWs(c)) this.p++;
      else if (c === 37) { while (this.p < b.length && b[this.p] !== 10 && b[this.p] !== 13) this.p++ }
      else break;
    }
  }
  /** The next token: a number, a Name, a Str, a Cmd (keyword or delimiter), or undefined at the end. */
  token(): number | Name | Str | Cmd | boolean | null | undefined {
    this.skipWs();
    const b = this.b;
    if (this.p >= b.length) return undefined;
    const c = b[this.p];
    if (c === 47) { // /Name
      let s = '';
      this.p++;
      while (this.p < b.length && isReg(b[this.p])) {
        const x = b[this.p];
        if (x === 35 && this.p + 2 < b.length && hexv(b[this.p + 1]) >= 0 && hexv(b[this.p + 2]) >= 0) {
          s += String.fromCharCode(hexv(b[this.p + 1]) * 16 + hexv(b[this.p + 2])); this.p += 3;
        } else { s += String.fromCharCode(x); this.p++ }
      }
      return Name.of(s);
    }
    if (c === 40) return this.literal();
    if (c === 60) {
      if (b[this.p + 1] === 60) { this.p += 2; return new Cmd('<<') }
      return this.hex();
    }
    if (c === 62) { this.p += b[this.p + 1] === 62 ? 2 : 1; return END_DICT }
    if (c === 91 || c === 93 || c === 123 || c === 125) { this.p++; return c === 93 ? END_ARRAY : new Cmd(String.fromCharCode(c)) }
    if (c === 41) { this.p++; return this.token() } // stray ')'
    // A number or a keyword.
    const s0 = this.p;
    while (this.p < b.length && isReg(b[this.p])) this.p++;
    if (this.p === s0) { this.p++; return this.token() }
    const w = latin1(b, s0, this.p);
    const f = w.charCodeAt(0);
    if ((f >= 48 && f <= 57) || f === 43 || f === 45 || f === 46) {
      const n = parseNum(w);
      if (n !== null) return n;
    }
    if (w === 'true') return true;
    if (w === 'false') return false;
    if (w === 'null') return null;
    return new Cmd(w);
  }
  private literal(): Str {
    const b = this.b, out: number[] = [];
    let depth = 1;
    this.p++;
    while (this.p < b.length) {
      let c = b[this.p++];
      if (c === 40) depth++;
      else if (c === 41) { if (--depth === 0) break }
      else if (c === 92) {
        c = b[this.p++];
        switch (c) {
          case 110: c = 10; break; case 114: c = 13; break; case 116: c = 9; break;
          case 98: c = 8; break; case 102: c = 12; break;
          case 13: if (b[this.p] === 10) this.p++; continue;
          case 10: continue;
          default:
            if (c >= 48 && c <= 55) {
              let v = c - 48;
              for (let k = 0; k < 2 && b[this.p] >= 48 && b[this.p] <= 55; k++) v = v * 8 + b[this.p++] - 48;
              c = v & 255;
            }
        }
      }
      out.push(c);
    }
    return new Str(Uint8Array.from(out));
  }
  private hex(): Str {
    const b = this.b, out: number[] = [];
    let hi = -1;
    this.p++;
    while (this.p < b.length) {
      const c = b[this.p++];
      if (c === 62) break;
      const v = hexv(c);
      if (v < 0) continue;
      if (hi < 0) hi = v; else { out.push(hi * 16 + v); hi = -1 }
    }
    if (hi >= 0) out.push(hi * 16);
    return new Str(Uint8Array.from(out));
  }
}

function parseNum(w: string): number | null {
  // Tolerate "--5", "4.-2" and the like that real writers emit.
  let s = w.replace(/^[+-]+(?=[+-])/, '');
  if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return parseFloat(s);
  const m = /^[+-]?(\d*\.?\d*)/.exec(s);
  if (m && m[1] && m[1] !== '.') return parseFloat(m[0]) || 0;
  return null;
}

/** Resolves an indirect reference while parsing (a stream's /Length). */
export type Fetch = (r: Ref) => Obj;

export class Parser {
  private buf: (ReturnType<Lexer['token']>)[] = [];
  readonly lx: Lexer; readonly fetch?: Fetch;
  constructor(lx: Lexer, fetch?: Fetch) { this.lx = lx; this.fetch = fetch }
  private next() { return this.buf.length ? this.buf.shift() : this.lx.token() }
  private peek(i = 0) { while (this.buf.length <= i) this.buf.push(this.lx.token()); return this.buf[i] }
  /** The next object; refs are recognised ("1 0 R"); keywords come back as Cmd. */
  obj(): Obj | undefined {
    const t = this.next();
    if (t === undefined) return undefined;
    if (typeof t === 'number') {
      if (Number.isInteger(t) && t >= 0) {
        const a = this.peek(0), r = this.peek(1);
        if (typeof a === 'number' && Number.isInteger(a) && a >= 0 && r instanceof Cmd && r.op === 'R') { this.buf.splice(0, 2); return new Ref(t, a) }
      }
      return t;
    }
    if (t instanceof Cmd) {
      if (t.op === '[') {
        const arr: Obj[] = [];
        for (;;) {
          const pk = this.peek();
          if (pk === undefined) break;
          if (pk === END_ARRAY) { this.next(); break }
          if (pk === END_DICT) { this.next(); continue }
          const o = this.obj();
          if (o === undefined) break;
          arr.push(o);
        }
        return arr;
      }
      if (t.op === '<<') return this.dictBody();
      return t;
    }
    return t;
  }
  private dictBody(): Dict | Stream {
    const d = new Dict();
    for (;;) {
      const k = this.peek();
      if (k === undefined) break;
      if (k === END_DICT) { this.next(); break }
      if (!(k instanceof Name)) { this.next(); continue }
      this.next();
      const pk = this.peek();
      if (pk === END_DICT) { d.m.set(k.n, null); continue }
      const v = this.obj();
      if (v === undefined) break;
      d.m.set(k.n, v);
    }
    // A stream follows its dictionary in an indirect object.
    const s = this.peek();
    if (s instanceof Cmd && s.op === 'stream' && this.buf.length === 1) {
      this.buf.length = 0;
      return this.streamBody(d);
    }
    return d;
  }
  private streamBody(d: Dict): Stream {
    const lx = this.lx, b = lx.b;
    if (b[lx.p] === 13) lx.p++;
    if (b[lx.p] === 10) lx.p++;
    const start = lx.p;
    let len = d.get('Length');
    if (len instanceof Ref && this.fetch) { try { len = this.fetch(len) } catch { len = undefined } }
    let end = -1;
    if (typeof len === 'number' && len >= 0 && start + len <= b.length) {
      // Trust /Length only when "endstream" follows it.
      const q = new Lexer(b, start + len);
      q.skipWs();
      if (latin1(b, q.p, q.p + 9) === 'endstream') end = start + len;
    }
    if (end < 0) {
      end = findSeq(b, 'endstream', start);
      if (end < 0) end = b.length;
      let e = end;
      if (b[e - 1] === 10) e--;
      if (b[e - 1] === 13) e--;
      lx.p = end + 9;
      end = e;
    } else {
      lx.p = end;
      lx.skipWs();
      lx.p += 9;
    }
    return new Stream(d, b.subarray(start, end));
  }
}

/** Index of an ASCII sequence in bytes from start, or -1. */
export function findSeq(b: Uint8Array, s: string, start = 0, end = b.length): number {
  const c0 = s.charCodeAt(0), n = s.length;
  outer: for (let i = start; i <= end - n; i++) {
    if (b[i] !== c0) continue;
    for (let k = 1; k < n; k++) if (b[i + k] !== s.charCodeAt(k)) continue outer;
    return i;
  }
  return -1;
}
/** Last index of an ASCII sequence before end, or -1. */
export function findLast(b: Uint8Array, s: string, end = b.length): number {
  const n = s.length;
  outer: for (let i = end - n; i >= 0; i--) {
    for (let k = 0; k < n; k++) if (b[i + k] !== s.charCodeAt(k)) continue outer;
    return i;
  }
  return -1;
}
