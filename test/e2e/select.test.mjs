// The e2e selection rules (select.mjs) on a small fictional tree. Run by
// go test ./test/e2e (TestSelectRules) or node --test test/e2e/select.test.mjs.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { select, parseMap, lineDiff, migrationTables, selectorTokens, markupIds, jobNames, isSource } from './select.mjs';

const MAP = parseMap(`
web/app.html                  ALL
web/src/app/core.ts           ALL
web/src/app/main.ts           ALL
web/src/app/icons.ts          ALL
web/src/app/songs.ts          songs
web/src/app/sets.ts           sets
web/src/app/admin.ts          admin
web/src/app/pure.ts           NONE
web/i18n/nl.json              ALL
test/e2e/runner.mjs           ALL
test/e2e/*.mjs                SELF
internal/db/**                ALL
internal/store/store.go       ALL
internal/store/songs.go       songs
internal/store/sets.go        sets
`);
const SCRIPTS = ['band', 'songs', 'sets', 'admin', 'i18n', 'fresh'];

const RUNNER = `import x from 'y';
const JOBS = {
  band:  { est: 1, setup: c => [] },
  songs: { est: 2, setup: c => [] },
  sets:  { est: 2, setup: c => [] },
};
export const SCRIPTS = Object.keys(JOBS);
function run() { return 1 }
`;
const CSS = `<!doctype html>
<html><head>
<style>
:root{--bg:#fff}
/* songs */
.slist .songrow{color:red}
.setrow{color:blue}
.both{gap:1px}
@media(max-width:700px){
  .setrow{color:green}
}
@keyframes spin{from{opacity:0}to{opacity:1}}
button{min-height:30px}
</style>
</head>
<body>
<header class="top"><div id="logo"></div></header>
<main>
  <div class="view" id="vSongs">
    <aside class="slist">
      <div id="sList"></div>
    </aside>
  </div>
  <div class="view" id="vSets">
    <section class="setl">
      <p class="hint">Kies een setlijst</p>
    </section>
  </div>
</main>
<script type="application/json" id="cfg">{}</script>
</body></html>
`;
const BASE = {
  'test/e2e/runner.mjs': RUNNER,
  'web/app.html': CSS,
  'web/src/app/core.ts': `export const toast = () => document.querySelector('.both'); const views = ['vSongs', 'vSets'];`,
  'web/src/app/main.ts': `import './core'; route('#vSongs'); route('#vSets'); t('rail.' + view);`,
  'web/src/app/songs.ts': `el.className = 'songrow'; $('#sList'); icon('note'); t('songs.title');`,
  'web/src/app/sets.ts': `$('#vSets'); row.classList.add('setrow'); t('sets.title'); const both = 1;`,
  'web/src/app/admin.ts': `icon('lock')`,
  'web/src/app/icons.ts': `const P: Record<string, string> = {\n  note: '<path d="M9 18V5"/>',\n  lock: '<rect x="5"/>',\n};\nexport const icon = (n: string) => P[n];\n`,
  'web/i18n/nl.json': JSON.stringify({ 'songs.title': 'Liedjes', 'sets.title': 'Setlijsten' }, null, 2),
  'internal/store/store.go': `package store // opens workspaces`,
  'internal/store/songs.go': `package store // SELECT * FROM songs`,
  'internal/store/sets.go': `package store // SELECT * FROM setlists JOIN songs`,
  'internal/db/migrations/0001_init.sql': `CREATE TABLE songs (id INTEGER PRIMARY KEY);`,
};
/** A tree: the base files, then changes (null = deleted). */
function tree(changes, base = BASE) {
  const now = { ...base, ...changes };
  return {
    oldText: f => base[f] ?? null,
    newText: f => now[f] ?? null,
    sources: () => Object.entries(now).filter(([p, t]) => t != null && isSource(p)),
  };
}
const pick = (changes, base = BASE) => select(Object.keys(changes), { map: MAP, scripts: SCRIPTS, ctx: tree(changes, base) });
const edit = (f, from, to) => { assert.ok(BASE[f].includes(from), from); return BASE[f].replace(from, to) };

test('line diff finds changed lines on both sides', () => {
  const d = lineDiff('a\nb\nc\nd\ne', 'a\nB\nc\nd\nx\ne');
  assert.deepEqual([...d.removed], [2]);
  assert.deepEqual([...d.added].sort(), [2, 5]);
  assert.deepEqual(lineDiff('a', 'a'), { removed: new Set(), added: new Set() });
});

test('without a tree every file goes by map.txt', () => {
  const r = select(['web/src/app/sets.ts', 'docs/x.md'], { map: MAP, scripts: SCRIPTS });
  assert.equal(r.all, true); // docs/x.md is not in this map
  assert.deepEqual(select(['web/src/app/sets.ts'], { map: MAP, scripts: SCRIPTS }).scripts, ['band', 'sets']);
});

test('unit tests select nothing, whatever broader line matches them', () => {
  const r = select(['internal/db/db_test.go', 'web/src/app/pure.test.ts'], { map: MAP, scripts: SCRIPTS });
  assert.deepEqual(r.scripts, []);
  assert.equal(r.all, false);
});

test('runner.mjs: a new job line runs only that script', () => {
  const r = pick({ 'test/e2e/runner.mjs': edit('test/e2e/runner.mjs', '};\nexport', '  // A fresh one.\n  fresh: { est: 3, setup: c => [] },\n};\nexport'), 'test/e2e/fresh.mjs': '// new' });
  assert.deepEqual(r.scripts, ['band', 'fresh']);
  assert.equal(r.all, false);
});

test('runner.mjs: a changed job line runs that script; other code runs all', () => {
  assert.deepEqual(pick({ 'test/e2e/runner.mjs': edit('test/e2e/runner.mjs', 'sets:  { est: 2', 'sets:  { est: 9') }).scripts, ['band', 'sets']);
  assert.equal(pick({ 'test/e2e/runner.mjs': edit('test/e2e/runner.mjs', 'return 1', 'return 2') }).all, true);
  // A job line outside the table is not a job.
  assert.equal(pick({ 'test/e2e/runner.mjs': RUNNER + '  fresh: { est: 3 },\n' }).all, true);
});

test('nl.json: added keys run i18n and the files that use them', () => {
  const add = (k, v = 'x') => JSON.stringify({ ...JSON.parse(BASE['web/i18n/nl.json']), [k]: v }, null, 2);
  assert.deepEqual(pick({ 'web/i18n/nl.json': add('sets.empty'), 'web/src/app/sets.ts': BASE['web/src/app/sets.ts'] + ` t('sets.empty')` }).scripts, ['band', 'sets', 'i18n']);
  assert.deepEqual(pick({ 'web/i18n/nl.json': add('unused.key') }).scripts, ['band', 'i18n']);
  // Code that completes a prefix ('rail.' + view) counts as a user: main.ts runs all.
  assert.equal(pick({ 'web/i18n/nl.json': add('rail.new') }).all, true);
});

test('nl.json: a changed or removed key still runs all', () => {
  const o = JSON.parse(BASE['web/i18n/nl.json']);
  assert.equal(pick({ 'web/i18n/nl.json': JSON.stringify({ ...o, 'sets.title': 'Lijsten' }) }).all, true);
  delete o['sets.title'];
  assert.equal(pick({ 'web/i18n/nl.json': JSON.stringify(o) }).all, true);
  assert.equal(pick({ 'web/i18n/nl.json': '{ broken' }).all, true);
});

test('a new migration runs the scripts of the Go files that use its tables', () => {
  assert.deepEqual([...migrationTables(`-- ALTER TABLE ghosts\nCREATE TABLE a (id INTEGER REFERENCES b(id) ON DELETE CASCADE);\nCREATE INDEX a_x ON c(x);\nINSERT INTO d SELECT * FROM e;\nUPDATE f SET x = 'ALTER TABLE g';`)].sort(), ['a', 'c', 'd', 'f']);
  assert.deepEqual(pick({ 'internal/db/migrations/0002_sets.sql': 'ALTER TABLE setlists ADD COLUMN note TEXT;' }).scripts, ['band', 'sets']);
  assert.deepEqual(pick({ 'internal/db/migrations/0002_songs.sql': 'CREATE INDEX songs_x ON songs(id);' }).scripts, ['band', 'songs', 'sets']);
  assert.deepEqual(pick({ 'internal/db/migrations/0002_hold.sql': '-- placeholder\nSELECT 1;' }).scripts, []);
  // A table the shared store uses, an edited migration, or no table found: all.
  assert.equal(pick({ 'internal/db/migrations/0002_ws.sql': 'ALTER TABLE workspaces ADD COLUMN x;' }).all, true);
  assert.equal(pick({ 'internal/db/migrations/0001_init.sql': 'CREATE TABLE songs (id INTEGER PRIMARY KEY, x TEXT);' }).all, true);
  assert.equal(pick({ 'internal/db/migrations/0002_p.sql': 'PRAGMA foreign_keys = ON;' }).all, true);
  // Go files in internal/db itself do not count as users; db.go keeps ALL.
  assert.equal(pick({ 'internal/db/db.go': 'package db' }).all, true);
});

test('icons.ts: a new icon runs the files that name it; a changed one all', () => {
  const add = edit('web/src/app/icons.ts', '};', `  bell: '<path d="M6 16"/>',\n};`);
  assert.deepEqual(pick({ 'web/src/app/icons.ts': add, 'web/src/app/admin.ts': `icon('lock'); icon(on ? 'bell' : 'x')` }).scripts, ['band', 'admin']);
  assert.deepEqual(pick({ 'web/src/app/icons.ts': add }).scripts, []);
  assert.equal(pick({ 'web/src/app/icons.ts': edit('web/src/app/icons.ts', 'M9 18V5', 'M9 18V6') }).all, true);
  assert.equal(pick({ 'web/src/app/icons.ts': edit('web/src/app/icons.ts', 'P[n]', 'P[n] ?? ""') }).all, true);
});

test('app.html CSS: a rule runs the scripts of its rarest class or id', () => {
  assert.deepEqual(selectorTokens('.a .b:not(.c), #d[data-x=".e"] :is(.f,.g)'), [['.a', '.b'], ['#d']]);
  const css = (from, to) => pick({ 'web/app.html': edit('web/app.html', from, to) });
  assert.deepEqual(css('.setrow{color:blue}', '.setrow{color:navy}').scripts, ['band', 'sets']);
  // .slist is only in the markup (inside #vSongs); .songrow is named by songs.ts.
  assert.deepEqual(css('.slist .songrow{color:red}', '.slist .songrow{color:pink}').scripts, ['band', 'songs']);
  // Inside @media, and the @media line itself (all its rules).
  assert.deepEqual(css('  .setrow{color:green}', '  .setrow{color:lime}').scripts, ['band', 'sets']);
  assert.deepEqual(css('@media(max-width:700px){', '@media(max-width:720px){').scripts, ['band', 'sets']);
  // A new rule and a comment.
  assert.deepEqual(css('.both{gap:1px}', '.both{gap:1px}\n/* a note */\n.setrow b{font-weight:700}').scripts, ['band', 'sets']);
  assert.deepEqual(css('/* songs */', '/* the song list */').scripts, []);
});

test('app.html CSS: shared or unplaceable rules still run all', () => {
  const css = (from, to) => pick({ 'web/app.html': edit('web/app.html', from, to) });
  assert.equal(css(':root{--bg:#fff}', ':root{--bg:#fafafa}').all, true); // no class or id
  assert.equal(css('button{min-height:30px}', 'button{min-height:32px}').all, true);
  assert.equal(css('.both{gap:1px}', '.both{gap:2px}').all, true); // core.ts names it
  assert.equal(css('from{opacity:0}', 'from{opacity:.2}').all, true); // @keyframes
  assert.equal(css('.setrow{color:blue}', '.ghost{color:blue}').all, true); // .ghost is nowhere: built dynamically?
});

test('app.html markup: placed by the ids on and around the line', () => {
  const lines = BASE['web/app.html'].split('\n');
  const at = s => lines.findIndex(l => l.includes(s)) + 1;
  assert.deepEqual(markupIds(lines, at('<div id="sList">')), ['sList', 'vSongs']);
  assert.deepEqual(markupIds(lines, at('class="hint"')), ['vSets']);
  assert.equal(markupIds(lines, at(':root')), null); // the head
  assert.equal(markupIds(lines, at('id="cfg"')), null); // an inline script
  const html = (from, to) => pick({ 'web/app.html': edit('web/app.html', from, to) });
  // Inside a view: the view's own scripts, though main.ts (ALL) names every view.
  assert.deepEqual(html('Kies een setlijst', 'Kies een lijst').scripts, ['band', 'sets']);
  assert.deepEqual(html('<div id="sList"></div>', '<div id="sList" role="list"></div>').scripts, ['band', 'songs']);
  // The shell around the views runs all.
  assert.equal(html('<div id="logo"></div>', '<div id="logo" title="x"></div>').all, true);
  assert.equal(html('<main>', '<main class="m">').all, true);
});

test('the real runner and map agree with the rules', () => {
  const runner = readFileSync(new URL('./runner.mjs', import.meta.url), 'utf8');
  const jobs = jobNames(runner);
  assert.ok(jobs.length > 20 && jobs.includes('band'));
  const map = parseMap(readFileSync(new URL('./map.txt', import.meta.url), 'utf8'));
  for (const f of ['web/src/app/sceneview.ts', 'web/src/app/recsongs.ts', 'test/e2e/demo-band.mjs', 'test/e2e/screenshots.mjs']) {
    const result = select([f], { map, scripts: jobs });
    assert.ok(!result.all && result.scripts.includes('screenshots'), f);
  }
  // The shared files these rules narrow still say ALL in the map: the rules only ever narrow a diff they can read.
  for (const f of ['test/e2e/runner.mjs', 'web/i18n/nl.json', 'web/app.html', 'web/src/app/icons.ts', 'internal/db/migrations/0001_x.sql'])
    assert.ok(map.some(m => m.re.test(f) && m.names.includes('ALL')), f);
});
