import { test } from 'node:test';
import assert from 'node:assert/strict';
import { units, cut } from './chunks.ts';
import { unfill } from './anchor.ts';
import { parseSong } from './parse.ts';
import { expandParts } from './partview.ts';
import { visibleParts } from './lanes.ts';
import { stageFit, paperFit } from './stage.ts';
import { renderPages } from './render.ts';
import { sectionBars } from './timeline.ts';
import { a4, PRINT } from './layout.ts';

const opts = {minFont:12, readable:20, maxFont:46, step:1, columns:[1,2,3], charWidth:.608, lineHeight:1.2};
const words = 'De boot gaat varen langs de hele lange kade van de stad';
const system = [
  '| C    | D    | E    | F    | G    | A    | B    | C    |', words,
  'Bas: kort', ...[...'GDAE'].map(s => s+'|'+'--5-----|'.repeat(8)),
  'Drums:', ...['HH','SD','BD'].map(s => s+'|'+'--x---|'.repeat(8)),
];
for (const width of [390,1440,0]) test('every visible part wraps and turns with the shared bars on ' + (width || 'A4'), () => {
  const song = parseSong(['[Couplet]', ...system, ...system, ...system, ...system].join('\n'));
  const original = JSON.stringify(song);
  const frame = width ? {width, height:844, margin:18, gutter:32, headRows:3.2} : a4();
  const fit = width ? stageFit(song.sections, frame, opts, false) : paperFit(song.sections, frame, PRINT);
  assert.ok(!fit.over && fit.flow);
  if (width === 390) assert.ok(fit.pages > 1);
  let lyrics = '', pieces = 0;
  for (const b of fit.blocks) {
    const ls = b.section.lines;
    assert.equal(ls.length % 10, 0, 'a page has complete systems only');
    for (let i=0; i<ls.length; i+=10) {
      const row = fit.flow.get(ls[i])![0];
      assert.ok(row.pair);
      lyrics += unfill(row.pair.lyric.slice(row.start,row.wordsEnd));
      pieces++;
      for (const j of [2,3,4,5,7,8,9]) {
        const part = fit.flow.get(ls[i+j])![0];
        assert.deepEqual([part.start,part.end,part.scale], [row.start,row.end,row.scale]);
        assert.deepEqual(part.staff!.rows[0].marks.filter(m=>m.k==='bar').map(m=>m.col),
          row.pair.chords.filter(t=>t.text==='|').map(t=>t.col), 'all string and drum bars match the chart');
      }
    }
  }
  assert.equal(lyrics, words.repeat(4));
  const html = renderPages(song, fit, frame, width ? opts : PRINT, width ? 'px' : 'pt', {flow:fit.flow});
  assert.equal(html.match(/class="ak-lb ak-part"/g)?.length, pieces*2);
  assert.equal(html.match(/class="ak-c"/g)?.length,32);
  assert.match(html,/svg>Bas<\/b><span>kort/);
  assert.equal(JSON.stringify(song), original);
});

test('a folded definition can be played again in another section without adding time or copying private remarks', () => {
  const song = parseSong(['[Intro]', 'Bas: Riff A','G|-----|','D|-----|','A|-3---|','E|-----|',
    '[Refrein]','C','In het witte licht','Bas: Riff A x2'].join('\n'));
  const [intro, chorus] = song.sections;
  const [hidden, reprise] = expandParts([visibleParts(intro,['drums']), chorus], song.sections);
  assert.equal(hidden.lines.length, 0);
  assert.equal(reprise.lines.filter(l=>l.kind==='tab').length, 4);
  assert.equal(sectionBars(reprise),sectionBars(chorus));
  assert.equal(chorus.lines.length, 2);
  const fit = paperFit([reprise], a4(), PRINT);
  const html = renderPages(song,fit,a4(),PRINT,'pt',{flow:fit.flow});
  assert.match(html,/Riff A ×2 · zoals Intro/);
  assert.match(html,/class="ak-sf"/);
  assert.doesNotMatch(html,/ak-showparts/);
});

test('an unassigned drummer and a stand-in bassist see the same unnamed staff and words', () => {
  const shared = [...'GDAE'].map(s=>s+'|--7--|');
  const [s] = parseSong(['[Couplet]', ...shared, '', ...system].join('\n')).sections;
  for (const [instrument, other, rows] of [['drums','Bas',3], ['bas','Drums',4]] as const) {
    const mine = visibleParts(s, [instrument]);
    assert.deepEqual(mine.hiddenParts, [other]);
    assert.equal(mine.lines.filter(l=>l.kind==='tab').length, 4 + rows);
    assert.ok(mine.lines.some(l=>l.kind==='pair' && l.lyric===words));
  }
});

test('a shared page turn keeps the whole stack at its chord row on all devices', () => {
  const {sections} = parseSong(['[Couplet]', ...system, 'Om de hoek ligt de kade'].join('\n'));
  const us = units(sections);
  assert.equal(us.length, 2);
  assert.equal(cut(sections, us, 0, 1).sections[0].lines.length,10);
  assert.equal(cut(sections, us, 1, 2).sections[0].lines.length,1);
});
