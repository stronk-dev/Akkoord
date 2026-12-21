// An explicit practice entry. The URL names a mix, never a recording or
// a member. The player resolves the authorised reference for this song.
import { MAX_BPM, MIN_BPM } from './beat.ts';
import { sectionOf } from './instruments.ts';
import type { SetItem } from './workplan.ts';

const backing = ['no-drums', 'no-bass', 'no-vocals', 'no-rest', 'all'] as const;
export type Backing = typeof backing[number];
export interface Lesson { section: string; part: Backing; bpm?: number; seq?: number }

export function practicePart(...names: (string | undefined)[]): Backing {
  for (const name of names) {
    if (!name) continue;
    switch (sectionOf(name)) {
      case 'drums': case 'percussion': return 'no-drums';
      case 'bass': return 'no-bass';
      case 'vocals': return 'no-vocals';
      case 'guitar': case 'keys': case 'wind': case 'bowed': case 'electronic': return 'no-rest';
    }
  }
  return 'all';
}

export function lessonHref(song: number, section: string, part: Backing, item?: SetItem) {
  const q = new URLSearchParams({ oefenmix: part });
  if (section) q.set('sectie', section);
  if (item?.song === song) {
    if (item.bpm) q.set('settempo', String(item.bpm));
    if (item.version) q.set('versie', String(item.version));
  }
  return '/liedjes/' + song + '?' + q;
}

export function lessonFrom(q: URLSearchParams): Lesson | undefined {
  const part = backing.find(p => p === q.get('oefenmix'));
  if (!part) return;
  const bpm = Number(q.get('settempo'));
  return { section: q.get('sectie') ?? '', part,
    bpm: Number.isInteger(bpm) && bpm >= MIN_BPM && bpm <= MAX_BPM ? bpm : undefined };
}

/** A performed section can move or recur. A missing section must not
 * start a loop on an unrelated part of the song. */
export function lessonSpan(target: Lesson, spans: {name: string}[], order: {seq: number}[]) {
  if (target.seq != null) return order.length ? order.findIndex(p => p.seq === target.seq) : target.seq;
  return target.section ? spans.findIndex(s => s.name === target.section) : 0;
}
