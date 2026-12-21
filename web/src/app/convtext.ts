import { t as uiText } from './i18n.ts';
import { locale } from './i18n.ts';
// Conversation text without DOM: message bodies are plain text with a small
// markdown subset, rendered here with everything escaped. Also the mention
// rule (the same as store.Mentions on the server), the composer's "@…"
// autocomplete query and formatting edits, app links that can become cards,
// and the message list helpers (days, groups, the unread line).
// Unit-tested in convtext.test.ts.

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

/** A message body as safe HTML. Markdown-lite, the subset chat apps share
 *  (Slack, Discord, WhatsApp, GitHub): **bold**, *italic* or _italic_,
 *  ~~strike~~, `code`, ```code block```, "> " quotes, "- " and "1. " lists,
 *  [text](https://…) and bare http(s) links, @mentions (mine marked) and
 *  :shortcodes:. Everything else is escaped; no HTML from the text ever
 *  reaches the page, and only http(s) URLs become links. */
export function renderBody(text: string, people: { id: number; name: string }[] = [], me = 0, codes: (t: string) => string = t => t): string {
  const lines = text.replace(/[\uE000-\uE002]/g, '').replace(/\r\n?/g, '\n').split('\n');
  const out: string[] = [];
  const il = (l: string) => inline(l, people, me, codes);
  for (let i = 0; i < lines.length;) {
    const l = lines[i];
    const one = /^\s*```(.+?)```\s*$/.exec(l);
    if (one) { out.push(`<pre><code>${escText(one[1])}</code></pre>`); i++; continue }
    if (/^\s*```/.test(l)) {
      const body: string[] = [];
      const first = l.replace(/^\s*```[\w-]*/, '');
      if (first.trim()) body.push(first);
      for (i++; i < lines.length && !/^\s*```\s*$/.test(lines[i]); i++) body.push(lines[i].replace(/```\s*$/, ''));
      i++;
      out.push(`<pre><code>${escText(body.join('\n'))}</code></pre>`);
      continue;
    }
    if (/^>\s?/.test(l)) {
      const q: string[] = [];
      for (; i < lines.length && /^>\s?/.test(lines[i]); i++) q.push(il(lines[i].replace(/^>\s?/, '')));
      out.push(`<blockquote>${q.join('<br>')}</blockquote>`);
      continue;
    }
    const ul = /^\s*[-*•]\s+/, ol = /^\s*\d{1,3}[.)]\s+/;
    if (ul.test(l) || ol.test(l)) {
      const re = ul.test(l) ? ul : ol, tag = re === ul ? 'ul' : 'ol';
      const startN = tag === 'ol' ? parseInt(l, 10) : 1;
      const items: string[] = [];
      for (; i < lines.length && re.test(lines[i]); i++) items.push(`<li>${il(lines[i].replace(re, ''))}</li>`);
      out.push(`<${tag}${tag === 'ol' && startN > 1 ? ` start="${startN}"` : ''}>${items.join('')}</${tag}>`);
      continue;
    }
    const para: string[] = [];
    for (; i < lines.length && !/^\s*```/.test(lines[i]) && !/^>\s?/.test(lines[i]) && !ul.test(lines[i]) && !ol.test(lines[i]); i++) para.push(il(lines[i]));
    out.push(`<span class="ln">${para.join('<br>')}</span>`);
  }
  return out.join('');
}

const MD_LINK = /\[([^\]\n]{1,200})\]\((https?:\/\/[^\s)<>"']+)\)/gi;
const PH = (i: number) => `\uE000${i}\uE001`;

/** One line: links, mentions and code spans are kept whole; emphasis around them. */
function inline(text: string, people: { id: number; name: string }[], me: number, codes: (t: string) => string): string {
  const link = (url: string, label: string) => `<a href="${escText(url)}" target="_blank" rel="noopener noreferrer nofollow">${escText(label)}</a>`;
  const atoms: { start: number; end: number; html: string }[] = [];
  for (const m of text.matchAll(/`([^`\n]+)`/g)) atoms.push({ start: m.index!, end: m.index! + m[0].length, html: `<code>${escText(m[1])}</code>` });
  for (const m of text.matchAll(MD_LINK)) atoms.push({ start: m.index!, end: m.index! + m[0].length, html: link(m[2], m[1]) });
  for (const l of findLinks(text)) atoms.push({ ...l, html: link(l.url, l.url) });
  for (const m of findMentions(text, people)) atoms.push({ ...m, html: `<span class="cvat${m.id === me ? ' me' : ''}">@${escText(m.name)}</span>` });
  atoms.sort((a, b) => a.start - b.start || b.end - a.end);
  const kept: typeof atoms = [];
  let at = 0, s = '';
  for (const a of atoms) {
    if (a.start < at) continue; // inside an earlier atom (a mention in a link, a link in code)
    s += codes(escText(text.slice(at, a.start))) + PH(kept.length);
    kept.push(a);
    at = a.end;
  }
  s += codes(escText(text.slice(at)));
  s = s.replace(/\*\*([^\s*](?:[^\n]*?[^\s*])?)\*\*/g, '<strong>$1</strong>')
    .replace(/~~([^\s~](?:[^~\n]*?[^\s~])?)~~/g, '<del>$1</del>')
    .replace(/(^|[^\p{L}\p{N}*])\*([^\s*](?:[^*\n]*?[^\s*])?)\*(?![\p{L}\p{N}*])/gu, '$1<em>$2</em>')
    .replace(/(^|[^\p{L}\p{N}_])_([^\s_](?:[^_\n]*?[^\s_])?)_(?![\p{L}\p{N}_])/gu, '$1<em>$2</em>');
  return s.replace(/\uE000(\d+)\uE001/g, (_, i) => kept[+i].html);
}

/** Plain text of a body for quotes, notices and previews: the markers gone. */
export function plainBody(text: string): string {
  return text.replace(/```[\w-]*\n?/g, '').replace(MD_LINK, '$1').replace(/\*\*|~~|`/g, '')
    .replace(/(^|\s)[*_]([^\s*_][^*_\n]*?)[*_](?=\s|$|[.,!?])/g, '$1$2').replace(/^>\s?/gm, '');
}

// ---------- composer editing (pure: text + selection in, text + selection out) ----------
export interface Edit { text: string; start: number; end: number }

/** Bold, italic, strike, code: wrap the selection in the marker, or take it
 *  off when it is already wrapped. With nothing selected, the caret lands between. */
export function wrapSel(text: string, start: number, end: number, mark: string): Edit {
  const n = mark.length, sel = text.slice(start, end);
  if (text.slice(start - n, start) === mark && text.slice(end, end + n) === mark)
    return { text: text.slice(0, start - n) + sel + text.slice(end + n), start: start - n, end: end - n };
  if (sel.length > 2 * n && sel.startsWith(mark) && sel.endsWith(mark))
    return { text: text.slice(0, start) + sel.slice(n, -n) + text.slice(end), start, end: end - 2 * n };
  // Keep surrounding spaces out of the markers ("**word **" does not render).
  const lead = sel.length - sel.trimStart().length, trail = sel.length - sel.trimEnd().length;
  const s = start + lead, e = Math.max(s, end - trail);
  return { text: text.slice(0, s) + mark + text.slice(s, e) + mark + text.slice(e), start: s + n, end: e + n };
}

/** Quote or list: prefix every selected line (or take the prefix off when all have it). */
export function prefixLines(text: string, start: number, end: number, kind: 'quote' | 'ul' | 'ol'): Edit {
  const a = text.lastIndexOf('\n', start - 1) + 1;
  let b = text.indexOf('\n', end);
  if (b < 0) b = text.length;
  const lines = text.slice(a, b).split('\n');
  const re = kind === 'quote' ? /^>\s?/ : kind === 'ul' ? /^[-*•]\s+/ : /^\d{1,3}[.)]\s+/;
  const off = lines.every(l => re.test(l));
  const next = lines.map((l, i) => off ? l.replace(re, '') : (kind === 'quote' ? '> ' : kind === 'ul' ? '- ' : `${i + 1}. `) + l).join('\n');
  return { text: text.slice(0, a) + next + text.slice(b), start: a, end: a + next.length };
}

/** A code block around the selection (on its own lines). */
export function codeBlock(text: string, start: number, end: number): Edit {
  const before = start > 0 && text[start - 1] !== '\n' ? '\n' : '', after = end < text.length && text[end] !== '\n' ? '\n' : '';
  const ins = `${before}\`\`\`\n${text.slice(start, end)}\n\`\`\`${after}`;
  const caret = start + before.length + 4;
  return { text: text.slice(0, start) + ins + text.slice(end), start: caret, end: caret + (end - start) };
}

/** A link: the selection becomes [selection](url); without a selection,
 *  [text](url) with "text" selected. url must be http(s). */
export function linkSel(text: string, start: number, end: number, url: string): Edit | null {
  if (!/^https?:\/\/\S+$/i.test(url.trim())) return null;
  const label = text.slice(start, end) || 'tekst';
  const ins = `[${label}](${url.trim()})`;
  return { text: text.slice(0, start) + ins + text.slice(end), start: start + 1, end: start + 1 + label.length };
}

// ---------- message list helpers ----------
/** Local calendar day of a time (unix ms) as YYYY-MM-DD. */
export function dayKey(ms: number): string {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** The label of a day separator: Vandaag, Gisteren, or the weekday and date. */
export function dayLabel(ms: number, now = Date.now()): string {
  const k = dayKey(ms);
  if (k === dayKey(now)) return uiText('agenda.today');
  if (k === dayKey(now - 864e5)) return uiText('copy.yesterday');
  const d = new Date(ms), sameYear = d.getFullYear() === new Date(now).getFullYear();
  return d.toLocaleDateString(locale(), { weekday: 'long', day: 'numeric', month: 'long', ...(sameYear ? {} : { year: 'numeric' }) });
}

/** Does m continue prev's group (same author, same day, within 5 minutes,
 *  not a reply, neither deleted)? Grouped messages hide avatar and name. */
export function continues(prev: { author: number; created_at: number; deleted?: boolean; mine?: boolean } | undefined, m: { author: number; created_at: number; parent?: number; deleted?: boolean; mine?: boolean }): boolean {
  return !!prev && !prev.deleted && !m.deleted && !m.parent && prev.author === m.author && !!prev.mine === !!m.mine
    && m.created_at - prev.created_at < 5 * 60e3 && dayKey(prev.created_at) === dayKey(m.created_at);
}

/** Index of the first message after readAt by someone else (the "Nieuw"
 *  line goes above it), or -1. mine, when given, decides who wrote it. */
export function firstUnread(list: { author: number; created_at: number; mine?: boolean }[], readAt: number, me: number): number {
  if (!readAt) return -1;
  return list.findIndex(m => m.created_at > readAt && !(m.mine ?? m.author === me));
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
export interface CardRef { kind: CardKind; id: number; chapter?: string; promo?: boolean }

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

/** Reactions stored by the first version (words drawn as icons) and their emoji
 *  (the server maps them too; kept for messages cached on a device). */
export const LEGACY_REACTIONS: Record<string, string> = { duim: '👍', hart: '❤️', lach: '😂', noot: '🎵', vraag: '❓', check: '✅' };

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
