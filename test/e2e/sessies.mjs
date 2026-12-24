// The band's past evenings after K27 (band leader's decision of 20 Dec 2026):
// Agenda → Geweest, next to Komend and Maand. /sessies and /opnames?tab=momenten
// land there; every evening is a normal row with what was captured (or "Niets
// vastgelegd"), newest first by month, opening its date page on Erna (the one
// Afronden). Search and filters work there, a recording without an appointment
// is a "Losse opname" row with Afspraak van maken, Avond vastleggen logs a jam,
// and Vandaag's reminder is dismissed without changing another person's queue.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base,one,two,db]=process.argv.slice(2);
const call=(p,method,url,body)=>p.ev(`const r=await fetch(${JSON.stringify(url)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});
  if(!r.ok)throw new Error(r.status+' '+await r.text());return r.json().catch(()=>null)`);
const date=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
const shots=async (p,name,selector)=>{
  for (const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h);
    await sleep(180);
    const bounds=await p.ev(`const el=document.querySelector('${selector}');
      if(!el||!el.offsetHeight)return {error:'missing'};
      const r=el.getBoundingClientRect(), outside=[], view=document.querySelector('#vAgenda');
      const inside=(a,b)=>a.left>=b.left-1&&a.right<=b.right+1;
      const strip=el.querySelector('#snRhythm .deMaat'), saved=strip?.scrollLeft;
      const sr=strip?.getBoundingClientRect(), initial=view.scrollLeft;
      if(el.id==='gw'){
        const today=strip?.querySelector('.dmNow .dmCursor')?.getBoundingClientRect();
        if(!strip||!today||!inside(sr,r)||!inside(today,sr))outside.push('current week outside rhythm strip');
        if(!strip||strip.scrollWidth<=strip.clientWidth||getComputedStyle(strip).overflowX!=='auto')outside.push('dense weeks are not swipeable');
      }
      for(const c of el.querySelectorAll('button,a,input,select')){
        if(!c.offsetWidth)continue;
        // Only the rhythm strip swipes. Bring each appointment or rest
        // into its viewport and check the whole target, including the last.
        if(strip?.contains(c)){
          const before=c.getBoundingClientRect();
          strip.scrollLeft+=(before.left+before.right-sr.left-sr.right)/2;
          const b=c.getBoundingClientRect();
          if(!inside(b,sr)||b.width<44||b.height<44||!c.getAttribute('aria-label')||
            !c.contains(document.elementFromPoint((b.left+b.right)/2,(b.top+b.bottom)/2)))outside.push(c.title);
        }else if(!inside(c.getBoundingClientRect(),r))outside.push(c.id||c.className);
      }
      if(strip)strip.scrollLeft=saved;
      return {fit:r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1&&
        view.scrollLeft===initial&&view.scrollWidth<=view.clientWidth+1&&!outside.length,
        left:r.left,right:r.right,width:innerWidth,scroll:el.scrollWidth,client:el.clientWidth,outside:outside.slice(0,6)}`);
    check(bounds.fit,name+' fits '+w,bounds);
    if(process.env.E2E_SHOTS){
      // A Vandaag card sits below the fold: bring it into the picture.
      if(selector.startsWith('#jd')){await p.ev(`document.querySelector('${selector}')?.scrollIntoView({block:'center',behavior:'instant'})`);await sleep(120)}
      await p.shot(process.env.E2E_SHOTS+'/'+name+'-'+w+'.png');
    }
  }
};
// J68: an Agenda view (Komend, Maand, Geweest) is the one scroll owner under the header. It fills that
// space and the column's width (up to 1200px), scrolls when its content is taller, brings its last item
// fully into sight and never scrolls sideways; at 390, 1024 and 1440.
const agendaFits = async (p, view, last, name, mustScroll = true) => {
  for (const [w, h] of [[390, 844], [1024, 768], [1440, 900]]) {
    await p.size(w, h);
    await sleep(250);
    const m = await p.ev(`const v=document.querySelector('${view}'),main=document.querySelector('main'),wrap=v.firstElementChild;
      v.scrollTop=0;
      const vr=v.getBoundingClientRect(),mr=main.getBoundingClientRect(),tall=wrap.scrollHeight>v.clientHeight+1;
      v.scrollTop=v.scrollHeight;await new Promise(r=>setTimeout(r,150));
      const scrolled=v.scrollTop>0,l=document.querySelector('${last}')?.getBoundingClientRect(),r=v.getBoundingClientRect();
      const floor=Math.min(r.bottom,innerWidth<=700?document.querySelector('nav.rail').getBoundingClientRect().top:innerHeight);
      const seen=!!l&&l.height>0&&l.top>=r.top-1&&l.bottom<=floor+1;
      v.scrollTop=0;
      return {tall,scrolled,ovY:getComputedStyle(v).overflowY,seen,last:l&&[Math.round(l.top),Math.round(l.bottom),Math.round(floor)],
        fillH:+(vr.height/mr.height).toFixed(2),fillW:+(wrap.getBoundingClientRect().width/Math.min(v.clientWidth,1200)).toFixed(2),
        xo:Math.max(document.documentElement.scrollWidth-innerWidth,v.scrollWidth-v.clientWidth)}`);
    check((mustScroll ? m.tall : true) && (!m.tall || m.scrolled) && /auto|scroll/.test(m.ovY), `${name} ${w}: the view itself scrolls its content`, m);
    check(m.seen, `${name} ${w}: the last item comes fully into sight after scrolling`, m);
    check(m.xo <= 1, `${name} ${w}: nothing scrolls sideways`, m);
    check(m.fillH >= 0.9 && m.fillW >= 0.9, `${name} ${w}: the view fills the space under the header`, m);
  }
};
try{
  const a=await page(base),b=await page(base);
  await a.join(one,'Anna');await b.join(two,'Pim');
  const post=(path,body)=>call(a,'POST',path,body);
  const song=(await post('/api/songs',{body:'Title: Zomerregen\n\n[Refrein]\nAm\n'})).id;
  const event=(n,place)=>post('/api/planner/events',{day:date(n),part:'avond',kind:'repetitie',place});
  const first=await event(-3,'Studio Noord');
  const played=await event(-5,'De Kade');
  await post('/api/played',{day:played.day,kind:'repetitie',event:played.id,items:[{song},{song}]});
  await call(b,'PUT','/api/planner/availability',{day:played.day,part:'avond',answer:'kan'});
  // Populate older dates in one transaction without 60 synthetic live pings.
  execFileSync('sqlite3',[db,'.timeout 3000',`WITH RECURSIVE past(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM past WHERE n<60)
    INSERT INTO events(workspace_id,day,part,kind,place)
    SELECT workspace_id,date('${date(-8)}','-'||n||' days'),'middag','repetitie','Zaal '||n FROM events JOIN past WHERE id=${first.id}`]);
  await event(3,'De Fabriek');
  await event(4,'De Haven');
  await event(7,'De Tuin');
  const rows='#gw #snPast a.snLine';
  const count=n=>a.until(`return document.querySelectorAll('${rows}').length===${n}&&!snResults.hasAttribute('aria-busy')`,8000);
  // The quick action used to land on the past list without its form. Exercise
  // the actual home tile independently of the separate Geweest action.
  for (const [w,h] of [[390,844],[1440,900]]) {
    await a.size(w,h);
    await a.go('/');
    const quick='#wSnel [data-q=night]';
    check(await a.until(`return document.querySelector('${quick}')?.offsetWidth>0`),`${w}: home offers Avond vastleggen`);
    await a.click(quick);
    check(await a.until(`return location.pathname.endsWith('/agenda/geweest')&&!location.search.includes('vastleggen')&&document.querySelector('dialog[open] #sessionForm button[type=submit]')`),`${w}: review a spontaneous jam from home`);
    await a.click('#sessionForm button[type=button]');
    await a.go('/agenda/geweest');
    check(await count(20)&&await a.ev("return !document.querySelector('dialog[open] #sessionForm')"),`${w}: the consumed action stays closed on return`);
  }
  await a.go('/opnames?tab=momenten&vastleggen=1');
  check(await a.until("return location.pathname.endsWith('/agenda/geweest')&&document.querySelector('dialog[open] #sessionForm')"),'old quick action retains the appointment intent');
  // Sessies and Momenten are gone; both old addresses land on Agenda → Geweest.
  for (const old of ['/sessies','/opnames?tab=momenten']) {
    await a.go(old);
    check(await a.until("return location.pathname.endsWith('/agenda/geweest')&&vAgenda.classList.contains('active')&&!!document.getElementById('gw')"),old+' redirects to Agenda → Geweest');
  }
  check(await a.ev("return !document.querySelector('[data-nav=sessies]')&&!document.getElementById('vSessies')"),'no Sessies tab or page any more');
  check(await a.ev("return document.querySelector('#vAgenda .agseg [data-agseg=geweest]')?.getAttribute('aria-selected')==='true'"),'Geweest is the selected tab next to Komend and Maand');
  await a.go('/opnames');
  check(await a.until("return vRec.classList.contains('active')&&!document.querySelector('#vRec [data-tab=momenten]')"),'Opnames has no Momenten tab: per song only');
  await a.go('/agenda/geweest');
  // Every past evening is a normal row, also one nobody recorded, newest first under its month; 20 per page.
  check(await count(20)&&await a.ev("return !!document.querySelector('#snPast .snMonth')&&!snMore.disabled"),'evenings without a recording are normal rows, by month, 20 a page');
  const days=await a.ev(`return [...document.querySelectorAll('${rows} time')].map(t=>t.getAttribute('datetime'))`);
  check(days.every((d,i)=>!i||days[i-1]>=d),'newest first',days.slice(0,4));
  const kade=`[...document.querySelectorAll('${rows}')].find(r=>r.textContent.includes('De Kade'))`;
  check(await a.until(`const r=${kade};return r&&r.textContent.includes('2 liedjes gespeeld')&&r.getAttribute('href').endsWith('/afspraak/${played.id}?fase=erna')`),'a row says what was captured ("2 liedjes gespeeld") and opens Erna');
  check(await a.ev(`const r=[...document.querySelectorAll('${rows}')].find(r=>r.textContent.includes('Studio Noord'));return !!r&&r.textContent.includes('Niets vastgelegd')`),'an evening with nothing captured says so');
  check(await a.ev(`return ![...document.querySelectorAll('${rows}')].some(r=>/Fabriek|Haven|Tuin/.test(r.textContent))`),'the future stays in Komend');
  // Leader 22 Dec (C16): no Open punten filter and no chores per evening; the facts stay.
  check(await a.ev(`return !document.querySelector('#snForm [name=open]')&&!/Open punten/.test(document.getElementById('snForm').textContent)`),'Geweest has no Open punten filter',
    await a.ev(`return document.getElementById('snForm').textContent`));
  check(await a.ev(`const t=[...document.querySelectorAll('${rows}')].map(r=>r.textContent).join('|');
    return !/beoordelen|ontbreekt|invullen|in bewerking|Open agendapunten|Open programmapunten|Open saldo/i.test(t)&&[...document.querySelectorAll('${rows} .snFlag')].every(f=>/^(Voorstel|Optie|Geschrapt)$/.test(f.textContent.trim()))`),
    'no labels of what is left to do per evening, only the date state', await a.ev(`return [...document.querySelectorAll('${rows} .snFlag')].map(f=>f.textContent).join('|')`));
  await agendaFits(a,'#vAgenda','#snResults > :last-child','Geweest');
  await a.size(390,844);await sleep(200);
  check(await a.ev("const v=document.getElementById('vAgenda').getBoundingClientRect(),r=document.getElementById('snResults').getBoundingClientRect();return r.top-v.top<v.height*.45"),'Geweest 390: the search and filters leave most of the screen to the evenings');
  await shots(a,'geweest','#gw');
  await a.size(1440,900);
  await a.ev(`${kade}.click()`);
  check(await a.until(`return location.pathname.endsWith('/afspraak/${played.id}')&&document.querySelector('#vAfspraak [data-fase=erna]')?.getAttribute('aria-selected')==='true'`),'the row opens Erna of the date page');
  check(await a.until("return !!document.querySelector('#vAfspraak [data-b=afronden] #rnCheck:not([hidden])')&&!!document.querySelector('#vAfspraak [data-b=afronden] [data-a=played]')&&!!document.querySelector('#vAfspraak [data-b=afronden] .rnLog #rnPlayed')"),'one Afronden there: the list, then Gespeeld right below it');
  await a.ev('history.back()');
  check(await count(20),'back restores Geweest');
  await a.type('#snForm [name=q]','Studio Noord');
  check(await count(1)&&await a.ev("return snResults.textContent.includes('Studio Noord')"),'search');
  await a.click('#snReset');
  check(await count(20),'Wissen restores the list');
  await a.click('#snToggle');
  await a.type('#snFilters [name=song]','zomerregen');
  check(await count(1)&&await a.ev("return snResults.textContent.includes('2 liedjes gespeeld')"),'song filter');
  await a.type('#snFilters [name=place]','Noord');
  check(await a.until("return snStatus.textContent.includes('Niets gevonden')"),'filters combine');
  await a.type('#snFilters [name=place]','Kade');
  check(await count(1),'matching room');
  await a.type('#snFilters [name=who]','Anna');
  check(await a.until("return snStatus.textContent.includes('Niets gevonden')"),'unknown attendance is not a yes');
  await a.type('#snFilters [name=who]','Pim');
  check(await count(1),'who said kan');
  check(await a.until(`const r=document.querySelector('${rows}'),f=r?.querySelector('.snFaces');
    return f&&/Pim/.test(f.getAttribute('aria-label'))&&[...r.querySelectorAll('.snChip')].map(c=>c.textContent).join('|')==='Zomerregen|Zomerregen'`),
    'the row shows who said kan as faces and the songs played as chips');
  await shots(a,'geweest-filters','#gw');
  await a.click('#snReset');
  check(await count(20),'return to all evenings');
  // A recording without an appointment is a "Losse opname" row; Afspraak van maken opens the appointment form for it.
  execFileSync('sqlite3',[db,'.timeout 3000',`INSERT INTO recordings(workspace_id,day,part,uploaded_by,name,size,received,state,visibility,kind)
    SELECT e.workspace_id,'${date(-1)}','avond',m.id,'Losse jam',64,64,'published','band','session'
    FROM events e JOIN members m ON m.workspace_id=e.workspace_id AND m.display_name='Anna' WHERE e.id=${played.id}`]);
  await a.size(1440,900);
  await a.go('/vandaag'); await a.go('/agenda/geweest');
  check(await a.until("const l=document.querySelector('#snPast .snLoose');return !!l&&l.textContent.includes('Losse opname')&&!!l.querySelector('[data-link-night]')"),'a recording without an appointment is a Losse opname row with Afspraak van maken');
  await shots(a,'geweest-loose','#snPast');
  await a.size(1440,900);
  await a.click('#snPast .snLoose [data-link-night]');
  check(await a.until("return !!document.querySelector('#sessionForm')"),'Afspraak van maken opens the appointment form');
  await a.ev("document.querySelector('#sessionForm')?.closest('dialog')?.close()");
  // S96 B4: the row opens the losse opname's own evening page, /afspraak/los/{night}.
  const looseNight=await a.until(`return Number(document.querySelector('#snPast .snLoose a.snLine')?.getAttribute('href').match(/\\/afspraak\\/los\\/(\\d+)$/)?.[1])`);
  check(looseNight,'a Losse opname row opens /afspraak/los/{night}');
  // F20: archiving hides the evening from the timeline; Gearchiveerd (n) lists it with who did it, and Terughalen.
  await call(a,'PUT','/api/nights/'+looseNight+'/archive',{archived:true});
  await a.go('/vandaag'); await a.go('/agenda/geweest');
  check(await a.until("const b=document.getElementById('snArch');return b&&!b.hidden&&b.textContent.includes('Gearchiveerd (1)')&&!document.querySelector('#snPast .snLoose')"),'Geweest offers Gearchiveerd (1) and no longer lists the evening');
  await a.click('#snArch');
  check(await a.until("const r=document.querySelector('#snPast .snArch');return r&&r.textContent.includes('Gearchiveerd door Anna')&&!!r.querySelector('[data-restore-night]')&&snArch.getAttribute('aria-pressed')==='true'"),'Gearchiveerd lists the evening, who archived it and Terughalen');
  await shots(a,'geweest-archived','#gw');
  await a.click('#snPast [data-restore-night]');
  check(await a.until("return !!document.querySelector('#snPast .snLoose:not(.snArch)')&&snArch.hidden&&snArch.getAttribute('aria-pressed')==='false'"),'Terughalen puts it back in the timeline');
  execFileSync('sqlite3',[db,'.timeout 3000',"DELETE FROM recordings WHERE name='Losse jam'"]);
  await a.go('/agenda/geweest');
  check(await count(20),'back on Geweest');
  await a.click('#snNew');
  await a.type('#sessionForm [name=day]',date(-2));
  await a.type('#sessionForm [name=part]','avond');
  await a.type('#sessionForm [name=time]','20:30');
  await a.type('#sessionForm [name=place]','Het Pakhuis');
  await a.type('#sessionForm [name=title]','Vrije jam');
  await shots(a,'sessions-jam','#sessionForm');
  await a.click('#sessionForm button[type=submit]');
  const id=await a.until(`return Number(location.pathname.match(/\\/afspraak\\/(\\d+)$/)?.[1])`);
  check(id,'Avond vastleggen opens the new evening\'s page');
  const ev=await call(a,'GET','/api/planner/events/'+id);
  check(ev.kind==='repetitie'&&ev.place==='Het Pakhuis'&&ev.note==='Vrije jam'&&ev.start==='20:30','one confirmed planner appointment for the jam');
  // C16 (P0-24): Afronden on Vandaag is a quiet summary of what came out, not a checklist.
  await a.go('/vandaag');
  check(await a.until(`return jdWrapUp.hidden && jdWrapUp.getAttribute('aria-busy')==='false'`),'nothing came out of the jam yet, so Vandaag asks nothing about it');
  await call(a,'POST','/api/played',{day:ev.day,kind:ev.kind,event:id,items:[{song}]});
  await a.go('/agenda'); await a.go('/vandaag');
  const points=`return !!document.querySelector('#jdWrapUp:not([hidden]) a[href*="/afspraak/${id}?fase=erna#afronden"]')`;
  check(await a.until(points),'Afronden shows the latest evening and links to the date');
  check(await a.until(`const w=document.getElementById('jdWrapUp');return w.querySelector('[data-task=gespeeld]')?.textContent.trim()==='Gespeeld · 1 liedje'&&!w.querySelector('details,[data-task=werklijst]')&&!/open|afgevinkt|beoordeeld/i.test(w.textContent)`),
    'a quiet summary: what was played, no fold, no open count, no chores', await a.ev(`return jdWrapUp.textContent`));
  await shots(a,'sessions-wrapup','#jdWrapUp');
  await a.click('#jdWrapUp [data-dismiss]');
  check(await a.until(`const s=(await(await fetch('/api/me/settings')).json()).settings;return Object.values(s.hiddenNight||{}).includes('n${ev.day}_${ev.part}_${id}')`),'dismissal reaches the account');
  const second=await page(base);
  const cookies=(await a.send('Network.getCookies',{urls:[base]})).cookies;
  await second.send('Network.setCookies',{cookies:cookies.map(({name,value,path})=>({name,value,path,url:base}))});
  await second.go('/vandaag');
  check(await second.until(`return jdWrapUp.hidden && jdWrapUp.getAttribute('aria-busy')==='false'`),'the same account on a fresh device keeps the summary hidden');
  await second.closeTab();
  await a.go('/vandaag');
  check(await a.until("return jdWrapUp.hidden && jdWrapUp.getAttribute('aria-busy')==='false'"),'dismissal survives reload');
  await b.go('/vandaag');
  check(await b.until(points),'another member still sees the summary');
  // One Afronden definition (K24): Vandaag says the same lines as the date page.
  const todayItems=await b.ev(`return [...document.querySelectorAll('#jdWrapUp [data-task]')].map(s=>s.textContent.trim())`);
  await b.go('/opnames/sessie/n'+ev.day+'_'+ev.part+'_'+id+'?deel=gespeeld');
  const checkItems=await b.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&c.querySelector('li')&&[...c.querySelectorAll('li[data-wrap]>span')].map(s=>s.textContent.trim())`);
  check(todayItems.length&&JSON.stringify(todayItems)===JSON.stringify(checkItems),'Vandaag and the date page say the same lines',{todayItems,checkItems});
  check(await b.ev(`return !document.querySelector('#rnCheck [data-reviewed]')`),'no personal review to tick off');
  finish();
}catch(e){finish(e)}
