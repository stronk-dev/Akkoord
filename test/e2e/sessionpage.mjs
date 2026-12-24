// A rehearsal without a recording, then an uploader's private recording
// without an appointment. Neither journey requires the audio toolchain.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, db] = process.argv.slice(2);
const past = days => new Date(Date.now() - days * 86400000).toISOString().slice(0, 10);
const api = (p, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{
  method:'${body ? 'POST' : 'GET'}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});
  if(!r.ok)throw Error(r.status+' '+await r.text());return r.json()`);

async function shot(p, width, name, selector) {
  await p.ev(`document.querySelector('${selector}').scrollIntoView({block:'start',behavior:'instant'})`);
  await sleep(220);
  check(await p.ev(`const el=document.querySelector('${selector}'), box=el.getBoundingClientRect();
    return box.height>0&&box.top<innerHeight&&box.bottom>0&&box.left>=-1&&box.right<=innerWidth+1&&
      el.scrollWidth<=el.clientWidth+1&&[...el.querySelectorAll('button,input,select,a')].every(c=>{
        const r=c.getBoundingClientRect();return !r.width||r.left>=-1&&r.right<=innerWidth+1
      })`), name+' fits '+width);
  if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/sessions-${name}-${width}.png`);
}

try {
  const a = await page(base), b = await page(base);
  await a.join(one, 'Anna'); await b.join(two, 'Pim');
  const song = (await api(a, '/api/songs', {body:'Title: Zomerregen\n\n[Refrein]\nAm G\n'})).id;
  const setlist = (await api(a, '/api/setlists', {name:'Nieuwe nummers', items:[{song}]})).id;
  for (const [width, height, days] of [[1440,900,2],[390,844,4]]) {
    await a.size(width, height);
    const day = past(days), place = 'Studio Noord';
    const {id} = await api(a, '/api/planner/events', {day, part:'avond', kind:'repetitie', state:'bevestigd',
      start:'19:30', place, setlist, note:'Begin met het nieuwe refrein.'});
    const path = '/opnames/sessie/n'+day+'_avond_'+id;
    // K27 (20 Dec): the night page is only "Alle opnames van de avond"; an old link to its plan opens the date page.
    await a.go(path+'?deel=plan');
    check(await a.until(`return location.pathname.endsWith('/afspraak/${id}')&&!!document.querySelector('#vAfspraak.active [data-b=agenda] .rAgendaHead')&&
      document.querySelector('#vAfspraak .afhead')?.textContent.includes('Studio Noord')`), 'an old plan link opens the date page with its agenda at '+width);
    await shot(a, width, 'plan', '#vAfspraak');
    await a.go(`/afspraak/${id}?fase=erna`);
    const AF = '#vAfspraak [data-b=afronden]';
    check(await a.until(`const c=document.querySelector('${AF} #rnCheck:not([hidden])');return c&&/Nog niets vastgelegd/.test(c.textContent)&&!/afgevinkt/.test(c.textContent)&&!c.querySelector('[data-reviewed],li.done,li.open,[data-wrap]')`), 'C16: Afronden is a quiet summary, nothing came out yet and nothing to tick, at '+width, await a.ev(`return document.getElementById('rnCheck')?.textContent`));
    check(await a.until(`return !!document.querySelector('${AF} [data-wbw="${id}"] [data-w=new]')&&!!document.querySelector('${AF} [data-a=played][data-id="${id}"]')`), 'one Afronden: the checklist, costs and log together');
    await a.click(`${AF} [data-wbw="${id}"] [data-w=new]`);
    await a.type(`${AF} [name=description]`, 'Zaalhuur');
    await a.type(`${AF} [name=amount]`, '36');
    check(await a.ev(`return document.querySelectorAll('${AF} [data-per]').length===2&&wbwSum.textContent.includes('€ 36,00')`), 'split between both bandmates');
    await shot(a, width, 'costs', `${AF} .wbwcosts`);
    await a.click(`${AF} .wbwform button.pri`);
    check(await a.until(`return document.querySelector('${AF} .wbwx')?.textContent.includes('Pim € 18,00')`), 'saved the expense on this evening');

    check(await a.until(`return document.querySelector('#rnCheck [data-wrap=kosten]')?.textContent.includes('open saldo')`),'the cost status changes in place');
    await a.click(`${AF} [data-a=played]`);
    const add = `#pfForm [data-song="${song}"] [data-a=addplan]`;
    check(await a.until(`return !!document.querySelector('${add}')&&document.querySelector('.pfev').textContent.includes('Studio Noord')`), 'played inspector uses this appointment and set');
    await a.click(add);
    check(await a.until(`return document.querySelector('#rnPlayed a[href="/liedjes/${song}"]')?.textContent==='Zomerregen'`), 'saved song updates the page in place');
    await a.click('#pfForm [data-a=cancel]');
    // An old link to the session's costs lands on the one Afronden.
    await a.go(path+'?deel=kosten');
    check(await a.until(`return location.pathname.endsWith('/afspraak/${id}')&&location.search==='?fase=erna'&&document.querySelector('#rnPlayed a')?.textContent==='Zomerregen'&&
      document.querySelector('${AF} .wbwx')?.textContent.includes('Zaalhuur')&&
      document.querySelectorAll('${AF} .wbwx').length===1`), 'both edits survive an old direct link to costs');
    await shot(a, width, 'played', `${AF} .rnLog`);
    check(await a.until(`return !!document.querySelector('#rnPlayed [data-practice="${song}"]') && !document.querySelector('#rnCheck [data-reviewed]')`),'the band log does not decide my work list, and nothing asks me to tick it');
    await a.click(`#rnPlayed [data-practice="${song}"]`);
    check(await a.until(`return (await(await fetch('/api/practice')).json()).work.some(w=>w.song===${song}&&!w.done)`),'a played song can go straight onto my work list');
    check(await a.until(`const c=document.querySelector('${AF} #rnCheck:not([hidden])');return c&&/Gespeeld · 1 liedje/.test(c.textContent)&&/Zaal en kosten · open saldo/.test(c.textContent)&&!/afgevinkt|werklijst/i.test(c.textContent)&&!c.querySelector('li.done,li.open')`),
      'the summary follows what came out: played and costs, no ticks, at '+width, await a.ev(`return document.getElementById('rnCheck')?.textContent`));
    await shot(a, width, 'checklist', `${AF} #rnCheck`);
    await a.go('/ik/wiebetaaldwat');
    const back=`#wbwList a[href$="/afspraak/${id}?fase=erna#afronden"]`;
    check(await a.until(`return !!document.querySelector('${back}')`),'own expense links to the evening costs');
    await a.click(back);
    check(await a.until(`return location.pathname.endsWith('/afspraak/${id}')&&!!document.querySelector('${AF} .wbwx')`),'expense reopens its evening, on Afronden');
  }

  // On a phone the one Afronden stays open on Erna, a summary of what came out (C16).
  {
    const day = past(3);
    const {id} = await api(a, '/api/planner/events', {day, part:'avond', kind:'repetitie', state:'bevestigd', start:'19:30', place:'De Loods'});
    const AF = '#vAfspraak [data-b=afronden]';
    await a.size(390, 844);
    await a.go(`/afspraak/${id}?fase=erna`);
    check(await a.until(`const c=document.querySelector('${AF} #rnCheck:not([hidden])');return c&&!c.querySelector('details,[data-reviewed]')&&/Nog niets vastgelegd/.test(c.textContent)`), 'phone: Afronden is open on Erna and quiet while nothing came out');
    await a.go('/opnames/sessie/n'+day+'_avond_'+id+'?deel=opnames');
    check(await a.until(`return !!document.querySelector('#rnSession .sessionLinks')&&!document.querySelector('#rnCheck')`), 'the night page has no second Afronden');
    const me = await api(a, '/api/me');
    execFileSync('sqlite3', [db, '.timeout 3000', `INSERT INTO media(workspace_id,day,part,event_id,uploader_id,kind,state,shared_at,name,size,created_at,updated_at)
      SELECT workspace_id,'${day}','avond',${id},id,'photo','ready',1,'zaal.jpg',64,1,1 FROM members WHERE id=${me.id}`]);
    await api(a, '/api/played', {day, kind:'repetitie', place:'De Loods', note:'', event:id, reviewed_performance:true, items:[{title:'Inspeelnummer'}]});
    await a.go(`/afspraak/${id}?fase=erna`);
    check(await a.until(`const c=document.querySelector('${AF} #rnCheck:not([hidden])');return c&&/Gespeeld · 1 liedje/.test(c.textContent)&&/1 foto of video/.test(c.textContent)&&!/afgevinkt/.test(c.textContent)`), 'phone: what came out reads as a summary',
      await a.ev(`return document.getElementById('rnCheck')?.textContent`));
    await shot(a, 390, 'afronden-done', `${AF} #rnCheck`);
    await a.size(1440, 900);
  }

  // C16: after a gig the summary's only action is to settle (fee and costs);
  // photos are added with the takes and show up as a line, never as a chore.
  {
    const day = past(5);
    const {id} = await api(a, '/api/planner/events', {day, part:'avond', kind:'optreden', state:'bevestigd', start:'21:00', place:'Café De Hoek'});
    await api(a, '/api/played', {day, kind:'optreden', place:'Café De Hoek', note:'', event:id, reviewed_performance:true, items:[{title:'Opener'}]});
    await a.go('/opnames/sessie/n'+day+'_avond_'+id+'?deel=afronden');
    check(await a.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&/Gespeeld · 1 liedje/.test(c.textContent)&&!/afgevinkt|hoeft niet/.test(c.textContent)&&!c.querySelector('[data-wrap=media]')&&
      [...c.querySelectorAll('button,a')].length>0&&[...c.querySelectorAll('button,a')].every(x=>x.matches('[data-check-cost],[data-fee]'))`),
      'after a gig the summary asks nothing but to settle', await a.ev(`return document.getElementById('rnCheck')?.textContent`));
    for (const [w,h] of [[1440,900],[390,844]]) {
      await a.size(w,h);
      await shot(a,w,'gig-wrap','#rnCheck');
      check(await a.ev(`return [...document.querySelectorAll('#rnCheck [data-wrap]')].map(e=>e.dataset.wrap).join()==='gespeeld,kosten'`),'gig summary at '+w);
    }
    await a.click('#rnCheck [data-wrap=kosten] [data-fee]');
    check(await a.until(`const f=document.querySelector('#potForm');return f&&f.elements.event.value==='${id}' && f.elements.day.value==='${day}' && f.elements.category.value==='gage'`),'the ledger opens with this gig and date selected');
    await a.type('#potForm [name=amount]','250');
    await a.click('#potForm button.pri');
    check(await a.until(`return document.querySelector('#potList [data-e]')?.textContent.includes('Gage')`),'the fee was entered through Pot');
    await a.go('/opnames/sessie/n'+day+'_avond_'+id+'?deel=afronden');
    check(await a.until(`return location.pathname.endsWith('/afspraak/${id}') && document.querySelector('#rnCheck [data-wrap=kosten]')?.textContent.includes('gage in de pot')`),'the new address and legacy played address share one date page');
    // Simulate only the OS picker. The action and the upload use the app.
    await a.ev(`const c=document.createElement('canvas');c.width=640;c.height=480;
      const dt=new DataTransfer();dt.items.add(new File([await new Promise(r=>c.toBlob(r,'image/png'))],'optreden.png',{type:'image/png'}));
      const original=HTMLInputElement.prototype.click;
      HTMLInputElement.prototype.click=function(){if(this.type!=='file')return original.call(this);
        HTMLInputElement.prototype.click=original;this.files=dt.files;this.dispatchEvent(new Event('change',{bubbles:true}))}`);
    await a.click('#vAfspraak [data-b=takes] [data-erna-media]');
    const album='/api/media?night=n'+day+'_avond_'+id;
    check(await a.until(`return (await(await fetch('${album}')).json()).tray?.length===1`,12000),'the photo goes into the uploader’s private tray on this date');
    check(await a.until(`return !!document.querySelector('#rnCheck [data-wrap=media] a[href*="/opnames/album/"]')&&/1 foto of video/.test(document.querySelector('#rnCheck').textContent)`),'the summary gains the photo line with an album link');
    check(!(await api(b,album)).items?.length,'the band does not see a private upload');
  }

  // Seed recording metadata only. Opening either bookmark must not start playback.
  const day = past(6), key = 'n'+day+'_avond_0', bookmark = '/opnames/sessie/'+key;
  const me = await api(a, '/api/me');
  const rec = Number(execFileSync('sqlite3', [db, '.timeout 3000', `
    INSERT INTO recordings(workspace_id,day,part,uploaded_by,name,size,received,state,visibility,chapters_json)
    SELECT workspace_id,'${day}','avond',id,'Privéronde',64,64,'draft','private','[]' FROM members WHERE id=${me.id}
    RETURNING id;`], {encoding:'utf8'}));
  check(rec>0, 'seeded a private loose recording');
  const hidden = () => b.ev(`return (await fetch('/api/recordings/${rec}')).status===404`);
  check(await hidden(), 'private before conversion');
  // S96 B4: the old address of a losse opname opens its own evening page, /afspraak/los/{night}.
  await a.go(bookmark);
  check(await a.until("return /\\/afspraak\\/los\\/\\d+$/.test(location.pathname)&&!!document.querySelector('#vAfspraak [data-los=make]')&&document.getElementById('vAfspraak').textContent.includes('Privéronde')"), 'loose recording\'s old address opens its evening page with Afspraak van maken', await a.ev(`return location.pathname+' '+document.getElementById('vAfspraak')?.innerText.slice(0,200)`));
  await a.click('#vAfspraak [data-los=make]');
  check(await a.ev("return sessionForm.elements.day.disabled&&sessionForm.elements.part.disabled"), 'original day and part are fixed');
  await a.type('#sessionForm [name=place]', 'De Kade');
  await a.type('#sessionForm [name=time]', '20:15');
  await a.click('#sessionForm button[type=submit]');
  const event = await a.until(`return document.getElementById('vAfspraak')?.classList.contains('active')&&document.querySelector('#vAfspraak .afhead')?.textContent.includes('De Kade')&&
    Number(location.pathname.match(/\\/afspraak\\/(\\d+)$/)?.[1])`);
  check(event, 'converted recording opens the new evening\'s page');
  const linked = await api(a, '/api/recordings/'+rec);
  check(linked.event===event&&linked.visibility==='private', 'same recording with a planner event, still private');
  await a.go(bookmark);
  check(await a.until(`return location.pathname.endsWith('/afspraak/${event}')&&new URLSearchParams(location.search).get('fase')==='erna'&&document.getElementById('vAfspraak').textContent.includes('Privéronde')&&
    !document.querySelector('[data-los=make]')&&[...document.querySelectorAll('audio')].every(x=>x.paused)`), 'old bookmark follows the recording to its afspraak, without autoplay');
  const other = await api(b, '/api/sessions/resolve?key='+key);
  check(other.key===key&&other.event===0&&await hidden(), 'bookmark and recording reveal no private round to bandmate');
  await b.go('/opnames/sessie/n'+day+'_avond_'+event+'?deel=opnames');
  check(await b.until("return !!document.querySelector('#rnSession .sessionLinks')&&rnRec.hidden&&!vRec.textContent.includes('Privéronde')"), 'bandmate sees the new appointment without the private recording');
  // One plan, one separately uploaded band round, no physical rewrite.
  const rehearsal=past(9), raw='n'+rehearsal+'_middag_0';
  const plan=await api(a,'/api/planner/events',{day:rehearsal,part:'middag',kind:'repetitie',state:'bevestigd',start:'15:00',place:'De Schuur'});
  const target='n'+rehearsal+'_middag_'+plan.id;
  const seed=sql=>execFileSync('sqlite3',[db,'.timeout 3000',sql]);
  const peaks=JSON.stringify(Array.from({length:400},(_,i)=>i%2?Math.round(30+60*Math.abs(Math.sin(i/9))):-Math.round(30+60*Math.abs(Math.sin(i/9)))));
  seed(`INSERT INTO recordings(workspace_id,day,part,uploaded_by,name,size,received,state,visibility,duration,peaks_json,chapters_json)
    SELECT workspace_id,'${rehearsal}','middag',id,'Bandronde',64,64,'published','band',60,'${peaks}','[{"id":"t","title":"Zomerregen","start":0,"end":60}]' FROM members WHERE id=${me.id}`);
  // Geweest (K27, 20 Dec): the rehearsal is one row with its recording, no Losse opname row of its own.
  await a.go('/agenda/geweest');
  check(await a.until(`const rs=[...document.querySelectorAll('#snPast a.snLine')];return rs.some(r=>r.getAttribute('href').endsWith('/afspraak/${plan.id}?fase=erna')&&/opname/.test(r.textContent))&&!rs.some(r=>r.getAttribute('href').includes('${raw}'))`),'a rehearsal with matching audio is one evening in Geweest, not a loose row');
  await a.go('/opnames/sessie/'+target+'?deel=opnames');
  check(await a.until(`return rnRec.textContent.includes('Bandronde')&&!!document.querySelector('#rnSession a[href$="/afspraak/${plan.id}?fase=erna"]')&&!document.querySelector('[data-link-night]')`),'appointment reaches separately uploaded audio and links back to the evening');
  await a.go('/opnames/sessie/'+raw);
  check(await a.until(`return location.pathname.endsWith('/afspraak/${plan.id}')&&document.getElementById('vAfspraak').textContent.includes('Bandronde')`),'old loose audio bookmark opens the evening it joined');
  seed(`INSERT INTO recordings(workspace_id,day,part,event_id,uploaded_by,name,size,received,state,visibility)
    SELECT workspace_id,'${rehearsal}','middag',${plan.id},id,'Extra ronde',64,64,'published','band' FROM members WHERE id=${me.id}`);
  await a.go('/opnames/sessie/'+target+'?deel=opnames');
  check(await a.until(`return rnRec.textContent.includes('Extra ronde')&&!!document.querySelector('#rnSession .sessionActions a[href*="${raw}"]')`),'direct and separate audio groups remain reachable');
  for(const [w,h] of [[1440,900],[390,844]]){
    await a.size(w,h);
    await shot(a,w,'groups','#rnSession');
  }
  await a.click(`#rnSession .sessionActions a[href*="${raw}"]`);
  check(await a.until("return rnRec.textContent.includes('Bandronde')"),'switch groups without changing membership');
  await a.size(390,844);
  // U90: on a phone the player comes first, open (its waveform and transport), with the Afronden line above it.
  await a.go('/opnames/sessie/'+raw+'?deel=opnames');
  check(await a.until(`const n=document.querySelector('.rnight'),c=document.querySelector('#rnBody .rwave canvas'),t=document.querySelector('#rnBody .rtrans');
    return n&&n.classList.contains('rec-open')&&c&&c.offsetHeight>60&&t&&t.offsetHeight&&document.querySelector('#rnSession a[href*="/afspraak/"]')`), 'phone: the recording opens first with its waveform and transport, De avond at hand');
  await shot(a,390,'phone-wave','#rnRec');
  await a.size(1440,900);
  await a.go('/agenda/geweest');
  await a.until(`return document.querySelectorAll('#snPast a.snLine').length>=3`);
  if (process.env.E2E_SHOTS) await a.shot(process.env.E2E_SHOTS+'/sessions-geweest-1440.png');
  await a.size(390,844);
  await sleep(200);
  if (process.env.E2E_SHOTS) await a.shot(process.env.E2E_SHOTS+'/sessions-geweest-390.png');
  await a.size(1440,900);
  // A past rehearsal shares the summary's carry action with its checklist.
  const createRehearsal = async day => (await api(a, '/api/planner/events', {day, part:'avond', kind:'repetitie', state:'bevestigd', start:'19:30', place:'Het Podium'})).id;
  await createRehearsal(past(-7));
  for (const [width,height,days] of [[390,844,11],[1440,900,12]]) {
    await a.size(width,height);
    const id = await createRehearsal(past(days)), url = '/api/agenda/'+id;
    const agenda = await api(a,url);
    const items = [{id:'first',topic:'Intro'}, {id:'done',topic:'Tempo',done:true}];
    if (width===1440) items.push({id:'extra',topic:'Slot'});
    await a.go(`/afspraak/${id}?fase=erna`);
    check(await a.until(`const c=document.querySelector('#vAfspraak.active #rnCheck:not([hidden])');return c&&document.querySelector('#vAfspraak #rSum')&&!c.querySelector('[data-wrap=notities],[data-check-carry]')`),width+': an empty agenda adds nothing');
    await b.ev(`const r=await fetch('${url}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({rev:${agenda.rev},items:${JSON.stringify(items)}})});if(!r.ok)throw Error(await r.text())`);
    const button='#vAfspraak.active #rnCheck [data-check-carry]';
    const label=width===390?'1 programmapunt open':'2 programmapunten open';
    check(await a.until(`const b=document.querySelector('${button}');return b&&b.offsetWidth&&b.closest('li').textContent.includes('${label}')&&b.textContent.includes('Naar volgende repetitie')`),width+': count only the live open agenda items');
    if(width===390) check(await a.ev(`const b=document.querySelector('${button}'),t=b.closest('li').querySelector(':scope > span');return b.offsetHeight>=44&&t.offsetHeight<30&&t.getBoundingClientRect().bottom<=b.getBoundingClientRect().top`),'phone: agenda count fits one line above a full tap target');
    await shot(a,width,'agenda-carry','#vAfspraak #rnCheck');
    await a.click(button);
    check(await a.until(`const j=await(await fetch('${url}')).json();return j.items.every(i=>i.done?!i.moved:i.moved===${agenda.next.id})&&!document.querySelector('${button}')&&document.querySelector('#vAfspraak #rnCheck [data-wrap=notities]')?.textContent.includes('${width===390?'1 programmapunt mee naar':'2 programmapunten mee naar'}')`),width+': carrying turns the line into what was carried (C16)');
    const dest=await api(a,'/api/agenda/'+agenda.next.id);
    check(dest.items.filter(i=>i.from===id).length===items.length-1,width+': only open points arrive at the next rehearsal');
  }
  finish();
} catch (e) { finish(e) }
