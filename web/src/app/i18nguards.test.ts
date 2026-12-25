// Translation guards (M55). The glossary test (i18n.test.ts) checks product
// names; these check what it cannot: the informal register (du, tu), Dutch
// left in a translation, "..." for the ellipsis, Title Case in English and
// musical words read as their everyday false friend (toonsoort as a lock key,
// partij as a party).
//
// The machine-translated `ui*` namespaces fail many of them today. Those
// failures are listed in i18nguards.known.json, which may only shrink: a new
// failure fails the test, and so does a listed key that no longer fails (take
// it off the list). After a re-translation pass,
//   I18N_GUARDS_SHRINK=1 node --test web/src/app/i18nguards.test.ts
// drops the keys that pass now; it never adds one. A new guard starts its own
// list with I18N_GUARDS_SEED=1, which fills only guards the file does not
// name yet.
//
// `allowed` in the same file holds the cases where the flagged word is right,
// each with its reason (a booking round's parties, a drag handle, a channel
// name the server creates in Dutch).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';

type Dict = Record<string, string>;
type Lang = 'nl' | 'en' | 'de' | 'fr';
const root = new URL('../../i18n/', import.meta.url);
const cat = (l: string): Dict => JSON.parse(readFileSync(new URL(l + '.json', root), 'utf8'));
const glossary = (l: string): Dict => JSON.parse(readFileSync(new URL('glossary/' + l + '.json', root), 'utf8'));
const knownFile = new URL('./i18nguards.known.json', import.meta.url);
interface Known { known: Record<string, Record<string, string[]>>; allowed: Record<string, Record<string, string>> }
const KNOWN: Known = JSON.parse(readFileSync(knownFile, 'utf8'));

const C: Record<Lang, Dict> = { nl: cat('nl'), en: cat('en'), de: cat('de'), fr: cat('fr') };
const PLURAL = /_(zero|one|two|few|many|other)$/;
/** The Dutch source of a key; a French _many has no Dutch twin, so take _other. */
const source = (k: string) => C.nl[k] ?? C.nl[k.replace(PLURAL, '_other')] ?? '';
/** Text a reader sees: placeholders and markup out. */
const plain = (s: string) => s.replace(/\{\w+\}|<[^>]*>/g, ' ');

interface Guard { langs: Lang[]; scope?: RegExp; fails: (text: string, dutch: string, lang: Lang, key: string) => boolean }

// Dutch that addresses the band as a group: there de "ihr" and fr "vous" are right.
const PLURAL_YOU = /(?<![\p{L}])(jullie|u|uw)(?![\p{L}])/iu;
// A Dutch word inside a translation. Product words that keep their Dutch name
// (Akkoord, channel names) are in `allowed`; hashtags (#invaller) are literal.
const DUTCH = /(?<![\p{L}])(opmaak|pagina|pagina's|pagina’s|draaiboek|draaiboeks|voorbeeld|liedjes?|werklijst|leerlijst|oefenen|setlijst|toonsoort|opnames?|instellingen|beheer|gereedschap|uitlijnen|bewerken|opslaan|toevoegen|verwijderen|bekijken|avondlijst|uitagenda|bandleden|bandlid|invaller|aanhang|bezetting|repetitie|optreden|niet|naar|wordt|jouw|deze|een|het|ook|maar|jullie|kies|geen|alleen|eigen|zijn|hebben|kunnen|moet|tik|bewaard|gelukt|lukte)(?![\p{L}])/iu;
const WEEKDAYS = /^(I|Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday|January|February|March|April|May|June|July|August|September|October|November|December|Mon|Tue|Wed|Thu|Fri|Sat|Sun)$/;
const words = (s: string) => plain(s).replace(/\([^)]*\)/g, ' ').split(/\s+/)
  .map(w => w.replace(/^[^\p{L}\d]+|[^\p{L}\d]+$/gu, '')).filter(w => /^\p{L}/u.test(w));
/** Capitalised words after the first: names, or Title Case. */
const innerCaps = (ws: string[]) => ws.slice(1).filter(w => /^\p{Lu}\p{Ll}/u.test(w) && !WEEKDAYS.test(w)).length;

const GUARDS: Record<string, Guard> = {
  // de: du and ihr, never the formal Sie. A capital Sie, Ihnen or Ihr after a
  // word mid-sentence is the formal form ("Wählen Sie", "von Ihnen").
  'de-formal': { langs: ['de'], fails: t => /(?<=[\p{L}\d,;)–—]\s+)(Sie|Ihnen|Ihr|Ihre|Ihren|Ihrem|Ihrer|Ihres)(?![\p{L}])/u.test(t) },
  // fr: tu, and vous only where the Dutch speaks to the band (jullie). The
  // imperative counts too: "Choisissez" is the vous form.
  'fr-formal': {
    langs: ['fr'],
    fails: (t, nl) => {
      if (PLURAL_YOU.test(nl)) return false;
      const s = t.replace(/(?<![\p{L}])(rendez-vous|chez|assez|nez|rez)(?![\p{L}])/giu, ' ');
      return /(?<![\p{L}])(vous|votre|vos)(?![\p{L}])/iu.test(s) || /(?<![\p{L}])\p{L}{2,}ez(?![\p{L}])/iu.test(s);
    },
  },
  // One character for the ellipsis, as the Dutch source writes it.
  'three-dots': { langs: ['nl', 'en', 'de', 'fr'], fails: t => t.includes('...') },
  'dutch-left': { langs: ['en', 'de', 'fr'], fails: t => DUTCH.test(t.replace(/#[\p{L}\d]+/gu, ' ').replace(/(?<![\p{L}])Akkoord(?![\p{L}])/gu, ' ')) },
  // English labels are sentence case like the Dutch: a short label with more
  // capitals after its first word than its Dutch source, one of them not a
  // name the Dutch also writes, is Title Case
  // ("Choose Also" for "Kies ook"). The hand-written namespaces quote control
  // names in capitals on purpose; the machine-translated ui* ones are checked.
  'title-case': {
    langs: ['en'], scope: /^ui[A-Z]/,
    fails: (t, nl) => {
      const w = words(t), n = words(nl), names = new Set(n.filter(x => /^\p{Lu}/u.test(x)));
      if (w.length < 2 || w.length > 8 || /[.!?]\s/.test(t) || innerCaps(w) <= innerCaps(n)) return false;
      // A capital the Dutch has too is a name (Spotify, Akkoord), not Title Case.
      return w.slice(1).some(x => /^\p{Lu}\p{Ll}/u.test(x) && !WEEKDAYS.test(x) && !names.has(x));
    },
  },
  // Toonsoort is the key of a song, not a lock key or a clef. (Sleutel in the
  // same Dutch sentence means a real key.)
  'toonsoort-key': {
    langs: ['de', 'fr'],
    fails: (t, nl, l) => /toonsoort/i.test(nl) && !/sleutel/i.test(nl) && (l === 'de' ? /Schlüssel/u : /(?<![\p{L}])cl(é|ef)s?(?![\p{L}])/iu).test(t),
  },
  // Partij is a musical part (a role in the line-up, a separated stem), not a
  // party, a game or a batch.
  'partij-part': {
    langs: ['en', 'de', 'fr'],
    fails: (t, nl, l) => /(?<![\p{L}])partij(en)?(?![\p{L}])/iu.test(nl) && ({
      en: /(?<![\p{L}])(party|parties|game|games|batch|lot|sides)(?![\p{L}])/iu,
      de: /Partei|feier/u,
      fr: /f[êe]tes?|(?<![\p{L}])partis?(?![\p{L}])|(?<![\p{L}])jeu(?![\p{L}])/iu,
    })[l as 'en' | 'de' | 'fr'].test(t),
  },
  // Maat is a bar in music, not a size.
  'maat-bar': {
    langs: ['en', 'de', 'fr'],
    fails: (t, nl, l) => /(?<![\p{L}])ma(a)?t(en)?(?![\p{L}])/iu.test(nl) && ({ en: /(?<![\p{L}])sizes?(?![\p{L}])/iu, de: /Größe/u, fr: /taille/iu })[l as 'en' | 'de' | 'fr'].test(t),
  },
  // Noten are notes, not nuts.
  'noten-notes': {
    langs: ['en', 'de', 'fr'],
    fails: (t, nl, l) => /(?<![\p{L}])noten(?![\p{L}])/iu.test(nl) && ({ en: /(?<![\p{L}])nuts?(?![\p{L}])/iu, de: /Nüsse|Nuss(?![\p{L}])/u, fr: /(?<![\p{L}])noix(?![\p{L}])/iu })[l as 'en' | 'de' | 'fr'].test(t),
  },
  // Een greep is a chord shape (Grepen), not a handle or a grab.
  'greep-shape': {
    langs: ['en', 'de', 'fr'],
    fails: (t, nl, l) => /(?<![\p{L}])gre(e)?p(en)?(?![\p{L}])/iu.test(nl) && ({ en: /(?<![\p{L}])(handles?|grab\w*|holds?)(?![\p{L}])/iu, de: /Handgriff|Henkel/u, fr: /poign[ée]es?|accroch\w*|(?<![\p{L}])prises?(?![\p{L}])/iu })[l as 'en' | 'de' | 'fr'].test(t),
  },
  // Duur is how long a recording lasts, not expensive.
  'duur-length': {
    langs: ['en', 'de', 'fr'],
    fails: (t, nl, l) => /(?<![\p{L}])duur(?![\p{L}])/iu.test(nl) && ({ en: /expensive/iu, de: /teuer/iu, fr: /co[uû]teu|(?<![\p{L}])ch[eè]re?s?(?![\p{L}])/iu })[l as 'en' | 'de' | 'fr'].test(t),
  },
  // A band is a groupe in French (glossary), not a bande.
  'fr-groupe': { langs: ['fr'], fails: t => /(?<![\p{L}])bandes?(?![\p{L}-])/iu.test(t) },
};

function failing(name: string): Record<string, string[]> {
  const g = GUARDS[name], allowed = KNOWN.allowed[name] ?? {}, out: Record<string, string[]> = {};
  for (const l of g.langs) {
    const keys: string[] = [];
    for (const [k, v] of Object.entries(C[l])) {
      if (g.scope && !g.scope.test(k)) continue;
      if (allowed[k] || allowed[l + ' ' + k]) continue;
      if (g.fails(plain(v), plain(source(k)), l, k)) keys.push(k);
    }
    if (keys.length) out[l] = keys.sort();
  }
  return out;
}

const shrink = process.env.I18N_GUARDS_SHRINK === '1', seed = process.env.I18N_GUARDS_SEED === '1';
const results: Record<string, Record<string, string[]>> = {};

for (const name of Object.keys(GUARDS)) {
  test(`translation guard ${name}: no new failures, and fixed keys leave the known list`, () => {
    const now = failing(name), known = KNOWN.known[name] ?? {};
    if (seed && !(name in KNOWN.known)) { results[name] = now; return }
    results[name] = {};
    for (const l of new Set([...Object.keys(now), ...Object.keys(known)])) {
      const had = new Set(known[l] ?? []), has = new Set(now[l] ?? []);
      const fresh = [...has].filter(k => !had.has(k));
      assert.deepEqual(fresh.map(k => `${k}: ${C[l as Lang][k]}`), [], `${name} ${l}: new failures (fix the translation, or add a reasoned entry to allowed)`);
      const kept = [...had].filter(k => has.has(k));
      if (kept.length) results[name][l] = kept;
      if (!shrink) assert.deepEqual([...had].filter(k => !has.has(k)), [], `${name} ${l}: these pass now, take them off the known list (I18N_GUARDS_SHRINK=1)`);
    }
  });
}

test('every allowed exception names a key that exists and gives its reason', () => {
  for (const [name, entries] of Object.entries(KNOWN.allowed)) {
    assert.ok(GUARDS[name], `allowed names an unknown guard ${name}`);
    for (const [entry, why] of Object.entries(entries)) {
      const key = entry.replace(/^(nl|en|de|fr) /, '');
      assert.ok(key in C.nl || key.replace(PLURAL, '_other') in C.nl, `${name}: ${entry} is no key`);
      assert.ok(why.length > 15, `${name}: ${entry} needs a reason`);
    }
  }
  for (const name of Object.keys(KNOWN.known)) assert.ok(GUARDS[name], `known names an unknown guard ${name}`);
});

test('every glossary states the register; de and fr are informal (du, tu) and their glossaries say so', () => {
  const want: Record<string, RegExp> = { en: /you/i, de: /^du\b/, fr: /^tu\b/ };
  for (const l of ['en', 'de', 'fr'] as const) {
    const g = glossary(l);
    assert.match(g._register ?? '', want[l], `${l}: glossary _register`);
    for (const [term, v] of Object.entries(g)) {
      if (term.startsWith('_')) continue;
      if (l === 'de') assert.ok(!GUARDS['de-formal'].fails(v, term, l, term) && !/^(Sie|Ihr[a-z]*)\b/.test(v), `de glossary ${term}: ${v}`);
      if (l === 'fr') assert.ok(!GUARDS['fr-formal'].fails(v, term, l, term), `fr glossary ${term}: ${v}`);
    }
  }
});

test.after(() => {
  if (!shrink && !seed) return;
  const known: Known['known'] = {};
  for (const name of Object.keys(GUARDS)) if (results[name] && Object.keys(results[name]).length) known[name] = results[name];
  writeFileSync(knownFile, JSON.stringify({ known, allowed: KNOWN.allowed }, null, 1) + '\n');
});
