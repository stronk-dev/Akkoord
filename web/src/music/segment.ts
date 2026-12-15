// Session recording analysis, pure: what is music, what is talk, what is
// silence, and from that a proposal of chapters (the songs) and skips (the
// talking in between). Runs in the browser on decoded audio (no server CPU),
// tested in Node on synthetic signals.
//
// Audio comes in as mono samples at SR (8192 Hz: 0.5 s windows of exactly 16
// subframes of 256 samples). Per subframe: energy, and every 4th subframe the
// spectral flatness. Per 0.5 s window:
//   db    loudness (dBFS)
//   lefr  low-energy frame ratio over ~1 s: the share of subframes quieter than
//         half the mean RMS. Speech stops between syllables and phrases
//         (high, 0.4..0.7); a band playing keeps the room full (low, < 0.25).
//   flat  spectral flatness: tonal (chords, voices) low, noise high
//   beat  regularity of onsets over ~6 s: the peak of the onset envelope's
//         normalised autocorrelation at 0.28..1 s (60..210 BPM)
// Classification is a small score over these, smoothed over a few seconds.
// Then music runs closer than 8 s are merged, runs of at least 45 s become
// chapters, everything else becomes skips.

export const SR = 8192;
export const SUB = 256;
export const PER = 16; // subframes per window
export const HOP = (SUB * PER) / SR; // 0.5 s
const FLAT_EVERY = 4;

export type Label = 'silence' | 'talk' | 'music';
export interface Span { start: number; end: number }
export interface Chapter extends Span { title: string; song?: number; item?: number }
export interface Region extends Span { label: Label }

export interface Analysis {
  hop: number;
  duration: number; // seconds analysed
  db: Float32Array;
  lefr: Float32Array;
  flat: Float32Array;
  beat: Float32Array;
  min: Float32Array; // sample min/max per window, for the waveform
  max: Float32Array;
}

// Radix-2 FFT. Reuse tables and work buffers across windows of the same size.
// The returned arrays are valid only until the next call on this instance.
export function windowFFT(N: number) {
  const LOG = Math.log2(N);
  const COS = new Float32Array(N / 2), SIN = new Float32Array(N / 2), HANN = new Float32Array(N), REV = new Uint16Array(N);
  for (let i = 0; i < N / 2; i++) { COS[i] = Math.cos((2 * Math.PI * i) / N); SIN[i] = -Math.sin((2 * Math.PI * i) / N) }
  for (let i = 0; i < N; i++) {
    HANN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (N - 1));
    let r = 0; for (let b = 0; b < LOG; b++) r |= ((i >> b) & 1) << (LOG - 1 - b);
    REV[i] = r;
  }
  const re = new Float32Array(N), im = new Float32Array(N);

  return (x: Float32Array, off: number) => {
    for (let i = 0; i < N; i++) { re[REV[i]] = x[off + i] * HANN[i]; im[REV[i]] = 0 }
    for (let size = 2; size <= N; size <<= 1) {
      const half = size >> 1, step = N / size;
      for (let s = 0; s < N; s += size) {
        for (let j = 0; j < half; j++) {
          const k = j * step, a = s + j, b = a + half;
          const tr = re[b] * COS[k] - im[b] * SIN[k], ti = re[b] * SIN[k] + im[b] * COS[k];
          re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        }
      }
    }
    return {re,im};
  };
}
const spectrum = windowFFT(SUB);

/** Spectral flatness (0..1) of one subframe, over ~64 Hz .. 4 kHz. */
export function flatness(x: Float32Array, off = 0): number {
  const {re,im} = spectrum(x,off), N = SUB;
  let logSum = 0, sum = 0, n = 0;
  for (let k = 2; k < N / 2; k++) { const p = re[k] * re[k] + im[k] * im[k] + 1e-10; logSum += Math.log(p); sum += p; n++ }
  return Math.exp(logSum / n) / (sum / n);
}

// ---------- streaming analyser ----------
/** Feed mono SR-rate samples in blocks of any size, then finish(). */
export class Analyzer {
  sub = new Float32Array(SUB);
  fill = 0;
  energy: number[] = [];
  flat: number[] = [];
  mins: number[] = [];
  maxs: number[] = [];
  lo = 0;
  hi = 0;

  push(x: Float32Array) {
    for (let i = 0; i < x.length; i++) {
      const v = x[i];
      this.sub[this.fill++] = v;
      if (v < this.lo) this.lo = v;
      if (v > this.hi) this.hi = v;
      if (this.fill === SUB) this.flush();
    }
  }

  flush() {
    let e = 0;
    for (let i = 0; i < this.fill; i++) e += this.sub[i] * this.sub[i];
    const n = this.energy.length;
    this.energy.push(this.fill ? e / this.fill : 0);
    if (n % FLAT_EVERY === 0 && this.fill === SUB) this.flat.push(flatness(this.sub));
    if ((n + 1) % PER === 0) { this.mins.push(this.lo); this.maxs.push(this.hi); this.lo = this.hi = 0 }
    this.fill = 0;
  }

  finish(): Analysis {
    if (this.fill) { this.sub.fill(0, this.fill); this.fill = SUB; this.flush() }
    while (this.energy.length % PER) { this.energy.push(0); if (this.energy.length % PER === 0) { this.mins.push(this.lo); this.maxs.push(this.hi) } }
    return features(Float32Array.from(this.energy), Float32Array.from(this.flat), Float32Array.from(this.mins), Float32Array.from(this.maxs));
  }
}

/** Analyse a whole signal at once (tests, short files). */
export function analyze(x: Float32Array): Analysis {
  const a = new Analyzer();
  a.push(x);
  return a.finish();
}

function features(energy: Float32Array, flat: Float32Array, min: Float32Array, max: Float32Array): Analysis {
  const W = Math.floor(energy.length / PER);
  const db = new Float32Array(W), lefr = new Float32Array(W), fl = new Float32Array(W), beat = new Float32Array(W);
  const rms = energy.map(Math.sqrt);
  for (let w = 0; w < W; w++) {
    let e = 0;
    for (let i = w * PER; i < (w + 1) * PER; i++) e += energy[i];
    db[w] = 10 * Math.log10(e / PER + 1e-12);
    // flatness: the subframes of this window that were measured
    let fs = 0, fn = 0;
    for (let j = Math.ceil((w * PER) / FLAT_EVERY); j * FLAT_EVERY < (w + 1) * PER && j < flat.length; j++) { fs += flat[j]; fn++ }
    fl[w] = fn ? fs / fn : 1;
    // low-energy frame ratio over ~1 s around the window
    const a = Math.max(0, (w - 1) * PER), b = Math.min(rms.length, (w + 2) * PER);
    let m = 0;
    for (let i = a; i < b; i++) m += rms[i];
    m /= b - a;
    let low = 0;
    for (let i = a; i < b; i++) if (rms[i] < 0.5 * m) low++;
    lefr[w] = low / (b - a);
  }
  // Onset envelope: positive log-energy steps.
  const on = new Float32Array(energy.length);
  for (let i = 1; i < energy.length; i++) on[i] = Math.max(0, Math.log(energy[i] + 1e-9) - Math.log(energy[i - 1] + 1e-9));
  const CTX = 6 * PER, L0 = 9, L1 = 32; // ±3 s, lags 0.28..1 s
  for (let w = 0; w < W; w++) {
    const c = w * PER + PER / 2, a = Math.max(0, c - CTX), b = Math.min(on.length, c + CTX);
    if (b - a < 2 * L1) { beat[w] = 0; continue }
    let mean = 0;
    for (let i = a; i < b; i++) mean += on[i];
    mean /= b - a;
    let r0 = 0;
    for (let i = a; i < b; i++) r0 += (on[i] - mean) ** 2;
    let best = 0;
    if (r0 > 1e-9) for (let L = L0; L <= L1; L++) {
      let r = 0;
      for (let i = a; i + L < b; i++) r += (on[i] - mean) * (on[i + L] - mean);
      r /= r0 * ((b - a - L) / (b - a));
      if (r > best) best = r;
    }
    beat[w] = best;
  }
  return { hop: HOP, duration: W * HOP, db, lefr, flat: fl, beat, min, max };
}

// ---------- classification ----------
function percentile(v: Float32Array, p: number): number {
  if (!v.length) return -100;
  const s = Float32Array.from(v).sort();
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
}

// ---------- sensitivity (tuning hooks) ----------
// The defaults were tuned on synthetic signals (segment.test.ts); the editor's
// "Gevoeligheid" control changes them per device and proposes again.
export interface Sensitivity {
  /** -2..2: positive hears more as music (a quiet acoustic set), negative more as talk (a noisy room). */
  music: number;
  /** dB under the loud part of the recording that counts as silence (20..50). */
  silence: number;
  /** Shortest song in seconds (15..180). */
  minSong: number;
  /** Pauses inside a song shorter than this many seconds are bridged (2..30). */
  gap: number;
}
export const DEFAULT_SENS: Sensitivity = { music: 0, silence: 35, minSong: 45, gap: 8 };
const clampTo = (v: unknown, lo: number, hi: number, d: number) => typeof v === 'number' && Number.isFinite(v) ? Math.max(lo, Math.min(hi, v)) : d;
/** A complete, clamped sensitivity from anything (stored settings may be old or broken). */
export function sensitivity(o: Partial<Sensitivity> | null | undefined = {}): Sensitivity {
  const d = DEFAULT_SENS;
  return { music: clampTo(o?.music, -2, 2, d.music), silence: clampTo(o?.silence, 20, 50, d.silence), minSong: clampTo(o?.minSong, 15, 180, d.minSong), gap: clampTo(o?.gap, 2, 30, d.gap) };
}
/** The score a window needs to count as music, for a music bias of -2..2. */
export const musicThreshold = (bias = 0) => 1.5 - 0.5 * bias;

/** Music score of one window; >= musicThreshold() (1.5 by default) counts as music. */
export function musicScore(a: Analysis, w: number, ref: number): number {
  const l = a.lefr[w], b = a.beat[w], f = a.flat[w];
  let s = l < 0.15 ? 2.5 : l < 0.25 ? 1.5 : l < 0.35 ? 0.5 : l > 0.45 ? -2 : -0.5;
  s += b > 0.45 ? 1.5 : b > 0.3 ? 0.75 : 0;
  s += f < 0.08 ? 0.5 : f > 0.35 ? -0.75 : 0;
  if (a.db[w] < ref - 20) s -= 1; // much softer than the band: noodling, talk at a distance
  return s;
}

/** One label per window, smoothed (majority over ~3.5 s between talk and music). */
export function classify(a: Analysis, sens: Partial<Sensitivity> = {}): Label[] {
  const o = sensitivity(sens), W = a.db.length;
  const ref = percentile(a.db, 0.9);
  const silentBelow = Math.max(ref - o.silence, -70), need = musicThreshold(o.music);
  const raw: Label[] = [];
  for (let w = 0; w < W; w++) raw.push(a.db[w] < silentBelow ? 'silence' : musicScore(a, w, ref) >= need ? 'music' : 'talk');
  const out = raw.slice();
  for (let w = 0; w < W; w++) {
    if (raw[w] === 'silence') continue;
    let m = 0, t = 0;
    for (let i = Math.max(0, w - 3); i <= Math.min(W - 1, w + 3); i++) { if (raw[i] === 'music') m++; else if (raw[i] === 'talk') t++ }
    out[w] = m > t ? 'music' : m < t ? 'talk' : raw[w];
  }
  return out;
}

/** Runs of equal labels as time spans. */
export function regions(labels: Label[], hop = HOP): Region[] {
  const out: Region[] = [];
  labels.forEach((l, w) => {
    const last = out[out.length - 1];
    if (last && last.label === l) last.end = (w + 1) * hop;
    else out.push({ label: l, start: w * hop, end: (w + 1) * hop });
  });
  return out;
}

export interface ProposeOpts { mergeGap?: number; minMusic?: number; minSkip?: number; pad?: number }
/** propose() options from a sensitivity. */
export const proposeOpts = (s: Partial<Sensitivity> = {}): ProposeOpts => { const o = sensitivity(s); return { mergeGap: o.gap, minMusic: o.minSong } };

/** Chapters for music runs (gaps < mergeGap merged, >= minMusic long) and skips for the rest. */
export function propose(labels: Label[], duration: number, o: ProposeOpts = {}, hop = HOP): { chapters: Chapter[]; skips: Span[] } {
  const { mergeGap = 8, minMusic = 45, minSkip = 2, pad = 0.5 } = o;
  const runs: Span[] = [];
  for (const r of regions(labels, hop)) {
    if (r.label !== 'music') continue;
    const last = runs[runs.length - 1];
    if (last && r.start - last.end < mergeGap) last.end = r.end;
    else runs.push({ start: r.start, end: r.end });
  }
  const chapters: Chapter[] = runs.filter(r => r.end - r.start >= minMusic).map((r, i) => ({
    start: round(Math.max(0, r.start - pad)), end: round(Math.min(duration, r.end + pad)), title: `Nummer ${i + 1}`,
  }));
  // Silence before the first song and after the last one is always skipped, however short:
  // a played sliver at either end is never what the band wants to hear.
  return { chapters, skips: complement(chapters, duration, minSkip, 0) };
}

/**
 * The parts of [0, duration] outside the spans, at least minLen long; the
 * part before the first span and after the last at least edgeMin long.
 */
export function complement(spans: Span[], duration: number, minLen = 0, edgeMin = minLen): Span[] {
  const out: Span[] = [];
  let t = 0;
  for (const [i, s] of spans.entries()) {
    if (s.start - t >= Math.max(i ? minLen : edgeMin, 1e-3)) out.push({ start: round(t), end: round(s.start) });
    t = Math.max(t, s.end);
  }
  if (duration - t >= Math.max(spans.length ? edgeMin : minLen, 1e-3)) out.push({ start: round(t), end: round(duration) });
  return out;
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Scale times found on the analysed signal to the real duration (decoders differ a little). */
export function rescale<T extends Span>(spans: T[], factor: number, duration: number): T[] {
  return spans.map(s => ({ ...s, start: round(Math.min(duration, s.start * factor)), end: round(Math.min(duration, s.end * factor)) })).filter(s => s.end > s.start);
}

// ---------- waveform ----------
/** Min/max pairs per window reduced to at most n pairs, as int8 (-128..127). */
export function peaks(a: Pick<Analysis, 'min' | 'max'>, n = 2000): number[] {
  const W = a.min.length, k = Math.max(1, Math.ceil(W / n)), out: number[] = [];
  let top = 1e-6;
  for (let w = 0; w < W; w++) top = Math.max(top, -a.min[w], a.max[w]);
  const q = (v: number) => Math.max(-128, Math.min(127, Math.round((v / top) * 127)));
  for (let i = 0; i < W; i += k) {
    let lo = 0, hi = 0;
    for (let w = i; w < Math.min(W, i + k); w++) { lo = Math.min(lo, a.min[w]); hi = Math.max(hi, a.max[w]) }
    out.push(q(lo), q(hi));
  }
  return out;
}

// ---------- playback over skips ----------
/** If t is inside a skip, where playback should continue; else null. */
export function skipTarget(t: number, skips: Span[], eps = 0.05): number | null {
  for (const s of skips) if (t >= s.start - eps && t < s.end - eps) return s.end;
  return null;
}
export const chapterAt = (t: number, chs: Span[]) => chs.findIndex(c => t >= c.start && t < c.end);
/** Index of the chapter to go to from t: the next (dir 1) or this one's start / the previous (dir -1). */
export function stepChapter(t: number, chs: Span[], dir: 1 | -1): number {
  if (dir > 0) return chs.findIndex(c => c.start > t + 0.5);
  for (let i = chs.length - 1; i >= 0; i--) if (chs[i].start < t - 2) return i; // a second in: restart this one
  return chs.length ? 0 : -1;
}

// ---------- editing (sorted, non-overlapping spans) ----------
/** Sort, drop empty spans, clip each to [0, duration] and after the previous one. */
export function tidy<T extends Span>(spans: T[], duration: number): T[] {
  const out: T[] = [];
  for (const s of [...spans].sort((a, b) => a.start - b.start)) {
    const prev = out[out.length - 1];
    const start = round(Math.max(0, s.start, prev ? prev.end : 0)), end = round(Math.min(duration, s.end));
    if (end - start >= 0.1) out.push({ ...s, start, end });
  }
  return out;
}
/** Split span i at t (both halves keep the other fields; the second gets title2). */
export function splitAt<T extends Span & { title?: string }>(spans: T[], i: number, t: number, title2?: string): T[] {
  const s = spans[i];
  if (!s || t <= s.start + 0.1 || t >= s.end - 0.1) return spans;
  const a = { ...s, end: round(t) }, b = { ...s, start: round(t), ...(title2 !== undefined ? { title: title2 } : {}) };
  return [...spans.slice(0, i), a, b, ...spans.slice(i + 1)];
}
/** Merge span i with the next one (the first keeps its fields). */
export function mergeNext<T extends Span>(spans: T[], i: number): T[] {
  if (i < 0 || i >= spans.length - 1) return spans;
  return [...spans.slice(0, i), { ...spans[i], end: spans[i + 1].end }, ...spans.slice(i + 2)];
}
/** Remove t's overlap with any span (used when a chapter is turned into a skip and back). */
export function subtract(spans: Span[], cut: Span): Span[] {
  const out: Span[] = [];
  for (const s of spans) {
    if (cut.end <= s.start || cut.start >= s.end) { out.push(s); continue }
    if (cut.start > s.start) out.push({ start: s.start, end: cut.start });
    if (cut.end < s.end) out.push({ start: cut.end, end: s.end });
  }
  return out.filter(s => s.end - s.start >= 0.1);
}
/** Add a span to a set of skips, merging overlaps. */
export function addSpan(spans: Span[], add: Span): Span[] {
  const all = [...spans, add].sort((a, b) => a.start - b.start), out: Span[] = [];
  for (const s of all) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end + 0.05) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}

// ---------- chapters <-> setlist ----------
export interface SetItemRef { song?: number; break?: boolean }
/**
 * Give the chapters the setlist's songs in order (breaks skipped); extra
 * chapters keep theirs. A linked chapter's title is its subtitle (takename.ts):
 * an automatic name ("Nummer N", empty, the old song's title) becomes empty,
 * one given by hand ("eerste poging") stays.
 */
export function assignSetlist(chs: Chapter[], items: SetItemRef[], titleOf: (song: number) => string): Chapter[] {
  const songs = items.map((it, i) => ({ it, i })).filter(x => x.it.song && !x.it.break);
  const auto = (c: Chapter) => !c.title.trim() || /^Nummer( \d+)?$/.test(c.title) || (!!c.song && c.title === titleOf(c.song));
  return chs.map((c, k) => {
    const s = songs[k];
    if (!s) return c;
    const st = titleOf(s.it.song!);
    return { ...c, song: s.it.song, item: s.i, title: auto(c) || (!!st && c.title.trim().toLocaleLowerCase('nl') === st.toLocaleLowerCase('nl')) ? '' : c.title };
  });
}

// ---------- decoding helpers (pure) ----------
export interface WavFormat { format: number; channels: number; rate: number; bits: number; dataOffset: number; dataSize: number }

/** Parse a RIFF/WAVE header (PCM 8/16/24/32 or float 32), or null. */
export function parseWav(b: Uint8Array, fileSize = Infinity): WavFormat | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const tag = (o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  if (b.length < 12 || (tag(0) !== 'RIFF' && tag(0) !== 'RF64') || tag(8) !== 'WAVE') return null;
  let o = 12, fmt: Omit<WavFormat, 'dataOffset' | 'dataSize'> | null = null;
  while (o + 8 <= b.length) {
    const id = tag(o), size = v.getUint32(o + 4, true);
    if (id === 'fmt ' && o + 24 <= b.length) {
      let format = v.getUint16(o + 8, true);
      if (format === 0xfffe && size >= 40 && o + 34 <= b.length) format = v.getUint16(o + 32, true); // extensible: subformat
      fmt = { format, channels: v.getUint16(o + 10, true), rate: v.getUint32(o + 12, true), bits: v.getUint16(o + 22, true) };
    }
    if (id === 'data') {
      if (!fmt || !fmt.channels || !fmt.rate || ![1, 3].includes(fmt.format) || ![8, 16, 24, 32].includes(fmt.bits)) return null;
      const avail = Math.max(0, fileSize - (o + 8));
      const dataSize = size === 0xffffffff || size === 0 || size > avail ? avail : size; // RF64 / streaming writers
      return { ...fmt, dataOffset: o + 8, dataSize };
    }
    o += 8 + size + (size & 1);
  }
  return null;
}

/** Interleaved PCM bytes -> mono floats (channel average). */
export function wavToMono(b: Uint8Array, f: WavFormat): Float32Array {
  const bps = f.bits / 8, frame = bps * f.channels, n = Math.floor(b.length / frame), out = new Float32Array(n);
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let c = 0; c < f.channels; c++) {
      const o = i * frame + c * bps;
      s += f.format === 3 ? v.getFloat32(o, true)
        : f.bits === 8 ? (b[o] - 128) / 128
        : f.bits === 16 ? v.getInt16(o, true) / 32768
        : f.bits === 24 ? ((b[o] | (b[o + 1] << 8) | (b[o + 2] << 16)) << 8 >> 8) / 8388608
        : v.getInt32(o, true) / 2147483648;
    }
    out[i] = s / f.channels;
  }
  return out;
}

/** Streaming downsampler to SR: each output sample is the mean of the input in its interval. */
export class Resampler {
  ratio: number;
  acc = 0;
  n = 0;
  pos = 0; // input samples consumed within the current output interval, scaled
  next: number;
  constructor(from: number) { this.ratio = from / SR; this.next = this.ratio }
  push(x: Float32Array): Float32Array {
    if (this.ratio === 1) return x;
    const out: number[] = [];
    for (let i = 0; i < x.length; i++) {
      this.acc += x[i]; this.n++; this.pos++;
      if (this.pos >= this.next) { out.push(this.acc / this.n); this.acc = 0; this.n = 0; this.next += this.ratio }
    }
    if (this.pos > 1e9) { this.pos -= 1e9; this.next -= 1e9 }
    return Float32Array.from(out);
  }
}

// MPEG audio frame headers, to cut an MP3 (or ADTS AAC) into pieces that
// decode on their own. Bitrates in kbps: [version 1, version 2/2.5] x layer.
const BR: Record<string, number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES = [[44100, 48000, 32000], [22050, 24000, 16000], [11025, 12000, 8000]];
const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

/** Length of the MPEG audio or ADTS frame starting at o, with its stream signature, or null. */
export function frameAt(b: Uint8Array, o: number): { len: number; sig: number } | null {
  if (o + 7 > b.length || b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return null;
  const vbits = (b[o + 1] >> 3) & 3, lbits = (b[o + 1] >> 1) & 3;
  if (lbits === 0) { // ADTS (AAC)
    if ((b[o + 1] & 0xf6) !== 0xf0) return null;
    const sri = (b[o + 2] >> 2) & 15;
    const len = ((b[o + 3] & 3) << 11) | (b[o + 4] << 3) | (b[o + 5] >> 5);
    return sri < ADTS_RATES.length && len >= 7 ? { len, sig: 0xa000 | (sri << 4) } : null;
  }
  if (vbits === 1) return null;
  const v1 = vbits === 3, layer = 4 - lbits;
  const bri = b[o + 2] >> 4, sri = (b[o + 2] >> 2) & 3, padding = (b[o + 2] >> 1) & 1;
  if (bri === 0 || bri === 15 || sri === 3) return null;
  const br = BR[v1 ? `1-${layer}` : layer === 1 ? '2-1' : '2-2'][bri] * 1000;
  const sr = RATES[vbits === 3 ? 0 : vbits === 2 ? 1 : 2][sri];
  const len = layer === 1 ? (Math.floor((12 * br) / sr) + padding) * 4 : Math.floor(((layer === 3 && !v1 ? 72 : 144) * br) / sr) + padding;
  return len >= 24 ? { len, sig: (vbits << 8) | (lbits << 4) | sri } : null;
}

/** First offset >= from where two consecutive matching frames start, or -1. */
export function frameSync(b: Uint8Array, from: number): number {
  for (let o = Math.max(0, from); o + 7 <= b.length; o++) {
    const f = frameAt(b, o);
    if (!f) continue;
    const g = frameAt(b, o + f.len);
    if (g && g.sig === f.sig) return o;
  }
  return -1;
}
