// Classic scrollbars take up layout space. A mobile CDP viewport would
// silently use overlays instead. Check the actual gutter on both widths.
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { check } from './cdp.mjs';
import { record } from './demo-band.mjs';

function measure() {
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;left:0;top:0;width:100px;height:100px;overflow:scroll;scrollbar-width:auto';
  document.body.append(probe);
  const gutter = probe.offsetWidth - probe.clientWidth;
  probe.remove();
  // Include controls below the fold and the surrounding shell. Keep all
  // width mismatches in the report, including intentional ellipses which
  // do not produce a scrollbar. Never record titles or field values.
  const bars = [], other = [], strips = [], rhythms = [];
  // The calendar is a score of 8 or 16 weeks. It deliberately pans in
  // both directions. Count it separately only after proving the notes,
  // rests, keyboard navigation and both ends of the strip all work.
  function score(el) {
    const row = el.closest('.dmRow');
    const prev = row?.querySelector('.dmBack'), next = row?.querySelector('.dmNext');
    const view = el.closest('.view.active');
    if (!prev || !next || !view || ![prev,next].every(b=>b.offsetWidth>=44&&b.offsetHeight>=44) ||
        el.tabIndex!==0 || getComputedStyle(el).scrollbarWidth!=='none' || el.offsetHeight!==el.clientHeight) return false;
    const saved = [el.scrollLeft,view.scrollLeft,scrollX,view.scrollTop];
    const notes = [...el.querySelectorAll('a')].filter(a=>a.offsetWidth);
    const visited = new Set();
    const go = key => el.dispatchEvent(new KeyboardEvent('keydown',{key,bubbles:true,cancelable:true}));
    try {
      el.scrollIntoView({block:'center'});
      const r=el.getBoundingClientRect();
      let last=Infinity;
      while(el.scrollLeft>0 && el.scrollLeft<last) { last=el.scrollLeft; go('ArrowLeft') }
      if (!notes.length || el.scrollLeft!==0 || !prev.disabled || next.disabled || el.firstElementChild.getBoundingClientRect().left>r.left+1) return false;
      last=-1;
      while(el.scrollLeft>last) {
        last=el.scrollLeft;
        for(const a of notes) {
          const b=a.getBoundingClientRect();
          if(b.left>=r.left-1 && b.right<=r.right+1 && b.width>=44 && b.height>=44 && a.getAttribute('aria-label') &&
              a.contains(document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2))) visited.add(a);
        }
        if(!last) next.click(); else go('ArrowRight');
      }
      const end=el.scrollLeft;
      const atEnd=next.disabled && !prev.disabled && end>0 && Math.abs(el.scrollWidth-el.clientWidth-end)<=1;
      prev.click();
      rhythms.push({notes:notes.length,reachable:visited.size,atEnd});
      return atEnd && el.scrollLeft<end && visited.size===notes.length && view.scrollLeft===saved[1] && scrollX===saved[2];
    } finally { el.scrollLeft=saved[0];view.scrollTop=saved[3] }
  }
  let visible = 0;
  const label = e => e.id ? '#'+e.id : e.localName+'.'+[...e.classList].slice(0,2).join('.');
  for (const e of document.querySelectorAll('html,body,body *')) {
    if (!(e instanceof HTMLElement) || !e.clientWidth || !e.clientHeight || !e.checkVisibility({visibilityProperty:true,opacityProperty:true})) continue;
    visible++;
    const strip = e.matches('#bTabs,#ikTabs,#ovTabs,.seclist,#sFacts,#src,#srcHl');
    if (strip) strips.push([label(e),e.clientWidth,e.scrollWidth]);
    if (e.scrollWidth <= e.clientWidth) continue;
    const style = getComputedStyle(e);
    const record = [label(e.parentElement || e),label(e),e.clientWidth,e.scrollWidth,style.overflowX];
    if (e.matches('ol.deMaat') && score(e)) continue;
    if (strip || e === document.scrollingElement || ['scroll','auto'].includes(style.overflowX)) bars.push(record);
    else other.push(record);
  }
  return { path:location.pathname, view:document.querySelector('.view.active')?.id, gutter, visible, strips, bars, rhythms, other };
}

export async function checkScrollbars(p, db, {set, song, channel, post}) {
  const account = await p.ev("return (await (await fetch('/api/me')).json()).account");
  if (!Number.isSafeInteger(account)) throw Error('Expected the widescreen test account');
  const sql = query => execFileSync('sqlite3',['-cmd','.timeout 5000', db,query],{encoding:'utf8'}).trim();
  // The widescreen seed already provides actual past and upcoming events,
  // profiles, spaces and listings. Add one real whole recording and grant
  // the test member access to operator and mediator pages for this sweep.
  const day = sql('SELECT day FROM events WHERE id=90001');
  const meta = {day, part:'avond', name:'Doorloop', event:90001, setlist:set};
  const recording = await p.ev(`return (${record.toString()})(${JSON.stringify(meta)},[{start:0,end:12,song:${song},title:'In de regen'}],false)`);
  const line = 'De laatste tram komt langs het plein en met de regen komt een stil refrein. '.repeat(3).trim();
  const body = `Title: Nacht in de stad\nKey: Am\nTempo: 132\nTime: 6/8\n\n[Couplet]\nAm       G\n${line}\nF        E\nDe kade ligt aan de rivier\n`;
  const chart = (await post('/api/songs', {body})).id;
  sql(`UPDATE accounts SET admin_at=unixepoch(),mediator_at=unixepoch() WHERE id=${account}`);
  const routes = {
    vToday:['/vandaag'],
    vSongs:['/liedjes',`/liedjes/${chart}`],
    vSets:['/setlijsten',`/setlijsten/${set}`],
    vPrac:['/oefenen'], vGrepen:['/grepen'],
    vRec:['/opnames',`/opnames/${recording}`,`/opnames/${recording}/bewerken`,`/opnames/sessie/n${day}_avond_90001`,`/opnames/liedje/${song}`],
    vAgenda:['/agenda','/agenda/geweest'], vPlan:['/planner'],
    vAfspraak:['/afspraak/90001','/afspraak/80001','/afspraak/80001?fase=voor','/afspraak/90003?fase=erna'],
    vTalk:['/overleg/inbox',`/overleg/${channel}`,'/overleg/onderwerpen','/overleg/nieuw','/overleg/ruimte/nieuw'],
    vScene:['/scene','/scene/luisteren','/scene/spelen','/scene/80001','/scene/muzikanten','/scene/muzikanten/80001',
      '/scene/bands','/scene/bands/80001','/scene/prikbord','/scene/pleinen','/scene/spelen/support','/scene/spelen/wil-spelen/nieuw','/scene/spelen/support/nieuw'],
    vBand:['/band','/band/leden','/band/bandpagina','/band/videos','/band/pot','/band/podium','/band/spullen','/band/instellingen','/band/leerlijst','/band/afspraken','/band/statistiek','/band/kroniek'],
    vIk:['/ik','/ik/profiel','/ik/muzikantkaart','/ik/opnames','/ik/agenda','/ik/wiebetaaldwat','/ik/instellingen','/ik/privacy','/ik/account','/ik/uitnodigen'],
    vOver:['/over','/afspraken','/nieuw'], vAvond:['/avond'], vMed:['/bemiddeling'], vAdmin:['/beheer'],
  };
  const results = [];
  const dir = process.env.E2E_SHOTS || process.env.SHOT_DIR;
  const capture = async (width, path, view) => {
    const m = await p.ev(`await document.fonts.ready;await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));return (${measure.toString()})()`);
    results.push({width,route:path,...m});
    check(m.view === view && m.gutter > 0 && m.visible > 10 && !m.bars.length, `${path} at ${width}: classic scrollbars and no horizontal strip`, {view:m.view,path:m.path,gutter:m.gutter,visible:m.visible,bars:m.bars,rhythms:m.rhythms});
    if (dir && (m.bars.length || m.view !== view || path.endsWith('editor'))) await p.shot(`${dir}/bars-${width}-${path.replace(/[^a-z0-9]+/g,'-')}.png`);
    return m;
  };
  try {
    for (const [width,height] of [[1440,900],[390,844]]) {
      await p.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      for (const [view,urls] of Object.entries(routes)) {
        for (const path of urls) {
          await p.go(path);
          const m=await capture(width,path,view);
          if (view === 'vOver' && width === 390) {
            check(await p.ev(`const nav=document.getElementById('ovTabs'), bar=nav.getBoundingClientRect();
              const links=[...nav.querySelectorAll('a[href]')];
              return links.length===3 && links.every(a=>{
                const r=a.getBoundingClientRect();
                return a.tabIndex===0 && r.width>=44 && r.height>=44 && r.left>=bar.left-1 && r.right<=bar.right+1 &&
                  a.scrollWidth<=a.clientWidth+1 && a.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
              })`), path+' at 390: all three links are visible and keyboard reachable',m.strips);
          }
          if (path === '/ik' || path === '/band') {
            check(m.strips.some(([id]) => width===390 ? id.endsWith('Secs') : id.endsWith('Tabs')), `${path} at ${width}: visible sections or wrapped tabs`, m.strips);
          }
          if (path === `/liedjes/${chart}`) {
            check(m.strips.some(([id])=>id==='#sFacts'), `${width}: song facts are present`,m.strips);
            await p.click('#pEdit');
            await p.click('#textTab');
            await p.until('return document.getElementById("src").offsetWidth>0');
            await capture(width,path+'/editor',view);
            check(await p.ev(`const t=document.getElementById('src');return t.value.trim()===${JSON.stringify(body.trim())}&&t.clientWidth>0&&srcHl.children[7]?.getClientRects().length>1`), `${width}: long line wraps visually, source remains intact`);
            await p.click('#pEditX');
            await p.until('return document.getElementById("pEdit").getAttribute("aria-pressed")!=="true"');
          }
        }
      }
    }
  } finally {
    if (dir) writeFileSync(dir+'/scrollbars.json',JSON.stringify(results));
  }
}
