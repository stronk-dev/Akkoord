// The audio graph and the recording's revisioned tuning endpoint. The
// active source, song key and performance settings live in playstate.ts.
import { api } from './core.ts';
import { listenCtx, listenResume, mediaNode, pitchOutput } from './listen.ts';

export interface Tuning { audio_rev: number; rev: number; cents: number; writable: boolean; author?: string; updated?: number }
export const tuningPath = (recording: number) => '/api/recordings/' + recording + '/tuning';
export const readTuning = (recording: number) => api<Tuning>('GET', tuningPath(recording), undefined, true);
export const writeTuning = (recording: number, base: Tuning, cents: number) =>
  api<Tuning>('PUT', tuningPath(recording), { audio_rev:base.audio_rev, rev:base.rev, cents }, true);

let processor: AudioWorkletNode | null = null;
let moduleReady: Promise<void> | null = null;
let serial = 0;
export const resetPitch = () => processor?.port.postMessage('reset');

export function disconnect() {
  serial++;
  pitchOutput(null);
  if (processor) {
    processor.port.postMessage(null);
    processor.onprocessorerror = null;
    processor = null;
  }
}

export async function connectPitch(audio: HTMLAudioElement, offset: number, fail: () => void) {
  const id = ++serial;
  if (!offset) { disconnect(); return }
  if (processor) { processor.port.postMessage(offset); return }
  const ctx = listenCtx();
  const src = document.querySelector<HTMLMetaElement>('meta[name=akkoord-pitch]')?.content;
  if (!src || !ctx?.audioWorklet) { fail(); return }
  listenResume();
  try {
    moduleReady ??= ctx.audioWorklet.addModule(src).catch(err => { moduleReady = null; throw err });
    await moduleReady;
    if (id !== serial) return;
    if (!mediaNode(audio)) { fail(); return }
    processor = new AudioWorkletNode(ctx, 'akkoord-pitch', { outputChannelCount: [2] });
    processor.onprocessorerror = fail;
    processor.port.postMessage(offset);
    pitchOutput(processor);
  } catch { if (id === serial) fail() }
}
