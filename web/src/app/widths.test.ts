// The one breakpoint set (S97 §5, decision V3; widths.ts) stays one set.
//   1. A media query on the navigation or the panes (the rail, Meer, the section
//      lists, the Ik, Band and Beheer tabs, the inspector, Liedjes, Setlijsten,
//      Podium) uses 700/701, 1099/1100 or 1279/1280 and nothing else.
//   2. Script never spells those widths itself: it imports widths.ts, so the
//      navigation switches in one place.
//   3. Any other viewport width in script is a known content-fitting case below;
//      a new one should be a container query on its component instead.
// The known lists only shrink: an entry that no longer matches fails too, so the
// list is pruned as P5b (the pane widths, after G25's song-page wave) lands.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const web = new URL('../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, web), 'utf8');
const scripts = readdirSync(new URL('src/app/', web)).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')).map(f => 'src/app/' + f);
const SET = [700, 701, 1099, 1100, 1279, 1280];
const NAV = /nav\.rail|#railMore|\.seclist|\.secback|#ikTabs|#bTabs|\.admtabs|\.admSelect|#insp\b|\.iksettabs|\.ikjump|#vSongs|#vSets|#stage/g;

/** Media rules on navigation or panes outside the set, as "file | query": known until P5b or a container query replaces them. */
const KNOWN_CSS = [
  // P5b: the Podium strip's labels (1220/1221/1439 → 1280).
  'app.html | @media(min-width:1221px){',
  'app.html | @media(min-width:1221px) and (max-width:1439px){',
  'app.html | @media(max-width:1220px){',
  'src/app/kladblok.ts | @media(max-width:1220px){',
  'src/app/songs.ts | @media(min-width:1221px){',
  'src/app/songs.ts | @media(max-width:1220px){',
  // P5b: Liedjes and Setlijsten one pane below 900 (→ 1100).
  'app.html | @media (max-width:900px){',
  'app.html | @media(max-width:900px){',
  // Content fitting inside a page on very small or short phones (container queries later).
  'app.html | @media(max-width:520px){',
  'app.html | @media(max-width:740px){',
  'app.html | @media(max-width:740px){',
  'app.html | @media(max-width:370px){',
  'app.html | @media(max-width:390px){',
  'app.html | @media(max-width:390px){',
  'app.html | @media(max-width:480px){',
  'app.html | @media(max-width:375px){',
  'src/app/objectpage.ts | @media(max-width:420px){',
];

/** Viewport widths spelled in script, as "file N": content fitting, or P5b's pane widths. */
const KNOWN_TS = [
  'src/app/bemiddeling.ts 900', 'src/app/sessionpanes.ts 900', 'src/app/songs.ts 900', 'src/app/songs.ts 900', 'src/app/songs.ts 900', 'src/app/songs.ts 900', 'src/app/songs.ts 900', // P5b
  'src/app/stagepack.ts 1220', // P5b
  'src/app/convpop.ts 520', 'src/app/landing.ts 1000', 'src/app/planner.ts 420', 'src/app/playerfull.ts 980', 'src/app/regionmap.ts 620', 'src/app/songs.ts 600',
];

test('a media query on the navigation or the panes uses only the breakpoint set', () => {
  const found: string[] = [];
  for (const f of ['app.html', ...scripts]) {
    const s = read(f), re = /@media[^{]*?\{/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const widths = [...m[0].matchAll(/(?:min|max)-width:\s*(\d+)px/g)].map(x => +x[1]);
      if (!widths.length || widths.every(w => SET.includes(w))) continue;
      let depth = 1, i = re.lastIndex;
      while (depth && i < s.length) { if (s[i] === '{') depth++; else if (s[i] === '}') depth--; i++ }
      if (s.slice(re.lastIndex, i).match(NAV)) found.push(`${f} | ${m[0].trim()}`);
    }
  }
  const known = [...KNOWN_CSS];
  const fresh = found.filter(x => { const k = known.indexOf(x); if (k < 0) return true; known.splice(k, 1); return false });
  assert.deepEqual(fresh, [], 'navigation or pane rules outside 700/1100/1280 (use widths.ts; content fitting: a container query)');
  assert.deepEqual(known, [], 'known entries that no longer match: drop them from KNOWN_CSS');
});

test('script imports the breakpoint set instead of spelling it', () => {
  const found: string[] = [], spelled: string[] = [];
  for (const f of scripts) {
    if (f.endsWith('/widths.ts')) continue;
    const s = read(f);
    for (const m of s.matchAll(/matchMedia\(\s*['"`]\(\s*(?:min|max)-width:\s*(\d+)px\s*\)['"`]\s*\)|innerWidth\s*(?:<=|>=|<|>)\s*(\d+)/g)) {
      const n = +(m[1] ?? m[2]);
      if ([...SET, 720, 721].includes(n)) spelled.push(`${f} ${m[0]}`); else found.push(`${f} ${n}`);
    }
  }
  assert.deepEqual(spelled, [], 'use PHONE, DESK, WIDE, NARROW, XL or COVERING from widths.ts');
  const known = [...KNOWN_TS];
  const fresh = found.filter(x => { const k = known.indexOf(x); if (k < 0) return true; known.splice(k, 1); return false });
  assert.deepEqual(fresh, [], 'a new viewport width in script: make it a container query on the component');
  assert.deepEqual(known, [], 'known entries that no longer match: drop them from KNOWN_TS');
});

test('the set itself', async () => {
  const w = await import('./widths.ts');
  assert.equal(w.PHONE, '(max-width:700px)');
  assert.equal(w.DESK, '(min-width:701px)');
  assert.equal(w.WIDE, '(min-width:1100px)');
  assert.equal(w.NARROW, '(max-width:1099px)');
  assert.equal(w.XL, '(min-width:1280px)');
  assert.equal(w.COVERING, '(max-width:1279px)');
});
