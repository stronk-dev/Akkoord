import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// One word, one meaning (leader, 23 Dec): "Sessie" meant a whole recording,
// an evening, Agenda → Geweest and a login at once. On the Ik, live and play
// surfaces each now has its own word: Hele opname, Avond, Geweest, Ingelogd
// apparaat, and the live follow mode keeps its name Samen. Search words are
// not shown and may keep the old term so a search for it still lands.
const FILES = ['account', 'goneinfo', 'listen', 'sing', 'tracks', 'bandsession', 'broadcastafter', 'wbw', 'places', 'prikbord', 'convcards', 'kladblok', 'mediapure'];
const LANGS = ['nl', 'en', 'de', 'fr'];
const OLD = /\bsessies?\b|\bsessions?\b|\bsitzung(en)?\b|\bs[ée]ances?\b|\bsessions-?/i;
const cat = (l: string): Record<string, string> => JSON.parse(readFileSync(new URL(`../../i18n/${l}.json`, import.meta.url), 'utf8'));

test('the Ik, live and play surfaces show no "Sessie" in any language', () => {
  const cats = LANGS.map(l => [l, cat(l)] as const);
  let checked = 0;
  for (const f of FILES) {
    const src = readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8');
    const code = src.split('\n').filter(line => !/^\s*(?:\/\/|\/\*|\*)/.test(line)).join('\n');
    const search = new Set([...code.matchAll(/keywords\(\s*'([\w.]+)'/g)].map(m => m[1]));
    for (const [, key] of code.matchAll(/\b(?:uiText|uiAttribute|t|tn)\(\s*'([A-Za-z]\w*\.[\w.]+)'/g)) {
      if (search.has(key)) continue;
      for (const [l, c] of cats) {
        if (!(key in c)) continue;
        checked++;
        assert.doesNotMatch(c[key], OLD, `${f}.ts shows ${key} in ${l}: ${c[key]}`);
      }
    }
    // Literal Dutch labels written in the module itself.
    for (const [lit] of code.matchAll(/'[^'\n]*'|`[^`\n]*`/g)) {
      if (/^['`][\w./-]*['`]$/.test(lit) || /\/(?:opnames|api)\//.test(lit) || /\bwords:/.test(lit)) continue;
      if (/\bSessies?\b/.test(lit) && !/\buiText\(|\bkeywords\(/.test(lit)) assert.fail(`${f}.ts writes ${lit}`);
    }
  }
  assert.ok(checked > 400, `the check reads the surfaces' messages (${checked})`);
});

// Opnames and the night page (W43): the night is named for its afspraak
// (*Repetitie do 17 dec*), the recorder file is *Hele opname*, and the back and
// Meer labels name the evening, never "de sessie".
const OPNAMES = ['sessionpage', 'sessies', 'sessionpanes', 'sessionroute', 'recplayer', 'reclib', 'recsongs', 'nowplaying', 'recordings', 'recstudio', 'recexport', 'recrecord', 'recparts', 'reccomments', 'takepills', 'takereview', 'strook', 'nightlabel'];

test('Opnames and the night page show no "Sessie" in any language', () => {
  const cats = LANGS.map(l => [l, cat(l)] as const);
  let checked = 0;
  for (const f of OPNAMES) {
    const src = readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8');
    const code = src.split('\n').filter(line => !/^\s*(?:\/\/|\/\*|\*)/.test(line)).join('\n');
    const search = new Set([...code.matchAll(/keywords\(\s*'([\w.]+)'/g)].map(m => m[1]));
    for (const [, key] of code.matchAll(/\b(?:uiText|uiAttribute|labelText|tr|t|tn)\(\s*'([A-Za-z]\w*\.[\w.]+)'/g)) {
      if (search.has(key)) continue;
      for (const [l, c] of cats) {
        if (!(key in c)) continue;
        checked++;
        assert.doesNotMatch(c[key], OLD, `${f}.ts shows ${key} in ${l}: ${c[key]}`);
      }
    }
    for (const [lit] of code.matchAll(/'[^'\n]*'|`[^`\n]*`/g)) {
      if (/^['`][\w./-]*['`]$/.test(lit) || /\/(?:opnames|api)\//.test(lit) || /\bwords:/.test(lit)) continue;
      if (/\bSessies?\b/.test(lit) && !/\buiText\(|\bkeywords\(/.test(lit)) assert.fail(`${f}.ts writes ${lit}`);
    }
  }
  assert.ok(checked > 1500, `the check reads Opnames' messages (${checked})`);
});

test('the night page writes its back labels in the member\'s language', () => {
  // 'Momenten' (a tab that became Agenda → Geweest) and 'De avond' were Dutch literals.
  for (const f of ['recordings', 'sessionpage']) {
    const src = readFileSync(new URL(`./${f}.ts`, import.meta.url), 'utf8');
    assert.ok(!/'Momenten'|>\s*De avond</.test(src), `${f}.ts writes a Dutch back label`);
  }
});

test('a night is named for its afspraak: kind first, then the short day', async () => {
  const { nightName } = await import('./nightname.ts');
  const { useLanguage } = await import('./i18n.ts');
  useLanguage('nl', cat('nl'));
  const now = new Date('2026-12-24T12:00');
  assert.equal(nightName({ day: '2026-12-17', event_kind: 'repetitie' }, now), 'Repetitie do 17 dec');
  assert.equal(nightName({ day: '2026-12-17', event_kind: 'optreden' }, now), 'Optreden do 17 dec');
  assert.equal(nightName({ day: '2026-12-17', part: 'avond' }, now), 'Avond do 17 dec');
  assert.equal(nightName({ day: '2026-12-17', part: 'middag' }, now), 'Middag do 17 dec');
  assert.equal(nightName({ day: '2026-12-17' }, now), 'do 17 dec');
  assert.equal(nightName({ day: '2025-12-18', event_kind: 'repetitie' }, now), 'Repetitie do 18 dec 2025');
  assert.equal(nightName({}, now), 'Een avond');
  useLanguage('en', cat('en'));
  assert.equal(nightName({ day: '2026-12-17', event_kind: 'repetitie' }, now), 'Rehearsal Thu 17 Dec');
  useLanguage('nl', cat('nl'));
});

// The glossary forbids it (W44): no catalogue shows "Sessie" or its translation
// anywhere, and no Dutch text written in the app or the server does either.
// Each meaning has its own word: Hele opname, Avond, Geweest, Ingelogd
// apparaat. Allowed: NVENC sessions (a GPU term the operator reads in Beheer →
// Machines), the German jam's own name (Jamsession, nl *jam*) and search words,
// which are never shown and keep the old term so a search for it still lands.
const FORBIDDEN: Record<string, RegExp> = {
  nl: /sessie/i,
  en: /\bsessions?\b/i,
  de: /(?<!jam-?)session|sitzung/i,
  fr: /\bsessions?\b|s[ée]ance/i,
};
const GPU_TERM = new Set(['machReady.sessions', 'machReady.sessionsUnknown', 'machReady.videoSessions']);

function sources(dir: URL, ext: RegExp, out: string[] = []): string[] {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const u = new URL(e.name + (e.isDirectory() ? '/' : ''), dir);
    if (e.isDirectory()) sources(u, ext, out);
    else if (ext.test(e.name) && !/[._]test\.|\.d\.ts$/.test(e.name)) out.push(fileURLToPath(u));
  }
  return out;
}
const WEB = new URL('../', import.meta.url);
const REPO = new URL('../../../', import.meta.url);
const searchWords = new Set(sources(WEB, /\.ts$/).flatMap(f => [...readFileSync(f, 'utf8').matchAll(/keywords\(\s*'([\w.]+)'/g)].map(m => m[1])));

test('the glossary forbids "Sessie": no catalogue shows it in any language', () => {
  for (const l of ['en', 'de', 'fr']) {
    const g = JSON.parse(readFileSync(new URL(`../../i18n/glossary/${l}.json`, import.meta.url), 'utf8'));
    assert.ok(!Object.keys(g).some(term => FORBIDDEN.nl.test(term)), `${l}: the glossary names no Sessie term`);
    for (const term of ['Hele opname', 'Avond', 'Geweest', 'Ingelogd apparaat']) assert.ok(g[term], `${l}: the glossary names ${term}`);
  }
  const bad: string[] = [];
  for (const l of LANGS) {
    for (const [k, v] of Object.entries(cat(l))) {
      if (GPU_TERM.has(k) || searchWords.has(k)) continue;
      if (FORBIDDEN[l].test(v)) bad.push(`${l} ${k}: ${v}`);
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(searchWords.size > 5, 'search words are found');
});

test('no Dutch text in the app or on the server writes "Sessie"', () => {
  // A word, not an identifier (sessieHref, initSessies) or an id ('sessie', ',sessie,').
  const word = /(?<![\w-])[Ss]essie(?:s|cookie|video's|s?\b)|Voorbeeld-sessie|[a-z]sessies?\b/;
  const bad: string[] = [];
  const files = [...sources(WEB, /\.(ts|html)$/), ...sources(new URL('internal/', REPO), /\.go$/), ...sources(new URL('cmd/', REPO), /\.go$/)];
  for (const f of files) {
    const code = readFileSync(f, 'utf8').split('\n').map(l => /^\s*(?:\/\/|\/\*|\*|--)/.test(l) ? '' : l.replace(/\s\/\/\s.*$/, '')).join('\n');
    for (const m of code.matchAll(/'[^'\n]*'|"[^"\n]*"|`[^`]*`/g)) {
      const lit = m[0].replace(/\$\{[^}]*\}/g, '');
      if (!word.test(lit)) continue;
      if (/^['"`][a-z0-9_./:?=&,-]*['"`]$/.test(lit)) continue;             // ids, routes, file names
      if (/\/(?:opnames|api)\/sessie|group=sessie|\bwords:|NVENC|commitments|container:? ?sessies/.test(lit) || /\bwords:/.test(code.slice(Math.max(0, m.index! - 200), m.index))) continue;
      const line = code.slice(0, m.index).split('\n').length;
      bad.push(`${f.replace(fileURLToPath(REPO), '')}:${line} ${lit.match(new RegExp('.{0,40}' + word.source + '.{0,40}'))?.[0]}`);
    }
  }
  assert.deepEqual(bad, []);
});
