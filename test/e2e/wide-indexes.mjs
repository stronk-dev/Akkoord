// Read the actual items a musician compares, separately from their shell.
// Seed only the isolated runner DB. No page data or layout is mocked.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { check } from './cdp.mjs';

const pages = [
  ['voorjou', '/scene', '#scForYou .fyrow', '#scWeek', '.fyrow', '#scWeek button'],
  ['luisteren', '/scene/luisteren', '#scListening .lsrows li', '#scListenFilters', '[data-play-release]', '#scListenFilters :is(select,input)'],
  ['gids', '/scene/muzikanten', '#mkList .mkcard', 'p#mkList, #mkList>#mkFirst', 'a.mkname', '#mkViews select'],
  ['bands', '/scene/bands', '#tDir>li[data-band]', '#tDirProfile', 'a.tknsb', '#dirViews select'],
  ['prikbord', '/scene/prikbord', '#pkList .pkcard', '#pkEmpty', 'a.pkcard', '#pkSum button, #pkFilters select'],
  ['pleinen', '/scene/pleinen', '#plAll [data-plein]', '#plAll', '.grow a', '#plNew'],
  ['agenda', '/scene/spelen', '#scList [data-item]', '#scList>p, #scList>#scFirst', 'a[data-ev]', '#scAgenda select, #scPeriods button'],
  ['komend', '/agenda', '#agList .agrow', '#agNone', '.aganswer', '.agconf'],
  ['maand', '/planner', '#plGrid .pday', '', '.dn', '#plHead button'],
  ['geweest', '/agenda/geweest', '#snPast a.snLine', '#snStatus:not(:empty)', 'a.snLine', '#snForm input, #snForm button'],
];

// One open board post per musician. Real day, venue and state differences
// keep dense data from behaving like repeated copies of one short row.
function seed(db, band, start, end) {
  execFileSync('sqlite3', ['-bail', '-cmd', '.timeout 5000', db, `
    PRAGMA foreign_keys=ON;
    BEGIN;
    CREATE TEMP TABLE sample AS WITH RECURSIVE seq(n) AS
      (VALUES(${start}) UNION ALL SELECT n+1 FROM seq WHERE n<${end})
      SELECT n,80000+n AS id, CASE n%3 WHEN 0 THEN 'utrecht' WHEN 1 THEN 'gelderland' ELSE 'groningen' END AS region,
        CASE n%3 WHEN 0 THEN '["bas","zang"]' WHEN 1 THEN '["saxofoon"]' ELSE '["gitaar","zang","toetsen"]' END AS inst,
        CASE n%4 WHEN 0 THEN 'Cultureel centrum aan het oude Noorderplantsoen' ELSE 'Studio '||n END AS venue FROM seq;
    INSERT INTO accounts(id) SELECT id FROM sample;
    INSERT INTO workspaces(id,name) SELECT id,'De spelers van '||venue||' '||n FROM sample;
    INSERT INTO band_profiles(workspace_id,listed,city,style,about,updated_at)
      SELECT id,1,'Utrecht','Folk, pop','Open voor nieuw repertoire en optredens.',unixepoch() FROM sample;
    INSERT INTO musician_cards(id,account_id,shown,name,instruments_json,region,genres_json,availability,about,updated_at)
      SELECT id,id,1,printf('%03d ',n)||CASE n%4 WHEN 1 THEN 'Mila van het Noorderplantsoen' ELSE 'Sam' END,
      inst,region,'["folk","pop"]','Donderdagavond',
      CASE WHEN n%3=1 THEN 'Op zoek naar een akoestische groep voor repetities en af en toe een huiskamerconcert.' ELSE '' END,unixepoch() FROM sample;
    INSERT INTO prikbord_posts(id,kind,account_id,commitments,instruments_json,region,genres_json,title,body,created_at,expires_at)
      SELECT id,'beschikbaar',id,'vast',inst,region,'["folk","pop"]','Samen spelen bij '||venue,
      CASE n%3 WHEN 0 THEN 'Ik speel graag tweede stem en zoek een vaste plek in een band die af en toe optreedt.'
                   ELSE 'Beschikbaar vanaf september.' END,unixepoch()-n,unixepoch()+86400*28 FROM sample;
    INSERT INTO spaces(id,name,created_at)
      SELECT id,'Muziek in '||venue,unixepoch()*1000 FROM sample WHERE n<=32;
    INSERT INTO pleinen(id,space_id,title,kind,about,created_at)
      SELECT id,id,'Muziek in '||venue,CASE WHEN n%3=0 THEN 'genre' ELSE 'onderwerp' END,
      'Deel hier je ervaringen met samen spelen en opnemen.',unixepoch()*1000 FROM sample WHERE n<=32;
    INSERT INTO conversations(scope,space_id,kind,title,created_at,last_at)
      SELECT 'space',space_id,'channel',title,created_at,created_at FROM pleinen WHERE id IN (SELECT id FROM sample);
    INSERT INTO events(id,workspace_id,day,part,kind,start,place,state)
      SELECT id,${band},date('now','localtime','+'||(n-1)||' days'),'avond','optreden','20:00',venue,
      CASE WHEN n%5=2 THEN 'voorstel' ELSE 'bevestigd' END FROM sample;
    INSERT INTO social_events(event_id,workspace_id,visibility,hub_kind,region,address,blurb,created_at,updated_at)
      SELECT id,${band},'hub','jam',region,venue,'Open podium',unixepoch()*1000,unixepoch()*1000 FROM sample WHERE n%5!=2;
    INSERT INTO events(id,workspace_id,day,part,kind,start,place)
      SELECT 90000+n,${band},date('now','localtime','-'||n||' days'),'avond',
      CASE WHEN n%3=0 THEN 'optreden' ELSE 'repetitie' END,'19:30',venue FROM sample;
    COMMIT;`]);
}

// Serialized into the current page. Coordinates are CSS pixels. A floating
// player can cover a button without changing clientHeight, so check the
// centre of each action against the actual topmost element too.
function measure([name, path, rows, empty, action, controls], count) {
  const scene = path.startsWith('/scene');
  const view = document.querySelector((scene ? '#vScene' : name === 'maand' ? '#vPlan' : '#vAgenda') + '.active');
  if (!view || !location.pathname.endsWith(path)) return null;
  const tabs = view.querySelector(scene ? '#scTabs' : '.agseg');
  const current = tabs?.querySelector('[aria-current=page]');
  const key = name === 'bands' ? 'gids' : name;
  if ((scene ? current?.dataset.tab : current?.dataset.agseg) !== key) return null;
  if (key === 'gids' && !view.querySelector('#scGuide [aria-current=page][data-tab=' + (name === 'bands' ? 'bands' : 'muzikanten') + ']')) return null;
  if (name==='luisteren' && !view.querySelector('[data-listen=nieuw] .lsbody:not(:empty)')) return null;
  if (name==='maand' && count && !view.querySelector('#plGrid .today .has-ev')) return null;
  const shown = e => !!e?.offsetWidth && e.offsetHeight > 0;
  const items = [...view.querySelectorAll(rows)].filter(shown);
  const none = empty && view.querySelector(empty);
  if (!items.length && (!shown(none) || count > 0)) return null;
  if (name === 'geweest' && (view.querySelector('#snResults[aria-busy]') || !view.querySelector('#snRhythm .deMaat'))) return null;
  const round = Math.round;
  const rect = e => e.getBoundingClientRect();
  const box = e => {
    if (!shown(e)) return null;
    const r = rect(e);
    return [r.left,r.top,r.width,r.height].map(round);
  };
  const b = rect(view), css = getComputedStyle(view);
  const left = b.left + view.clientLeft + parseFloat(css.paddingLeft);
  const right = b.left + view.clientLeft + view.clientWidth - parseFloat(css.paddingRight);
  const top = Math.max(0, b.top + view.clientTop, rect(tabs).bottom);
  const bottom = Math.min(innerHeight, b.top + view.clientTop + view.clientHeight);
  const targets = items.length ? items : [none];
  const frames = targets.map(rect);
  const first = frames[0];
  const visible = r => r.top >= top - 1 && r.bottom <= bottom + 1 && r.left >= left - 1 && r.right <= right + 1;
  const actions = items.map(el => el.matches(action) ? el : el.querySelector(action)).filter(shown);
  const reachable = el => {
    const r = rect(el);
    return visible(r) && el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  };
  const rhythm = view.querySelector('.deMaat');
  let score;
  if (rhythm) {
    const s = rect(rhythm), cursor = rect(rhythm.querySelector('.dmCursor'));
    const times = [...rhythm.querySelectorAll('time')].filter(shown).map(el=>{
      const range = document.createRange();
      range.selectNodeContents(el);
      return rect(range);
    }).filter(r=>r.right>s.left && r.left<s.right);
    score = { labels:times.length, clipped:times.filter(r=>r.left<s.left-1 || r.right>s.right+1).length,
      cursor:cursor.left>=s.left-1 && cursor.right<=s.right+1,
      min:Math.min(...[...rhythm.querySelectorAll('a')].filter(shown).map(e=>e.offsetWidth)) };
  }
  const columns = Math.max(...frames.map(r => frames.filter(o => Math.abs(r.top - o.top) < 3).length));
  return {
    view:view.id, score, pane:[left, top, right-left, bottom-top].map(round),
    rail:box(document.querySelector('nav.rail')), bar:box(tabs), selected:box(current),
    strip:[...tabs.querySelectorAll('a')].filter(shown).map(box),
    facts:box(view.querySelector('#mkList .mkline,#agList .agpack,#scPeriods,#snForm')),
    filter:box(view.querySelector('#mkViews [name=instrument],#pkSum,#scLevel,#snToggle,#plAsk')),
    paired:box(view.querySelector('#mkViews [name=region],#pkViews,#scViews,#snForm input[type=search],#plConfirm')),
    panel:box(view.querySelector('#scMain, #gw, #plGrid, #agList, #agNone')),
    inspector:box(document.querySelector('#insp')), dock:box(document.querySelector('#recNow')),
    scrollbar:view.offsetWidth - view.clientWidth, scroll:round(view.scrollTop),
    controls:[...view.querySelectorAll(controls)].filter(shown).slice(0,8).map(box),
    left:round(Math.min(...frames.map(r=>r.left)) - left),
    right:round(right - Math.max(...frames.map(r=>r.right))),
    below:Math.max(0, round(bottom - Math.max(...frames.map(r=>r.bottom)))),
    first:box(targets[0]), next:box(actions[0]), columns,
    total:items.length, visible:items.filter(i=>visible(rect(i))).length,
    visibleLines:new Set(items.map(rect).filter(visible).map(r=>round(r.top))).size,
    actions:actions.length, usable:actions.filter(reachable).length,
    overflow:round(Math.max(0, document.documentElement.scrollWidth-innerWidth, view.scrollWidth-view.clientWidth,
      left - first.left, ...frames.map(r=>r.right-right), ...targets.map(el=>el.scrollWidth-el.clientWidth))),
  };
}

const frames = 'await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));';
const dir = process.env.E2E_SHOTS || process.env.SHOT_DIR;

// Use the pointer and wait for async content. Once an adjacent tab has
// loaded, the user's cursor must still be over the same tab.
async function switchTab(p, selector) {
  const point = await p.ev(`const tab=document.querySelector(${JSON.stringify(selector)});
    tab.scrollIntoView({block:'nearest',inline:'nearest',behavior:'instant'});
    ${frames}
    const r=tab.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
    if(!tab.contains(document.elementFromPoint(x,y)))throw Error('Covered tab '+tab.textContent);
    return {x,y}`);
  for (const type of ['mousePressed','mouseReleased']) await p.send('Input.dispatchMouseEvent',{...point,type,button:'left',clickCount:1});
  return point;
}

export async function indexes(p, db, desktops) {
  const band = await p.ev("return (await (await fetch('/api/me')).json()).workspace.id");
  if (!db || !Number.isSafeInteger(band)) throw Error('Expected the disposable widescreen database and a signed-in band');
  const samples = [], bars = new Map();
  for (const [density, start, count] of [['sparse',0,0],['typical',1,12],['busy',13,100]]) {
    if (count) seed(db, band, start, count);
    for (const [width, height] of [...desktops,[390,844],[360,800],[320,740]]) {
      await p.size(width,height);
      let bar;
      for (const plan of pages) {
        const [name, path] = plan;
        let point;
        if (name === 'voorjou' || name === 'komend') {
          bar = null;
          await p.go(path);
        } else {
          const tab = name==='bands' ? '#scGuide [data-tab=bands]' : path.startsWith('/scene/') ? `#scTabs [data-tab="${name}"]` : `.view.active [data-agseg="${name}"]`;
          point = await switchTab(p,tab);
        }
        const expectRows = !['voorjou','luisteren'].includes(name) && count;
        const read = `return (${measure.toString()})(${JSON.stringify(plan)},${expectRows})`;
        const initial = await p.until(read, 7000);
        const label = `${name} ${density} ${width}`;
        if (!initial) {
          check(false, label + ' needs selected tab and results', await p.ev(`return [location.pathname,document.querySelector('.view.active')?.id,document.querySelector('.view.active [aria-current=page]')?.textContent]`));
          continue;
        }
        const final = await p.ev(frames + read);
        if (!final) throw Error(label + ': lost selected tab or result during layout');
        bar ??= final.bar;
        const data = {name, density, width, height, ...final,
          tabDelta:final.bar.map((v,i)=>v-bar[i]),
          settle:final.first.map((v,i)=>v-initial.first[i]),
          barSettle:final.bar.map((v,i)=>v-initial.bar[i])};
        if (name==='maand' && count) {
          await p.click('#plGrid .today .dn');
          const detail = await p.until(`const inspector=document.querySelector('#insp:not([hidden])');
            const event=inspector?.querySelector('.plev[data-ev="80001"]');
            if(!event?.offsetWidth)return null;
            const rect=e=>{const r=e.getBoundingClientRect();return [r.left,r.top,r.width,r.height].map(Math.round)};
            const pane=document.querySelector('#inspB');
            return {grid:rect(document.querySelector('#plGrid')), inspector:rect(inspector), event:rect(event),
              selected:rect(document.querySelector('#plGrid .today.sel')), overflow:pane.scrollWidth-pane.clientWidth}`);
          check(detail && detail.overflow<=1, label+' opens the matching date and concert in the inspector', detail);
          data.detail = detail;
          if (dir && [1440,390].includes(width)) await p.shot(`${dir}/wide-date-${density}-${width}.png`);
          await p.click('#inspX');
          await p.until("return document.querySelector('#insp').hidden");
        }
        samples.push(data);
        if (dir) {
          writeFileSync(dir+'/wide-indexes.json', JSON.stringify(samples));
          if (width===1440 || width===390 || (density==='busy' && [320,1920].includes(width))) {
            await p.shot(`${dir}/wide-${name}-${density}-${width}.png`);
          }
        }
        check(final.overflow<=1 && (!expectRows || final.usable>0), label+' fits this pane and exposes the first action',data);
        if (width<=390 && expectRows && (name==='gids'||name==='prikbord')) {
          check(final.visible>0,label+' shows the first complete result above the phone bar',data);
        }
        if (final.score && width<=390) check(final.score.cursor && (final.score.min==null || final.score.min>=44)
          && (count || (final.score.labels>=3 && !final.score.clipped)), label+' keeps today and complete quiet week labels in sight', final.score);
        check(final.bar[3]>=40 && final.selected[2]>=40 && final.selected[3]>=40 &&
          final.selected[0]>=final.bar[0]-1 && final.selected[0]+final.selected[2]<=final.bar[0]+final.bar[2]+1,
          label+' shows a usable selected tab above the results',data);
        const key = (path.startsWith('/scene') ? 'scene' : 'calendar') + width;
        if (!bars.has(key)) bars.set(key, final.bar);
        check(final.bar.every((v,i)=>Math.abs(v-bars.get(key)[i])<=1), label+' keeps tab edges steady across short and scrolling pages',data);
        if (width>=1366 && count) {
          const [x,y,w,h] = final.first;
          if (name==='gids') check(final.facts[0]>x+w/4 && final.facts[1]<y+h && final.filter[1]===final.paired[1],label+' compares instruments and availability on aligned rows',data);
          if (name==='prikbord') check(final.columns>=4, label+' can compare at least four notices across the pinboard',data);
          if (name==='pleinen') check(final.columns>=2, label+' shows subscribed and other forums alongside one another',data);
          if (name==='agenda') check(final.facts[0]+final.facts[2]<x && y<height/2 && final.visible>=3, label+' shows filters beside at least three concerts',data);
          if (name==='komend') check(final.facts[0]>x+w/3 && final.facts[1]+final.facts[3]<=y+h, label+' shows set information alongside the date and response',data);
          if (name==='maand' && final.filter && final.paired) check(final.filter[1]===final.paired[1],label+' compares answers and pending confirmations side by side',data);
          if (name==='geweest') check(final.facts[0]>x+60 && Math.abs(final.filter[1]-final.paired[1])<=6,label+' pairs the archive title with the search and filters',data);
        }
        if (point && width>=1366) {
          const onTab=await p.ev(`return !!document.elementFromPoint(${point.x},${point.y})?.closest('[aria-current=page]')`);
          check(onTab && data.tabDelta.every(n=>Math.abs(n)<=1) && data.barSettle.every(n=>Math.abs(n)<=1), label+' keeps the same navigation strip and cursor target',data);
        }
        if (name==='agenda') {
          const point = await switchTab(p,'#scTabs [data-tab=voorjou]');
          check(await p.until(`const a=document.querySelector('#scTabs [data-tab=voorjou][aria-current=page]');
            return a && location.pathname.endsWith('/scene') && !!document.querySelector('#scForYou') &&
            (innerWidth<1366 || a.contains(document.elementFromPoint(${point.x},${point.y})))`),label+' returns to Voor jou using the same tab strip');
        }
        check(final.pane[2]>0 && final.pane[3]>0 && (!expectRows || (final.total>=8 && final.actions>=8)), label+' has the right tab, real results and actions', data);
      }
    }
  }
}
