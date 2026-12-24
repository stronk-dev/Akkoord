import { t as uiText } from './i18n.ts';
// Analysis of a band take for Aanvullen (AANVULLEN.md A6): beats, tempo,
// chord changes and section starts, as inputs for song/barlines.ts writeBars.
//
// Two steps, cheapest first:
// 1. Numbers the server already made, without downloading audio: the take's
//    Timing (section and sung-line starts, from the "align" job) and its
//    peaks (the "peaks" job). Both jobs run on a machine where the placement
//    allows it, else on this server, and both need the optional ffmpeg; the
//    machine gets only the audio and returns only numbers.
// 2. With the member's go-ahead, the take's audio is decoded here, in the
//    browser (recdecode.ts, in pieces, only the take's span), for chord
//    changes and a sharper pulse. The size is asked every time on mobile
//    data and once per device otherwise (band leader's decision, 18 Dec 2026).
// No song text is read or sent. Nothing goes to a provider.

import { api, bp, load, store, modal } from './core.ts';
import { levelsOf } from './recpeaks.ts';
import { pcm, urlBytes } from './recdecode.ts';
import { SR } from '../music/segment.ts';
import { ChordEstimator } from '../music/estimate.ts';
import { PulseDetector } from '../music/pulse.ts';
import { specific, takeFor, takeLine, type PracticeTake } from '../music/practicetake.ts';
import type { Alignment, Block } from '../song/performance.ts';
import { askFirst, bytesFor, netOf, peakOnsets, sizeLabel, takeInputs, type TakeInputs, type Net } from '../song/takeinputs.ts';

export type { PracticeTake };

/** The takes of a song this member may play (the reference first when the band chose one). */
export async function practiceTakes(song: number): Promise<PracticeTake[]> {
  const r = await api<{ takes?: PracticeTake[] }>('GET', `/api/songs/${song}/tracks?practice=1`, undefined, true);
  return r.ok && r.j && 'takes' in r.j ? r.j.takes ?? [] : [];
}

/** The band's reference take of a song, else its newest band take; null when there is none. */
export async function referenceTake(song: number): Promise<PracticeTake | null> {
  const takes = await practiceTakes(song);
  return takeFor(takes, 'ref') ?? takeFor(takes, 'newest') ?? null;
}

/** The take's Timing: the saved blocks, else the server's proposal; none when it is stale. */
export async function takeTiming(song: number, take: PracticeTake, version = 0): Promise<Block[]> {
  const r = await api<{ items?: Alignment[] }>('GET', `/api/songs/${version || song}/alignments`, undefined, true);
  const a = r.ok ? r.j.items?.find(x => x.source === specific(take)) : undefined;
  if (!a || a.stale) return [];
  return a.blocks.length ? a.blocks : a.proposal?.blocks ?? [];
}

/** The finest server peaks over a recording span, as pairs; null without server peaks. */
async function peaksOver(id: number, lo: number, hi: number): Promise<{ pairs: Int8Array; start: number; perSec: number } | null> {
  const info = await levelsOf(id);
  if (!info) return null;
  const spp = Math.min(...info.levels.map(l => l.spp)), perSec = info.rate / spp;
  const i0 = Math.max(0, Math.floor(lo * perSec)), i1 = Math.ceil(hi * perSec);
  const parts: Int8Array[] = [];
  for (let i = i0; i < i1; i += 65536) {
    const r = await fetch(bp(`/api/recordings/${id}/peaks?spp=${spp}&start=${i}&count=${Math.min(65536, i1 - i)}`), { credentials: 'same-origin' }).catch(() => null);
    if (!r?.ok) return null;
    parts.push(new Int8Array(await r.arrayBuffer()));
  }
  const pairs = new Int8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { pairs.set(p, o); o += p.length }
  return { pairs, start: i0 / perSec, perSec };
}

/** The size of a recording's audio, from a one-byte range request. */
async function audioSize(url: string): Promise<number> {
  const r = await fetch(url, { credentials: 'same-origin', headers: { Range: 'bytes=0-0' } }).catch(() => null);
  if (!r?.ok) return 0;
  const total = /\/(\d+)$/.exec(r.headers.get('Content-Range') ?? '')?.[1];
  r.body?.cancel().catch(() => {});
  return total ? +total : +(r.headers.get('Content-Length') ?? 0);
}

const AGREED = 'akkoord.take.download';
/** The kind of connection this device is on now. */
export const currentNet = (): Net => netOf((navigator as Navigator & { connection?: { type?: string; saveData?: boolean } }).connection);

/**
 * The size prompt before a take is downloaded: every time on mobile data,
 * once per device otherwise. Resolves true to go ahead.
 */
export async function askDownload(bytes: number, net: Net = currentNet()): Promise<boolean> {
  if (!askFirst(net, load(AGREED, false))) return true;
  const ok = await modal({
    title: uiText('uiOpnames.opnameOphalen'), icon: 'download',
    note: `${uiText('uiOpnames.akkoordHaaltOngeveer')} <b>${sizeLabel(bytes)}</b> ${uiText('uiOpnames.vanDeTakeOpEn')}` +
      (net === 'cellular' ? ` ${uiText('uiOpnames.jeZitOpMobieleData')}` : ` ${uiText('uiOpnames.opDitApparaatVragenWe')}`),
    ok: uiText('uiOpnames.ophalen'), cancel: uiText('common.notNow'),
  });
  if (ok && net !== 'cellular') store(AGREED, true);
  return !!ok;
}

export interface TakeAnalysis extends TakeInputs {
  take: PracticeTake;
  /** The audio was decoded on this device (chord changes and a sharper pulse). */
  heard: boolean;
  /** The key the chords suggest, for the key check. */
  key?: string;
  /** Why something was left out, for the plan line ("Zonder golfvorm van de server"). */
  notes: string[];
}

export interface AnalyseOpts {
  song: number;
  /** A personal version's id, when the sheet is one (its own Timing). */
  version?: number;
  /** The take; default the reference take, else the newest. */
  take?: PracticeTake;
  /** 'ask' (default): decode the audio after the size prompt; 'never': numbers from the server only. */
  audio?: 'ask' | 'never';
  progress?: (f: number, what: string) => void;
  cancelled?: () => boolean;
}

/**
 * Bar inputs from a take: Timing and peaks from the server, then, when the
 * member agrees to the download, chord changes and the pulse from the audio.
 * Null when the song has no take this member may play.
 */
export async function analyseTake(o: AnalyseOpts): Promise<TakeAnalysis | null> {
  const take = o.take ?? await referenceTake(o.song);
  if (!take) return null;
  const line = takeLine(take), notes: string[] = [];
  const progress = o.progress ?? (() => {});
  const cancelled = o.cancelled ?? (() => false);
  progress(0, uiText('uiOpnames.timingOphalen'));
  const [blocks, peaks] = await Promise.all([takeTiming(o.song, take, o.version), peaksOver(take.recording, line.lo, line.hi)]);
  if (!blocks.length) notes.push(uiText('uiOpnames.zonderTimingVanDezeTake'));
  let onset: readonly number[] | undefined, onsetStart = 0, from: 'peaks' | 'audio' = 'peaks';
  if (peaks) { onset = peakOnsets(peaks.pairs, peaks.perSec); onsetStart = peaks.start }
  else notes.push(uiText('uiOpnames.zonderGolfvormVanDeServer'));
  let changes: ReturnType<ChordEstimator['finish']> | undefined, key: string | undefined, heard = false;
  if (o.audio !== 'never' && !cancelled()) {
    const url = bp(`/api/recordings/${take.recording}/audio`);
    const size = await audioSize(url);
    const need = bytesFor(size, line.hi, line.lo, line.hi);
    if (size && await askDownload(need) && !cancelled()) {
      const est = new ChordEstimator(), pulse = new PulseDetector();
      let t0: number | undefined;
      try {
        for await (const b of pcm(urlBytes(url, size), SR, 1, line.lo, line.hi, f => progress(f, uiText('uiOpnames.opnameBeluisteren')))) {
          if (cancelled()) break;
          t0 ??= b.t0;
          est.push(b.chs[0]); pulse.push(b.chs[0]);
        }
        if (!cancelled() && t0 !== undefined) {
          changes = est.finish().map(c => ({ at: c.at + t0!, chord: c.chord }));
          key = est.hints.key;
          pulse.finish();
          if (pulse.onsets.length) { onset = pulse.onsets; onsetStart = t0; from = 'audio' }
          heard = true;
        }
      } catch { notes.push(uiText('uiOpnames.deOpnameKonHierNiet')) }
    } else if (size) notes.push(uiText('uiOpnames.zonderDeOpnameZelfAlleen'));
  }
  progress(1, '');
  const r = takeInputs({ ...(onset ? { onset, onsetStart, from } : {}), ...(changes ? { changes } : {}), blocks, line, duration: line.length });
  return { ...r, take, heard, ...(key ? { key } : {}), notes };
}
