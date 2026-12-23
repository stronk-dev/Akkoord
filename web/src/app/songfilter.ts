// Repertoire filters (E87; UX §4 Liedjes, "Filters and labels"): pure, no
// DOM. What a song already knows (key, tempo, length, from its text; the
// server caches them) and the band's labels narrow a list of 200-300 songs.
// Inside one group the choices are OR, between groups AND; a song without a
// fact never matches a filter on it (rule 7: never shown as a fact it lacks).

export type TempoBucket = 'slow' | 'mid' | 'fast';
export type LenBucket = 'short' | 'mid' | 'long';
export interface Filters {
  keys: string[];
  tags: string[];
  tempo: TempoBucket[];
  /** [min, max] bpm, 0 = open on that side; null = no range. */
  bpm: [number, number] | null;
  len: LenBucket[];
}
export interface Filterable { key?: string; tempo?: number; duration?: number; tags?: string[] }

export const NONE: Filters = Object.freeze({ keys: [], tags: [], tempo: [], bpm: null, len: [] }) as unknown as Filters;
export const TEMPOS: TempoBucket[] = ['slow', 'mid', 'fast'];
export const LENS: LenBucket[] = ['short', 'mid', 'long'];
/** Slow below 90 bpm, fast from 120; short below 3:00, long from 5:00. */
export const TEMPO_EDGES = [90, 120] as const;
export const LEN_EDGES = [180, 300] as const;

const ROOT: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const KEY_RE = /^\s*([A-Ga-g])\s*([#b♯♭]?)\s*(.*)$/;
const MINOR = /^(m(?![a-z])|m\d|min|minor|mineur|moll|mol\b)/i;

/** One spelling per key: "e" → "E", "E minor" / "em" → "Em", "b♭" → "Bb"; "" when it is no key. */
export function normKey(raw = ''): string {
  const m = KEY_RE.exec(raw);
  if (!m) return '';
  const acc = m[2] === '♯' ? '#' : m[2] === '♭' ? 'b' : m[2];
  return m[1].toUpperCase() + acc + (MINOR.test(m[3].trim()) ? 'm' : '');
}
/** Pitch order, the major key before its minor on the same root. */
export function keyRank(k: string): number {
  const m = /^([A-G])([#b]?)(m?)$/.exec(k);
  if (!m) return 99;
  return ((ROOT[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0) + 12) % 12) * 2 + (m[3] ? 1 : 0);
}

export const normTag = (s = '') => s.split(/\s+/).filter(Boolean).join(' ');
export const foldTag = (s = '') => normTag(s).toLowerCase();
export const tagMatch = (a: string, b: string) => foldTag(a) === foldTag(b);

export function tempoBucket(bpm = 0): TempoBucket | '' {
  return !bpm ? '' : bpm < TEMPO_EDGES[0] ? 'slow' : bpm < TEMPO_EDGES[1] ? 'mid' : 'fast';
}
export function lenBucket(sec = 0): LenBucket | '' {
  return !sec ? '' : sec < LEN_EDGES[0] ? 'short' : sec < LEN_EDGES[1] ? 'mid' : 'long';
}

export function matches(s: Filterable, f: Filters): boolean {
  if (f.keys.length && !f.keys.includes(normKey(s.key))) return false;
  if (f.tags.length && !(s.tags ?? []).some(t => f.tags.some(x => tagMatch(t, x)))) return false;
  const bpm = s.tempo ?? 0;
  if ((f.tempo.length || f.bpm) && !bpm) return false;
  if (f.tempo.length && !f.tempo.includes(tempoBucket(bpm) as TempoBucket)) return false;
  if (f.bpm && ((f.bpm[0] && bpm < f.bpm[0]) || (f.bpm[1] && bpm > f.bpm[1]))) return false;
  if (f.len.length && !f.len.includes(lenBucket(s.duration) as LenBucket)) return false;
  return true;
}

export const activeCount = (f: Filters) => f.keys.length + f.tags.length + f.tempo.length + (f.bpm ? 1 : 0) + f.len.length;

/** What the panel offers: the keys and labels the repertoire has, with counts, and how many songs lack a fact. */
export function facets(songs: readonly Filterable[]) {
  const keys = new Map<string, number>(), tags = new Map<string, [string, number]>();
  let noKey = 0, noTempo = 0, noLen = 0;
  for (const s of songs) {
    const k = normKey(s.key);
    if (k) keys.set(k, (keys.get(k) ?? 0) + 1); else noKey++;
    if (!s.tempo) noTempo++;
    if (!s.duration) noLen++;
    for (const t of new Set((s.tags ?? []).map(foldTag))) {
      const shown = (s.tags ?? []).find(x => foldTag(x) === t)!;
      const have = tags.get(t);
      tags.set(t, [have?.[0] ?? shown, (have?.[1] ?? 0) + 1]);
    }
  }
  return {
    keys: [...keys].sort((a, b) => keyRank(a[0]) - keyRank(b[0]) || a[0].localeCompare(b[0])),
    tags: [...tags].sort((a, b) => a[0].localeCompare(b[0])).map(([, v]) => v),
    noKey, noTempo, noLen,
  };
}

export const toggle = <T,>(list: readonly T[], v: T): T[] => list.includes(v) ? list.filter(x => x !== v) : [...list, v];

const bpmOf = (v: unknown) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(Math.max(n, 0), 300) : 0 };
/** Filters read back from the device, checked: anything unknown is dropped. */
export function cleanFilters(raw: unknown): Filters {
  const o = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const strs = (v: unknown) => Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];
  const uniq = (a: string[]) => [...new Set(a)];
  const keys = uniq(strs(o.keys).map(normKey).filter(Boolean));
  const tags = uniq(strs(o.tags).map(normTag).filter(Boolean));
  const tempo = uniq(strs(o.tempo)).filter((x): x is TempoBucket => (TEMPOS as string[]).includes(x));
  const len = uniq(strs(o.len)).filter((x): x is LenBucket => (LENS as string[]).includes(x));
  const b = Array.isArray(o.bpm) ? [bpmOf(o.bpm[0]), bpmOf(o.bpm[1])] as [number, number] : null;
  return { keys, tags, tempo, bpm: b && (b[0] || b[1]) ? b : null, len };
}
