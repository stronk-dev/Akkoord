// Pick a view (UX "Pick a view", COH-5): two components, one selected colour, one behaviour.
//   1. The chosen tab or segment of every pick-a-view control is drawn in the ink colour
//      (ink underline and text, or an ink fill with the page colour on it): never red,
//      blue or a grey fill. A red fill stays for the active mode (Podium, `.pri`).
//   2. A list-narrowing picker is the segmented filter (`.seg`), not a look of its own.
//   3. Every tablist names its entries as tabs, so one keyboard behaviour reaches them.
//   4. pickStep: Left/Right to the neighbour (wrapping), Home/End to the ends.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { pickStep, pageOf } from './viewpick.ts';

const web = new URL('../../', import.meta.url);
const read = (p: string) => readFileSync(new URL(p, web), 'utf8');
const scripts = readdirSync(new URL('src/app/', web)).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts')).map(f => 'src/app/' + f);
const sources = ['app.html', ...scripts];

/** The pick-a-view controls: underline tabs and segmented filters, by class. */
const PICK = /\.(?:tabs|ptabs|prtabs|iksettabs|mktabs|seg|agseg|ltabs|shtabs|rmode|prmodes|rs-scope|agViews|afphase|admtabs|jlinks\.seg)(?![\w-])/;
const CHOSEN = /\.on(?![\w-])|\[aria-pressed=true\]|\[aria-selected=true\]|\[aria-current/;
const COLOUR_PROPS = /^(?:color|background(?:-color)?|border(?:-(?:bottom|top|left|right|inline|block))?(?:-color)?|box-shadow|outline(?:-color)?)$/;
/** Colours a chosen state may use: the ink, and the page colour on an ink fill. */
const ALLOWED = new Set(['--ink', '--bg']);

/** Rules that colour a choice by its meaning, not by being the current view: selector → reason. */
const KNOWN: Record<string, string> = {
  '.prRole[data-role-state=off] .seg .on': 'Bezetting: the chosen standing of a role reads as off (a value, not a view)',
  '.prRole[data-role-state=sometimes] .seg .on': 'Bezetting: the chosen standing of a role reads as sometimes (a value, not a view)',
  '.ikset.filtering .iksettabs a.on': 'while searching the settings no tab is current, so the mark is taken away',
};

test('the chosen tab or segment is drawn in the ink colour only', () => {
  const bad: string[] = [], seen = new Set<string>();
  for (const f of sources) {
    const s = read(f), re = /([^{}]+)\{([^{}]*)\}/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      for (const sel of m[1].split(',').map(x => x.trim().replace(/\s+/g, ' '))) {
        const p = sel.search(PICK);
        if (p < 0 || !CHOSEN.test(sel.slice(p))) continue;
        if (KNOWN[sel]) { seen.add(sel); continue }
        for (const d of m[2].split(';')) {
          const i = d.indexOf(':');
          if (i < 0 || !COLOUR_PROPS.test(d.slice(0, i).trim())) continue;
          const v = d.slice(i + 1);
          const vars = [...v.matchAll(/var\((--[\w-]+)/g)].map(x => x[1]);
          if (/#[0-9a-f]{3,8}\b|rgba?\(|hsla?\(|light-dark\(|color-mix\(/i.test(v) || vars.some(x => !ALLOWED.has(x))) bad.push(`${f} | ${sel} | ${d.trim()}`);
        }
      }
    }
  }
  assert.deepEqual(bad, [], 'a chosen view drawn in another colour (use var(--ink), with var(--bg) on a fill)');
  assert.deepEqual(Object.keys(KNOWN).filter(k => !seen.has(k)), [], 'known entries that no longer match: drop them');
});

test('list-narrowing pickers are the segmented filter', () => {
  // Opnames' scope (songs, whole, loose), Mijn agenda's list or week, Liedjes' status filter, Overleg's groups.
  for (const [f, re] of [['src/app/reclib.ts', /class="seg rs-scope"/], ['src/app/bands.ts', /class="seg agViews"/],
    ['src/app/songs.ts', /class="seg sfstatus"><span class="sfgroup" role="group"/], ['src/app/talkview.ts', /class="jlinks seg" role="group"/]] as const)
    assert.ok(re.test(read(f)), `${f}: ${re.source} (a list-narrowing picker drawn as the segmented filter)`);
  // Their old looks are gone: a blue frame or underline, boxed tab cells on a phone.
  for (const f of sources) {
    const s = read(f);
    assert.doesNotMatch(s, /\.(?:rs-scope|agViews) [^{]*\[aria-pressed=true\]\{[^}]*--sup/, `${f}: a blue chosen state`);
    assert.doesNotMatch(s, /\.(?:iksettabs|mktabs) a\.on\{border-color:currentColor/, `${f}: boxed tab cells`);
  }
});

test('every tablist names its entries as tabs', () => {
  const bad: string[] = [];
  for (const f of sources) {
    const s = read(f), re = /role="tablist"[^>]*>/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s))) {
      const next = s.slice(re.lastIndex, re.lastIndex + 1200).match(/<(?:button|a)\b[^>]*>/);
      if (next && !/role="tab"/.test(next[0])) bad.push(`${f} | ${next[0].slice(0, 80)}`);
    }
  }
  assert.deepEqual(bad, [], 'a tablist entry without role="tab"');
});

test('pickStep moves to the neighbour and wraps; Home and End go to the ends', () => {
  assert.equal(pickStep('ArrowRight', 0, 3), 1);
  assert.equal(pickStep('ArrowRight', 2, 3), 0);
  assert.equal(pickStep('ArrowLeft', 0, 3), 2);
  assert.equal(pickStep('ArrowLeft', 2, 3), 1);
  assert.equal(pickStep('Home', 2, 3), 0);
  assert.equal(pickStep('End', 0, 3), 2);
  assert.equal(pickStep('ArrowRight', -1, 3), 0, 'from outside the list: the first');
  assert.equal(pickStep('ArrowLeft', -1, 3), 2, 'from outside the list: the last');
  assert.equal(pickStep('ArrowDown', 0, 3), undefined);
  assert.equal(pickStep('Enter', 0, 3), undefined);
  assert.equal(pickStep('ArrowRight', 0, 0), undefined);
});

test('pageOf drops the band prefix a link gains on use', () => {
  assert.equal(pageOf('/planner/week'), '/planner/week');
  assert.equal(pageOf('/b/wolven/planner/week'), '/planner/week');
  assert.equal(pageOf('/b/wolven'), '/');
  assert.equal(pageOf('https://example.test/b/wolven/ik/agenda'), '/ik/agenda');
  assert.equal(pageOf('/band/leden'), '/band/leden', 'only a /b/{slug} prefix goes');
});
