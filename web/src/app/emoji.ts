// Emoji for the chat: the bundled set (emojidata.ts) parsed once, search with
// Dutch and English keywords, :shortcode: lookup and autocomplete, the quick
// reactions and the recently used list. No DOM; unit-tested in emoji.test.ts.
// The app's own chrome uses line icons; emoji are only what members type or react with.

import { CATEGORIES } from './emojidata.ts';

export interface Emoji { e: string; code: string; words: string[]; cat: string }

let all: Emoji[] | null = null;
let byCode: Map<string, Emoji> | null = null;

const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');

/** Every emoji in the set, in category order. */
export function emojis(): Emoji[] {
  if (all) return all;
  all = [];
  byCode = new Map();
  for (const [cat, , data] of CATEGORIES) {
    for (const line of data.split('\n')) {
      const t = line.trim();
      if (!t) continue;
      const [head, nl = ''] = t.split('|');
      const [e, code, ...en] = head.trim().split(/\s+/);
      const em: Emoji = { e, code, words: [code, ...code.split('_'), ...en, ...nl.trim().split(/\s+/)].filter(Boolean).map(fold), cat };
      all.push(em);
      if (!byCode.has(code)) byCode.set(code, em);
    }
  }
  return all;
}

export const categories = () => CATEGORIES.map(([id, label]) => ({ id, label }));

/** The emoji for a shortcode (without colons), or undefined. */
export function fromCode(code: string): string | undefined {
  emojis();
  return byCode!.get(code.toLowerCase())?.e;
}

/** Search by keyword (Dutch or English, accents ignored): a word starting
 *  with the query ranks first, then a word containing it. */
export function searchEmoji(q: string, max = 80): Emoji[] {
  const l = fold(q.trim().replace(/^:|:$/g, ''));
  if (!l) return emojis().slice(0, max);
  const starts: Emoji[] = [], inside: Emoji[] = [];
  for (const em of emojis()) {
    if (em.code === l || em.words.some(w => w.startsWith(l))) starts.push(em);
    else if (l.length > 2 && em.words.some(w => w.includes(l))) inside.push(em);
  }
  // An exact shortcode first.
  starts.sort((a, b) => +(b.code === l) - +(a.code === l));
  return [...starts, ...inside].slice(0, max);
}

/** Replace every known :shortcode: in text by its emoji (unknown ones stay). */
export function replaceCodes(text: string): string {
  return text.replace(/:(\+1|-1|[a-z0-9_+\-]*[a-z][a-z0-9_+\-]*):/gi, (m, c) => fromCode(c) ?? m);
}

/** The ":abc" being typed before the caret (two letters at least), for
 *  autocomplete; null when none. */
export function shortcodeQuery(text: string, caret: number): { start: number; q: string } | null {
  const m = /(^|[\s(])(:([a-z0-9_+\-]{2,30}))$/i.exec(text.slice(0, caret));
  if (!m) return null;
  return { start: caret - m[2].length, q: m[3] };
}

/** Quick reactions, the row under the hover toolbar and the picker's top. */
export const QUICK = ['👍', '❤️', '😂', '😮', '🎵', '✅'];

/** The recently used list, newest first, without duplicates. */
export function addRecent(list: string[], e: string, max = 24): string[] {
  return [e, ...list.filter(x => x !== e)].slice(0, max);
}

const RKEY = 'akkoord.emoji.recent';
export function recent(): string[] {
  try { const v = JSON.parse(localStorage.getItem(RKEY) ?? '[]'); return Array.isArray(v) ? v.filter(x => typeof x === 'string').slice(0, 24) : [] } catch { return [] }
}
export function useEmoji(e: string) {
  try { localStorage.setItem(RKEY, JSON.stringify(addRecent(recent(), e))) } catch { /* private mode */ }
}

/** The English name to show (shortcode with spaces). */
export function nameOf(e: string): string {
  return emojis().find(x => x.e === e)?.code.replace(/_/g, ' ') ?? e;
}
