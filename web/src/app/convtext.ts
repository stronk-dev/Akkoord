// Conversation text without DOM: message bodies are plain text; links become
// anchors and @mentions are marked, everything else is escaped. Also the
// mention rule (the same as store.Mentions on the server), the composer's
// "@…" autocomplete query, app links that can become cards, and the fixed
// reaction set. Unit-tested in convtext.test.ts.

const escMap: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escText = (s: string) => s.replace(/[&<>"']/g, c => escMap[c]);

const word = (c: string | undefined) => !!c && /[\p{L}\p{N}]/u.test(c);

export interface Mention { start: number; end: number; name: string; id: number }

/** Mentions in text: "@" + the longest known name (case-insensitive), not
 *  preceded or followed by a letter or digit. Positions are in UTF-16 units. */
export function findMentions(text: string, people: { id: number; name: string }[]): Mention[] {
  const names = people.map(p => ({ id: p.id, name: p.name.trim(), low: p.name.trim().toLowerCase() })).filter(p => p.low)
    .sort((a, b) => b.low.length - a.low.length);
  const low = text.toLowerCase(), out: Mention[] = [];
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@' || word(text[i - 1])) continue;
    for (const p of names) {
      const end = i + 1 + p.low.length;
      if (low.slice(i + 1, end) !== p.low || word(text[end])) continue;
      out.push({ start: i, end, name: text.slice(i + 1, end), id: p.id });
      i = end - 1;
      break;
    }
  }
  return out;
}

const URL_RE = /\bhttps?:\/\/[^\s<>"']+/gi;
/** URLs in text, without trailing punctuation that belongs to the sentence. */
export function findLinks(text: string): { start: number; end: number; url: string }[] {
  const out: { start: number; end: number; url: string }[] = [];
  for (const m of text.matchAll(URL_RE)) {
    let url = m[0];
    while (/[.,;:!?)\]]$/.test(url)) {
      if (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) >= (url.match(/\)/g)?.length ?? 0)) break; // wiki-style (…)
      url = url.slice(0, -1);
    }
    out.push({ start: m.index!, end: m.index! + url.length, url });
  }
  return out;
}

/** A message body as safe HTML: escaped text, links, mentions (mine marked), line breaks. */
export function renderBody(text: string, people: { id: number; name: string }[] = [], me = 0): string {
  const marks = [
    ...findLinks(text).map(l => ({ ...l, html: `<a href="${escText(l.url)}" target="_blank" rel="noopener noreferrer nofollow">${escText(l.url)}</a>` })),
    ...findMentions(text, people).map(m => ({ ...m, html: `<span class="cvat${m.id === me ? ' me' : ''}">@${escText(m.name)}</span>` })),
  ].sort((a, b) => a.start - b.start);
  let out = '', at = 0;
  for (const m of marks) {
    if (m.start < at) continue; // a mention inside a link stays part of the link
    out += escText(text.slice(at, m.start)) + m.html;
    at = m.end;
  }
  return (out + escText(text.slice(at))).replace(/\n/g, '<br>');
}

/** The "@…" being typed before the caret, for autocomplete; null when none. */
export function mentionQuery(text: string, caret: number): { start: number; q: string } | null {
  const before = text.slice(0, caret);
  const i = before.lastIndexOf('@');
  if (i < 0 || word(before[i - 1])) return null;
  const q = before.slice(i + 1);
  if (q.length > 30 || /[\n@]/.test(q) || /\s\s/.test(q)) return null;
  return { start: i, q };
}

/** People whose name starts with (or has a word starting with) q. */
export function mentionMatches<T extends { name: string }>(people: T[], q: string, max = 6): T[] {
  const l = q.toLowerCase();
  const starts = people.filter(p => p.name.toLowerCase().startsWith(l));
  const words = people.filter(p => !starts.includes(p) && p.name.toLowerCase().split(/\s+/).some(w => w.startsWith(l)));
  return [...starts, ...words].slice(0, max);
}

/** Put "@Name " in place of the query. Returns the new text and caret. */
export function insertMention(text: string, q: { start: number; q: string }, name: string): { text: string; caret: number } {
  const ins = '@' + name + ' ';
  const end = q.start + 1 + q.q.length;
  return { text: text.slice(0, q.start) + ins + text.slice(end), caret: q.start + ins.length };
}

export type CardKind = 'song' | 'setlist' | 'event' | 'recording';
export interface CardRef { kind: CardKind; id: number; chapter?: string }

/** An app link (/liedjes/12, /setlijsten/3, /opnames/5, with or without the
 *  origin) as a card reference; null for anything else. */
export function cardFromHref(href: string, origin = ''): CardRef | null {
  let p = href.trim();
  if (origin && p.startsWith(origin)) p = p.slice(origin.length);
  const m = /^\/(liedjes|setlijsten|opnames)\/(\d+)\/?(?:[?#].*)?$/.exec(p);
  if (!m) return null;
  const kind = ({ liedjes: 'song', setlijsten: 'setlist', opnames: 'recording' } as const)[m[1] as 'liedjes'];
  return { kind, id: +m[2] };
}

/** Reactions: fixed keys, drawn as line icons (icons.ts), with a label. */
export const REACTIONS: [key: string, icon: string, label: string][] = [
  ['duim', 'thumb', 'Duim omhoog'], ['hart', 'heart', 'Hart'], ['lach', 'smile', 'Lach'],
  ['noot', 'note', 'Muziek'], ['vraag', 'maybe', 'Vraag'], ['check', 'check', 'Gedaan'],
];

/** m:ss (or h:mm:ss) for a position in seconds. */
export function clock(s: number): string {
  s = Math.max(0, Math.floor(s));
  const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, sec = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
}

/** Merge changed messages (live sync) into a list sorted by id: replace,
 *  append newer ones, ignore older ones not loaded (they come with paging),
 *  and drop deleted ones that have no replies. */
export function mergeMessages<T extends { id: number; deleted?: boolean; replies?: number }>(list: T[], changed: T[]): T[] {
  const byId = new Map(list.map(m => [m.id, m]));
  const first = list.length ? Math.min(...list.map(m => m.id)) : 0;
  for (const c of changed) if (byId.has(c.id) || c.id > first) byId.set(c.id, c);
  return [...byId.values()].filter(m => !m.deleted || (m.replies ?? 0) > 0).sort((a, b) => a.id - b.id);
}
