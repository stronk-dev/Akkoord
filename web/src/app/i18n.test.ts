import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { dateFormatter, negotiate, cookieLang, format, pseudo, lookup, pluralKey, useLanguage, t, tn, uiAttribute, uiTable, loadLanguage, LANGS, MACHINE, type Dict, type Lang } from './i18n.ts';

const root = new URL('../../i18n/', import.meta.url);
const cat = (l: string): Dict => JSON.parse(readFileSync(new URL(l + '.json', root), 'utf8'));
const nl = cat('nl');
const shipped = LANGS.filter(l => l !== 'nl');
const PLURAL = /_(zero|one|two|few|many|other)$/;
const params = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();
const tags = (s: string) => [...s.matchAll(/<\/?([a-z]+)\b[^>]*>/g)].map(m => m[0].startsWith('</') ? '/' + m[1] : m[1]).sort();
const LOCALE: Record<string, string> = { nl: 'nl-NL', en: 'en-GB', de: 'de-DE', fr: 'fr-FR' };

const shell = readFileSync(new URL('../../app.html', import.meta.url), 'utf8');
/** The element's own text (not its children's), as localize() replaces it. */
function ownText(html: string, from: number): string {
  let depth = 0, out = '';
  for (const m of html.slice(from).matchAll(/<(\/?)([a-zA-Z][\w-]*)[^>]*?(\/?)>|([^<]+)/g)) {
    if (m[4] !== undefined) { if (depth === 1) out += m[4]; continue }
    if (m[3] || /^(input|img|br|path|circle|rect|line)$/.test(m[2])) continue;
    depth += m[1] ? -1 : 1;
    if (depth === 0) break;
  }
  return out.replace(/\s+/g, ' ').trim();
}

test('the shell markup is the Dutch source: data-i18n keys say what app.html says', () => {
  const attr: Record<string, string> = { tip: 'data-tip', label: 'aria-label', ph: 'placeholder', title: 'title' };
  let n = 0;
  for (const m of shell.matchAll(/<[a-z]+\b[^>]*\sdata-i18n(?:-\w+)?="[^"]*"[^>]*>/g)) {
    const tag = m[0];
    for (const [, kind, key] of tag.matchAll(/\sdata-i18n(?:-(\w+))?="([\w.]+)"/g)) {
      n++;
      assert.ok(key in nl, `${key} is in nl.json`);
      const dutch = kind ? new RegExp(`\\s${attr[kind]}="([^"]*)"`).exec(tag)?.[1] : ownText(shell, m.index!);
      assert.equal(dutch, nl[key], `app.html ${kind ?? 'text'} of ${key}`);
    }
  }
  assert.ok(n > 60, `the rail, Ik tabs and song bar are marked (${n})`);
  for (const nav of ['vandaag', 'liedjes', 'setlijsten', 'planner', 'overleg', 'agenda', 'band', 'ik']) assert.match(shell, new RegExp(`data-nav="${nav}"[^>]*data-i18n="rail\\.${nav}"`), nav);
});

// Several controls share a markup line. Each label needs a key even when
// the button beside it, or another attribute on the same button, has one.
test('each static shell control translates its own text, tooltip and accessible label', () => {
  const body = shell.split('<body>')[1].split('<script')[0].replace(/<!--[\s\S]*?-->/g, '');
  const suffix = { 'data-tip': 'tip', 'aria-label': 'label', placeholder: 'ph', title: 'title' };
  for (const m of body.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)) {
    const tag = m[0];
    for (const [attr, key] of Object.entries(suffix)) {
      const value = new RegExp(`\\s${attr}="([^"]+)"`).exec(tag)?.[1];
      if (value && value !== 'Akkoord!') assert.ok(tag.includes(`data-i18n-${key}="`), value);
    }
    if (/^(input|img|br|hr|svg|path|circle|rect|line)$/.test(m[1]) || tag.endsWith('/>')) continue;
    const label = ownText(body, m.index!);
    if (/\p{L}/u.test(label) && label !== 'Akkoord') assert.ok(tag.includes('data-i18n="'), label);
  }
});

test('no message in a flat catalogue shadows another key', () => {
  for (const l of LANGS) {
    const raw = readFileSync(new URL(l + '.json', root), 'utf8');
    const seen = new Set<string>();
    for (const [, key] of raw.matchAll(/^\s*"([^"]+)"\s*:/gm)) {
      assert.ok(!seen.has(key), `${l}: duplicate message ${key}`);
      seen.add(key);
    }
    assert.equal(seen.size, Object.keys(cat(l)).length);
  }
});

test('every shipped catalogue has exactly the Dutch keys, plural forms per CLDR, no empty strings', () => {
  const bases = new Set(Object.keys(nl).filter(k => PLURAL.test(k)).map(k => k.replace(PLURAL, '')));
  for (const l of shipped) {
    const c = cat(l);
    const cats = new Intl.PluralRules(LOCALE[l]).resolvedOptions().pluralCategories;
    const want = new Set([...Object.keys(nl).filter(k => !PLURAL.test(k)), ...[...bases].flatMap(b => cats.map(x => b + '_' + x))]);
    assert.deepEqual(Object.keys(c).filter(k => !want.has(k)), [], `${l}: keys not in nl.json`);
    assert.deepEqual([...want].filter(k => !(k in c)), [], `${l}: missing keys`);
    for (const [k, v] of Object.entries(c)) assert.ok(typeof v === 'string' && v.trim() !== '', `${l}: ${k} is empty`);
  }
  // Dutch itself has every Dutch plural category too.
  for (const b of bases) for (const x of new Intl.PluralRules('nl').resolvedOptions().pluralCategories) assert.ok(b + '_' + x in nl, b + '_' + x);
});

test('translations keep the placeholders and markup of the Dutch source', () => {
  for (const l of shipped) {
    const c = cat(l);
    for (const [k, v] of Object.entries(c)) {
      const src = nl[k] ?? nl[k.replace(PLURAL, '_other')];
      assert.deepEqual(params(v), params(src), `${l}: placeholders of ${k}`);
      assert.deepEqual(tags(v), tags(src), `${l}: markup of ${k}`);
    }
  }
});

test('every message key used in the app is in nl.json, and every Dutch key is used', () => {
  const dir = new URL('./', import.meta.url);
  const used = new Set<string>();
  const ns = [...new Set(Object.keys(nl).map(k => k.split('.')[0]))].join('|');
  const literal = new RegExp(`'((?:${ns})\\.\\w+)'`, 'g');
  // The tour's chapters (tour/*.ts) carry their own keys.
  // The sheet notes of song/reading.ts and song/vorm.ts are keys, translated in songs.ts (E74).
  const files = [...readdirSync(dir), ...readdirSync(new URL('tour/', dir)).map(f => 'tour/' + f), '../song/reading.ts', '../song/vorm.ts'];
  for (const f of files.filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const m of src.matchAll(/\btn\(\s*'([\w.]+)'/g)) used.add(m[1] + '_other');
    for (const m of src.matchAll(literal)) used.add(m[1]);
    for (const m of src.matchAll(/\sdata-i18n(?:-\w+)?="([\w.]+)"/g)) used.add(m[1]); // markup localize() translates
  }
  // The isolated public player shares the catalogue but has its own entry point.
  const viewer = readFileSync(new URL('../watch.ts', dir), 'utf8') + readFileSync(new URL('../../../internal/server/publicwatch.go', dir), 'utf8') + readFileSync(new URL('../../../internal/server/watchlink.go', dir), 'utf8') + readFileSync(new URL('../../../internal/server/kijklink.go', dir), 'utf8');
  for (const m of viewer.matchAll(/(?:labels|\.Labels)\.(\w+)/g)) used.add('watch.' + m[1]);
  for (const m of viewer.matchAll(/(?:labels|\.Labels)\["(\w+)"\]/g)) used.add('watch.' + m[1]);
  // The first start page (/herstel) renders on the server from its own keys.
  const first = readFileSync(new URL('../../../internal/server/firststart.go', dir), 'utf8') + readFileSync(new URL('../../../internal/server/machinepull.go', dir), 'utf8');
  for (const m of first.matchAll(/(?:\.L\.|\bl\["|\.L\[")(\w+)/g)) used.add('herstel.' + m[1]);
  for (const m of first.matchAll(/fail\("(\w+)"/g)) used.add('herstel.' + m[1]);
  for (const m of first.matchAll(/return nil, nil, "(\w+)"/g)) used.add('herstel.' + m[1]);
  // The public night page (publicnight.go) reads its "night." keys by suffix; kinds and day parts by their code.
  const nightPage = readFileSync(new URL('../../../internal/server/publicnight.go', dir), 'utf8');
  for (const m of nightPage.matchAll(/"([\w.]+)"/g)) if ('night.' + m[1] in nl) used.add('night.' + m[1]);
  for (const k of Object.keys(nl)) if (/^night\.(kind|part)\./.test(k)) used.add(k);
  // The camera link's helper page (camera.ts, camerapage.go) shares the catalogue too;
  // its audience and hint labels are looked up by their code.
  const camera = readFileSync(new URL('../camera.ts', dir), 'utf8') + readFileSync(new URL('../../../internal/server/camerapage.go', dir), 'utf8');
  for (const m of camera.matchAll(/'([\w.]+)'|\.Labels\.(\w+)|labels\["(\w+)"\]/g)) {
    const k = 'cameralink.' + (m[1] ?? m[2] ?? m[3]);
    if (k in nl) used.add(k);
  }
  for (const k of Object.keys(nl)) if (/^cameralink\.(aud|hint)\./.test(k)) used.add(k);
  // The other public pages (internal/server, publiclang.go) read "pub." keys by name; plurals through N(); a few by their code.
  const server = new URL('../../../internal/server/', dir);
  for (const f of readdirSync(server).filter(f => f.endsWith('.go') && !f.endsWith('_test.go'))) {
    const src = readFileSync(new URL(f, server), 'utf8');
    for (const m of src.matchAll(/"(pub\.[\w.]+)"/g)) if (m[1] in nl) used.add(m[1]);
    for (const m of src.matchAll(/\.N\("(pub\.[\w.]+)"/g)) used.add(m[1] + '_other');
  }
  for (const k of Object.keys(nl)) if (/^pub\.(part|r\.kind|plot|crew)\./.test(k)) used.add(k);
  // Global search's labels come from the server as keys (store/search.go, W38): every "search." key
  // there must exist (a plural through N: its _other), and song statuses by their code (statusKey).
  const searchGo = readFileSync(new URL('../../../internal/store/search.go', dir), 'utf8');
  for (const m of searchGo.matchAll(/"(search\.\w+)"/g)) used.add(m[1] + (m[1] + '_other' in nl ? '_other' : ''));
  // Instrument and family names are looked up by the id of the one list (music/instruments.json; instruments.test.ts keeps them equal).
  for (const k of Object.keys(nl)) if (/^(instrument|family)\./.test(k)) used.add(k);
  // Hoe werkt dit? (help.ts) reads help.{place}.w, .wn, .z1… and .d by the place's id.
  for (const k of Object.keys(nl)) if (/^help\.\w+\.(w|wn|z\d|d)$/.test(k)) used.add(k);
  // Hulp → Hoe werkt … (hulp.ts) finds a place by hulp.w.{place}, by the place's id.
  for (const k of Object.keys(nl)) if (/^hulp\.w\.\w+$/.test(k)) used.add(k);
  // The shell's static markup (localize()).
  for (const m of shell.matchAll(/\sdata-i18n(?:-\w+)?="([\w.]+)"/g)) used.add(m[1]);
  assert.deepEqual([...used].filter(k => !(k in nl) && !(k + '_other' in nl)), [], 'keys used but not in nl.json');
  assert.deepEqual(Object.keys(nl).filter(k => !used.has(k) && !used.has(k.replace(PLURAL, '_other'))), [], 'keys in nl.json nobody uses');
});

test('product names follow the glossary of each language; Akkoord and chord names never translate', () => {
  const strip = (s: string) => s.replace(/\{\w+\}|<[^>]*>/g, ' ');
  for (const l of shipped) {
    const g: Dict = JSON.parse(readFileSync(new URL('glossary/' + l + '.json', root), 'utf8'));
    assert.equal(g.Akkoord, 'Akkoord');
    for (const term of ['Pot', 'Pleinen', 'Agenda', 'Oefenen', 'Uitzoeken', 'Tweede stem', 'Basgitaar', 'Contrabas', 'Zang', 'Gitaar', 'Drums', 'Toetsen', 'Saxofoon']) {
      assert.ok(g[term], `${l}: the glossary must define ${term}`);
    }
    const c = cat(l);
    let checked = 0;
    for (const [term, tr] of Object.entries(g)) {
      if (term.startsWith('_')) continue; // _register: the form of address, checked in i18nguards.test.ts
      // Capitalised terms are names (Vandaag, not "vandaag" = today); lower-case ones match any case.
      const cased = term[0] !== term[0].toLowerCase();
      const re = new RegExp('(?<![\\p{L}])' + term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?![\\p{L}])', cased ? 'u' : 'iu');
      for (const [k, v] of Object.entries(nl)) {
        if (!re.test(strip(v)) || !(k in c)) continue;
        // The confirmation list records who agreed to close the band.
        if (term === 'Akkoord' && k === 'uiBand.steltVoorDeBandOp') {
          assert.ok(c[k].endsWith({ en: 'In favour:', de: 'Dafür:', fr: 'Pour :' }[l]), l + ' ' + k);
          continue;
        }
        // Akkoord also means a chord on the music sheet. Check that
        // these specific actions use the musical term in every language.
        if (term === 'Akkoord' && (k === 'uiLiedjes.akkoord' || /^ui(?:Liedjes|Opnames)\.akkoord(?:NaarRechts|NaarLinks|EenLettergreepNaarLinks|EenLettergreepNaarRechts|Aanpassen|Wijzigen|Verwijderen|VerwijderenDelete)$/.test(k))) {
          assert.match(c[k], l==='en'?/chord/i:l==='de'?/Akkord/:/accord/i);
          continue;
        }
        // "Overleg even" is the verb (talk it over with them), not the Overleg view.
        if (term === 'Overleg' && k === 'uiBand.ingeplandMaarHetBotstMet') continue;
        // German distinguishes the whole instrument family from the keyboard part.
        if (l === 'de' && k === 'family.keys' && term === 'Toetsen') {
          assert.equal(c[k], 'Tasteninstrumente');
          continue;
        }
        checked++;
        assert.ok(c[k].toLowerCase().replaceAll('-', ' ').includes(tr.toLowerCase().replaceAll('-', ' ')), `${l}: ${k} uses “${term}”, so it needs “${tr}”: ${c[k]}`);
      }
    }
    assert.ok(checked > 40, `${l}: the glossary covers the onboarding texts (${checked} uses)`);
  }
  // Example chord names in messages stay as written.
  for (const l of shipped) assert.ok(cat(l)['login.invalid'].includes('K7QM-3XPA'));
});

test('the personal tabs, account settings and Spotify request use their glossary names', () => {
  const keys: Record<string, string[]> = {
    // One home for money (I09): Band → Geld, and Vandaag's line; the person's own is Ik → Mijn geld (M58, like Mijn agenda).
    Geld: ['ik.tabWbw', 'bandtab.pot', 'onehome.money'],
    'Mijn geld': ['ik.tabMoney'],
    Muzikantkaart: ['ik.tabCard', 'firstday.musician'],
    'Mijn opnames': ['ov.own'],
    'Grepen en akkoorden': ['set.gMuziek'],
    'Spelers en diensten': ['set.gLuisteren'],
    Ingrijpend: ['set.gIngrijpend'],
    'Spotify-toegang vragen': ['slot.title', 'slot.ask'],
    'Vertaling verbeteren': ['lang.improve', 'lang.improveH'],
  };
  for (const l of shipped) {
    const glossary: Dict = JSON.parse(readFileSync(new URL('glossary/' + l + '.json', root), 'utf8'));
    const c = cat(l);
    for (const [term, messages] of Object.entries(keys)) {
      assert.ok(glossary[term], `${l}: glossary entry for ${term}`);
      for (const key of messages) {
        assert.equal(nl[key], term);
        assert.equal(c[key], glossary[term], `${l}: ${key}`);
      }
    }
    assert.ok(c['landing.a1'].includes(c['bandset.plan']), `${l}: the plan label matches the FAQ`);
    assert.equal(c['landing.title'].replace(/<\/?em>/g, ''), c['landing.docTitle']);
  }
});

test('a practice list, setlist, key, gig and recording keep their musical meaning across screens', () => {
  const names: Record<string, string[]> = {
    Werklijst: ['learn.list', 'songs.work', 'firstday.worklist'],
    Setlijst: ['agenda.setlist'],
    Optreden: ['agenda.gig', 'learn.show'],
    Toonsoort: ['chart.key'],
    Opname: ['firstday.take'],
    Draaiboek: ['firstday.run'],
    Soundcheck: ['chart.soundcheck'],
    Bronnen: ['songs.sources'],
    Grepenbalk: ['songs.stripLabel'],
  };
  for (const l of shipped) {
    const glossary: Dict = JSON.parse(readFileSync(new URL('glossary/' + l + '.json', root), 'utf8'));
    const c = cat(l);
    for (const [term, keys] of Object.entries(names)) {
      assert.ok(glossary[term], `${l}: glossary entry for ${term}`);
      for (const key of keys) {
        assert.equal(nl[key], term);
        assert.equal(c[key], glossary[term], `${l}: ${key}`);
      }
    }
    // Laden in a gig schedule has a different meaning from loading a page.
    const arrival = {en: 'Load-in', de: 'Aufbau', fr: 'Installation'}[l];
    assert.equal(c['chart.loadIn'], arrival);
    assert.equal(c['firstday.arrive'], arrival);
    assert.ok(c['agenda.loadIn'].startsWith(arrival + ' '));
    assert.equal(c['context.recording'], c['archive.open']);
    assert.equal(c['setpreview.open'], c['firstday.openSet']);
    assert.equal(c['setpreview.open'], c['context.setlist']);
    assert.ok(c['firstday.line'].toLowerCase().includes(glossary.Werklijst.toLowerCase()));
  }
  assert.equal(cat('en')['learn.list'], 'Practice list');
  assert.equal(cat('fr')['chart.soundcheck'], 'Balances');
  assert.equal(cat('de')['chart.key'], 'Tonart');
});

test('band navigation and conversation links use their glossary names in context', () => {
  const names: Record<string, string[]> = {
    'Pot': ['landing.bs6H', 'landing.gCap'],
    'Gids': ['firstguide.browse'],
    'Inbox': ['talk.inbox', 'firstday.talk'],
    'Contactverzoeken': ['talk.contactRequests'],
    'Ruimtes': ['talk.spaces'],
    'Spullen': ['bandtab.spullen'],
    'Podiumplan': ['bandtab.podium'],
    'Bandpagina': ['bandtab.bandpagina'],
    'Releases': ['firstchannel.releases'],
    'Release': ['publish.release'],
    'Uitagenda': ['landing.ss1H','landing.uitBtn'],
    'Berichten van de band': ['publish.bandPosts'],
    'Ruimte vragen': ['publish.request'],
    'Uit de aanhang': ['publish.leave'],
    'Volgen': ['publish.follow'],
    'Privé': ['talk.directs', 'talk.audPrivate'],
    'Meldingen instellen': ['set.gMeldingen'],
    'Wie schreef me': ['firstday.whoWrote'],
    'Kanalen': ['talk.channels'],
    'Nog eens spelen?': ['chatlabels.play'],
  };
  for (const l of shipped) {
    const glossary: Dict = JSON.parse(readFileSync(new URL('glossary/' + l + '.json', root), 'utf8'));
    const c = cat(l);
    for (const [term, keys] of Object.entries(names)) {
      for (const key of keys) {
        assert.equal(nl[key], term);
        assert.equal(c[key], glossary[term], l + ' ' + key);
      }
    }
    for (const key of ['firstsub.pair','firstcard.contactSent','coffee.sent','chatlabels.pair','chatlabels.react','chatlabels.interest']) {
      assert.ok(c[key].includes(c['rail.overleg'] + ' → ' + c['talk.directs']), l + ' ' + key);
    }
  }
  assert.equal(cat('en')['bandtab.pot'], 'Money');
});

test('calendar links use the same name as the rail and keep the original route', () => {
  for (const l of LANGS) {
    const c = cat(l);
    const name = c['rail.agenda'];
    assert.equal(c['rail.planner'], name);
    assert.equal(c['firstday.planner'], name);
    for (const key of ['firstday.inPlanner', 'firstday.toPlanner', 'firstcard.planner']) {
      assert.ok(c[key].toLowerCase().includes(name.toLowerCase()), `${l} ${key}${c[key]}`);
    }
    for (const [k,v] of Object.entries(c)) assert.doesNotMatch(v, /\bplanner\b/i, l + ' ' + k);
    if (l === 'nl') continue;
    const g = JSON.parse(readFileSync(new URL('glossary/' + l + '.json', root), 'utf8'));
    assert.equal(g.Agenda, name);
    assert.equal(g.Planner, undefined);
  }
  // Old URLs, catalogue keys and planner API identifiers remain valid.
  const dir = new URL('./',import.meta.url);
  const oldCopy = /(?:\b(?:de|geen|naar|in|je)\s+planner\b|>\s*planner\s*<|(?:aria-label|title|data-tip)="planner")/i;
  assert.doesNotMatch(shell, oldCopy);
  for (const f of readdirSync(dir).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
    const lines = readFileSync(new URL(f,dir), 'utf8').split('\n').filter(line => !/^\s*(?:\/\/|\/\*|\*)/.test(line));
    for (const line of lines) assert.doesNotMatch(line, oldCopy, f);
  }
});

test('negotiate: a choice wins, then the browser by primary subtag, else English', () => {
  assert.equal(negotiate('de', ['fr-FR']), 'de');
  assert.equal(negotiate('', ['fr-BE', 'nl']), 'fr');
  assert.equal(negotiate('', ['es-ES', 'pl', 'de-AT']), 'de');
  assert.equal(negotiate('', ['es-ES', 'pl']), 'en');
  assert.equal(negotiate(undefined, []), 'en');
  assert.equal(negotiate('', ['NL']), 'nl');
  assert.equal(negotiate('xx', ['nl']), 'xx');
  assert.equal(negotiate('it', ['nl-BE']), 'nl');
});

test('format fills placeholders and leaves unknown ones visible', () => {
  assert.equal(format('Welkom bij {band}, {name}!', { band: 'De Maten', name: 'Anna' }), 'Welkom bij De Maten, Anna!');
  assert.equal(format('Hoi {name}', {}), 'Hoi {name}');
});

test('pseudo-locale: accented, padded and bracketed, placeholders and tags intact', () => {
  const p = pseudo('Inloggen als <b>{name}</b>');
  assert.match(p, /^\[.*~+\]$/);
  assert.ok(p.includes('<b>{name}</b>'));
  assert.ok(!/[a-z]{3}/.test(p.replace(/<[^>]*>|\{\w+\}/g, '')), p);
  assert.ok(p.length >= 'Inloggen als '.length * 1.4);
  assert.ok(!/~{13}/.test(pseudo('woord '.repeat(40))), 'padding breaks like words');
});

test('plural keys follow CLDR: French 0 and 1 are one, the others two forms', () => {
  assert.equal(pluralKey('fr', 'k', 0), 'k_one');
  assert.equal(pluralKey('fr', 'k', 1), 'k_one');
  assert.equal(pluralKey('fr', 'k', 2), 'k_other');
  assert.equal(pluralKey('nl', 'k', 0), 'k_other');
  assert.equal(pluralKey('de', 'k', 1), 'k_one');
});

test('t and tn: active language, then English, then Dutch; the pseudo-locale wraps Dutch', () => {
  const de = cat('de'), en = cat('en');
  useLanguage('de', { ...de, 'login.title': '' }, en);
  assert.equal(t('login.submit'), 'Anmelden');
  assert.equal(t('login.title'), 'Sign in'); // empty in German: English
  assert.equal(tn('login.minutes', 1), '1 Minute');
  assert.equal(tn('login.minutes', 5), '5 Minuten');
  useLanguage('fr', cat('fr'), en);
  assert.equal(tn('login.seconds', 0), '0 seconde');
  assert.equal(t('invite.welcome', { band: 'Les Loups', name: 'Anna' }), 'Bienvenue dans Les Loups, Anna !');
  useLanguage('xx', null);
  assert.match(t('login.title'), /^\[Ïñlöggéñ ~+\]$/);
  useLanguage('nl', null);
  assert.equal(t('login.title'), 'Inloggen');
  assert.equal(t('no.such.key'), 'no.such.key');
  assert.equal(lookup([{}, { a: 'b' }], 'a'), 'b');
});

test('context actions distinguish opening a row from opening a new tab in each language', () => {
  for (const language of LANGS) {
    const catalogue = cat(language);
    const actions = ['context.openChat', 'context.recording', 'context.newTab', 'context.copyLink', 'context.play'];
    assert.equal(new Set(actions.map(k => catalogue[k])).size, actions.length, language);
    if (language !== 'nl') {
      assert.ok(MACHINE.has(language));
      for (const k of actions) assert.notEqual(catalogue[k], nl[k], language + ' ' + k);
    }
    const name = 'Studio & Gitaar';
    assert.ok(format(catalogue['context.silenced'], { name }).includes(name));
  }
});

test('loadLanguage: fetches the catalogue (and English as fallback); failing, Dutch', async () => {
  const urls = { en: '/assets/en.x.json', de: '/assets/de.x.json', fr: '/assets/fr.x.json' };
  const asked: string[] = [];
  const got = await loadLanguage('de', urls, async u => { asked.push(u); return cat(u.slice(8, 10)) });
  assert.equal(got, 'de');
  assert.deepEqual(asked.sort(), ['/assets/de.x.json', '/assets/en.x.json']);
  assert.equal(t('lang.improve'), 'Übersetzung verbessern');
  assert.equal(await loadLanguage('fr', urls, async () => null), 'nl');
  assert.equal(t('lang.improve'), 'Vertaling verbeteren');
  assert.equal(await loadLanguage('nl' as Lang, {}, async () => { throw new Error('no fetch for Dutch') }), 'nl');
});

test('musical roles, rehearsal status, recordings and releases keep distinct names', () => {
  // C15 and W41: the separated audio of a take is Partijen; Spoor is the learning route.
  const labels: Dict = {
    'songs.stOefenen': 'Instuderen', 'rail.oefenen': 'Oefenen', 'landing.stC': 'Instuderen',
    'learn.myParts': 'Mijn partijen', 'music.stems': 'Partijen', 'landing.hParts': 'Partijen',
    'music.grid': 'Greeptabel', 'set.tune': 'Stemapparaat', 'learn.sequence': 'Wissels drillen',
    'lesson.repeat': 'Sectie herhalen', 'learn.start': 'Oefenronde', 'firstchannel.releases': 'Releases',
    'bandset.rules': 'Bandregels', 'talk.inbox': 'Inbox', 'talk.directs': 'Privé',
  };
  for (const [k,v] of Object.entries(labels)) assert.equal(nl[k], v, k);
  // Narrow phrases protect terminology without outlawing legitimate homonyms
  // like the parts of an arrangement or the expenses in an account.
  const retired = /\b(?:Bandafspraken|Alle gesprekken|Mijn bronnen|Start sessie|Nog eens samen spelen|Los spoor|losse sporen|Sporen beschikbaar|Oefenen \(vorm staat\)|Liedjes in Oefenen|Mijn rooster bevestigen)\b/i;
  for (const [key, value] of Object.entries(nl)) assert.doesNotMatch(value, retired, key);
  for (const language of shipped) {
    const glossary: Dict = JSON.parse(readFileSync(new URL('glossary/' + language + '.json', root), 'utf8'));
    for (const term of ['Partijen','Instuderen','Releases','Podiumplan','Greeptabel','Wissels drillen','Stemapparaat',
      'Sectie herhalen','Uitagenda','Bandregels','Afgevinkt','Gereed','Afronden','Privé','Inbox','Oefenronde',
      'Berichten van de band','Wie komt er?','Kom je?','Vertrek','Liedacties','Plein overdragen','Server overdragen']) {
      assert.ok(glossary[term], language + ' ' + term);
    }
  }
});

test('static choice lists and attribute labels follow the account on every switch', () => {
  const build = () => [[1, t('rail.oefenen')]];
  useLanguage('nl', null);
  const items = uiTable(build);
  const choice = uiTable(() => ({ get name() { return t('rail.oefenen') } }));
  useLanguage('en', { 'rail.oefenen': 'Practice' });
  assert.equal(choice.name, 'Practice');
  assert.equal(typeof Object.getOwnPropertyDescriptor(choice, 'name')?.get, 'function');
  useLanguage('nl', null);
  assert.equal(choice.name, nl['rail.oefenen']);
  const dutch = items[0][1];
  try {
    useLanguage('en', { 'rail.oefenen': 'Play "A&B" <again>' });
    assert.equal(items[0][1], 'Play "A&B" <again>');
    assert.equal(uiAttribute('rail.oefenen'), 'Play &quot;A&amp;B&quot; &lt;again&gt;');
  } finally { useLanguage('nl', null) }
  assert.equal(items[0][1], dutch);
});

test('translated fragments keep punctuation around inserted names, dates and counts', () => {
  for (const language of shipped) {
    const catalogue = cat(language);
    for (const [key, source] of Object.entries(nl)) {
      if (!key.startsWith('ui')) continue;
      const translated = catalogue[key].trim();
      const label = language + ' ' + key;
      if (/^[,.:;)”’]/u.test(source)) assert.match(translated, /^[,.:;)”’!?]/u, label);
      if (/[“‘(]$/u.test(source)) assert.ok(translated.endsWith(source.slice(-1)), label);
      assert.doesNotMatch(translated, /#{5,}|(?:\.\s+){4,}/u, label);
    }
  }
});

test('recording merge previews keep each title and time span, even with braces in a title', () => {
  const values = { name: 'Intro {next}', next: 'Bridge', keep: 'Overture', span: '0:20–3:01' };
  for (const language of LANGS) {
    const preview = format(cat(language)['copy.joinSong'], values);
    for (const value of Object.values(values)) assert.equal(preview.split(value).length, 2, language + ' ' + value);
  }
});

test('source hints and recording actions point to the same Play along control', () => {
  for (const language of LANGS) {
    const c = cat(language);
    for (const key of ['copy.sourcePlay', 'uiLiedjes.hierAfspelenMeespelen', 'uiLiedjes.tempoLokaalBewaardControleerHet',
      'uiOpnames.geenReferentieMeerKiesIn', 'uiOpnames.nogGeenReferentieGekozenMeespelen', 'uiLiedjes.meespelenSpeelbareTakes_one', 'uiLiedjes.meespelenSpeelbareTakes_other']) {
      assert.ok(c[key].includes(c['songs.playAlong']), language + ' ' + key);
    }
  }
});

test('recording and upload counters track the chosen language and number', () => {
  try {
    for (const language of LANGS) {
      useLanguage(language, cat(language));
      for (const key of ['copy.performances', 'copy.proposedSongs', 'copy.published', 'copy.myUploads', 'copy.failedUploads']) {
        for (const n of [1, 2]) {
          const label = tn(key, n);
          assert.ok(label.includes(String(n)) && label !== key && !label.includes('{'), language + ' ' + key);
        }
      }
    }
  } finally { useLanguage('nl', null) }
});

test('dates created before sign-in follow the selected language without a reload', () => {
  const month = dateFormatter({ month: 'long' });
  const date = new Date(2026, 9, 20, 12);
  try {
    for (const language of LANGS) {
      useLanguage(language, cat(language));
      assert.equal(month.format(date), { nl: 'oktober', en: 'October', de: 'Oktober', fr: 'octobre' }[language]);
    }
  } finally { useLanguage('nl', null) }
});

test('a print for a bandmate speaks their language for that render only (E33)', async () => {
  const { speech, inSpeech, lang: active, locale } = await import('./i18n.ts');
  useLanguage('nl', null);
  const en: Dict = { 'chart.printForCover': 'For {name}', 'context.pause': 'Pause' };
  const de: Dict = { 'chart.printForCover': 'Für {name}' };
  const henk = speech('de', de, en);
  const out = inSpeech(henk, () => [t('chart.printForCover', { name: 'Henk' }), t('context.pause'), locale(), active()]);
  assert.deepEqual(out, ['Für Henk', 'Pause', 'de-DE', 'de'], 'their catalogue, English where it lacks a key, their locale');
  assert.equal(t('chart.printForCover', { name: 'Henk' }), 'Voor Henk', 'my own language again after');
  assert.equal(active(), 'nl');
  assert.throws(() => inSpeech(henk, () => { throw new Error('x') }));
  assert.equal(t('context.pause'), 'Pauze', 'my own language again after a failure');
  assert.equal(inSpeech(null, () => t('context.pause')), 'Pauze', 'no bandmate: mine');
  assert.equal(inSpeech(speech('nl', null), () => t('context.pause')), 'Pauze');
});

// O24: text drawn before the account's language is known stays Dutch. Two
// causes: the app's views built their controls while the bundle loaded, and
// lists the server sends with Dutch labels were shown as sent.
const source = (f: string) => readFileSync(new URL(f, import.meta.url), 'utf8');
test('the views are built after the interface language has loaded, not while the bundle loads', () => {
  const main = source('./main.ts');
  // Top-level code is what runs when the bundle loads: no view setup and no catalogue reads there.
  const top: string[] = [];
  let depth = 0;
  for (const line of main.split('\n')) {
    if (depth === 0 && !/^\s*(\/\/|\*|\/\*)/.test(line)) top.push(line);
    for (const ch of line.replace(/(['"`])(?:\\.|(?!\1).)*\1/g, '').replace(/\/\/.*$/, '')) depth += ch === '{' ? 1 : ch === '}' ? -1 : 0;
  }
  const early = top.filter(l => /\binit[A-Z]\w*\(|\bdragWidth\(|\b(t|uiText|tn|uiAttribute)\(/.test(l) && !/^(export )?((async )?function |const \w+ = (async )?\([^)]*\)(: [\w<>]+)? =>)/.test(l));
  assert.deepEqual(early, [], 'drawn before the catalogue loads');
  const boot = main.indexOf("await Promise.all([api<Me>('GET', '/api/me'), startLanguage()])");
  assert.ok(boot > 0 && main.indexOf('start();', boot) > boot, 'start() runs after startLanguage() resolved');
  for (const init of ['initPlanner', 'initSongs', 'initRecordings', 'initOverleg', 'initEditor', 'initStudio'])
    assert.ok(!top.some(l => l.includes(init + '(')), init);
});

test('evening kinds and what an organiser has: the app labels the server keys in the reader\'s language', () => {
  const store = readFileSync(new URL('../../../internal/store/mediation.go', import.meta.url), 'utf8');
  const keys = (name: string) => [...store.slice(store.indexOf('var ' + name)).split('}\n')[0].matchAll(/\{"(\w+)", "[^"]+"\}/g)].map(m => m[1]);
  const afspraken = source('./afspraken.ts');
  for (const [table, list] of [['KIND', 'EveningKinds'], ['PRESENT', 'EveningPresent']] as const) {
    const line = afspraken.split('\n').find(l => l.startsWith(`export const ${table}:`))!;
    assert.ok(keys(list).length >= 6, list);
    for (const k of keys(list)) {
      const v = new RegExp(`\\b${k}: (uiText\\('([\\w.]+)'\\)|'[^']*')`).exec(line);
      assert.ok(v, `${table} has no label for the server's ${k}`);
      // A product word may stay as is; any other label comes from the catalogue.
      if (v[1].startsWith("'")) assert.equal(v[1], "'Backline'", `${table}.${k} is a Dutch literal`);
      else for (const l of shipped) assert.ok(cat(l)[v[2]], `${l} ${v[2]}`);
    }
  }
  // The forms show the server's list through the app's table.
  assert.match(source('./avond.ts'), /labelled\(form\.present, PRESENT\)/);
  assert.match(source('./avond.ts'), /labelled\(form\.kinds, KIND\)/);
  assert.match(source('./boekbaar.ts'), /labelled\(kinds, KIND\)/);
  assert.doesNotMatch(source('./avond.ts') + source('./boekbaar.ts'), /\b(form\.present|form\.kinds|\bkinds)\.map\(/);
});

test('no app module spells out a Dutch catalogue message instead of asking the catalogue for it', () => {
  // A literal equal to a Dutch message stays Dutch in every language; t() with
  // that message's key follows the reader. Music modules keep their Dutch
  // hints by design (practicecopy.ts translates them), so only the app counts.
  const plainMessage = (s: string) => !/[{}<]/.test(s) && s.trim().split(/\s+/).length >= 2 && s.trim().length >= 10;
  const messages = new Map<string, string>();
  for (const [k, v] of Object.entries(nl)) if (plainMessage(v) && !messages.has(v.trim())) messages.set(v.trim(), k);
  const found: string[] = [];
  for (const f of readdirSync(new URL('.', import.meta.url))) {
    if (!f.endsWith('.ts') || f.endsWith('.test.ts')) continue;
    const code = source('./' + f).replace(/\/\*[\s\S]*?\*\//g, m => m.replace(/[^\n]/g, ' '));
    code.split('\n').forEach((line, i) => {
      if (/^\s*\/\//.test(line)) return;
      line = line.replace(/\s\/\/\s.*$/, '');
      for (const m of line.matchAll(/'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`([^`$]*)`/g)) {
        const s = (m[1] ?? m[2] ?? m[3] ?? '').trim();
        if (messages.has(s)) found.push(`${f}:${i + 1} '${s}' (${messages.get(s)})`);
      }
    });
  }
  assert.deepEqual(found, []);
});

test('cookieLang: the public pages\' switch is a choice in this browser; anything else is no choice', () => {
  assert.equal(cookieLang('ak_s=abc; ak_lang=de'), 'de');
  assert.equal(cookieLang('ak_lang=fr; other=1'), 'fr');
  assert.equal(cookieLang('ak_lang=xx'), '');
  assert.equal(cookieLang('x_ak_lang=en'), '');
  assert.equal(cookieLang(''), '');
  assert.equal(negotiate('' || cookieLang('ak_lang=fr'), ['de-DE']), 'fr');
});

test('the tracking promise names every needed cookie, not one (leader 24 Dec, W62)', () => {
  for (const key of ['uiLanding.weVolgenNietWatJe', 'landing.prTrackS']) {
    assert.ok(nl[key].includes('De enige cookies zijn nodig om de app te laten werken (zie {cookies}).'), key);
    for (const l of LANGS) {
      const s = cat(l)[key];
      assert.deepEqual(params(s), ['cookies'], `${l} ${key}`);
      assert.ok(!/enige cookie houdt|only cookie keeps|einzige Cookie|seul cookie/i.test(s), `${l} ${key}: the old single-cookie promise`);
    }
  }
});

// C16 (leader, 22 Dec): Aanhang is the inner circle (partners, family, close
// friends with an account); fans follow a band as Volgers. The invite says so.
test('Aanhang is described as the inner circle, never as fans, and the invite explains it', () => {
  const keys = ['landing.rFanP', 'tier.aanhang', 'talk.audAanhangTip', 'uiBand.partnersCrewFansHetKanaal', 'uiOverleg.ookFansPartnersEnCrew', 'invite.aanhangWhat'];
  for (const l of LANGS) {
    const c = cat(l);
    for (const k of keys) {
      assert.ok(c[k], `${l}: ${k}`);
      assert.doesNotMatch(c[k], /\bfans?\b/i, `${l}: ${k} calls the aanhang fans: ${c[k]}`);
    }
  }
  assert.match(nl['invite.aanhangWhat'], /partners/i);
  assert.match(nl['landing.rFanP'], /goede vriend/);
});

// C18 and M54 (A2 COH-3): one Werklijst. What someone gives you is a group in
// it, so no Dutch line names a Leerlijst or an Oefenlijst (search words aside),
// and the lines about a given list use the Werklijst's name in each language.
test('one Werklijst: no Leerlijst or Oefenlijst, and a given list says Werklijst', () => {
  const searchWords = new Set(['uiScene.leerlijstLerenNieuweNummers']);
  for (const [k, v] of Object.entries(nl)) if (!searchWords.has(k)) assert.doesNotMatch(v, /leerlijst|oefenlijst/i, k);
  for (const l of shipped) {
    const g: Dict = JSON.parse(readFileSync(new URL('glossary/' + l + '.json', root), 'utf8'));
    assert.ok(g.Werklijst && !g.Leerlijst, `${l}: the glossary has Werklijst and no Leerlijst`);
    for (const k of ['learn.list', 'learn.gigHead', 'songs.learnOf', 'delen.listFor', 'context.assign', 'lesbrief.editList']) assert.ok(cat(l)[k].toLowerCase().includes(g.Werklijst.toLowerCase()), `${l}: ${k}`);
  }
});

test('a week heading has its own words, not the planner button\'s "Terug naar deze week" (COH-7)', () => {
  // agenda.thisWeek is the tooltip of the planner's Vandaag button; headings and filters read agenda.weekThis.
  for (const l of LANGS) {
    const c = l === 'nl' ? nl : cat(l);
    assert.ok(c['agenda.weekThis'], l + ': agenda.weekThis');
    assert.notEqual(c['agenda.weekThis'], c['agenda.thisWeek'], l);
  }
  assert.equal(nl['agenda.weekThis'], 'Deze week');
  const dir = new URL('./', import.meta.url);
  const users = readdirSync(dir).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .filter(f => /['"]agenda\.thisWeek['"]/.test(readFileSync(new URL(f, dir), 'utf8')));
  assert.deepEqual(users, ['planner.ts']);
});
