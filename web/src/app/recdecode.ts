// Decoding a recording for analysis, in the browser and in pieces, so a 2-3 h
// rehearsal does not have to fit in memory as PCM at once:
// - WAV: read and convert the PCM ourselves, block by block (no decoder).
// - MP3 / ADTS AAC: cut at frame boundaries into ~8 MB pieces and decode each
//   with Web Audio (an OfflineAudioContext at 8192 Hz resamples for us).
// - Other containers (m4a, flac, ogg, webm): one decode of the whole file.
// The bytes come from the picked file, or from the server with Range requests
// (to analyse again later, from any device).

import { SR, Analyzer, parseWav, wavToMono, Resampler, frameSync, type Analysis } from '../music/segment.ts';

export interface ByteSource { size: number; read(from: number, to: number): Promise<Uint8Array> }

export const fileBytes = (f: Blob): ByteSource => ({
  size: f.size,
  read: async (a, b) => new Uint8Array(await f.slice(a, b).arrayBuffer()),
});

export const urlBytes = (url: string, size: number): ByteSource => ({
  size,
  async read(a, b) {
    const r = await fetch(url, { credentials: 'same-origin', headers: { Range: `bytes=${a}-${b - 1}` } });
    if (r.status !== 206 && r.status !== 200) throw new Error('fetch ' + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    return r.status === 200 ? buf.subarray(a, b) : buf;
  },
});

const PIECE = 8 << 20, WAV_BLOCK = 4 << 20;
/** Containers we only decode whole; beyond this size we do not try (memory). */
export const WHOLE_LIMIT = 400 << 20;
const breathe = () => new Promise(r => setTimeout(r, 0));

let ctx: OfflineAudioContext | null = null;
async function decode(bytes: Uint8Array): Promise<Float32Array> {
  ctx ??= new OfflineAudioContext(1, 1, SR);
  const buf = await ctx.decodeAudioData(bytes.slice().buffer); // decodeAudioData takes (detaches) its buffer
  if (buf.numberOfChannels === 1) return buf.getChannelData(0);
  const out = new Float32Array(buf.length);
  for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < out.length; i++) out[i] += d[i] / buf.numberOfChannels }
  return out;
}

function id3Size(h: Uint8Array): number {
  if (h.length < 10 || h[0] !== 0x49 || h[1] !== 0x44 || h[2] !== 0x33) return 0;
  return 10 + ((h[6] & 0x7f) << 21 | (h[7] & 0x7f) << 14 | (h[8] & 0x7f) << 7 | (h[9] & 0x7f)) + (h[5] & 0x10 ? 10 : 0);
}

export type Kind = 'wav' | 'mpeg' | 'whole';
/** How we will decode it, from the first bytes. */
export function kindOf(head: Uint8Array, size: number): Kind {
  if (parseWav(head, size)) return 'wav';
  const tag = (o: number) => String.fromCharCode(...head.subarray(o, o + 4));
  if (tag(4) === 'ftyp' || tag(0) === 'fLaC' || tag(0) === 'OggS' || tag(0) === '\x1a\x45\xdf\xa3') return 'whole';
  const skip = id3Size(head);
  if (skip && skip >= head.length) return 'mpeg'; // a huge tag (cover art): trust the ID3 marker
  return frameSync(head.subarray(skip), 0) >= 0 ? 'mpeg' : 'whole';
}

/** Decode and analyse; progress gets 0..1. Throws when the browser cannot decode it. */
export async function analyzeBytes(src: ByteSource, progress: (f: number) => void, cancelled: () => boolean = () => false): Promise<Analysis> {
  const an = new Analyzer();
  await decodeInto(src,an,progress,cancelled);
  return an.finish();
}

/** Stream mono samples into a local consumer without uploading the file. */
export async function decodeInto(src: ByteSource, an: {push(x: Float32Array): void},
  progress: (f: number) => void, cancelled: () => boolean): Promise<void> {
  const head = await src.read(0, Math.min(src.size, 1 << 20));
  const kind = kindOf(head, src.size);
  const stop = () => { if (cancelled()) throw new Error('cancelled') };

  if (kind === 'wav') {
    const f = parseWav(head, src.size)!, frame = (f.bits / 8) * f.channels, rs = new Resampler(f.rate);
    const end = Math.min(src.size, f.dataOffset + f.dataSize), block = Math.max(frame, Math.floor(WAV_BLOCK / frame) * frame);
    for (let o = f.dataOffset; o < end;) {
      const b = await src.read(o, Math.min(end, o + block));
      if (!b.length) break;
      an.push(rs.push(wavToMono(b, f)));
      o += b.length;
      progress((o - f.dataOffset) / (end - f.dataOffset));
      stop(); await breathe();
    }
    return;
  }

  if (kind === 'mpeg') {
    for (let start = 0; start < src.size;) {
      let end = Math.min(src.size, start + PIECE);
      if (end < src.size) { // end on a frame boundary, so the next piece starts on one
        const tail = await src.read(end, Math.min(src.size, end + 65536));
        const k = frameSync(tail, 0);
        end = k < 0 ? Math.min(src.size, end + tail.length) : end + k;
      }
      an.push(await decode(await src.read(start, end)));
      start = end;
      progress(start / src.size);
      stop(); await breathe();
    }
    return;
  }

  if (src.size > WHOLE_LIMIT) throw new Error('too large');
  const all = await src.read(0, src.size);
  progress(0.3); stop();
  const x = await decode(all);
  for (let i = 0; i < x.length; i += SR * 60) {
    an.push(x.subarray(i, Math.min(x.length, i + SR * 60)));
    progress(0.3 + 0.7 * Math.min(1, (i + SR * 60) / x.length));
    stop(); await breathe();
  }
  return;
}
