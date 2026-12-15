// Cutting audio files into pieces that a browser decoder (Web Audio's
// decodeAudioData) can decode on its own, with exact times, so a 2–3 hour
// recording is decoded a few megabytes at a time instead of all at once.
// Pure (no Web Audio): tested in Node on small generated files.
//
//   wav   a header + a run of PCM frames
//   mpeg  MP3 or ADTS AAC frames (time from samples per frame)
//   mp4   AAC from an MP4/M4A (sample tables, or fragments as Safari's
//         MediaRecorder writes them) rewrapped as ADTS frames
//   flac  STREAMINFO + frames (time from the frame headers)
//   ogg   the header pages + a run of pages (time from granule positions)
//   webm  EBML header, Info and Tracks + a run of clusters (cluster timecodes)
//
// Every piece may carry some audio before t0 and after t1 ("pre" / "post"
// roll, for decoders that need to warm up and for resampling edges); the
// decoded samples of [t0, t1) are the ones `post` seconds before the end
// (or, when t1 is unknown, the ones after the first `pre` seconds).

export interface ByteSource { size: number; read(from: number, to: number): Promise<Uint8Array> }
export interface Piece {
  bytes: Uint8Array;
  t0: number; // first second of the piece's own audio
  t1: number; // end; NaN when only decoding tells (the last piece of some files)
  pre: number; // seconds of warm-up audio in front of t0
  post: number; // seconds of audio after t1
  delay?: number; // seconds the decoder drops at the start of every piece (Opus pre-skip), for a piece without t1
}
export type Kind = 'wav' | 'mpeg' | 'mp4' | 'flac' | 'ogg' | 'webm' | 'other';

let PIECE = 6 << 20;
/** Piece size in bytes (tests use small ones). */
export const setPieceSize = (n: number) => { PIECE = n };
const str = (b: Uint8Array, o: number, n = 4) => String.fromCharCode(...b.subarray(o, o + n));
const cat = (...xs: Uint8Array[]) => { const out = new Uint8Array(xs.reduce((a, x) => a + x.length, 0)); let o = 0; for (const x of xs) { out.set(x, o); o += x.length } return out };

/** Which piece cutter fits the first bytes. */
export function kindOf(head: Uint8Array): Kind {
  if (head.length < 12) return 'other';
  if ((str(head, 0) === 'RIFF' || str(head, 0) === 'RF64') && str(head, 8) === 'WAVE') return 'wav';
  if (str(head, 4) === 'ftyp') return 'mp4';
  if (str(head, 0) === 'fLaC') return 'flac';
  if (str(head, 0) === 'OggS') return 'ogg';
  if (head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3) return 'webm';
  let o = 0;
  if (str(head, 0, 3) === 'ID3') o = 10 + ((head[6] & 0x7f) << 21 | (head[7] & 0x7f) << 14 | (head[8] & 0x7f) << 7 | (head[9] & 0x7f)) + (head[5] & 0x10 ? 10 : 0);
  if (o >= head.length) return 'mpeg'; // a huge tag (cover art): trust the ID3 marker
  return syncFrames(head, o) >= 0 ? 'mpeg' : 'other';
}

/** A window over a ByteSource for walking a file front to back. */
class Win {
  buf = new Uint8Array(0);
  off = 0; // file offset of buf[0]
  src: ByteSource;
  constructor(src: ByteSource) { this.src = src }
  /** Bytes [o, o + n) (fewer at the end of the file). */
  async get(o: number, n: number): Promise<Uint8Array> {
    if (o < this.off || o + n > this.off + this.buf.length) {
      const end = Math.min(this.src.size, Math.max(o + n, o + (4 << 20)));
      this.buf = o < end ? await this.src.read(o, end) : new Uint8Array(0);
      this.off = o;
    }
    return this.buf.subarray(o - this.off, Math.min(this.buf.length, o - this.off + n));
  }
}

// ---------- MPEG audio and ADTS frames ----------
const BR: Record<string, number[]> = {
  '1-1': [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  '1-2': [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  '1-3': [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  '2-1': [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  '2-2': [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};
const RATES = [[44100, 48000, 32000], [22050, 24000, 16000], [11025, 12000, 8000]];
export const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];

export interface Frame { len: number; sig: number; spf: number; rate: number }
/** The MPEG audio or ADTS frame at o: length, stream signature, samples per frame and rate. */
export function frameInfo(b: Uint8Array, o: number): Frame | null {
  if (o + 7 > b.length || b[o] !== 0xff || (b[o + 1] & 0xe0) !== 0xe0) return null;
  const vbits = (b[o + 1] >> 3) & 3, lbits = (b[o + 1] >> 1) & 3;
  if (lbits === 0) { // ADTS
    if ((b[o + 1] & 0xf6) !== 0xf0) return null;
    const sri = (b[o + 2] >> 2) & 15, len = ((b[o + 3] & 3) << 11) | (b[o + 4] << 3) | (b[o + 5] >> 5);
    return sri < ADTS_RATES.length && len >= 7 ? { len, sig: 0xa000 | (sri << 4), spf: 1024 * ((b[o + 6] & 3) + 1), rate: ADTS_RATES[sri] } : null;
  }
  if (vbits === 1) return null;
  const v1 = vbits === 3, layer = 4 - lbits, bri = b[o + 2] >> 4, sri = (b[o + 2] >> 2) & 3, pad = (b[o + 2] >> 1) & 1;
  if (bri === 0 || bri === 15 || sri === 3) return null;
  const br = BR[v1 ? `1-${layer}` : layer === 1 ? '2-1' : '2-2'][bri] * 1000, rate = RATES[v1 ? 0 : vbits === 2 ? 1 : 2][sri];
  const len = layer === 1 ? (Math.floor((12 * br) / rate) + pad) * 4 : Math.floor(((layer === 3 && !v1 ? 72 : 144) * br) / rate) + pad;
  const spf = layer === 1 ? 384 : layer === 3 && !v1 ? 576 : 1152;
  return len >= 24 ? { len, sig: (vbits << 8) | (lbits << 4) | sri, spf, rate } : null;
}
/** First offset >= from where two consecutive matching frames start, or -1. */
export function syncFrames(b: Uint8Array, from: number): number {
  for (let o = Math.max(0, from); o + 7 <= b.length; o++) {
    const f = frameInfo(b, o);
    if (!f) continue;
    const g = frameInfo(b, o + f.len);
    if (g && g.sig === f.sig) return o;
  }
  return -1;
}

/**
 * Warm-up frames before each MP3/ADTS piece. The MP3 bit reservoir reaches
 * back up to 511 bytes (5 frames at 32 kbit/s), and Chrome's decoder gives
 * ~0.2 s of silence at the start of a raw MP3 stream: 12 frames (~0.3 s).
 */
const MPEG_WARM = 12;
/** An MP3 frame that holds a Xing/Info/VBRI header instead of audio (the gapless info would be applied to every piece). */
function infoFrame(b: Uint8Array, o: number, len: number): boolean {
  const s = new TextDecoder('latin1').decode(b.subarray(o + 4, o + Math.min(len, 64)));
  return /Xing|Info|VBRI/.test(s);
}

/** Frame-based pieces (MP3, ADTS): ~PIECE bytes each, with warm-up frames before and one after. */
async function* mpegPieces(src: ByteSource, from: number): AsyncGenerator<Piece> {
  const w = new Win(src);
  const head = await w.get(0, 1 << 20);
  let o = kindStart(head), samples = 0, rate = 0, first = true;
  { const f = frameInfo(head, o); if (f && (f.sig & 0xa000) !== 0xa000 && infoFrame(head, o, f.len)) o += f.len }
  // frames: [offset, length, samples] of the current run (plus the warm-up frames)
  let run: { o: number; len: number; t: number; d: number }[] = [];
  let runBytes = 0;
  const flush = (last: boolean, next?: { o: number; len: number; t: number; d: number }) => {
    const warm = first ? 0 : Math.min(MPEG_WARM, run.length - 1), body = run.slice(warm);
    if (!body.length) return null;
    const a = run[0].o, z = (next ?? body[body.length - 1]);
    const end = next ? next.o + next.len : z.o + z.len;
    return { a, end, t0: body[0].t, t1: body[body.length - 1].t + body[body.length - 1].d, pre: body[0].t - run[0].t, post: next && !last ? next.d : 0 };
  };
  while (o < src.size) {
    let b = await w.get(o, 16);
    let f = frameInfo(b, 0);
    if (!f) { // junk or a tag in between: find the stream again
      const look = await w.get(o, 65536), k = syncFrames(look, 1);
      if (k < 0) { if (o + look.length >= src.size) break; o += Math.max(1, look.length - 8); continue }
      o += k; b = await w.get(o, 16); f = frameInfo(b, 0)!;
    }
    rate ||= f.rate;
    const fr = { o, len: f.len, t: samples / rate, d: f.spf / rate };
    samples += f.spf; o += f.len;
    if (fr.t + fr.d < from) { run = [...run.slice(-MPEG_WARM), fr]; runBytes = 0; first = false; continue }
    run.push(fr); runBytes += fr.len;
    if (runBytes >= PIECE) {
      // one frame of post-roll: the next frame (read now)
      const nb = await w.get(o, 16), nf = frameInfo(nb, 0);
      const next = nf ? { o, len: nf.len, t: samples / rate, d: nf.spf / rate } : undefined;
      const p = flush(false, next)!;
      yield { bytes: await src.read(p.a, Math.min(src.size, p.end)), t0: p.t0, t1: p.t1, pre: p.pre, post: p.post };
      run = run.slice(-MPEG_WARM); runBytes = 0; first = false;
    }
  }
  if (runBytes > 0) {
    const p = flush(true);
    if (p) yield { bytes: await src.read(p.a, Math.min(src.size, p.end)), t0: p.t0, t1: p.t1, pre: p.pre, post: 0 };
  }
}
function kindStart(head: Uint8Array): number {
  let o = 0;
  if (str(head, 0, 3) === 'ID3') o = 10 + ((head[6] & 0x7f) << 21 | (head[7] & 0x7f) << 14 | (head[8] & 0x7f) << 7 | (head[9] & 0x7f)) + (head[5] & 0x10 ? 10 : 0);
  if (o < head.length) { const k = syncFrames(head, o); if (k >= 0) o = k }
  return o;
}

// ---------- WAV ----------
export interface WavInfo { format: number; channels: number; rate: number; bits: number; dataOffset: number; dataSize: number }
/** Wrap PCM frames in a minimal WAV header (same format as the source). */
export function wavWrap(f: WavInfo, pcm: Uint8Array): Uint8Array {
  const h = new Uint8Array(44), v = new DataView(h.buffer), tag = (o: number, s: string) => { for (let i = 0; i < 4; i++) h[o + i] = s.charCodeAt(i) };
  const fa = (f.bits / 8) * f.channels;
  tag(0, 'RIFF'); v.setUint32(4, 36 + pcm.length, true); tag(8, 'WAVE'); tag(12, 'fmt '); v.setUint32(16, 16, true);
  v.setUint16(20, f.format, true); v.setUint16(22, f.channels, true); v.setUint32(24, f.rate, true); v.setUint32(28, f.rate * fa, true);
  v.setUint16(32, fa, true); v.setUint16(34, f.bits, true); tag(36, 'data'); v.setUint32(40, pcm.length, true);
  return cat(h, pcm);
}
async function* wavPieces(src: ByteSource, f: WavInfo, from: number, to: number): AsyncGenerator<Piece> {
  const fa = (f.bits / 8) * f.channels, frames = Math.floor(f.dataSize / fa), step = Math.max(1, Math.floor(PIECE / fa)), m = Math.round(f.rate * 0.05);
  for (let a = Math.max(0, Math.floor(from * f.rate)); a < frames && a / f.rate < to; a += step) {
    const b = Math.min(frames, a + step), pa = Math.max(0, a - m), pb = Math.min(frames, b + m);
    const pcm = await src.read(f.dataOffset + pa * fa, f.dataOffset + pb * fa);
    yield { bytes: wavWrap(f, pcm), t0: a / f.rate, t1: b / f.rate, pre: (a - pa) / f.rate, post: (pb - b) / f.rate };
  }
}

// ---------- MP4 / M4A (AAC) ----------
interface Box { type: string; start: number; size: number; body: number } // offsets relative to the buffer
function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [], v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (let o = from; o + 8 <= to;) {
    let size = v.getUint32(o), body = o + 8;
    if (size === 1) { if (o + 16 > to) break; size = Number(v.getBigUint64(o + 8)); body = o + 16 }
    else if (size === 0) size = to - o;
    if (size < body - o) break;
    out.push({ type: str(b, o + 4), start: o, size, body });
    o += size;
  }
  return out;
}
const child = (b: Uint8Array, p: Box, type: string) => boxes(b, p.body, Math.min(b.length, p.start + p.size)).find(x => x.type === type);
const path = (b: Uint8Array, p: Box | undefined, ...types: string[]) => { for (const t of types) { if (!p) return undefined; p = child(b, p, t) } return p };

/** AudioSpecificConfig (from esds) -> what an ADTS header needs. */
export interface Asc { aot: number; sri: number; ch: number; rate: number }
export function parseAsc(b: Uint8Array): Asc | null {
  if (b.length < 2) return null;
  let aot = b[0] >> 3, sri = ((b[0] & 7) << 1) | (b[1] >> 7);
  const ch = (b[1] >> 3) & 15;
  if (aot === 31 || sri === 15) return null; // escape values: not seen in practice
  if (aot === 5 || aot === 29) aot = 2; // HE-AAC: the core is LC, SBR is implicit in ADTS
  return sri < ADTS_RATES.length ? { aot, sri, ch, rate: ADTS_RATES[sri] } : null;
}
/** The DecoderSpecificInfo inside an esds box body. */
function ascFromEsds(b: Uint8Array, o: number, end: number): Asc | null {
  o += 4; // version + flags
  const desc = (p: number): [number, number, number] => { const tag = b[p++]; let len = 0; for (let i = 0; i < 4; i++) { const c = b[p++]; len = (len << 7) | (c & 0x7f); if (!(c & 0x80)) break } return [tag, len, p] };
  let [tag, , p] = desc(o);
  if (tag !== 3) return null;
  p += 2; const fl = b[p++]; if (fl & 0x80) p += 2; if (fl & 0x40) p += 1 + b[p]; if (fl & 0x20) p += 2;
  [tag, , p] = desc(p);
  if (tag !== 4 || b[p] !== 0x40) return null; // objectTypeIndication 0x40: MPEG-4 audio (AAC)
  p += 13;
  let len: number;
  [tag, len, p] = desc(p);
  return tag === 5 && p + len <= end ? parseAsc(b.subarray(p, p + len)) : null;
}
/** ADTS header for one AAC frame of n bytes. */
export function adtsHeader(a: Asc, n: number): Uint8Array {
  const len = n + 7, h = new Uint8Array(7);
  h[0] = 0xff; h[1] = 0xf1; h[2] = ((a.aot - 1) << 6) | (a.sri << 2) | (a.ch >> 2);
  h[3] = ((a.ch & 3) << 6) | (len >> 11); h[4] = (len >> 3) & 0xff; h[5] = ((len & 7) << 5) | 0x1f; h[6] = 0xfc;
  return h;
}
interface Sample { o: number; n: number; t: number; d: number }

/** The audio track of an MP4: its ASC, and its samples from the sample tables (empty when fragmented). */
function mp4Track(b: Uint8Array, moov: Box): { asc: Asc; id: number; scale: number; samples: Sample[] } | null {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  for (const trak of boxes(b, moov.body, moov.start + moov.size).filter(x => x.type === 'trak')) {
    const mdia = child(b, trak, 'mdia'), hdlr = mdia && child(b, mdia, 'hdlr');
    if (!mdia || !hdlr || str(b, hdlr.body + 8) !== 'soun') continue;
    const tkhd = child(b, trak, 'tkhd'), mdhd = child(b, mdia, 'mdhd')!, stbl = path(b, mdia, 'minf', 'stbl');
    if (!stbl || !tkhd) continue;
    const id = v.getUint32(tkhd.body + (b[tkhd.body] === 1 ? 20 : 12));
    const scale = v.getUint32(mdhd.body + (b[mdhd.body] === 1 ? 20 : 12));
    const stsd = child(b, stbl, 'stsd');
    if (!stsd) continue;
    const entry = boxes(b, stsd.body + 8, stsd.start + stsd.size)[0];
    if (!entry || entry.type !== 'mp4a') return null;
    const esds = boxes(b, entry.body + 28, entry.start + entry.size).find(x => x.type === 'esds');
    const asc = esds && ascFromEsds(b, esds.body, esds.start + esds.size);
    if (!asc) return null;
    // sample tables
    const stsz = child(b, stbl, 'stsz'), stsc = child(b, stbl, 'stsc'), stco = child(b, stbl, 'stco') ?? child(b, stbl, 'co64'), stts = child(b, stbl, 'stts');
    const samples: Sample[] = [];
    if (stsz && stsc && stco && stts) {
      const fixed = v.getUint32(stsz.body + 4), count = v.getUint32(stsz.body + 8);
      const size = (i: number) => fixed || v.getUint32(stsz.body + 12 + 4 * i);
      const co64 = stco.type === 'co64', nChunks = v.getUint32(stco.body + 4);
      const chunk = (i: number) => co64 ? Number(v.getBigUint64(stco.body + 8 + 8 * i)) : v.getUint32(stco.body + 8 + 4 * i);
      const nsc = v.getUint32(stsc.body + 4), sc = (i: number) => [v.getUint32(stsc.body + 8 + 12 * i), v.getUint32(stsc.body + 12 + 12 * i)];
      const nts = v.getUint32(stts.body + 4);
      let si = 0, tsI = 0, tsLeft = nts ? v.getUint32(stts.body + 8) : 0, t = 0;
      for (let c = 0; c < nChunks && si < count; c++) {
        let per = 0;
        for (let k = 0; k < nsc; k++) { const [first, n] = sc(k); if (first - 1 <= c) per = n; else break }
        let o = chunk(c);
        for (let k = 0; k < per && si < count; k++, si++) {
          while (tsLeft === 0 && tsI < nts - 1) { tsI++; tsLeft = v.getUint32(stts.body + 8 + 8 * tsI) }
          const d = v.getUint32(stts.body + 12 + 8 * tsI); tsLeft--;
          const n = size(si);
          samples.push({ o, n, t: t / scale, d: d / scale });
          o += n; t += d;
        }
      }
    }
    return { asc, id, scale, samples };
  }
  return null;
}

/** Samples of one moof (fragmented MP4) for the track; offsets are file offsets. */
function moofSamples(b: Uint8Array, moof: Box, fileOff: number, track: { id: number; scale: number }, trex: { d: number; n: number }): Sample[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength), out: Sample[] = [];
  for (const traf of boxes(b, moof.body, moof.start + moof.size).filter(x => x.type === 'traf')) {
    const tfhd = child(b, traf, 'tfhd');
    if (!tfhd) continue;
    const fl = v.getUint32(tfhd.body) & 0xffffff;
    if (v.getUint32(tfhd.body + 4) !== track.id) continue;
    let p = tfhd.body + 8, base = fileOff + moof.start, dd = trex.d, dn = trex.n;
    if (fl & 1) { base = Number(v.getBigUint64(p)); p += 8 }
    if (fl & 2) p += 4;
    if (fl & 8) { dd = v.getUint32(p); p += 4 }
    if (fl & 0x10) { dn = v.getUint32(p); p += 4 }
    const tfdt = child(b, traf, 'tfdt');
    let t = tfdt ? (b[tfdt.body] === 1 ? Number(v.getBigUint64(tfdt.body + 4)) : v.getUint32(tfdt.body + 4)) : NaN;
    for (const trun of boxes(b, traf.body, traf.start + traf.size).filter(x => x.type === 'trun')) {
      const tf = v.getUint32(trun.body) & 0xffffff, n = v.getUint32(trun.body + 4);
      let q = trun.body + 8, o = base;
      if (tf & 1) { o = base + v.getInt32(q); q += 4 }
      if (tf & 4) q += 4;
      for (let i = 0; i < n; i++) {
        let d = dd, sz = dn;
        if (tf & 0x100) { d = v.getUint32(q); q += 4 }
        if (tf & 0x200) { sz = v.getUint32(q); q += 4 }
        if (tf & 0x400) q += 4;
        if (tf & 0x800) q += 4;
        out.push({ o, n: sz, t: Number.isNaN(t) ? NaN : t / track.scale, d: d / track.scale });
        o += sz; if (!Number.isNaN(t)) t += d;
      }
    }
  }
  return out;
}

async function* mp4Pieces(src: ByteSource, from: number): AsyncGenerator<Piece> {
  // Top-level boxes, by their headers only.
  const top: { type: string; start: number; size: number }[] = [];
  for (let o = 0; o + 8 <= src.size;) {
    const h = await src.read(o, Math.min(src.size, o + 16)), v = new DataView(h.buffer, h.byteOffset, h.byteLength);
    let size = v.getUint32(0);
    if (size === 1 && h.length >= 16) size = Number(v.getBigUint64(8)); else if (size === 0) size = src.size - o;
    if (size < 8) break;
    top.push({ type: str(h, 4), start: o, size });
    o += size;
    if (top.length > 200000) break;
  }
  const mv = top.find(x => x.type === 'moov');
  if (!mv) throw new Error('mp4: no moov');
  const mb = await src.read(mv.start, mv.start + mv.size);
  const moov = boxes(mb, 0, mb.length)[0];
  const tr = mp4Track(mb, moov);
  if (!tr) throw new Error('mp4: no AAC track');
  let samples = tr.samples;
  if (!samples.length) { // fragmented: walk the moofs
    const trexB = path(mb, moov, 'mvex', 'trex'), tv = new DataView(mb.buffer, mb.byteOffset, mb.byteLength);
    const trex = trexB ? { d: tv.getUint32(trexB.body + 12), n: tv.getUint32(trexB.body + 16) } : { d: 1024, n: 0 };
    let t = 0;
    for (const m of top.filter(x => x.type === 'moof')) {
      const b = await src.read(m.start, m.start + m.size);
      const ss = moofSamples(b, boxes(b, 0, b.length)[0], m.start, tr, trex);
      for (const s of ss) { if (Number.isNaN(s.t)) s.t = t; t = s.t + s.d; samples.push(s) }
    }
  }
  yield* samplePieces(src, samples, from, s => adtsHeader(tr.asc, s.n));
}

/** Group samples into pieces (2 warm-up samples before, 1 after), each sample prefixed by its header. */
async function* samplePieces(src: ByteSource, samples: Sample[], from: number, header: (s: Sample) => Uint8Array): AsyncGenerator<Piece> {
  let i = Math.max(0, samples.findIndex(s => s.t + s.d > from));
  if (!samples.length || samples[samples.length - 1].t + samples[samples.length - 1].d <= from) return;
  while (i < samples.length) {
    let j = i, bytes = 0;
    while (j < samples.length && bytes < PIECE) bytes += samples[j++].n;
    const a = Math.max(0, i - 2), z = Math.min(samples.length, j + 1);
    const lo = Math.min(...samples.slice(a, z).map(s => s.o)), hi = Math.max(...samples.slice(a, z).map(s => s.o + s.n));
    const raw = await src.read(lo, hi), parts: Uint8Array[] = [];
    for (let k = a; k < z; k++) { const s = samples[k]; parts.push(header(s), raw.subarray(s.o - lo, s.o - lo + s.n)) }
    yield { bytes: cat(...parts), t0: samples[i].t, t1: samples[j - 1].t + samples[j - 1].d, pre: samples[i].t - samples[a].t, post: z > j ? samples[j].d : 0 };
    i = j;
  }
}

// ---------- FLAC ----------
export interface FlacInfo { rate: number; channels: number; minBlock: number; maxBlock: number; head: Uint8Array; audioStart: number }
/** STREAMINFO and where the frames start; head is "fLaC" + STREAMINFO marked as the last metadata block. */
export function flacInfo(b: Uint8Array): FlacInfo | null {
  if (str(b, 0) !== 'fLaC') return null;
  let o = 4, si: Uint8Array | null = null;
  for (;;) {
    if (o + 4 > b.length) return null;
    const last = b[o] & 0x80, type = b[o] & 0x7f, len = (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3];
    if (type === 0) si = b.slice(o, o + 4 + len);
    o += 4 + len;
    if (last) break;
  }
  if (!si || si.length < 38) return null;
  si[0] = 0x80; // last metadata block
  const v = new DataView(si.buffer);
  const rate = (si[14] << 12) | (si[15] << 4) | (si[16] >> 4), channels = ((si[16] >> 1) & 7) + 1;
  return { rate, channels, minBlock: v.getUint16(4), maxBlock: v.getUint16(6), head: cat(new TextEncoder().encode('fLaC'), si), audioStart: o };
}
function crc8(b: Uint8Array, a: number, z: number) {
  let c = 0;
  for (let i = a; i < z; i++) { c ^= b[i]; for (let k = 0; k < 8; k++) c = c & 0x80 ? ((c << 1) ^ 0x07) & 0xff : (c << 1) & 0xff }
  return c;
}
/** A FLAC frame header at o (CRC-8 checked): its first sample number, or -1. */
export function flacFrameAt(b: Uint8Array, o: number, info: Pick<FlacInfo, 'minBlock' | 'maxBlock'>): number {
  if (o + 6 > b.length || b[o] !== 0xff || (b[o + 1] & 0xfe) !== 0xf8) return -1;
  const variable = b[o + 1] & 1, bsCode = b[o + 2] >> 4, srCode = b[o + 2] & 15, chCode = b[o + 3] >> 4, ssCode = (b[o + 3] >> 1) & 7;
  if (bsCode === 0 || srCode === 15 || chCode > 10 || ssCode === 3 || ssCode === 7 || (b[o + 3] & 1)) return -1;
  // UTF-8 style coded number
  let p = o + 4, c = b[p++], n: number, extra = 0;
  if (c < 0x80) n = c;
  else if ((c & 0xe0) === 0xc0) { n = c & 0x1f; extra = 1 } else if ((c & 0xf0) === 0xe0) { n = c & 0x0f; extra = 2 }
  else if ((c & 0xf8) === 0xf0) { n = c & 0x07; extra = 3 } else if ((c & 0xfc) === 0xf8) { n = c & 0x03; extra = 4 }
  else if ((c & 0xfe) === 0xfc) { n = c & 0x01; extra = 5 } else if (c === 0xfe) { n = 0; extra = 6 } else return -1;
  for (let i = 0; i < extra; i++) { if (p >= b.length) return -1; const x = b[p++]; if ((x & 0xc0) !== 0x80) return -1; n = n * 64 + (x & 0x3f) }
  if (bsCode === 6) p += 1; else if (bsCode === 7) p += 2;
  if (srCode === 12) p += 1; else if (srCode === 13 || srCode === 14) p += 2;
  if (p >= b.length || crc8(b, o, p) !== b[p]) return -1;
  return variable ? n : n * info.minBlock;
}
async function* flacPieces(src: ByteSource, info: FlacInfo, from: number): AsyncGenerator<Piece> {
  const w = new Win(src);
  /** The first frame at or after o: [offset, first sample]. */
  const next = async (o: number): Promise<[number, number]> => {
    for (; o < src.size;) {
      const b = await w.get(o, 1 << 16);
      for (let k = 0; k + 16 < b.length || (o + b.length >= src.size && k < b.length); k++) {
        const s = flacFrameAt(b, k, info);
        if (s >= 0) return [o + k, s];
      }
      if (o + b.length >= src.size) break;
      o += b.length - 16;
    }
    return [src.size, -1];
  };
  // Skip ahead (fixed block size: frame numbers make it exact enough to land before `from`).
  let [a, sa] = await next(info.audioStart);
  if (from > 0 && info.minBlock === info.maxBlock) {
    let lo = a, hi = src.size;
    while (hi - lo > PIECE / 4) {
      const mid = Math.floor((lo + hi) / 2), [o, s] = await next(mid);
      if (s >= 0 && s / info.rate <= from) lo = o; else hi = mid;
    }
    [a, sa] = await next(lo);
  }
  while (a < src.size && sa >= 0) {
    let [b, sb] = await next(a + PIECE);
    const bytes = await src.read(a, b);
    const t1 = sb >= 0 ? sb / info.rate : NaN;
    yield { bytes: cat(info.head, bytes), t0: sa / info.rate, t1, pre: 0, post: 0 };
    if (sb < 0) break;
    a = b; sa = sb;
  }
}

// ---------- Ogg (Opus, Vorbis) ----------
interface Page { o: number; len: number; granule: number; head: boolean }
function pageAt(b: Uint8Array, o: number): Page | null {
  if (o + 27 > b.length || str(b, o) !== 'OggS' || b[o + 4] !== 0) return null;
  const ns = b[o + 26];
  if (o + 27 + ns > b.length) return null;
  let len = 27 + ns;
  for (let i = 0; i < ns; i++) len += b[o + 27 + i];
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const lo = v.getUint32(o + 6, true), hi = v.getInt32(o + 10, true);
  return { o, len, granule: hi === -1 && lo === 0xffffffff ? -1 : hi * 2 ** 32 + lo, head: false };
}
export interface OggInfo { rate: number; preskip: number; headers: Uint8Array; dataStart: number }
/** The header pages (to put in front of every piece) and the time base. */
export async function oggInfo(src: ByteSource): Promise<OggInfo | null> {
  const w = new Win(src);
  let o = 0, rate = 0, preskip = 0;
  for (let n = 0; n < 50; n++) {
    const b = await w.get(o, 65536 + 300), p = pageAt(b, 0);
    if (!p) return null;
    if (n === 0) {
      const pk = b.subarray(27 + b[26]);
      if (str(pk, 0, 8) === 'OpusHead') { rate = 48000; preskip = pk[10] | (pk[11] << 8) }
      else if (str(pk, 1, 6) === 'vorbis') rate = new DataView(pk.buffer, pk.byteOffset).getUint32(12, true);
      else return null;
    } else if (p.granule > 0) return { rate, preskip, headers: await src.read(0, o), dataStart: o };
    o += p.len;
  }
  return null;
}
async function* oggPieces(src: ByteSource, info: OggInfo, from: number): AsyncGenerator<Piece> {
  const w = new Win(src), time = (g: number) => Math.max(0, (g - info.preskip) / info.rate);
  let o = info.dataStart, prevEnd = 0; // time where the current page's audio starts
  let run: Page[] = [], warm: Page[] = [], bytes = 0, runStart = 0;
  const out = async (nextPage?: Page): Promise<Piece> => {
    const all = [...warm, ...run, ...(nextPage ? [nextPage] : [])];
    const a = all[0].o, z = all[all.length - 1].o + all[all.length - 1].len;
    const last = run.filter(p => p.granule >= 0).pop();
    const t1 = last ? time(last.granule) : runStart;
    return { bytes: cat(info.headers, await src.read(a, z)), t0: runStart, t1, pre: 0, post: nextPage && nextPage.granule >= 0 ? time(nextPage.granule) - t1 : 0 };
  };
  while (o < src.size) {
    const b = await w.get(o, 65536 + 300), p = pageAt(b, 0);
    if (!p) break;
    p.o = o; o += p.len;
    const end = p.granule >= 0 ? time(p.granule) : prevEnd;
    if (end <= from) { warm = [...warm.slice(-1), p]; prevEnd = end; continue }
    if (!run.length) runStart = prevEnd;
    run.push(p); bytes += p.len; prevEnd = end;
    if (bytes >= PIECE && p.granule >= 0) {
      const nb = await w.get(o, 65536 + 300), np = pageAt(nb, 0);
      if (np) np.o = o;
      yield await out(np ?? undefined);
      warm = run.slice(-1); run = []; bytes = 0;
    }
  }
  if (run.length) yield await out();
}

// ---------- WebM / Matroska ----------
const ID = {
  EBML: 0x1a45dfa3, Segment: 0x18538067, Cluster: 0x1f43b675, Timecode: 0xe7, Info: 0x1549a966, Tracks: 0x1654ae6b, TimecodeScale: 0x2ad7b1, Cues: 0x1c53bb6b, Tags: 0x1254c367,
  TrackEntry: 0xae, CodecID: 0x86, CodecPrivate: 0x63a2, CodecDelay: 0x56aa,
};
/** An EBML element header at o: id (with marker bits), data size (-1: unknown) and header length. */
export function ebmlAt(b: Uint8Array, o: number): { id: number; size: number; hl: number } | null {
  if (o >= b.length) return null;
  let l = 1, m = 0x80;
  while (l <= 4 && !(b[o] & m)) { l++; m >>= 1 }
  if (l > 4 || o + l > b.length) return null;
  let id = 0;
  for (let i = 0; i < l; i++) id = id * 256 + b[o + i];
  const p = o + l;
  if (p >= b.length) return null;
  let sl = 1; m = 0x80;
  while (sl <= 8 && !(b[p] & m)) { sl++; m >>= 1 }
  if (sl > 8 || p + sl > b.length) return null;
  let size = b[p] & (m - 1), all = size === m - 1;
  for (let i = 1; i < sl; i++) { size = size * 256 + b[p + i]; if (b[p + i] !== 0xff) all = false }
  return { id, size: all ? -1 : size, hl: l + sl };
}
const uint = (b: Uint8Array, o: number, n: number) => { let v = 0; for (let i = 0; i < n; i++) v = v * 256 + b[o + i]; return v };
export interface WebmInfo { head: Uint8Array; scale: number; firstCluster: number; delay: number }
/** The Opus pre-skip (from OpusHead) or the CodecDelay of the first track, in seconds. */
function webmDelay(b: Uint8Array, o: number, end: number): number {
  for (let p = o; p < end;) {
    const t = ebmlAt(b, p);
    if (!t || t.size < 0) break;
    if (t.id === ID.TrackEntry) {
      let codec = '', delay = 0, priv: Uint8Array | null = null;
      for (let q = p + t.hl; q < p + t.hl + t.size;) {
        const x = ebmlAt(b, q);
        if (!x || x.size < 0) break;
        const d = b.subarray(q + x.hl, q + x.hl + x.size);
        if (x.id === ID.CodecID) codec = new TextDecoder().decode(d);
        if (x.id === ID.CodecDelay) delay = uint(b, q + x.hl, x.size) / 1e9;
        if (x.id === ID.CodecPrivate) priv = d;
        q += x.hl + x.size;
      }
      if (codec === 'A_OPUS' && priv && priv.length >= 12 && new TextDecoder().decode(priv.subarray(0, 8)) === 'OpusHead') return (priv[10] | (priv[11] << 8)) / 48000;
      return delay;
    }
    p += t.hl + t.size;
  }
  return 0;
}
/** EBML header + a Segment of unknown size holding Info and Tracks only (no SeekHead or Cues that point outside a piece). */
export async function webmInfo(src: ByteSource): Promise<WebmInfo | null> {
  const b = await src.read(0, Math.min(src.size, 1 << 20));
  const e = ebmlAt(b, 0);
  if (!e || e.id !== ID.EBML) return null;
  const segO = e.hl + e.size, seg = ebmlAt(b, segO);
  if (!seg || seg.id !== ID.Segment) return null;
  let o = segO + seg.hl, scale = 1e6, delay = 0;
  const keep: Uint8Array[] = [];
  while (o < b.length) {
    const c = ebmlAt(b, o);
    if (!c) return null;
    if (c.id === ID.Cluster) {
      const segHead = new Uint8Array([0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff]);
      return { head: cat(b.subarray(0, segO), segHead, ...keep), scale: scale / 1e9, firstCluster: o, delay };
    }
    if (c.size < 0) return null;
    if (c.id === ID.Info || c.id === ID.Tracks) keep.push(b.subarray(o, o + c.hl + c.size));
    if (c.id === ID.Tracks) delay = webmDelay(b, o + c.hl, o + c.hl + c.size);
    if (c.id === ID.Info) {
      for (let p = o + c.hl; p < o + c.hl + c.size;) { const x = ebmlAt(b, p); if (!x || x.size < 0) break; if (x.id === ID.TimecodeScale) scale = uint(b, p + x.hl, x.size); p += x.hl + x.size }
    }
    o += c.hl + c.size;
  }
  return null;
}
async function* webmPieces(src: ByteSource, info: WebmInfo, from: number): AsyncGenerator<Piece> {
  const w = new Win(src);
  /** The cluster at o: its timecode and where the next top-level element starts. */
  const cluster = async (o: number): Promise<{ o: number; end: number; t: number } | null> => {
    const h = await w.get(o, 64), c = ebmlAt(h, 0);
    if (!c || c.id !== ID.Cluster) return null;
    let t = NaN, p = o + c.hl;
    if (c.size >= 0) {
      const b = await w.get(p, 32), x = ebmlAt(b, 0);
      if (x && x.id === ID.Timecode) t = uint(b, x.hl, x.size);
      return { o, end: o + c.hl + c.size, t: t * info.scale };
    }
    // Unknown size (MediaRecorder): walk the children until something that is not one.
    for (;;) {
      if (p >= src.size) break;
      const b = await w.get(p, 16), x = ebmlAt(b, 0);
      if (!x || x.size < 0 || x.id === ID.Cluster || x.id === ID.Cues || x.id === ID.Tags) break;
      if (x.id === ID.Timecode) t = uint(await w.get(p + x.hl, x.size), 0, x.size);
      p += x.hl + x.size;
    }
    return { o, end: Math.min(p, src.size), t: t * info.scale };
  };
  let cl = await cluster(info.firstCluster), warm: typeof cl = null;
  while (cl) {
    let first = cl, last = cl, bytes = cl.end - cl.o, nx = cl.end < src.size ? await cluster(cl.end) : null;
    if (nx && nx.t <= from) { warm = cl; cl = nx; continue }
    while (nx && bytes < PIECE) { last = nx; bytes += nx.end - nx.o; nx = nx.end < src.size ? await cluster(nx.end) : null }
    // the next cluster as post-roll, when its length is known (the one after it starts)
    const after = nx && nx.end < src.size ? await cluster(nx.end) : null;
    const post = nx && after ? after.t - nx.t : 0;
    const a = (warm ?? first).o, z = post > 0 ? nx!.end : last.end;
    // Block times count the codec delay the decoder drops: the file's own clock is that much earlier.
    const d = info.delay;
    yield { bytes: cat(info.head, await src.read(a, z)), t0: Math.max(0, first.t - d), t1: nx ? nx.t - d : NaN, pre: warm ? first.t - warm.t : 0, post, delay: d };
    warm = last; cl = nx;
  }
}

// ---------- all together ----------
/**
 * Pieces of the file from time `from` on (pieces that end before it are not
 * read as audio). t1 is NaN for a last piece whose end is only known after
 * decoding. Throws for containers or codecs we cannot cut.
 */
export async function* pieces(src: ByteSource, from = 0, to = Infinity, wav?: WavInfo | null): AsyncGenerator<Piece> {
  const head = await src.read(0, Math.min(src.size, 1 << 20));
  const k = kindOf(head);
  if (k === 'wav') { if (!wav) throw new Error('wav: no format'); yield* wavPieces(src, wav, from, to); return }
  if (k === 'mpeg') { yield* mpegPieces(src, from); return }
  if (k === 'mp4') { yield* mp4Pieces(src, from); return }
  if (k === 'flac') { const f = flacInfo(head); if (!f) throw new Error('flac: no STREAMINFO'); yield* flacPieces(src, f, from); return }
  if (k === 'ogg') { const o = await oggInfo(src); if (!o) throw new Error('ogg: unknown codec'); yield* oggPieces(src, o, from); return }
  if (k === 'webm') { const w = await webmInfo(src); if (!w) throw new Error('webm: no clusters'); yield* webmPieces(src, w, from); return }
  throw new Error('unknown container');
}
