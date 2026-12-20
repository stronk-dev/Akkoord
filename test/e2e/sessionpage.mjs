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
    await a.go(path+'?deel=plan');
    check(await a.until(`return !!document.querySelector('#rnSession #vReh .rAgendaHead')&&
      !!document.querySelector('#rnSession [data-discuss]')&&
      !!document.querySelector('#rnSession a[href="/setlijsten/${setlist}?event=${id}"]')&&
      rnSession.textContent.includes('Studio Noord')`), 'same session has plan, set, agenda and discussion at '+width);
    await shot(a, width, 'plan', '#rNight');

    check(await a.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&!/foto/i.test(c.textContent)&&/Gespeeld nog niet ingevuld/.test(c.textContent)`), 'the past plan says what is left (Afronden checklist), photos are not asked of a rehearsal, at '+width);
    await a.click('#rnSession a[href$="?deel=gespeeld"]');
    check(await a.until(`return !!document.querySelector('#rnSession [data-wbw="${id}"] [data-w=new]')&&
      !!document.querySelector('#rnSession [data-a=played][data-id="${id}"]')&&!!document.querySelector('#rnCheck:not([hidden]) a[href$="?deel=gespeeld"]')`), 'Afronden opens the checklist, costs and log together');
    await a.click('#rnSession [data-w=new]');
    await a.type('#rnSession [name=description]', 'Zaalhuur');
    await a.type('#rnSession [name=amount]', '36');
    check(await a.ev("return document.querySelectorAll('#rnSession [data-per]').length===2&&wbwSum.textContent.includes('€ 36,00')"), 'split between both bandmates');
    await shot(a, width, 'costs', '#rnSession .wbwcosts');
    await a.click('#rnSession .wbwform button.pri');
    check(await a.until("return document.querySelector('#rnSession .wbwx')?.textContent.includes('Pim € 18,00')"), 'saved the expense on this session');

    await a.click('#rnSession [data-a=played]');
    const add = `#pfForm [data-song="${song}"] [data-a=addplan]`;
    check(await a.until(`return !!document.querySelector('${add}')&&document.querySelector('.pfev').textContent.includes('Studio Noord')`), 'played inspector uses this appointment and set');
    await a.click(add);
    check(await a.until(`return document.querySelector('#rnPlayed a[href="/liedjes/${song}"]')?.textContent==='Zomerregen'`), 'saved song updates the session in place');
    await a.click('#pfForm [data-a=cancel]');
    await a.go(path+'?deel=kosten');
    check(await a.until(`return document.querySelector('#rnPlayed a')?.textContent==='Zomerregen'&&
      document.querySelector('#rnSession .wbwx')?.textContent.includes('Zaalhuur')&&
      document.querySelectorAll('#rnSession .wbwx').length===1`), 'both edits survive a direct link to costs');
    await shot(a, width, 'played', '#rnSession .rnLog');
    check(await a.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&/Gespeeld · 1 liedje/.test(c.textContent)&&/Kosten · open saldo/.test(c.textContent)&&/1 van 2 klaar/.test(c.textContent)`),
      'the checklist follows: Gespeeld done, costs still open, at '+width, await a.ev(`return document.getElementById('rnCheck')?.textContent`));
    await shot(a, width, 'checklist', '#rnCheck');
    await a.go('/ik/wiebetaaldwat');
    const back=`#wbwList a[href="/repetitie/${id}?deel=kosten"]`;
    check(await a.until(`return !!document.querySelector('${back}')`),'own expense links to session costs');
    await a.click(back);
    check(await a.until(`return location.pathname.endsWith('${path}')&&location.search==='?deel=kosten'&&!!document.querySelector('#rnSession .wbwx')`),'expense reopens its own costs');

  }

  // U72: on a phone the Opnames part folds Afronden to one line so the takes
  // stay on the first screen; the Afronden part, a past night's plan (J40) and
  // a wide screen keep it open.
  {
    const day = past(3);
    const {id} = await api(a, '/api/planner/events', {day, part:'avond', kind:'repetitie', state:'bevestigd', start:'19:30', place:'De Loods'});
    const path = '/opnames/sessie/n'+day+'_avond_'+id;
    const fold = `document.querySelector('#rnCheck:not([hidden]) details.rnCheckFold')`;
    await a.size(390, 844);
    await a.go(path+'?deel=opnames');
    const folded = `const d=${fold},s=d?.querySelector('summary');return d&&JSON.stringify({open:d.open,text:s.textContent.trim(),h:Math.round(s.getBoundingClientRect().height),li:d.querySelector('li').checkVisibility()})`;
    check(await a.until(`const d=${fold},s=d?.querySelector('summary');return d&&!d.open&&/^Nog 1 ding · Afronden$/.test(s.textContent.trim())&&s.getBoundingClientRect().height<56&&!d.querySelector('li').checkVisibility()`),
      'phone: Afronden folds to one line on Opnames', await a.ev(folded));
    await shot(a, 390, 'afronden-folded', '#rnSession');
    await a.click('#rnCheck summary');
    check(await a.until(`const d=${fold};return d.open&&d.querySelector('li.open a[href$="?deel=gespeeld"]')?.checkVisibility()`), 'tapping the line opens the list with its actions');
    await a.go(path+'?deel=plan');
    check(await a.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&!c.querySelector('details')&&c.querySelector('li.open')?.checkVisibility()&&c.getBoundingClientRect().top<innerHeight/2`), 'phone: a past night\'s plan opens on the list, high on the page (J40)');
    await a.go(path+'?deel=gespeeld');
    check(await a.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&!c.querySelector('details')&&/1 van 2 klaar/.test(c.textContent)`), 'the Afronden part keeps the list open on a phone');
    const me = await api(a, '/api/me');
    execFileSync('sqlite3', [db, '.timeout 3000', `INSERT INTO media(workspace_id,day,part,event_id,uploader_id,kind,state,shared_at,name,size,created_at,updated_at)
      SELECT workspace_id,'${day}','avond',${id},id,'photo','ready',1,'zaal.jpg',64,1,1 FROM members WHERE id=${me.id}`]);
    await api(a, '/api/played', {day, kind:'repetitie', place:'De Loods', note:'', event:id, reviewed_performance:true, items:[{title:'Inspeelnummer'}]});
    await a.go(path+'?deel=opnames');
    check(await a.until(`const d=${fold};return d&&!d.open&&d.querySelector('summary').textContent.trim()==='Afgerond'`), 'phone: everything done reads Afgerond',
      await a.ev(`return document.getElementById('rnCheck')?.textContent`));
    await shot(a, 390, 'afronden-done', '#rnCheck');
    await a.size(1440, 900);
    await a.go(path+'?deel=opnames');
    check(await a.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&!c.querySelector('details')&&/Alles klaar/.test(c.textContent)`), 'wide: the list stays open');
    await shot(a, 1440, 'afronden-wide', '#rnSession');
  }

  // K24: a gig invites photos, but they never keep it open. Played logged:
  // Alles klaar, with the photo line as an optional extra.
  {
    const day = past(5);
    const {id} = await api(a, '/api/planner/events', {day, part:'avond', kind:'optreden', state:'bevestigd', start:'21:00', place:'Café De Hoek'});
    await api(a, '/api/played', {day, kind:'optreden', place:'Café De Hoek', note:'', event:id, reviewed_performance:true, items:[{title:'Opener'}]});
    await a.go('/opnames/sessie/n'+day+'_avond_'+id+'?deel=gespeeld');
    check(await a.until(`const c=document.querySelector('#rnCheck:not([hidden])');return c&&/Alles klaar/.test(c.textContent)&&/hoeft niet/.test(c.querySelector('li.opt')?.textContent??'')&&!!c.querySelector('li.opt [data-check-media]')`),
      'a gig without photos is wrapped up; adding them is offered, not required', await a.ev(`return document.getElementById('rnCheck')?.textContent`));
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
  await a.go(bookmark);
  check(await a.until("return !!document.querySelector('#rnSession [data-link-night]')&&rnRec.textContent.includes('Privéronde')"), 'loose recording offers Afspraak maken');
  await a.click('#rnSession [data-link-night]');
  check(await a.ev("return sessionForm.elements.day.disabled&&sessionForm.elements.part.disabled"), 'original day and part are fixed');
  await a.type('#sessionForm [name=place]', 'De Kade');
  await a.type('#sessionForm [name=time]', '20:15');
  await a.click('#sessionForm button[type=submit]');
  const event = await a.until(`return location.search.includes('deel=plan')&&document.querySelector('#rnSession .sessionInfo')?.textContent.includes('De Kade')&&
    Number(location.pathname.match(/n${day}_avond_(\\d+)$/)?.[1])`);
  check(event, 'converted recording opens the new appointment');
  const linked = await api(a, '/api/recordings/'+rec);
  check(linked.event===event&&linked.visibility==='private', 'same recording with a planner event, still private');
  await a.go(bookmark);
  check(await a.until(`return location.pathname.endsWith('/n${day}_avond_${event}')&&rnRec.textContent.includes('Privéronde')&&
    !document.querySelector('[data-link-night]')&&document.querySelector('#recAudio')?.paused!==false`), 'old bookmark follows the recording without autoplay');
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
  await a.go('/sessies');
  check(await a.until(`const rows=[...document.querySelectorAll('.snPast .snLine')].filter(e=>e.href.includes('n${rehearsal}_'));
    return rows.length===1 && rows[0].textContent.includes('1 liedje gespeeld · 1 opname')&&rows[0].querySelector('svg.snWave rect')&&rows[0].querySelector('.snChip')?.textContent==='Zomerregen'`),'one rehearsal with played count, matching audio, its waveform and its song');
  await a.click(`.snPast a[href*="${target}"]`);
  await a.until("return !!document.querySelector('#rnSession [data-discuss]')");
  await a.click('#rnSession a[href$="?deel=opnames"]');
  check(await a.until(`return rnRec.textContent.includes('Bandronde')&&!!document.querySelector('#rnSession a[href*="${target}?deel=plan"]')&&!document.querySelector('[data-link-night]')`),'appointment reaches separately uploaded audio and retains the plan');
  await a.go('/opnames/sessie/'+raw);
  check(await a.until(`return rnRec.textContent.includes('Bandronde')&&!!document.querySelector('#rnSession a[href*="${target}?deel=gespeeld"]')`),'old loose audio bookmark reaches wrap-up');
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
  await a.go('/opnames/sessie/'+raw);
  check(await a.until(`const n=document.querySelector('.rnight'),c=document.querySelector('#rnBody .rwave canvas'),t=document.querySelector('#rnBody .rtrans');
    return n&&n.classList.contains('rec-open')&&c&&c.offsetHeight>60&&t&&t.offsetHeight&&document.querySelector('#rnCheck:not([hidden])')`), 'phone: the recording opens first with its waveform and transport, Afronden at hand');
  await shot(a,390,'phone-wave','#rnRec');
  await a.size(1440,900);
  await a.go('/sessies');
  await a.until(`return document.querySelector('.snPast svg.snWave')`);
  if (process.env.E2E_SHOTS) await a.shot(process.env.E2E_SHOTS+'/sessions-timeline-1440.png');
  await a.size(390,844);
  await sleep(200);
  if (process.env.E2E_SHOTS) await a.shot(process.env.E2E_SHOTS+'/sessions-timeline-390.png');
  await a.size(1440,900);
  finish();
} catch (e) { finish(e) }
