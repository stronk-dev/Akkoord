import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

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
