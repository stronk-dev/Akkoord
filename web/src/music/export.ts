// Condensed export of a session recording, pure: what to keep (a range minus
// the skips), the time maps between the whole and the condensed timeline, a
// streaming "condenser" that cuts decoded blocks to the kept spans with short
// fades at every cut (no clicks), and 16-bit WAV writing. The browser side
// (decoding, encoding, upload) is web/src/app/recexport.ts.

export interface Span { start: number; end: number }

const round = (v: number) => Math.round(v * 1000) / 1000;

/** The parts of [from, to] outside the skips, each at least minKeep seconds long. */
export function keepSpans(skips: Span[], from: number, to: number, minKeep = 0.05): Span[] {
  const out: Span[] = [];
  let t = from;
  for (const s of [...skips].sort((a, b) => a.start - b.start)) {
    if (s.end <= t || s.start >= to) continue;
    if (s.start - t >= minKeep) out.push({ start: round(t), end: round(s.start) });
    t = Math.max(t, s.end);
  }
  if (to - t >= minKeep) out.push({ start: round(t), end: round(to) });
  return out;
}

/** Total length of spans. */
export const lengthOf = (spans: Span[]) => spans.reduce((a, s) => a + s.end - s.start, 0);

/** What a condensed file of the whole recording leaves out: the complement of the kept spans in [0, duration]. */
export function cutsOf(keeps: Span[], duration: number): Span[] {
  const out: Span[] = [];
  let t = 0;
  for (const k of keeps) { if (k.start - t > 1e-6) out.push({ start: round(t), end: round(k.start) }); t = k.end }
  if (duration - t > 1e-6) out.push({ start: round(t), end: round(duration) });
  return out;
}

/** Whole-recording time -> condensed time. Inside a cut: where the audio after it starts. */
export function toShort(t: number, cuts: Span[]): number {
  let gone = 0;
  for (const c of cuts) {
    if (t >= c.end) gone += c.end - c.start;
    else if (t > c.start) return c.start - gone;
    else break;
  }
  return t - gone;
}

/** Condensed time -> whole-recording time. A cut point maps to the end of the cut. */
export function toLong(t: number, cuts: Span[]): number {
  let out = t;
  for (const c of cuts) {
    if (out >= c.start) out += c.end - c.start;
    else break;
  }
  return out;
}

/** Gain (0..1) at time t inside span: linear fades of `fade` seconds at the ends that are cuts. */
export function gainAt(t: number, span: Span, fadeIn: boolean, fadeOut: boolean, fade = 0.02): number {
  const f = Math.min(fade, (span.end - span.start) / 2);
  if (f <= 0) return 1;
  let g = 1;
  if (fadeIn) g = Math.min(g, (t - span.start) / f);
  if (fadeOut) g = Math.min(g, (span.end - t) / f);
  return Math.max(0, Math.min(1, g));
}

/**
 * Cuts a stream of decoded blocks (contiguous, from a known start time) to the
 * kept spans, with fades at the cuts. Positions are in samples at `rate`, so
 * the output has exactly the length of the kept spans (finish() pads the last
 * few samples a decoder may have lost).
 */
export class Condenser {
  spans: { a: number; b: number; fin: boolean; fout: boolean; span: Span }[];
  pos = 0; // absolute sample index of the next input sample
  emitted = 0;
  total: number;
  keeps: Span[];
  rate: number;
  channels: number;
  fade: number;
  constructor(keeps: Span[], rate: number, channels: number, duration: number, fade = 0.02) {
    this.keeps = keeps; this.rate = rate; this.channels = channels; this.fade = fade;
    this.spans = keeps.map(s => ({
      a: Math.round(s.start * rate), b: Math.round(s.end * rate),
      fin: s.start > 0.001, fout: s.end < duration - 0.001, span: s,
    }));
    this.total = this.spans.reduce((n, s) => n + s.b - s.a, 0);
  }
  /** Where decoding has to start: the first kept sample. */
  get from() { return this.spans.length ? this.spans[0].span.start : 0 }
  /** Where decoding may stop. */
  get to() { return this.spans.length ? this.spans[this.spans.length - 1].span.end : 0 }
  /** Restart the input position (decoding resumed at time t, e.g. after seeking). */
  seek(t: number) { this.pos = Math.round(t * this.rate) }
  get done() { return this.emitted >= this.total }
  hi = -1; // absolute index up to which output was given (exclusive); -1: nothing yet
  /**
   * Feed one block (one Float32Array per channel), optionally saying at what
   * time it starts; returns the kept, faded pieces. Blocks that overlap what
   * was given are trimmed, small gaps inside a kept span (a decoder that lost
   * a few samples) become silence, so the output stays on the original clock.
   */
  push(chs: Float32Array[], t0?: number): Float32Array[][] {
    if (t0 !== undefined) this.seek(t0);
    const n = chs[0]?.length ?? 0, p0 = this.pos, out: Float32Array[][] = [];
    this.pos += n;
    for (const s of this.spans) {
      if (this.emitted >= this.total) break;
      let a = Math.max(s.a, p0, this.hi), b = Math.min(s.b, p0 + n);
      // a gap inside this span since the last output: fill it (up to half a second)
      const from = Math.max(s.a, this.hi);
      if (this.hi >= 0 && from < a && a < s.b && b > a && a - from <= this.rate / 2) {
        const gap = Math.min(a - from, this.total - this.emitted);
        out.push(Array.from({ length: this.channels }, () => new Float32Array(gap)));
        this.emitted += gap; this.hi = a;
      }
      if (b <= a) continue;
      const piece = chs.map(c => c.slice(a - p0, b - p0));
      if (s.fin || s.fout) for (let i = a; i < b; i++) {
        const g = gainAt(i / this.rate, s.span, s.fin, s.fout, this.fade);
        if (g < 1) for (const c of piece) c[i - a] *= g;
      }
      const len = Math.min(b - a, this.total - this.emitted);
      if (len <= 0) break;
      out.push(len < b - a ? piece.map(c => c.subarray(0, len)) : piece);
      this.emitted += len; this.hi = a + len;
    }
    return out;
  }
  /** Silence to reach the exact length (at most `max` seconds; a decoder may drop a few samples at the end). */
  finish(max = 1): Float32Array[] | null {
    const miss = this.total - this.emitted;
    if (miss <= 0 || miss > max * this.rate) return null;
    this.emitted = this.total;
    return Array.from({ length: this.channels }, () => new Float32Array(miss));
  }
}

/** Downmix or keep: n output channels from the decoded ones. */
export function mixTo(chs: Float32Array[], n: number): Float32Array[] {
  if (chs.length === n) return chs;
  if (n === 1) {
    const out = new Float32Array(chs[0].length);
    for (const c of chs) for (let i = 0; i < out.length; i++) out[i] += c[i] / chs.length;
    return [out];
  }
  return Array.from({ length: n }, (_, k) => chs[Math.min(k, chs.length - 1)]);
}

/** Interleave and quantise to 16-bit PCM (clipped, little-endian bytes). */
export function toPCM16(chs: Float32Array[]): Uint8Array {
  const n = chs[0]?.length ?? 0, C = chs.length, out = new Uint8Array(n * C * 2), v = new DataView(out.buffer);
  for (let i = 0; i < n; i++) for (let c = 0; c < C; c++) {
    const x = Math.max(-1, Math.min(1, chs[c][i]));
    v.setInt16((i * C + c) * 2, Math.round(x < 0 ? x * 32768 : x * 32767), true);
  }
  return out;
}

/** A 44-byte header for 16-bit PCM WAV with `frames` sample frames. */
export function wavHeader(frames: number, rate: number, channels: number): Uint8Array {
  const data = frames * channels * 2, b = new Uint8Array(44), v = new DataView(b.buffer);
  const tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) b[o + i] = s.charCodeAt(i) };
  tag(0, 'RIFF'); v.setUint32(4, 36 + data, true); tag(8, 'WAVE');
  tag(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, channels, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * channels * 2, true); v.setUint16(32, channels * 2, true); v.setUint16(34, 16, true);
  tag(36, 'data'); v.setUint32(40, data, true);
  return b;
}

/** Bytes of a 16-bit WAV of the given length, to show before exporting. */
export const wavBytes = (seconds: number, rate: number, channels: number) => 44 + Math.round(seconds * rate) * channels * 2;

/** A file name for an export: letters, digits and dashes only. */
export function exportName(parts: string[], ext: string): string {
  const s = parts.filter(Boolean).join(' ').normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^A-Za-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
  return `${s || 'opname'}.${ext}`;
}
