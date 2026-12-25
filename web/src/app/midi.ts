// Web MIDI on this device (M61; UX §4b3 "Podium, the stage pack", Pedaal): opt-in, local,
// and only where the browser has it (Chrome and Edge on a computer or
// Android; not Safari). In: a pad, a foot controller or a keyboard's note,
// controller or program change works as a pedal key (stagepack.ts keeps the
// one map). Out: the keys player's own sound (W80) as a program change on
// their own keyboard. The browser is asked for access only after the member's
// tap, and again on a later load only while it stays on; no sysex, nothing
// leaves the device.
import { load, store } from './core.ts';
import { midiKey, pcMessage, programOf } from './midimap.ts';

export interface MidiPrefs { on: boolean; out: string; ch: number; from1: boolean }
type State = 'off' | 'asking' | 'on' | 'denied';
// The browser's MIDI objects, as far as this file uses them.
interface Port { id: string; name?: string | null; state?: string; onmidimessage?: ((e: { data: Uint8Array }) => void) | null; send?: (d: number[]) => void }
interface Access { inputs: Map<string, Port>; outputs: Map<string, Port>; onstatechange: (() => void) | null }

const LS = 'akkoord.midi'; // this device's MIDI: on, the output it sends to, channel, how its keyboard counts
let prefs: MidiPrefs = { on: false, out: '', ch: 1, from1: true, ...load<Partial<MidiPrefs>>(LS, {}) };
let access: Access | null = null, state: State = 'off';
const held = new Set<string>(), watchers = new Set<() => void>();
let route: (k: string) => void = () => {}, learn: ((k: string) => void) | null = null;

export const midiSupported = () => typeof navigator !== 'undefined' && typeof (navigator as any).requestMIDIAccess === 'function';
export const midiState = (): State => state;
export const midiPrefs = (): Readonly<MidiPrefs> => prefs;
/** Where pressed keys go: the pedal map (stagepack.ts). */
export const midiRoute = (f: (k: string) => void) => { route = f };
/** While the Pedaal page listens, every key goes to it instead (Toewijzen); returns the undo. */
export function midiLearn(f: (k: string) => void) { learn = f; return () => { if (learn === f) learn = null } }
/** Redraw when access, devices or the choices change; returns the undo. */
export function onMidi(f: () => void) { watchers.add(f); return () => { watchers.delete(f) } }
const changed = () => {
  // Podium's own sound becomes a key while this device sends (a larger target, app.html body.midi-out).
  if (typeof document !== 'undefined') document.body?.classList.toggle('midi-out', midiSends());
  for (const f of watchers) f();
};

const names = (m: Map<string, Port> | undefined) => [...(m?.values() ?? [])].filter(p => p.state !== 'disconnected').map(p => ({ id: p.id, name: p.name || p.id }));
export const midiInputs = () => names(access?.inputs);
export const midiOutputs = () => names(access?.outputs);

export function setMidiPrefs(p: Partial<MidiPrefs>) {
  prefs = { ...prefs, ...p };
  store(LS, prefs);
  last = '';
  changed();
}

function wire() {
  for (const i of access?.inputs.values() ?? []) i.onmidimessage = e => {
    const k = midiKey(e.data, held);
    if (k) (learn ?? route)(k);
  };
}

/** Ask the browser for MIDI (a permission prompt the first time). True when on. */
export async function midiStart(): Promise<boolean> {
  if (!midiSupported()) return false;
  if (access) return true;
  state = 'asking'; changed();
  try {
    access = await (navigator as any).requestMIDIAccess({ sysex: false }) as Access;
  } catch {
    state = 'denied'; setMidiPrefs({ on: false });
    return false;
  }
  state = 'on';
  wire();
  access.onstatechange = () => { wire(); changed() };
  setMidiPrefs({ on: true });
  return true;
}

export function midiStop() {
  for (const i of access?.inputs.values() ?? []) i.onmidimessage = null;
  if (access) access.onstatechange = null;
  access = null; state = 'off'; held.clear();
  setMidiPrefs({ on: false });
}

/** On a later load: back on only when the member left it on. */
export function midiResume() { if (prefs.on && midiSupported()) void midiStart() }

// ---------- out: my own sound as a program change ----------

let last = '', timer = 0;
/** True while something would be sent: MIDI on and an output chosen. */
export const midiSends = () => !!access && !!prefs.out;
/**
 * The own sound in effect where I read now (`where`: the song on show; a new
 * song always sends). Waits a moment so a turn that passes several sections
 * sends once; the same program is not sent twice in a row in one song.
 */
export function midiSound(where: string, patch: string | null) {
  if (!midiSends() || patch === null) return;
  clearTimeout(timer);
  timer = window.setTimeout(() => {
    const program = programOf(patch, prefs.from1), out = access?.outputs.get(prefs.out);
    if (program === null || !out?.send) return;
    const key = `${where}|${prefs.out}|${prefs.ch}|${program}`;
    if (key === last) return;
    try { out.send(pcMessage(prefs.ch, program)) } catch { return }
    last = key;
  }, 80);
}
/** A tap on my own sound: send it at once, even when it was the last one sent. False without a number. */
export function midiNow(patch: string): boolean {
  const program = programOf(patch, prefs.from1), out = access?.outputs.get(prefs.out);
  if (program === null || !out?.send) return false;
  try { out.send(pcMessage(prefs.ch, program)) } catch { return false }
  return true;
}
/** Podium opened again: the first sound is sent even when it did not change. */
export const midiFresh = () => { last = '' };
