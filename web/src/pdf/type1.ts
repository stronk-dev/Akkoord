// Type 1 font programs (Adobe Type 1 Font Format): FontFile streams with a
// clear-text part and an eexec-encrypted private part of charstrings.
import { latin1 } from './obj.ts';
import { standardEncoding, type Encoding } from './glyphs.ts';
import { M, L, C, Z, type Path } from './path.ts';

function decrypt(b: Uint8Array, r: number, skip: number): Uint8Array {
  const out = new Uint8Array(Math.max(0, b.length - skip));
  for (let i = 0; i < b.length; i++) {
    const c = b[i], p = c ^ (r >> 8);
    r = ((c + r) * 52845 + 22719) & 0xffff;
    if (i >= skip) out[i - skip] = p;
  }
  return out;
}
const isHex = (c: number) => (c >= 48 && c <= 57) || (c >= 65 && c <= 70) || (c >= 97 && c <= 102);

export class Type1 {
  encoding: Encoding | null = null;
  fontMatrix = [0.001, 0, 0, 0.001, 0, 0];
  readonly glyphs = new Map<string, Uint8Array>();
  private subrs: Uint8Array[] = [];
  private cache = new Map<string, Path>();

  constructor(b: Uint8Array, len1 = 0) {
    // PFB segments, if any.
    if (b[0] === 0x80 && b[1] === 1) {
      const parts: Uint8Array[] = [];
      let p = 0, first = 0;
      while (p + 6 <= b.length && b[p] === 0x80 && b[p + 1] !== 3) {
        const n = b[p + 2] | (b[p + 3] << 8) | (b[p + 4] << 16) | (b[p + 5] << 24);
        parts.push(b.subarray(p + 6, p + 6 + n));
        if (!first) first = n;
        p += 6 + n;
      }
      const all = new Uint8Array(parts.reduce((s, x) => s + x.length, 0));
      let o = 0; for (const x of parts) { all.set(x, o); o += x.length }
      b = all; len1 = first;
    }
    let clearEnd = len1 > 0 && len1 < b.length ? len1 : -1;
    const ee = latin1(b, 0, Math.min(b.length, clearEnd > 0 ? clearEnd + 20 : b.length)).indexOf('eexec');
    if (clearEnd < 0 || ee > 0 && ee + 5 <= b.length && Math.abs(ee + 5 - clearEnd) > 2) clearEnd = ee >= 0 ? ee + 5 : b.length;
    const clear = latin1(b, 0, Math.min(clearEnd, b.length));
    this.readClear(clear);
    let enc = b.subarray(clearEnd);
    let s = 0;
    while (s < enc.length && (enc[s] === 10 || enc[s] === 13 || enc[s] === 32 || enc[s] === 9)) s++;
    enc = enc.subarray(s);
    if (enc.length >= 4 && isHex(enc[0]) && isHex(enc[1]) && isHex(enc[2]) && isHex(enc[3])) {
      const bytes: number[] = [];
      let hi = -1;
      for (const c of enc) {
        if (!isHex(c)) { if (c > 32) break; continue }
        const v = c <= 57 ? c - 48 : (c | 32) - 87;
        if (hi < 0) hi = v; else { bytes.push(hi * 16 + v); hi = -1 }
      }
      enc = Uint8Array.from(bytes);
    }
    this.readPrivate(decrypt(enc, 55665, 4));
  }

  private readClear(s: string) {
    const fm = /\/FontMatrix\s*\[([^\]]*)\]/.exec(s);
    if (fm) { const v = fm[1].trim().split(/\s+/).map(Number); if (v.length === 6 && v.every(isFinite)) this.fontMatrix = v }
    if (/\/Encoding\s+StandardEncoding/.test(s)) this.encoding = standardEncoding().slice();
    else {
      const e: Encoding = new Array(256);
      const re = /dup\s+(\d+)\s*\/([^\s/\[\]{}()<>]+)\s+put/g;
      let m: RegExpExecArray | null, any = false;
      while ((m = re.exec(s))) { const c = +m[1]; if (c < 256) { e[c] = m[2]; any = true } }
      if (any) this.encoding = e;
    }
  }

  private readPrivate(p: Uint8Array) {
    const text = latin1(p);
    const lm = /\/lenIV\s+(-?\d+)/.exec(text);
    const lenIV = lm ? +lm[1] : 4;
    const cs = (start: number, n: number) => { const raw = p.subarray(start, start + n); return lenIV < 0 ? raw : decrypt(raw, 4330, lenIV) };
    // Subrs: "dup i n RD <n bytes>".
    const sub = /\/Subrs\s+(\d+)/.exec(text);
    let pos = 0;
    if (sub) {
      const re = /dup\s+(\d+)\s+(\d+)\s+(\S+)\s/g;
      re.lastIndex = sub.index;
      const end = text.indexOf('/CharStrings', sub.index);
      let m: RegExpExecArray | null;
      while ((m = re.exec(text)) && (end < 0 || m.index < end)) {
        const i = +m[1], n = +m[2], start = m.index + m[0].length;
        this.subrs[i] = cs(start, n);
        re.lastIndex = start + n;
        pos = start + n;
      }
    }
    const csi = text.indexOf('/CharStrings', pos);
    if (csi < 0) return;
    const re = /\/([^\s/\[\]{}()<>]+)\s+(\d+)\s+(\S+)\s/g;
    re.lastIndex = text.indexOf('begin', csi) + 5;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      const n = +m[2], start = m.index + m[0].length;
      if (start + n > p.length) break;
      this.glyphs.set(m[1], cs(start, n));
      re.lastIndex = start + n;
    }
  }

  outline(name: string): Path {
    const hit = this.cache.get(name);
    if (hit) return hit;
    let path: Path = [];
    try { path = this.run(name, 0) } catch { /* damaged */ }
    this.cache.set(name, path);
    return path;
  }
  has(name: string) { return this.glyphs.has(name) }

  private run(name: string, depth: number): Path {
    const code = this.glyphs.get(name);
    if (!code) return [];
    const out: Path = [];
    const st: number[] = [], ps: number[] = [];
    let x = 0, y = 0, sbx = 0, open = false, flex: number[][] | null = null;
    const moveTo = () => { if (open) out.push(Z); out.push(M, x, y); open = true };
    const lineTo = () => { if (!open) { out.push(M, x, y); open = true } else out.push(L, x, y) };
    const curve = (a: number, b: number, c: number, d: number, e: number, f: number) => {
      const x1 = x + a, y1 = y + b, x2 = x1 + c, y2 = y1 + d; x = x2 + e; y = y2 + f;
      if (!open) { out.push(M, x1 - a, y1 - b); open = true }
      out.push(C, x1, y1, x2, y2, x, y);
    };
    let calls = 0;
    const exec = (cs: Uint8Array): boolean => {
      if (++calls > 2000) return true;
      for (let p = 0; p < cs.length;) {
        const v = cs[p++];
        if (v >= 32) {
          if (v <= 246) st.push(v - 139);
          else if (v <= 250) st.push((v - 247) * 256 + cs[p++] + 108);
          else if (v <= 254) st.push(-(v - 251) * 256 - cs[p++] - 108);
          else { st.push((cs[p] << 24) | (cs[p + 1] << 16) | (cs[p + 2] << 8) | cs[p + 3]); p += 4 }
          continue;
        }
        switch (v) {
          case 13: sbx = st[0]; x = st[0]; y = 0; st.length = 0; break; // hsbw
          case 21: x += st[0]; y += st[1]; if (flex) flex.push([x, y]); else moveTo(); st.length = 0; break;
          case 22: x += st[0]; if (flex) flex.push([x, y]); else moveTo(); st.length = 0; break;
          case 4: y += st[0]; if (flex) flex.push([x, y]); else moveTo(); st.length = 0; break;
          case 5: x += st[0]; y += st[1]; lineTo(); st.length = 0; break;
          case 6: x += st[0]; lineTo(); st.length = 0; break;
          case 7: y += st[0]; lineTo(); st.length = 0; break;
          case 8: curve(st[0], st[1], st[2], st[3], st[4], st[5]); st.length = 0; break;
          case 30: curve(0, st[0], st[1], st[2], st[3], 0); st.length = 0; break;
          case 31: curve(st[0], 0, st[1], st[2], 0, st[3]); st.length = 0; break;
          case 9: if (open) out.push(Z); open = false; st.length = 0; break;
          case 10: { const n = st.pop()!; const s = this.subrs[n]; if (s && exec(s)) return true; break }
          case 11: return false;
          case 14: if (open) out.push(Z); open = false; return true;
          case 1: case 3: st.length = 0; break;
          case 12: {
            const e = cs[p++];
            switch (e) {
              case 7: sbx = st[0]; x = st[0]; y = st[1]; st.length = 0; break; // sbw
              case 6: { // seac
                const [asb, adx, ady, bc, ac] = st; st.length = 0;
                const std = standardEncoding();
                if (depth < 2) {
                  out.push(...this.run(std[bc] ?? '', depth + 1));
                  const acc = this.run(std[ac] ?? '', depth + 1), dx = adx - asb + sbx, dy = ady;
                  for (let i = 0; i < acc.length;) { const op = acc[i++]; out.push(op); const k = op === Z ? 0 : op === C ? 3 : 1; for (let j = 0; j < k; j++) out.push(acc[i++] + dx - sbx + sbx, acc[i++] + dy) }
                }
                open = false;
                return true;
              }
              case 12: { const b2 = st.pop()!, a2 = st.pop()!; st.push(a2 / (b2 || 1)); break }
              case 16: { // callothersubr
                const n = st.pop()!, k = st.pop()!;
                const args = st.splice(Math.max(0, st.length - k), k);
                if (n === 1) { flex = [] }
                else if (n === 2) { /* a flex point follows */ }
                else if (n === 0 && flex) {
                  const f = flex; flex = null;
                  if (f.length >= 7) {
                    const p1 = f[1], p2 = f[2], p3 = f[3], p4 = f[4], p5 = f[5], p6 = f[6];
                    if (!open) { out.push(M, f[0][0], f[0][1]); open = true }
                    out.push(C, p1[0], p1[1], p2[0], p2[1], p3[0], p3[1], C, p4[0], p4[1], p5[0], p5[1], p6[0], p6[1]);
                    x = p6[0]; y = p6[1];
                  }
                  ps.push(y, x);
                } else if (n === 3) ps.push(3);
                else for (let i = args.length - 1; i >= 0; i--) ps.push(args[i]);
                break;
              }
              case 17: st.push(ps.length ? ps.pop()! : 0); break; // pop
              case 33: x = st[0]; y = st[1]; st.length = 0; break; // setcurrentpoint
              default: st.length = 0;
            }
            break;
          }
          default: st.length = 0;
        }
      }
      return false;
    };
    exec(code);
    if (open) out.push(Z);
    return out;
  }
}
