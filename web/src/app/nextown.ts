// The reader's own line on Podium's Volgende card (M43, A2 BC-20): between two
// songs, at a glance, what the next song asks of me: my part in it as the
// Bezetting names it, or that I sit it out; the band's first keys sound with
// my own patch when I play keys (W80); and the tempo for a count-in. Pure:
// the same parts and cues the sheet reads (instrumentfor.ts, song/cues.ts).
import { cueLine, soundKey } from '../song/cues.ts';
import { parseTempo } from '../music/beat.ts';
import type { PartLite } from './instrumentfor.ts';

export interface NextOwn { part: string; sitOut: boolean; sound: string; patch: string; bpm: number }

/**
 * me: the reader's member id; parts: the next song's Bezetting (none: unknown); mine: the parts
 * the reader plays in it (instrumentFor().parts, the Bezetting's names); keys: the reader plays keys
 * in it; body: the song text; sounds: the reader's own patches by band word; bpm: the set's own tempo.
 */
export function nextOwn(o: { me: number; parts: readonly PartLite[] | null; mine: readonly string[]; keys: boolean; body: string; sounds: Record<string, string>; bpm?: number }): NextOwn {
  const filled = (o.parts ?? []).filter(p => p.state === 'assigned' && p.players.some(a => !a.offer));
  const plays = filled.some(p => p.players.some(a => a.id === o.me && !a.offer));
  let sound = '';
  if (o.keys) for (const line of o.body.split('\n')) {
    const c = cueLine(line);
    if (c?.part === 'keys' && c.sound) { sound = c.sound.trim(); break }
  }
  const tempo = /^\s*(?:tempo|bpm)\s*:\s*(.+)$/im.exec(o.body.split(/\n\s*\[/)[0] ?? '')?.[1];
  return {
    part: plays ? o.mine.join(', ') : '',
    sitOut: filled.length > 0 && !plays,
    sound, patch: sound ? o.sounds[soundKey(sound)] ?? '' : '',
    bpm: Math.round(o.bpm ?? (tempo ? parseTempo(tempo) ?? 0 : 0)),
  };
}
