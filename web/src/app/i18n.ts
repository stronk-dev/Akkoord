// Interface languages (docs/DESIGN.md §14). Dutch is the source and is compiled
// into the bundle; English, German and French are flat JSON catalogues
// (web/i18n/<lang>.json, `{name}` placeholders, CLDR plural keys
// `key_one` / `key_other` / `key_many`) served as content-hashed assets and
// fetched once before the first render (offline: from the service worker's
// cache). A pseudo-locale `xx` (accents and padding, generated from Dutch) is
// for layout checks only and never offered as a language.
//
// The language follows the account (setting `lang`, '' = automatic); without
// a choice the browser's languages decide, and English when none of the four
// matches. Song text, chord names, member and band names never translate.
import nl from '../../i18n/nl.json' with { type: 'json' };

export type Lang = 'nl' | 'en' | 'de' | 'fr' | 'xx';
export type Dict = Record<string, string>;
/** The languages a member can choose, each named in itself (no flags). */
export const LANGS: readonly Exclude<Lang, 'xx'>[] = ['nl', 'en', 'de', 'fr'];
export const LANG_NAME: Record<Lang, string> = { nl: 'Nederlands', en: 'English', de: 'Deutsch', fr: 'Français', xx: 'Pseudo [xx]' };
/** Machine translations nobody has reviewed yet: Instellingen says so and offers "Vertaling verbeteren". */
export const MACHINE: ReadonlySet<Lang> = new Set(['en', 'de', 'fr']);
/** The locale Intl formats with. */
const LOCALE: Record<Lang, string> = { nl: 'nl-NL', en: 'en-GB', de: 'de-DE', fr: 'fr-FR', xx: 'nl-NL' };

/** The language to use: an explicit choice, else the first browser language we have, else English. */
export function negotiate(pref: string | undefined, browser: readonly string[]): Lang {
  if (pref && (LANGS as readonly string[]).includes(pref) || pref === 'xx') return pref as Lang;
  for (const tag of browser) {
    const p = tag.toLowerCase().split(/[-_]/)[0];
    if ((LANGS as readonly string[]).includes(p)) return p as Lang;
  }
  return 'en';
}

/** The switch on a public page (the server's ak_lang cookie, internal/server/publiclang.go): a choice made in this browser. */
export const cookieLang = (cookie: string): string => /(?:^|;\s*)ak_lang=(nl|en|de|fr)(?:;|$)/.exec(cookie)?.[1] ?? '';

/** Fill `{name}` placeholders. Unknown names stay as written (a missing parameter shows, it does not vanish). */
export function format(s: string, params?: Record<string, string | number>): string {
  if (!params) return s;
  return s.replace(/\{(\w+)\}/g, (m, k) => k in params ? String(params[k]) : m);
}

const ACCENT: Record<string, string> = { a: 'á', e: 'é', i: 'ï', o: 'ö', u: 'ü', c: 'ç', n: 'ñ', y: 'ý', A: 'Å', E: 'É', I: 'Ï', O: 'Ö', U: 'Ü', C: 'Ç', N: 'Ñ' };
/** Pseudo-localisation: accented letters, 40% padding, brackets. Placeholders, tags and entities stay intact. */
export function pseudo(s: string): string {
  const out = s.split(/(\{\w+\}|<[^>]*>|&\w+;)/).map((part, i) => i % 2 ? part : part.replace(/[A-Za-z]/g, c => ACCENT[c] ?? c)).join('');
  const text = s.replace(/\{\w+\}|<[^>]*>|&\w+;/g, '');
  // Padding in word-sized chunks: long like German compounds, but breakable like real text.
  const pad = '~'.repeat(Math.max(1, Math.ceil(text.length * 0.4))).replace(/(~{12})(?=~)/g, '$1 ');
  return '[' + out + ' ' + pad + ']';
}

/** The message for key in the first dictionary that has it. */
export function lookup(dicts: readonly Dict[], key: string): string | undefined {
  for (const d of dicts) if (typeof d[key] === 'string' && d[key] !== '') return d[key];
  return undefined;
}

/** The plural key for n in a language: key_one, key_many or key_other (CLDR, via Intl.PluralRules). */
export function pluralKey(lang: Lang, key: string, n: number): string {
  return key + '_' + new Intl.PluralRules(LOCALE[lang]).select(n);
}

// ---------- the active language ----------
let active: Lang = 'nl';
let chain: Dict[] = [nl];

// Tables of choices are declared before the account language is known.
// Keep their identities stable for modules holding the original reference.
const refreshLabels: (() => void)[] = [];
export function localizeLabel(update: () => void) {
  update();
  refreshLabels.push(update);
}
export function uiTable<T extends object>(build: () => T): T {
  const table = build();
  // Some choices have computed labels. Preserve their getters on refresh.
  refreshLabels.push(() => Object.defineProperties(table, Object.getOwnPropertyDescriptors(build())));
  return table;
}

/** Translate a value embedded between double quotes in an HTML template. */
export function uiAttribute(key: string): string {
  return t(key).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}


/** The dictionaries for lang, in lookup order: its catalogue, English, Dutch. */
const chainOf = (lang: Lang, cat: Dict | null, english: Dict | null): Dict[] =>
  [...(cat && lang !== 'nl' && lang !== 'xx' ? [cat] : []), ...(english && lang !== 'en' && lang !== 'nl' && lang !== 'xx' ? [english] : []), nl];
/** Use lang with its catalogue (cat: null for Dutch or the pseudo-locale). Missing keys fall back to English, then Dutch. */
export function useLanguage(lang: Lang, cat: Dict | null, english: Dict | null = null) {
  active = lang;
  chain = chainOf(lang, cat, english);
  for (const refresh of refreshLabels) refresh();
  if (typeof document !== 'undefined') document.documentElement.lang = lang === 'xx' ? 'nl' : lang;
}
export const lang = (): Lang => active;

/** Another person's language (a print for a bandmate, E33): their catalogue chain beside mine. */
export interface Speech { lang: Lang; chain: Dict[] }
export const speech = (lang: Lang, cat: Dict | null, english: Dict | null = null): Speech => ({ lang, chain: chainOf(lang, cat, english) });
/**
 * Render fn in sp's language (messages and locale), then mine again. Only for
 * what is made for that person, such as a printed cover: labels and
 * formatters of my own screen keep my language. fn must not wait.
 */
export function inSpeech<T>(sp: Speech | null, fn: () => T): T {
  if (!sp) return fn();
  const was = { active, chain };
  active = sp.lang; chain = sp.chain;
  try { return fn() } finally { active = was.active; chain = was.chain }
}
export const locale = (): string => LOCALE[active];

/** A formatter declared before sign-in must follow later account language changes. */
export function dateFormatter(options: Intl.DateTimeFormatOptions) {
  let formatter: Intl.DateTimeFormat;
  localizeLabel(() => { formatter = new Intl.DateTimeFormat(locale(), options) });
  return { format: (value: Date | number) => formatter.format(value) };
}

/** A message in the active language. */
export function t(key: string, params?: Record<string, string | number>): string {
  const s = lookup(chain, key) ?? key;
  return format(active === 'xx' ? pseudo(s) : s, params);
}
/** Whether the catalogue has a message for key (else t() shows the key). */
export const has = (key: string) => lookup(chain, key) !== undefined;
/** A plural message: key_one / key_other (/ key_many) with {n}. */
export function tn(key: string, n: number, params: Record<string, string | number> = {}): string {
  const k = pluralKey(active === 'xx' ? 'nl' : active, key, n);
  return t(lookup(chain, k) !== undefined ? k : key + '_other', { n, ...params });
}

/** The shell's static markup (web/app.html) in the active language: data-i18n="<key>"
 *  replaces the element's own text (not its icons or badges), data-i18n-tip,
 *  data-i18n-label, data-i18n-ph and data-i18n-title the attribute. The markup is the
 *  Dutch source (a unit test keeps it equal to nl.json), so Dutch changes nothing. */
export function localize(root: ParentNode) {
  if (active === 'nl') return;
  for (const el of root.querySelectorAll<HTMLElement>('[data-i18n],[data-i18n-tip],[data-i18n-label],[data-i18n-ph],[data-i18n-title]')) {
    const d = el.dataset;
    if (d.i18n) {
      const n = [...el.childNodes].find(n => n.nodeType === 3 && n.textContent!.trim());
      if (n) n.textContent = n.textContent!.replace(/\S(?:[\s\S]*\S)?/, () => t(d.i18n!));
    }
    if (d.i18nTip) d.tip = t(d.i18nTip);
    if (d.i18nLabel) el.setAttribute('aria-label', t(d.i18nLabel));
    if (d.i18nPh) el.setAttribute('placeholder', t(d.i18nPh));
    if (d.i18nTitle) el.title = t(d.i18nTitle);
  }
}

/** Time of day (14:05) in the active locale. */
export const fmtTime = (sec: number) => new Date(sec * 1000).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
/** Date and time, as Intl.DateTimeFormat options. */
export const fmtDate = (sec: number, o: Intl.DateTimeFormatOptions) => new Date(sec * 1000).toLocaleString(locale(), o);

/** Fetch and apply the catalogue for lang. Failing (offline, never cached): Dutch, so the app still opens. */
export async function loadLanguage(lang: Lang, urls: Record<string, string>, get: (url: string) => Promise<Dict | null>): Promise<Lang> {
  if (lang === 'nl' || lang === 'xx') { useLanguage(lang, null); return lang }
  const [cat, en] = await Promise.all([urls[lang] ? get(urls[lang]) : null, lang !== 'en' && urls.en ? get(urls.en) : null]);
  if (!cat) { useLanguage('nl', null); return 'nl' }
  useLanguage(lang, cat, en);
  return lang;
}
