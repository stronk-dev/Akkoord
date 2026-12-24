// Search labels (W38, A1 4D). The server sends where a hit matched and its
// facts as i18n keys with arguments (store.Label in internal/store/search.go),
// never Dutch words; this renders them in the reader's language. Names,
// places and quoted lines come as literals and stay as written; an ISO day
// is formatted for the locale. The i18n functions come in as deps (labelDeps
// in the app, a fake catalogue in the tests).
import { t, tn, dateFormatter } from './i18n.ts';

export interface Label { k?: string; t?: string; a?: Record<string, string>; n?: number }
export interface LabelDeps {
  t: (key: string, params?: Record<string, string | number>) => string;
  tn: (key: string, n: number, params?: Record<string, string | number>) => string;
  day: (iso: string) => string;
}

const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;
const asDay = (s: string, d: LabelDeps) => ISO_DAY.test(s) ? d.day(s) : s;

export function labelText(l: Label | null | undefined, d: LabelDeps): string {
  if (!l) return '';
  if (!l.k) return asDay(l.t ?? '', d);
  const a: Record<string, string> = {};
  for (const [k, v] of Object.entries(l.a ?? {})) a[k] = asDay(v, d);
  return l.n !== undefined ? d.tn(l.k, l.n, a) : d.t(l.k, a);
}

const dayFmt = dateFormatter({ day: 'numeric', month: 'short', year: 'numeric' });
/** The app's deps: the active catalogue, an ISO day in the locale's short date. */
export const labelDeps: LabelDeps = { t, tn, day: iso => { const [y, m, d] = iso.split('-').map(Number); return dayFmt.format(new Date(y, m - 1, d)) } };

export function factsText(ls: Label[] | null | undefined, d: LabelDeps): string {
  return (ls ?? []).map(l => labelText(l, d)).filter(s => s.trim()).join(' · ');
}

/** The sheet's element(s) for source row r (song/render.ts: data-r, a chord line data-ln over its lyric). */
export const lineSel = (r: number) => `#pages [data-r="${r}"],#pages .ak-cl[data-ln="${r}"],#pages .ak-cl[data-ln="${r - 1}"]+.ak-ly`;

/** Palette actions: what a member starts from search, with the same gate as the
 *  control it opens (the + Liedje menu, Opnames' recorder; bandgate.ts hides both
 *  on a read-only band). title, sub and words are i18n keys. */
export interface Action { title: string; sub: string; words: string; icon: string; href: string; may: (who: { full: boolean; writable: boolean }) => boolean }
export const ACTIONS: readonly Action[] = [
  { title: 'search.actNewSong', sub: 'search.actNewSongSub', words: 'search.actNewSongWords', icon: 'plus', href: '/liedjes?toevoegen=1', may: w => w.full && w.writable },
  { title: 'search.actRecord', sub: 'search.actRecordSub', words: 'search.actRecordWords', icon: 'mic', href: '/opnames?microfoon=1', may: w => w.full && w.writable },
];
