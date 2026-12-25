// The pure part of Ik → Mijn notities (iknotes.ts; E93 kept notes, M54 this
// band's own words): where a note was, the notes by song, the own kladblok
// lines by evening, and the plain text of one band's kept notes.
import { dateFormatter, t, tn } from './i18n.ts';

export interface KeptNote { song: number; title: string; section?: string; nth?: number; whole: boolean; text: string; updated_at: number }
export interface KeptInk { song: number; title: string; strokes: number; updated_at: number }
export interface Kept { id: number; band: string; left_at: number; back: boolean; eigen_inkt: KeptInk[]; kanttekeningen: KeptNote[] }

const dayFmt = dateFormatter({ day: 'numeric', month: 'long', year: 'numeric' });
export const leftDay = (k: Kept) => dayFmt.format(new Date(k.left_at * 1000));

/** Where a note was: "Refrein · 2e keer · hele sectie"; "bovenaan" before the first section. */
export function whereOf(n: Pick<KeptNote, 'section' | 'nth' | 'whole'>): string {
  return [n.section || t('keptNotes.top'), (n.nth ?? 0) > 1 ? t('keptNotes.nth', { n: n.nth! }) : '', n.whole ? t('keptNotes.whole') : ''].filter(Boolean).join(' · ');
}

/** One band's notes by song title, in the order the server sent them (by title). */
export function bySong(k: Kept): { title: string; notes: [KeptNote, number][]; ink: [KeptInk, number][] }[] {
  const out = new Map<string, { title: string; notes: [KeptNote, number][]; ink: [KeptInk, number][] }>();
  const at = (song: number, title: string) => {
    const key = song + '\n' + title;
    if (!out.has(key)) out.set(key, { title, notes: [], ink: [] });
    return out.get(key)!;
  };
  k.eigen_inkt.forEach((l, i) => at(l.song, l.title).ink.push([l, i]));
  k.kanttekeningen.forEach((n, i) => at(n.song, n.title).notes.push([n, i]));
  return [...out.values()].sort((a, b) => a.title.localeCompare(b.title));
}

/** The plain text of one band's notes (Als tekst bewaren). */
export function asText(k: Kept): string {
  const out = [t('keptNotes.fileHead', { band: k.band, day: leftDay(k) }), ''];
  for (const s of bySong(k)) {
    out.push(s.title);
    for (const [n] of s.notes) out.push(`  ${whereOf(n)}: ${n.text}`);
    for (const [l] of s.ink) out.push(`  ${t('keptNotes.pen')}: ${tn('keptNotes.strokes', l.strokes)}`);
    out.push('');
  }
  return out.join('\n');
}


/** This band's own words (GET /api/me/notities, M54): own sheet notes and own kladblok lines, newest first. */
export interface OwnSongNote { id: number; song: number; title: string; text: string; at: number }
export interface OwnPadLine { id: number; night: string; day: string; part: string; kind?: string; body: string; at: number }
export interface OwnWords { songs: OwnSongNote[]; pad: OwnPadLine[] }

/** Own sheet notes by song: the song with the newest note first, its notes newest first. */
export function ownBySong(o: OwnWords): { song: number; title: string; notes: OwnSongNote[] }[] {
  const out = new Map<number, { song: number; title: string; notes: OwnSongNote[] }>();
  for (const n of o.songs) {
    if (!out.has(n.song)) out.set(n.song, { song: n.song, title: n.title, notes: [] });
    out.get(n.song)!.notes.push(n);
  }
  return [...out.values()];
}

/** Own kladblok lines by evening: the newest evening first, its lines in the order they were typed. */
export function ownByNight(o: OwnWords): { night: string; day: string; part: string; kind?: string; lines: OwnPadLine[] }[] {
  const out = new Map<string, { night: string; day: string; part: string; kind?: string; lines: OwnPadLine[] }>();
  for (const l of o.pad) {
    if (!out.has(l.night)) out.set(l.night, { night: l.night, day: l.day, part: l.part, kind: l.kind, lines: [] });
    out.get(l.night)!.lines.unshift(l);
  }
  return [...out.values()];
}
