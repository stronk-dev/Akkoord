// Web MIDI's pure half (M61): what a message from a pad, foot controller or
// keyboard means as a pedal key, and which program change a keys player's own
// sound (W80, "A12 Hammond") asks for at a section. midi.ts owns the browser
// side; nothing here touches a device or the network.

/** A MIDI pedal key, kept in the same map as keyboard keys: `midi:{channel}:{n|cc|pc}{number}`. */
export interface MidiKey { kind: 'n' | 'cc' | 'pc'; num: number; ch: number }

/**
 * The pedal key a message presses, or null. A note on (velocity > 0), a
 * controller crossing to 64 or more (a foot switch sends 127, then 0), or a
 * program change. Releases, clock, bends and aftertouch press nothing; a
 * controller counts again only after it went below 64.
 */
export function midiKey(data: ArrayLike<number>, held: Set<string>): string | null {
  if (data.length < 2) return null;
  const type = data[0] & 0xF0, ch = (data[0] & 0x0F) + 1, a = data[1] & 0x7F, b = (data[2] ?? 0) & 0x7F;
  if (type === 0x90 && b > 0) return `midi:${ch}:n${a}`;
  if (type === 0xC0) return `midi:${ch}:pc${a}`;
  if (type !== 0xB0) return null;
  const k = `midi:${ch}:cc${a}`;
  if (b < 64) { held.delete(k); return null }
  if (held.has(k)) return null;
  held.add(k);
  return k;
}

export function parseMidiKey(k: string): MidiKey | null {
  const m = /^midi:(\d{1,2}):(n|cc|pc)(\d{1,3})$/.exec(k);
  if (!m) return null;
  const ch = Number(m[1]), num = Number(m[3]);
  return ch >= 1 && ch <= 16 && num <= 127 ? { kind: m[2] as MidiKey['kind'], num, ch } : null;
}

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
/** A note number as the name most pads and keyboards show (60 = C4). */
export const noteName = (n: number) => NAMES[n % 12] + (Math.floor(n / 12) - 1);

/**
 * The program my own sound asks for: its first number, counted as my keyboard
 * counts (from 1, as most show, or from 0). Null when there is no number or it
 * is out of range: then nothing is sent.
 */
export function programOf(patch: string, from1: boolean): number | null {
  const m = /\d+/.exec(patch);
  if (!m) return null;
  const n = Number(m[0]) - (from1 ? 1 : 0);
  return n >= 0 && n <= 127 ? n : null;
}

/**
 * The own sound in effect at section `target`, from the stage in document
 * order: section blocks (`seq`) and the keys cues inside them (`patch`, '' for
 * a band word without my own sound). A cue counts from the start of the section
 * that holds it; otherwise the last cue before carries on. Null when the
 * section or every earlier cue is not on this device.
 */
export function soundAt(items: readonly ({ seq: number } | { patch: string })[], target: number): string | null {
  let before: string | null = null, inside = false, reached = false;
  for (const it of items) {
    if ('seq' in it) {
      if (it.seq === target) { inside = reached = true; continue }
      if (inside || it.seq > target) break;
      continue;
    }
    if (inside) return it.patch;
    if (!reached) before = it.patch;
  }
  return reached ? before : null;
}

/** A program change on channel 1–16. */
export const pcMessage = (ch: number, program: number) => [0xC0 | ((ch - 1) & 0x0F), program & 0x7F];
