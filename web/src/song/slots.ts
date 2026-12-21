// The Bronnen card: one slot per music service for a song. Pure logic only:
// which slot a source line belongs to, what each slot shows, and the one
// text change that links or unlinks a source. Suggestions come from id
// lookups and are never stored; only what a member takes enters the text.
import { mediaOf } from './media.ts';
import { FIELDS, linkParts, metaEnd, type Song } from './parse.ts';
import { coverURL, deezerID, deezerURL, isrcOf, mbidOf, noLookup, safeURL, songIDs, trackURL, type Hit, type Progression } from './discovery.ts';

export type SlotId = 'youtube' | 'spotify' | 'deezer' | 'musicbrainz' | 'cover' | 'chords';
export type LinkSlot = 'youtube' | 'spotify' | 'deezer';
/** The services a member can search one at a time (POST /api/song-lookup {service}). */
export type Service = 'youtube' | 'spotify' | 'deezer' | 'musicbrainz';
export const SLOTS: { id: SlotId; name: string; service?: Service }[] = [
  { id: 'youtube', name: 'YouTube', service: 'youtube' },
  { id: 'spotify', name: 'Spotify', service: 'spotify' },
  { id: 'deezer', name: 'Deezer', service: 'deezer' },
  { id: 'musicbrainz', name: 'MusicBrainz', service: 'musicbrainz' },
  { id: 'cover', name: 'Hoes' },
  { id: 'chords', name: 'Akkoorden' },
];
export const slotName = (id: SlotId) => SLOTS.find(s => s.id === id)!.name;
export const isLinkSlot = (id: string): id is LinkSlot => id === 'youtube' || id === 'spotify' || id === 'deezer';

/** The slot a Link: value belongs to, or '' for another kind of link. */
export function linkSlot(raw: string): LinkSlot | '' {
  const url = linkParts(raw).url, m = mediaOf(safeURL(url));
  if (m?.kind === 'youtube') return 'youtube';
  if (m?.kind === 'spotify' && m.type === 'track') return 'spotify';
  return deezerID(url) ? 'deezer' : '';
}
const canon = (url: string) => trackURL(linkParts(url).url) || linkParts(url).url;
/** A link as stored: without tracking; a YouTube Music link stays on YouTube Music. */
export function cleanLink(raw: string) {
  const url = trackURL(raw), m = mediaOf(safeURL(raw.trim()));
  return m?.kind === 'youtube' && /^music\.youtube\.com$/.test(new URL(m.url).hostname) ? 'https://music.youtube.com/watch?v=' + m.id : url;
}

export type Match = 'zeker' | 'waarschijnlijk';
export interface Suggestion {
  slot: SlotId;
  /** The link, MBID, cover URL or chart id. */
  value: string;
  isrc?: string;
  match: Match;
  /** The song's own id this came from: spotify, deezer, youtube, musicbrainz, isrc. */
  via?: string;
  hit?: Hit;
  chart?: Progression;
}
export interface SlotView {
  id: SlotId; name: string;
  /** removed: the song still names a chord source, but its text has no chords any more. */
  state: 'linked' | 'suggested' | 'empty' | 'removed';
  /** Linked links of this service, in text order (the first is the main one). */
  links: string[];
  /** Linked value for the other slots: MBID, cover URL or chord source. */
  value: string;
  isrc: string;
  suggestion?: Suggestion;
}

/** Id-lookup results (POST /api/song-lookup {ids}) -> one suggestion per source found. */
export function suggestionsOf(results: Hit[], charts: Progression[] = []): Suggestion[] {
  const out: Suggestion[] = [];
  for (const r of results) {
    const match: Match = r.match === 'zeker' ? 'zeker' : 'waarschijnlijk', via = r.via;
    const add = (slot: SlotId, value: string, extra: Partial<Suggestion> = {}) => { if (value) out.push({ slot, value, match, via, hit: r, ...extra }) };
    switch (r.source) {
      case 'Deezer': add('deezer', deezerURL(r.deezer || 0), { isrc: isrcOf(r.isrc) || undefined }); break;
      case 'Spotify': add('spotify', trackURL(r.spotify || ''), { isrc: isrcOf(r.isrc) || undefined }); break;
      case 'YouTube': add('youtube', trackURL(r.youtube || '')); break;
      case 'MusicBrainz':
        if (mbidOf(r.mbid)) add('musicbrainz', mbidOf(r.mbid), { isrc: isrcOf(r.isrc) || undefined });
        add('cover', coverURL(r.cover || ''), { via: 'musicbrainz' });
        break;
    }
  }
  for (const c of charts) if (c.chords?.length && c.id) out.push({ slot: 'chords', value: c.id, match: 'zeker', via: 'spotify', chart: c });
  return out;
}

/**
 * The recording a member picked in the new-song search: its own ids are
 * what they chose (zeker), the rest comes from the id lookup afterwards.
 */
export function pickedSuggestions(hit: Hit): Suggestion[] {
  const out: Suggestion[] = [], match: Match = hit.match ?? 'zeker', isrc = isrcOf(hit.isrc) || undefined;
  if (mbidOf(hit.mbid)) out.push({ slot: 'musicbrainz', value: mbidOf(hit.mbid), isrc, match, hit });
  for (const [slot, value] of [['spotify', trackURL(hit.spotify || '')], ['youtube', trackURL(hit.youtube || '')], ['deezer', deezerURL(hit.deezer || 0)], ['cover', coverURL(hit.cover || '')]] as const)
    if (value) out.push({ slot, value, match, via: 'musicbrainz', hit });
  return out;
}

const dismissKey = (s: Pick<Suggestion, 'slot' | 'value'>) => s.slot + '|' + s.value;
export { dismissKey };

/** What each slot shows for a song, given the suggestions on hand and the ones dismissed on this device. */
export function slotsOf(song: Song, suggestions: Suggestion[] = [], dismissed: Set<string> = new Set()): SlotView[] {
  const links = (song.meta.link || '').split('\n').map(l => l.trim()).filter(Boolean);
  const mbid = mbidOf(song.meta.musicbrainz), isrc = isrcOf(song.meta.isrc);
  return SLOTS.map(({ id, name }) => {
    const own = isLinkSlot(id) ? links.filter(l => linkSlot(l) === id) : [];
    const value = id === 'musicbrainz' ? mbid : id === 'cover' ? (song.meta.cover || '').trim() : id === 'chords' ? (song.meta['chord source'] || '').trim() : '';
    const linked = isLinkSlot(id) ? own.length > 0 : !!value;
    // A chord source counts only while the text still has chords.
    const removed = id === 'chords' && linked && !song.chords.length;
    const known = new Set(own.map(canon));
    const suggestion = linked && !removed ? undefined : suggestions.find(s => s.slot === id && !dismissed.has(dismissKey(s)) && !known.has(canon(s.value)));
    return { id, name, state: removed ? 'removed' : linked ? 'linked' : suggestion ? 'suggested' : 'empty', links: own, value, isrc: id === 'musicbrainz' ? isrc : '', suggestion };
  });
}

/**
 * The ids to send for suggestions (never a title). A song with a MusicBrainz
 * recording but no cover leaves out the ISRC, so the lookup returns the
 * recording itself with its release cover.
 */
export function cascadeIDs(song: Song) {
  if (noLookup(song)) return null;
  const ids = songIDs(song);
  if (ids.mbid && !song.meta.cover) delete ids.isrc;
  return Object.keys(ids).length ? ids : null;
}

/** One source change; applySource turns it into a text change. */
export type Change =
  | { slot: LinkSlot; url: string; replace?: string }
  | { slot: LinkSlot; remove: string }
  | { slot: 'musicbrainz'; mbid?: string; isrc?: string }
  | { slot: 'musicbrainz'; remove: true }
  | { slot: 'cover'; url: string }
  | { slot: 'cover'; remove: true }
  /** chart: progressionBody() text, "Chord source: …\n[Schema]\n…". */
  | { slot: 'chords'; chart: string }
  /** Only the credit line: the chords themselves are placed in the text (progression.ts). */
  | { slot: 'chords'; source: string }
  | { slot: 'chords'; remove: true }
  | { slot: 'none'; on: boolean };

const ALIAS = new Map(FIELDS.flatMap(f => f.names.map(n => [n, f.key] as const)));
const KV = /^\s*([A-Za-z][A-Za-z ]{0,19}?)\s*:\s*(.*?)\s*$/;
const BARE = /^\s*https?:\/\/\S+(\s+·\s+\S.{0,39})?\s*$/;
const SOURCE_KEYS = new Set(['link', 'isrc', 'musicbrainz', 'cover', 'sources']);
/** Field key and value of a metadata line, or null. */
function field(line: string): { key: string; value: string } | null {
  if (BARE.test(line)) return { key: 'link', value: line.trim() };
  const kv = KV.exec(line);
  if (!kv || /^https?$/i.test(kv[1])) return null;
  const name = kv[1].trim().toLowerCase().replace(/\s+/g, ' ');
  return { key: ALIAS.get(name) ?? name, value: kv[2] };
}

/**
 * The song text with one source changed and nothing else. A replaced link
 * keeps its place (the first link owns the timing); a new line goes after
 * the existing source lines, else at the end of the metadata block.
 */
export function applySource(body: string, c: Change): string {
  const lines = body.split('\n');
  const end = () => metaEnd(lines);
  const find = (ok: (f: { key: string; value: string }) => boolean) => {
    const n = end();
    for (let i = 0; i < n; i++) { const f = field(lines[i]); if (f && ok(f)) return i }
    return -1;
  };
  const insertAt = () => {
    const n = end();
    let at = -1;
    for (let i = 0; i < n; i++) { const f = field(lines[i]); if (f && SOURCE_KEYS.has(f.key)) at = i }
    if (at >= 0) return at + 1;
    let i = n;
    while (i > 0 && !lines[i - 1].trim()) i--;
    return i;
  };
  const sameLink = (want: string) => (f: { key: string; value: string }) => f.key === 'link' && canon(f.value) === canon(want);
  const single = (key: string, name: string, value: string | null) => {
    const i = find(f => f.key === key);
    if (value === null) { if (i >= 0) lines.splice(i, 1); return }
    if (i >= 0) lines[i] = name + ': ' + value; else lines.splice(insertAt(), 0, name + ': ' + value);
  };
  if (c.slot === 'none') single('sources', 'Bronnen', c.on ? 'geen' : null);
  else if (c.slot === 'cover') {
    if ('remove' in c) single('cover', 'Cover', null);
    else if (coverURL(c.url)) single('cover', 'Cover', c.url);
  } else if (c.slot === 'musicbrainz') {
    if ('remove' in c) { single('musicbrainz', 'MusicBrainz', null); single('isrc', 'ISRC', null) }
    else {
      if (mbidOf(c.mbid)) single('musicbrainz', 'MusicBrainz', mbidOf(c.mbid));
      if (isrcOf(c.isrc)) single('isrc', 'ISRC', isrcOf(c.isrc));
    }
  } else if (c.slot === 'chords' && 'source' in c) single('chord source', 'Chord source', c.source.replace(/\s+/g, ' ').trim());
  else if (c.slot === 'chords' && 'remove' in c) single('chord source', 'Chord source', null);
  else if (c.slot === 'chords') {
    const m = /^Chord source: (.+)\n(\[Schema\]\n[\s\S]*)$/.exec(c.chart);
    if (!m || find(f => f.key === 'chord source') >= 0) return body;
    single('chord source', 'Chord source', m[1].trim());
    while (lines.length && !lines[lines.length - 1].trim()) lines.pop();
    lines.push('', ...m[2].replace(/\n+$/, '').split('\n'), '');
  } else if ('remove' in c) {
    const i = find(sameLink(c.remove));
    if (i >= 0) lines.splice(i, 1);
  } else {
    const url = cleanLink(c.url) || '';
    if (!url || linkSlot(url) !== c.slot) return body;
    const old = c.replace ? find(sameLink(c.replace)) : -1;
    const dup = find(sameLink(url));
    if (dup >= 0 && dup !== old) return body;
    if (old >= 0) lines[old] = 'Link: ' + url; else lines.splice(insertAt(), 0, 'Link: ' + url);
  }
  return lines.join('\n');
}

const HOW: Record<string, string> = {
  zoeken: 'via zoeken', handmatig: 'handmatig', spotify: 'via Spotify-link', deezer: 'via Deezer-link',
  youtube: 'via YouTube-link', musicbrainz: 'via MusicBrainz', isrc: 'via ISRC',
  'spotify-search': 'via Spotify-zoeken', title: 'via titel',
};
/** Why a suggestion is offered, in words: "zelfde ISRC als je Spotify-link". */
export function viaText(via?: string) {
  return via === 'spotify' ? 'via je Spotify-link' : via === 'deezer' ? 'via je Deezer-link' : via === 'youtube' ? 'via je YouTube-link' :
    via === 'musicbrainz' ? 'via MusicBrainz' : via === 'isrc' ? 'via de ISRC' : '';
}
/** The revision label for a source change: "Bronnen: Deezer, MusicBrainz gekoppeld · via Spotify-link". */
export function sourceLabel(slots: SlotId[], verb: 'gekoppeld' | 'gewijzigd' | 'ontkoppeld', how?: string) {
  const names = [...new Set(slots)].map(slotName);
  return 'Bronnen: ' + names.join(', ') + ' ' + verb + (how && HOW[how] ? ' · ' + HOW[how] : '');
}
export interface RevLabel { author: string; created_at: number; label: string }
/** Who linked a slot and how, from the newest revision label that names it; null when unknown. */
export function linkedBy(revs: RevLabel[], slot: SlotId): { author: string; at: number; how: string } | null {
  const name = slotName(slot);
  for (const r of revs) {
    const m = /^Bronnen: (.+?) (gekoppeld|gewijzigd|ontkoppeld)(?: · (.+))?$/.exec(r.label || '');
    if (!m || !m[1].split(', ').includes(name)) continue;
    return m[2] === 'ontkoppeld' ? null : { author: r.author, at: r.created_at, how: m[3] || '' };
  }
  return null;
}

/**
 * The ids of a picked recording for the follow-up id lookup. With a
 * MusicBrainz recording the ISRC stays out, so the lookup returns that
 * recording with its release cover and ISRC.
 */
export function hitIDs(hit: Hit) {
  const ids: { isrc?: string; mbid?: string; spotify?: string; youtube?: string; deezer?: number } = {};
  const mbid = mbidOf(hit.mbid), isrc = isrcOf(hit.isrc);
  if (mbid) ids.mbid = mbid; else if (isrc) ids.isrc = isrc;
  const sp = mediaOf(safeURL(trackURL(hit.spotify || ''))), yt = mediaOf(safeURL(trackURL(hit.youtube || '')));
  if (sp?.kind === 'spotify' && /^[A-Za-z0-9]{22}$/.test(sp.id)) ids.spotify = sp.id;
  if (yt?.kind === 'youtube') ids.youtube = yt.id;
  if (hit.deezer && Number.isSafeInteger(hit.deezer) && hit.deezer > 0) ids.deezer = hit.deezer;
  return Object.keys(ids).length ? ids : null;
}

/**
 * Suggestions from this server's own catalogue index (POST
 * /api/catalogue/search {spotify}), asked on opening the card: no music
 * service is contacted. Only records that carry the song's own Spotify
 * track count (an id match, zeker); title matches are never suggested.
 */
export function localSuggestions(records: Hit[], charts: Progression[], spotify: string): Suggestion[] {
  const out: Suggestion[] = [];
  const own = (u = '') => { const m = mediaOf(safeURL(trackURL(u))); return m?.kind === 'spotify' && m.id === spotify };
  if (!spotify) return out;
  for (const r of records) {
    if (!own(r.spotify) && r.spotify !== spotify) continue;
    const hit: Hit = { ...r, source: 'MusicBrainz' };
    if (mbidOf(r.mbid)) out.push({ slot: 'musicbrainz', value: mbidOf(r.mbid), isrc: isrcOf(r.isrc) || undefined, match: 'zeker', via: 'spotify', hit });
    const yt = trackURL(r.youtube || '');
    if (yt) out.push({ slot: 'youtube', value: yt, match: 'zeker', via: 'musicbrainz', hit });
    if (out.length) break;
  }
  for (const c of charts) if (c.chords?.length && c.id && (own(c.spotify) || c.spotify === spotify)) out.push({ slot: 'chords', value: c.id, match: 'zeker', via: 'spotify', chart: c });
  return out;
}
