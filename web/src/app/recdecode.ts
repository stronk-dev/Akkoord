import { t as uiText } from './i18n.ts';
// Decoding a recording in the browser, in pieces, so a 2–3 h rehearsal never
// has to exist as PCM at once (for the analysis and for condensed exports):
// - WAV: read and convert the PCM ourselves for the analysis; for exports a
//   run of frames gets a header and goes through the decoder (it resamples).
// - MP3 / ADTS AAC, M4A (AAC, also fragmented), FLAC, Ogg (Opus, Vorbis) and
//   WebM: cut into self-contained pieces (music/containers.ts), each decoded
//   by Web Audio (an OfflineAudioContext at the wanted rate resamples for us).
// - Anything else, or a file a piece decoder chokes on: one decode of the
//   whole file, up to WHOLE_LIMIT.
// - Bigger than that and still not cuttable: for the analysis only, the
//   "slow route" plays the file muted at 4× through a MediaElementAudioSourceNode
//   and listens (about a quarter of the recording's length).
// The bytes come from the picked file, or from the server with Range requests
// (to analyse again later, or export, from any device).

import { SR, Analyzer, parseWav, wavToMono, Resampler, type Analysis } from '../music/segment.ts';
import { pieces, setPieceSize, type ByteSource, type Piece } from '../music/containers.ts';
import { mixTo } from '../music/export.ts';
export type { ByteSource };

export const fileBytes = (f: Blob): ByteSource => ({
  size: f.size,
  read: async (a, b) => new Uint8Array(await f.slice(a, b).arrayBuffer()),
});

export const urlBytes = (url: string, size: number): ByteSource => ({
  size,
  async read(a, b) {
    if (b <= a) return new Uint8Array(0);
    const r = await fetch(url, { credentials: 'same-origin', headers: { Range: `bytes=${a}-${b - 1}` } });
    if (r.status !== 206 && r.status !== 200) throw new Error('fetch ' + r.status);
    const buf = new Uint8Array(await r.arrayBuffer());
    return r.status === 200 ? buf.subarray(a, b) : buf;
  },
});

const WAV_BLOCK = 4 << 20;
// The browser test cuts its small files into many pieces.
try { const n = +(localStorage.getItem('akkoord.test.piece') ?? 0); if (n > 0) setPieceSize(n) } catch { /* no storage */ }
/** Containers we can only decode whole; beyond this size we do not try (memory). */
export const WHOLE_LIMIT = 400 << 20;
const breathe = () => new Promise(r => setTimeout(r, 0));

const ctxs = new Map<number, OfflineAudioContext>();
async function decodeAll(bytes: Uint8Array, rate: number): Promise<AudioBuffer> {
  let ctx = ctxs.get(rate);
  if (!ctx) { ctx = new OfflineAudioContext(1, 1, rate); ctxs.set(rate, ctx) }
  return ctx.decodeAudioData(bytes.slice().buffer); // decodeAudioData takes (detaches) its buffer
}
const channelsOf = (b: AudioBuffer) => Array.from({ length: b.numberOfChannels }, (_, c) => b.getChannelData(c));

/** Decode one piece and keep the samples of [t0, t1) (dropping the warm-up and post-roll). */
export async function decodePiece(p: Piece, rate: number): Promise<Float32Array[]> {
  const buf = await decodeAll(p.bytes, rate), L = buf.length;
  let a: number, z: number;
  if (Number.isFinite(p.t1)) { const n = Math.round((p.t1 - p.t0) * rate); z = Math.max(0, L - Math.round(p.post * rate)); a = Math.max(0, z - n) }
  else { a = Math.max(0, Math.min(L, Math.round((p.pre - (p.pre > 0 ? p.delay ?? 0 : 0)) * rate))); z = L }
  return channelsOf(buf).map(c => c.subarray(a, z));
}

export interface Block { t0: number; chs: Float32Array[] }
/**
 * Decoded audio from about `from` to `to` (seconds) as blocks at `rate` with
 * `channels` channels; each block says where it starts. progress gets 0..1.
 */
export async function* pcm(src: ByteSource, rate: number, channels: number, from = 0, to = Infinity, progress: (f: number) => void = () => {}): AsyncGenerator<Block> {
  const head = await src.read(0, Math.min(src.size, 1 << 20));
  const wav = parseWav(head, src.size);
  let n = 0, bad = 0;
  try {
    for await (const p of pieces(src, from, to, wav)) {
      if (p.t0 >= to) break;
      let chs: Float32Array[];
      try { chs = await decodePiece(p, rate) } catch (e) {
        if (!n) throw e; // the first piece already fails: this decoder cannot do pieces of this file
        bad++;
        if (bad > 3 && bad > n / 3) throw new Error('decode');
        chs = Array.from({ length: channels }, () => new Float32Array(Math.max(0, Math.round(((Number.isFinite(p.t1) ? p.t1 : p.t0) - p.t0) * rate))));
      }
      n++;
      yield { t0: p.t0, chs: mixTo(chs, channels) };
      if (Number.isFinite(to) && to > from) progress(Math.min(1, ((Number.isFinite(p.t1) ? p.t1 : p.t0) - from) / (to - from)));
      await breathe();
    }
    return;
  } catch (e) {
    if (n) throw e;
  }
  // Not cuttable: the whole file at once, if it is not too big.
  if (src.size > WHOLE_LIMIT) throw new Error('too large');
  const buf = await decodeAll(await src.read(0, src.size), rate), all = mixTo(channelsOf(buf), channels);
  const a = Math.max(0, Math.floor(from * rate)), z = Math.min(buf.length, Number.isFinite(to) ? Math.ceil(to * rate) : buf.length);
  for (let i = a; i < z; i += rate * 60) {
    yield { t0: i / rate, chs: all.map(c => c.subarray(i, Math.min(z, i + rate * 60))) };
    progress((i - a) / Math.max(1, z - a));
    await breathe();
  }
}

/** Stream mono samples at SR into a local consumer (the importer's chord estimate); nothing is uploaded. */
export async function decodeInto(src: ByteSource, an: { push(x: Float32Array): void },
  progress: (f: number) => void, cancelled: () => boolean): Promise<void> {
  const head = await src.read(0, Math.min(src.size, 1 << 20));
  const stop = () => { if (cancelled()) throw new Error('cancelled') };
  const wav = parseWav(head, src.size);
  if (wav) {
    const frame = (wav.bits / 8) * wav.channels, rs = new Resampler(wav.rate);
    const end = Math.min(src.size, wav.dataOffset + wav.dataSize), block = Math.max(frame, Math.floor(WAV_BLOCK / frame) * frame);
    for (let o = wav.dataOffset; o < end;) {
      const b = await src.read(o, Math.min(end, o + block));
      if (!b.length) break;
      an.push(rs.push(wavToMono(b, wav)));
      o += b.length;
      progress((o - wav.dataOffset) / (end - wav.dataOffset));
      stop(); await breathe();
    }
    return;
  }
  let bytes = 0;
  for await (const b of pcm(src, SR, 1, 0, Infinity)) {
    an.push(b.chs[0]);
    bytes += b.chs[0].length;
    progress(Math.min(0.99, bytes / SR / Math.max(1, estDuration)));
    stop();
  }
}

/** The analysis and, when it took a detour, a note for the user. */
export interface Analysed { analysis: Analysis; note: string; length?: number }

/** Decode and analyse; progress gets 0..1. mediaUrl allows the slow route for big files we cannot cut. */
export async function analyzeBytes(src: ByteSource, progress: (f: number) => void, cancelled: () => boolean = () => false, mediaUrl = ''): Promise<Analysed> {
  const an = new Analyzer();
  const head = await src.read(0, Math.min(src.size, 1 << 20));
  const stop = () => { if (cancelled()) throw new Error('cancelled') };
  const wav = parseWav(head, src.size);
  if (wav) {
    const frame = (wav.bits / 8) * wav.channels, rs = new Resampler(wav.rate);
    const end = Math.min(src.size, wav.dataOffset + wav.dataSize), block = Math.max(frame, Math.floor(WAV_BLOCK / frame) * frame);
    for (let o = wav.dataOffset; o < end;) {
      const b = await src.read(o, Math.min(end, o + block));
      if (!b.length) break;
      an.push(rs.push(wavToMono(b, wav)));
      o += b.length;
      progress((o - wav.dataOffset) / (end - wav.dataOffset));
      stop(); await breathe();
    }
    return { analysis: an.finish(), note: '', length: (end - wav.dataOffset) / frame / wav.rate };
  }
  let got = false, length = 0;
  try {
    for await (const b of pcm(src, SR, 1, 0, Infinity)) {
      an.push(b.chs[0]); got = true;
      length = Math.max(length, b.t0 + b.chs[0].length / SR);
      // pieces do not know the duration up front: bytes are a good measure
      progress(Math.min(0.99, (b.t0 + b.chs[0].length / SR) / Math.max(1, estDuration)));
      stop();
    }
    return { analysis: an.finish(), note: '', length };
  } catch (e) {
    if (got || (e as Error).message === 'cancelled' || !mediaUrl || (e as Error).message !== 'too large') throw e;
  }
  // Too big to decode whole and not cuttable: listen to it at 4x.
  return { analysis: await capture(mediaUrl, progress, cancelled), note: uiText('uiOpnames.ditBestandIsBeluisterdIn') };
}
let estDuration = 1;
/** For progress while analysing pieces: the duration if known (the media element tells). */
export const setEstimate = (d: number) => { estDuration = d > 0 ? d : 1 };

/**
 * The slow route: play the file muted at 4x into a ScriptProcessor and analyse
 * what comes out (4x keeps 11–12 kHz of effective sample rate, above the 8192
 * Hz the analysis needs; browsers mute audio at higher rates). Times come out
 * scaled by the real duration afterwards, like every analysis.
 */
async function capture(url: string, progress: (f: number) => void, cancelled: () => boolean): Promise<Analysis> {
  const RATE = 4;
  const ctx = new AudioContext();
  await ctx.resume().catch(() => {});
  const a = new Audio();
  a.preload = 'auto'; a.src = url;
  a.preservesPitch = false; (a as any).webkitPreservesPitch = false;
  await new Promise<void>((res, rej) => { a.onloadedmetadata = () => res(); a.onerror = () => rej(new Error('media')) });
  const node = ctx.createMediaElementSource(a), sp = ctx.createScriptProcessor(4096, 2, 1);
  const an = new Analyzer(), rs = new Resampler(ctx.sampleRate / RATE), d = Number.isFinite(a.duration) ? a.duration : 0;
  sp.onaudioprocess = e => {
    const L = e.inputBuffer.getChannelData(0), R = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : L;
    const m = new Float32Array(L.length);
    for (let i = 0; i < m.length; i++) m[i] = (L[i] + R[i]) / 2;
    an.push(rs.push(m));
    if (d) progress(Math.min(0.99, a.currentTime / d));
  };
  node.connect(sp); sp.connect(ctx.destination); // the processor writes nothing: silent
  a.playbackRate = RATE;
  try {
    await a.play();
    await new Promise<void>((res, rej) => {
      a.onended = () => res();
      a.onerror = () => rej(new Error('media'));
      const t = setInterval(() => { if (cancelled()) { clearInterval(t); rej(new Error('cancelled')) } if (a.ended) { clearInterval(t); res() } }, 1000);
    });
  } finally {
    a.pause(); sp.disconnect(); node.disconnect(); ctx.close();
  }
  return an.finish();
}
