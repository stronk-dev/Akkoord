import { t as msg, locale } from './i18n.ts';
// Setlist flow hints (pure): what changes between two consecutive songs
// (retune, capo, a big tempo jump), and "vul aan tot N minuten" suggestions
// that favour songs not played for a while.

import { parseSong, parseClock } from '../song/parse.ts';
import { parseTempo } from '../music/beat.ts';
import { parseTuning } from '../music/tuning.ts';

export interface SongFacts { tuning: string; tuningName: string; capo: number; tempo: number | null; duration: number }

/** The bits of a song text the setlist hints need. */
export function facts(body: string): SongFacts {
  const m = parseSong(body).meta, t = parseTuning(m.tuning || '');
  const tempo = parseTempo(m.tempo);
  return {
    tuning: t.id === 'custom' ? 'custom:' + t.midi.join() : t.id,
    tuningName: t.id === 'std' ? 'standaard' : t.name,
    capo: parseInt(m.capo || '0', 10) || 0,
    tempo,
    duration: Math.round(parseClock(m.duration || '') ?? 0),
  };
}

export interface HintItem { song?: number; version?: number; bpm?:number; break?: boolean; capo?: number }
/** A tempo change at least this big (BPM) between two songs is flagged. */
export const TEMPO_JUMP = 40;

/**
 * Hints per item about the change from the song before it (index = item
 * index). A break resets: there is time to retune there.
 */
export function transitions(items: HintItem[], factsOf: (id: number) => SongFacts | null): string[][] {
  const out: string[][] = items.map(() => []);
  let prev: { f: SongFacts; capo: number } | null = null;
  items.forEach((it, i) => {
    if (it.break || !it.song) { prev = null; return }
    const selected = factsOf(it.version || it.song);
    const f = selected && it.bpm != null ? { ...selected, tempo: it.bpm } : selected;
    if (!f) { prev = null; return }
    const capo = it.capo ?? f.capo;
    if (prev) {
      const h = out[i];
      if (prev.f.tuning !== f.tuning) h.push(`${msg('setlist.tune')}: ${prev.f.tuningName} → ${f.tuningName}`);
      if (prev.capo !== capo) h.push(capo ? (prev.capo ? `${msg('musicMsg.capo')} ${prev.capo} → ${capo}` : msg('setlist.capoOn', {fret:capo})) : msg('setlist.capoOff'));
      if (prev.f.tempo && f.tempo && Math.abs(prev.f.tempo - f.tempo) >= TEMPO_JUMP) h.push(`${msg('uiOpnames.tempo')} ${Math.round(prev.f.tempo)} → ${Math.round(f.tempo)} BPM`);
    }
    prev = { f, capo };
  });
  return out;
}

export interface Candidate { id: number; title: string; status: string; duration: number; last: string | null }
/**
 * Songs to add so the set reaches `need` seconds: Klaar songs with a Duur:,
 * not on the set yet, longest-unplayed first (never played before all), each
 * added while it still fits (60 s slack). Stops once within a minute.
 */
export function fillTo(cands: Candidate[], onSet: Set<number>, need: number, prefer: Set<number> = new Set()): Candidate[] {
  // The band's Achter de hand songs for the evening come first (W74); then the longest not played.
  const pool = cands.filter(c => c.status === 'klaar' && c.duration > 0 && !onSet.has(c.id))
    .sort((a, b) => +prefer.has(b.id) - +prefer.has(a.id) || (a.last ?? '').localeCompare(b.last ?? '') || a.title.localeCompare(b.title, locale()));
  const out: Candidate[] = [];
  let left = need;
  for (const c of pool) {
    if (left < 60) break;
    if (c.duration <= left + 60) { out.push(c); left -= c.duration }
  }
  return out;
}
