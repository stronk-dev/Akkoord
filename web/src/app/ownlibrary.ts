import { dateFormatter } from './i18n.ts';
// Each result page owns at most this many players or thumbnails. Search
// always covers the entire private index, including the other file type.
const pageSize = 12;
const dayFmt = dateFormatter({ day: 'numeric', month: 'long', year: 'numeric' });
export const day = (d: string) => d ? dayFmt.format(new Date(d + 'T12:00')) : '';

interface Entry { name: string; day: string }
export interface Place { query: string; page: number; media: boolean }

export function libraryPage<R extends Entry, M extends Entry>(library: { recordings: R[]; media: M[] }, place: Place) {
  const term = place.query.trim().toLowerCase();
  const matches = (x: Entry) => `${x.name} ${x.day} ${day(x.day)}`.toLowerCase().includes(term);
  const recs = term ? library.recordings.filter(matches) : library.recordings;
  const items = term ? library.media.filter(matches) : library.media;
  const media = items.length > 0 && (place.media || !recs.length);
  const total = media ? items.length : recs.length;
  const pages = Math.ceil(total / pageSize);
  const page = Math.max(1, Math.min(place.page, pages));
  const start = (page - 1) * pageSize;
  return { page, pages, total, media, recCount: recs.length, itemCount: items.length,
    recordings: media ? [] : recs.slice(start, start + pageSize),
    items: media ? items.slice(start, start + pageSize) : [] };
}
