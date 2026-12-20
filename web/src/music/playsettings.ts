// One rule for how a song plays along: which key the sheet shows, how far
// the audio shifts, which Partijen mix and speed apply, and the chip that
// says so. Pure, no DOM; every player and sheet asks this module instead of
// stacking its own layers (docs/UX.md §4ak, docs/TRACKS.md "Pitch").
//
// Four layers, each kept once:
//   recording  how this audio sounds against the sheet's base key at A = 440
//              (the band's correction, or the member's own "Alleen voor mij")
//   moment     the setlist entry's gig key, plus the temporary stage ±
//   member     my key for this song (song_views.semis), my mix and my speed
//   device     the A reference of this device
//
// Target key = moment if there is one, else member; the stage ± adds to it.
// Pitch played = correction + 100 × target key + device reference. Capo only
// changes the shapes, never the sound. The sheet and the audio always agree:
// when the source cannot shift (an embed, the Origineel bypass) the result
// says so and offers the key that is really heard.
import { fmtSteps, transposeKey } from '../song/chord.ts';
import { PRESETS, type PartPreset } from './parts.ts';

export type PlaySource = 'audio' | 'stems' | 'local' | 'youtube' | 'spotify' | 'manual' | 'none';
export type PlayContext = 'song' | 'recording' | 'setlist' | 'podium';
export type PartsState = 'ready' | 'making' | 'none';

export interface PlayInput {
  /** The sheet's base key as written ("G", "Em"); empty when unknown. */
  base?: string;
  /** Where the song plays: the song page, a recording, a setlist run or Podium. */
  context: PlayContext;
  source: PlaySource;
  /** The recording's correction in cents (−1200..1200); absent for a local file or a stem group. */
  recording?: { band: number; mine?: number | null } | null;
  /** The setlist entry's gig key in semitones; absent off a setlist. */
  entry?: { transpose: number } | null;
  /** The stage ± of this screen, in semitones (0 off stage). */
  stage?: number;
  member?: { semis?: number; capo?: number | null; mix?: PartPreset; speed?: number };
  /** The device's A reference in Hz (default 440). */
  device?: { reference?: number };
  /** Partijen of this recording. */
  parts?: PartsState;
  /** Speeds the source offers (YouTube); absent: any speed. */
  rates?: number[];
  /** The member asked for this exact shift, octave included: do not fold. */
  keepOctave?: boolean;
  /** Origineel: bypass every audio change. */
  original?: boolean;
}

export type KeyOrigin = 'blad' | 'jij' | 'optreden' | 'podium';

export interface PlayResolved {
  /** The pitch everyone should hear, relative to the sheet's base key at A = 440. */
  target: { steps: number; cents: number };
  origin: KeyOrigin;
  sheet: { steps: number; key: string; capo: number; shapes: string };
  /** cents: what the shifter plays (null: the source cannot shift). heard: semitones the audio sounds from the base key. */
  audio: { cents: number | null; steps: number; correction: number; mine: boolean; folded: boolean; heard: number };
  /** False when what you hear is not the sheet's key (an embed or the bypass). */
  agree: boolean;
  /** The sheet steps that would match what is heard, offered as "Blad in G zolang dit speelt". */
  follow: number | null;
  parts: { preset: PartPreset | null; state: PartsState | 'unavailable' };
  speed: number | null;
  chip: string;
  notes: string[];
}

export const CENTS_MAX = 1200, FINE_MAX = 50, STEPS_MAX = 12;
const int = (n: unknown, lo: number, hi: number) =>
  Number.isFinite(n) ? Math.max(lo, Math.min(hi, Math.round(n as number))) : 0;
const signed = (n: number) => (n > 0 ? '+' : n < 0 ? '−' : '±') + Math.abs(n);
const mod12 = (n: number) => ((n % 12) + 12) % 12;

/** A total correction as a semitone and a fine part of at most ±50 cents (50 stays fine). */
export function splitCents(total: number): { semis: number; fine: number } {
  const c = int(total, -CENTS_MAX, CENTS_MAX);
  const semis = Math.sign(c) * Math.floor((Math.abs(c) + 49) / 100);
  return { semis, fine: c - semis * 100 };
}
/** A semitone plus a fine part as one stored value (−1200..1200). */
export function joinCents(semis: number, fine: number): number {
  return int(int(semis, -STEPS_MAX, STEPS_MAX) * 100 + int(fine, -FINE_MAX, FINE_MAX), -CENTS_MAX, CENTS_MAX);
}
/** "+30 ct", "−½ −30 ct", "+1 ct": the semitone part in tones, as everywhere. */
export function fmtCents(total: number): string {
  const { semis, fine } = splitCents(total);
  return [fmtSteps(semis), fine ? signed(fine) + ' ct' : ''].filter(Boolean).join(' ');
}
/** Cents from A = 440 for a reference in Hz (430–450). */
export function referenceCents(hz?: number): number {
  if (!Number.isFinite(hz) || !hz || Math.abs(hz - 440) < 0.05) return 0;
  return Math.round(1200 * Math.log2(Math.max(400, Math.min(480, hz)) / 440));
}
/** Beyond ±7 semitones an octave toward zero is the same key with fewer artefacts; beyond ±12 always. */
export function foldSteps(steps: number, keepOctave = false): number {
  let s = Math.round(steps);
  while (Math.abs(s) > STEPS_MAX) s -= 12 * Math.sign(s);
  if (!keepOctave && Math.abs(s) > 7) s -= 12 * Math.sign(s);
  return s;
}

const NAME: Record<string, string> = { youtube: 'YouTube', spotify: 'Spotify' };
const shifts = (s: PlaySource) => s === 'audio' || s === 'stems' || s === 'local';

export function resolvePlay(i: PlayInput): PlayResolved {
  const base = (i.base ?? '').trim();
  const stage = int(i.stage ?? 0, -24, 24);
  const member = int(i.member?.semis ?? 0, -STEPS_MAX, STEPS_MAX);
  const entry = i.entry ? int(i.entry.transpose, -STEPS_MAX, STEPS_MAX) : null;
  // The moment replaces my own key; the stage ± adds to whichever applies.
  const steps = (entry ?? member) + stage;
  const origin: KeyOrigin = stage ? 'podium' : entry != null ? 'optreden' : member ? 'jij' : 'blad';
  const reference = referenceCents(i.device?.reference);
  const capo = int(i.member?.capo ?? 0, 0, 11);
  const keyAt = (n: number) => base ? transposeKey(base, n) : '';
  const sheet = { steps, key: keyAt(steps), capo, shapes: capo ? keyAt(steps - capo) : keyAt(steps) };

  // The recording layer: my own device value replaces the band's for me.
  const rec = i.recording;
  const mineSet = rec?.mine != null && Number.isFinite(rec.mine);
  const correction = rec ? int(mineSet ? rec.mine : rec.band, -CENTS_MAX, CENTS_MAX) : 0;
  const notes: string[] = [];
  const name = NAME[i.source];
  let cents: number | null = null, audioSteps = 0, folded = false, heard = 0;
  if (shifts(i.source) && i.original) {
    cents = 0;
    notes.push('Origineel: je hoort de opname zonder correctie of transpositie.');
  } else if (shifts(i.source)) {
    audioSteps = foldSteps(steps, i.keepOctave);
    folded = audioSteps !== steps;
    let total = correction + audioSteps * 100 + reference;
    // The shifter's range: keep the key and the fine part, drop an octave.
    while (Math.abs(total) > CENTS_MAX) { total -= 1200 * Math.sign(total); audioSteps -= 12 * Math.sign(audioSteps || total); folded = true }
    cents = total;
    heard = audioSteps;
    if (folded) notes.push('De opname speelt een octaaf dichterbij, in dezelfde toonsoort.');
  } else if (name) {
    notes.push(`${name} speelt in de originele toonhoogte. Akkoord kan ${name} niet verschuiven of in partijen splitsen.`);
    if (steps) notes.push('Kies een opname van de band of een eigen bestand om te transponeren.');
  } else if (i.source === 'manual') {
    notes.push('De muziek speelt buiten Akkoord: de toonhoogte en het tempo stel je daar in.');
  }
  // What is heard is the sheet's key only when the audio really moved there.
  const agree = i.source === 'none' || i.source === 'manual' || mod12(heard) === mod12(steps);
  const follow = agree || i.source === 'none' || i.source === 'manual' ? null : 0;

  // Partijen: only band audio with parts; embeds and own files never.
  const state: PartsState | 'unavailable' = i.source === 'audio' ? i.parts ?? 'none' : 'unavailable';
  const want = i.member?.mix ?? 'all';
  const preset: PartPreset | null = state === 'ready' ? want : state === 'unavailable' ? null : 'all';

  // Speed: a run-through is not slow practice; Spotify and outside links have none.
  let speed: number | null = i.source === 'spotify' || i.source === 'manual' || i.source === 'none' ? null
    : i.context === 'setlist' || i.context === 'podium' ? 1 : i.member?.speed ?? 1;
  if (speed != null) {
    speed = Math.max(0.25, Math.min(2, speed));
    if (i.rates?.length) speed = i.rates.reduce((a, b) => Math.abs(b - speed!) < Math.abs(a - speed!) ? b : a);
  }
  if (i.source === 'spotify') notes.push('Spotify laat het tempo niet aanpassen.');

  // The chip shows only what differs from the sheet as written.
  const chip: string[] = [];
  if (i.original && shifts(i.source)) chip.push('Origineel');
  else {
    const why = [entry ? `${fmtSteps(entry)} optreden` : '', stage ? `${fmtSteps(stage)} podium` : '',
      entry == null && member ? `${fmtSteps(member)} jij` : ''].filter(Boolean).join(', ');
    if (steps || why) {
      const key = steps && base ? sheet.key : '';
      chip.push(key ? key + (why ? ` (${why})` : '') : why || fmtSteps(steps));
    }
    if (name && steps) chip.push(`${name} in ${base || 'origineel'}`);
    if (cents != null && correction) chip.push(fmtCents(correction) + (mineSet ? ' (alleen jij)' : ''));
    if (reference && cents != null) chip.push(`A = ${Math.round(440 * 2 ** (reference / 1200))}`);
  }
  if (preset && preset !== 'all' && preset !== 'mix') chip.push(PRESETS[preset]);
  if (speed != null && speed !== 1) chip.push(Math.round(speed * 100) + '%');

  return {
    target: { steps, cents: reference },
    origin, sheet,
    audio: { cents, steps: audioSteps, correction, mine: !!mineSet, folded, heard },
    agree, follow,
    parts: { preset, state },
    speed, chip: chip.join(' · '), notes,
  };
}
