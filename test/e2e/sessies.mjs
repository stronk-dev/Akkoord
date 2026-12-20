// The evenings of the band after K27 step 2: /sessies lands on Opnames → Momenten,
// evenings without a recording are thin rows that open the date page on Erna (the
// one Afronden), Avond vastleggen logs a jam, and Vandaag's reminder is dismissed
// without changing another person's queue.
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
    check(await p.ev(`const el=document.querySelector('${selector}');
      if(!el||!el.offsetHeight)return false;
      const r=el.getBoundingClientRect();
      return r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1&&
        [...el.querySelectorAll('button,a,input,select')].every(c=>{
          if(!c.offsetWidth)return true;
          const b=c.getBoundingClientRect();return b.left>=-1&&b.right<=innerWidth+1
        })`),name+' fits '+w);
    if(process.env.E2E_SHOTS)await p.shot(process.env.E2E_SHOTS+'/'+name+'-'+w+'.png');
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
  // K27 step 2: Sessies is gone from the rail; /sessies lands on Opnames → Momenten.
  await a.go('/sessies');
  check(await a.until("return location.pathname.endsWith('/opnames')&&new URLSearchParams(location.search).get('tab')==='momenten'&&vRec.classList.contains('active')"),'/sessies redirects to Opnames → Momenten');
  check(await a.ev("return !document.querySelector('[data-nav=sessies]')&&!document.getElementById('vSessies')"),'no Sessies tab or page any more');
  // Every past evening is a moment, also one nobody recorded: a thin row under its month.
  const thin='#rList .rl-thin';
  check(await a.until(`return document.querySelectorAll('${thin}').length>=40&&!!document.querySelector('#rList .rl-month')`,10000),'evenings without a recording are thin rows, by month',await a.ev(`return document.querySelectorAll('${thin}').length`));
  const kade=`[...document.querySelectorAll('${thin}')].find(r=>r.textContent.includes('De Kade'))`;
  check(await a.until(`const r=${kade};return r&&r.textContent.includes('geen opname')&&r.textContent.includes('2 liedjes gespeeld')&&r.getAttribute('href').endsWith('/afspraak/${played.id}?fase=erna')`),'a thin row says what is there ("geen opname · 2 liedjes gespeeld") and opens the evening');
  check(await a.ev(`return ![...document.querySelectorAll('${thin}')].some(r=>/Fabriek|Haven|Tuin/.test(r.textContent))`),'the future stays in the Planner');
  await shots(a,'momenten-thin','#rList');
  await a.size(1440,900);
  await a.ev(`${kade}.click()`);
  check(await a.until(`return location.pathname.endsWith('/afspraak/${played.id}')&&document.querySelector('#vAfspraak [data-fase=erna]')?.getAttribute('aria-selected')==='true'`),'the thin row opens Erna of the date page');
  check(await a.until("return !!document.querySelector('#vAfspraak [data-b=afronden] #rnCheck:not([hidden])')&&!!document.querySelector('#vAfspraak [data-b=afronden] [data-a=played]')&&!!document.querySelector('#vAfspraak [data-b=afronden] .rnLog #rnPlayed')"),'one Afronden there: the list, then Gespeeld right below it');
  check(await a.until("return !document.querySelector('#vAfspraak [data-b=afronden] a[href*=\"deel=gespeeld\"]')"),'no hop to a second Afronden');
  await a.ev('history.back()');
  check(await count(2)&&await a.ev("return vSessies.classList.contains('active') && snMore.disabled"),'back restores the page');
  await a.type('#snForm [name=q]','Studio Noord');
  check(await count(1)&&await a.ev("return snResults.textContent.includes('Studio Noord')"),'search resets the offset');
  await a.click('#snReset');
  check(await count(20),'clear restores history');
  await a.click('#snToggle');
  await a.type('#snFilters [name=song]','zomerregen');
  check(await count(1)&&await a.ev("return snResults.textContent.includes('2 liedjes gespeeld')"),'song filter includes repeated logged performances');
  await a.type('#snFilters [name=place]','Noord');
  check(await a.until("return snStatus.textContent.includes('Geen sessies gevonden')"),'combine filters');
  await a.type('#snFilters [name=place]','Kade');
  check(await count(1),'matching room');
  await a.type('#snFilters [name=who]','Anna');
  check(await a.until("return snStatus.textContent.includes('Geen sessies gevonden')"),'unknown attendance is not a yes');
  await a.type('#snFilters [name=who]','Pim');
  check(await count(1),'positive availability filter');
  // U56 #16: the timeline row shows who said "kan" as faces (named in words) and the songs played as chips.
  check(await a.until(`const r=document.querySelector('.snPast .snLine'),f=r?.querySelector('.snFaces');
    return f&&/Pim/.test(f.getAttribute('aria-label'))&&f.querySelectorAll('.av').length===1&&[...r.querySelectorAll('.snChip')].map(c=>c.textContent).join('|')==='Zomerregen|Zomerregen'&&document.querySelector('.snPast .snMonth')`),
    'timeline: faces of who said kan, played songs as chips, a month heading');
  await shots(a,'sessions-filters','#vSessies');
  await a.click('#snForm [name=open]');
  check(await a.until("return snStatus.textContent.includes('Geen sessies gevonden')"),'open points excludes a completed night');
  // K24: "Nog open" uses the Afronden definition, including the takes this
  // member still has to rate. A shared take on the Kade night opens it for Anna.
  execFileSync('sqlite3',[db,'.timeout 3000',`INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,name,size,received,state,visibility,kind,judge_origin,chapters_json)
    SELECT e.workspace_id,e.day,'avond',e.id,m.id,'Kade-take',64,64,'published','band','session',hex(randomblob(16)),'[{"id":"c1","song":${song},"start":0,"end":30}]'
    FROM events e JOIN members m ON m.workspace_id=e.workspace_id AND m.display_name='Anna' WHERE e.id=${played.id}`]);
  const reopen=async()=>{await a.click('#snForm [name=open]');await a.click('#snForm [name=open]')};
  await reopen();
  check(await count(1)&&await a.until("return snResults.textContent.includes('Takes te beoordelen')"),'Nog open lists the night whose take this member has not rated',await a.ev('return snResults.textContent'));
  const take=(await call(a,'GET','/api/recordings/judge')).takes.find(t=>t.title==='Zomerregen');
  await call(a,'PUT','/api/recordings/judge',{key:take.key,rating:1,rev:0});
  await reopen();
  check(await a.until("return snStatus.textContent.includes('Geen sessies gevonden')"),'rated: the night leaves Nog open');
  await a.click('#snReset');
  check(await count(20),'return to all sessions');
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
  await a.go('/vandaag');
  const points=`return !!document.querySelector('#jdWrapUp:not([hidden]) a[href*="/afspraak/${id}?fase=erna#afronden"]')`;
  check(await a.until(points),'Afronden shows the latest appointment and links to the missing log');
  await shots(a,'sessions-wrapup','#jdWrapUp');
  await a.click('#jdWrapUp [data-dismiss]');
  await a.go('/vandaag');
  check(await a.until("return jdWrapUp.hidden && jdWrapUp.getAttribute('aria-busy')==='false'"),'dismissal survives reload');
  await b.go('/vandaag');
  check(await b.until(points),'another member still has their reminder');
  // One Afronden definition (K24): Vandaag lists exactly the open items of the session's list.
  const todayItems=await b.ev(`return [...document.querySelectorAll('#jdWrapUp .jdrow span')].map(s=>s.textContent)`);
  await b.go('/opnames/sessie/n'+ev.day+'_'+ev.part+'_'+id+'?deel=gespeeld');
  const checkItems=await b.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&c.querySelector('li')&&[...c.querySelectorAll('li.open span')].map(s=>s.textContent)`);
  check(todayItems.length&&JSON.stringify(todayItems)===JSON.stringify(checkItems)&&!todayItems.some(t=>/foto/i.test(t)),'Vandaag and the session list the same open items, no photos',{todayItems,checkItems});
  await call(b,'POST','/api/played',{day:ev.day,kind:ev.kind,event:id,items:[{song}]});
  await b.go('/vandaag'); // Vandaag has no Vernieuwen button (UX §4ad): open it again
  check(await b.until("return jdWrapUp.hidden && !jdWrapUp.childElementCount && jdWrapUp.getAttribute('aria-busy')==='false'"),'logging settles the latest session');
  finish();
}catch(e){finish(e)}
