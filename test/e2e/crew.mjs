import { regularCrew } from './crewstanding.mjs';
// An outside musician uses an assignment link. Nothing changes in either
// membership, and losing the assignment closes access on an open device.
import { page, check, finish, sleep } from './cdp.mjs';
const shots=process.env.E2E_SHOTS || process.env.SHOTS;
const [base, hostInvite, guestInvite] = process.argv.slice(2);
const action = a => '[data-crew="'+a+'"]';
async function wait(p, selector) {
  if (!await p.until(`return !!document.querySelector(${JSON.stringify(selector)})`)) {
    throw Error(selector+' missing, '+await p.ev("return document.querySelector('#crewDialog')?.innerText || document.body.innerText.slice(0,320)"));
  }
}
async function press(p,a) { await wait(p,action(a)); await p.click(action(a)) }
async function capture(p,name) {
  for (const [w,h] of [[1440,900],[390,844]]) {
    await p.size(w,h);
    await sleep(220);
    const fit = await p.ev(`const d=document.querySelector('#crewDialog'), b=d.querySelector('[data-crew=close]').getBoundingClientRect();
      return d.scrollWidth<=d.clientWidth+1&&b.top>=0&&b.right<=innerWidth&&b.bottom<innerHeight&&document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)?.closest('[data-crew=close]')!=null`);
    check(fit, name+' fits and close remains reachable at '+w);
    if (shots) await p.shot(shots+'/crew-'+name+'-'+w+'.png');
  }
}
async function overview(p, state) {
  await p.go('/ik');
  await wait(p,'#ikCrew');
  for(const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h);
    const fit=await p.ev(`const b=document.querySelector('#ikCrew');b.scrollIntoView({block:'center'});
      const r=b.getBoundingClientRect();return b.offsetWidth&&b.innerText.includes('Mijn taken')&&
        b.innerText.includes('${state==='empty'?'Bij optredens':'Bevestigd · 1'}')&&
        b.scrollWidth<=b.clientWidth+1&&r.height>=44&&r.right<=innerWidth&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`);
    check(fit, `${w}: Mijn taken is a reachable row (${state})`);
    if(shots)await p.shot(`${shots}/crew-row-${state}-${w}.png`);
    await p.click('#ikCrew');
    check(await p.until(`return document.querySelector('#crewBody')?.innerText.includes('${state==='empty'?'Je hebt op dit moment geen taken.':'Daan bij de bar'}')`),w+': personal task board '+state);
    await press(p,'close');
    check(await p.until(`return document.activeElement?.id==='ikCrew'`),w+': focus back on Mijn taken');
  }
}
try {
  const h=await page(base), g=await page(base);
  await g.join(guestInvite,'Noor');
  await overview(g,'empty');
  await h.join(hostInvite,'Jules');
  await h.size(1440,900);
  const day = new Date(Date.now()+4*864e5).toISOString().slice(0,10);
  const event=await h.ev(`const r=await fetch('/api/planner/events',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify({day:'${day}',part:'avond',state:'bevestigd',kind:'optreden',place:'De Kelder',start:'20:30',details:{doors:'20:00',soundcheck:'17:45',contact:'Andere persoon',phone:'05990000'}})});return r.json()`);
  const planner='/planner/'+day.slice(0,7)+'?event='+event.id;
  await h.go(planner);
  const btn='[data-crew-event="'+event.id+'"]';
  await wait(h,btn); await h.click(btn);
  await press(h,'create');
  await h.type('#crewRole','sound');
  await h.type('#crewBrief','Meld je bij de zijingang. De mengtafel staat achter in de zaal.');
  await h.type('#crewContact','Daan bij de bar');
  await capture(h,'create');
  await press(h,'save');
  await press(h,'invite');
  await wait(h,'#crewLink');
  const link=await h.ev("return document.querySelector('#crewLink').value");
  check(link.startsWith(base+'/ik#crew='),'link uses only a fragment');
  const signedOut=await page(base);
  await signedOut.go(link.slice(base.length));
  check(await signedOut.ev("return !!document.querySelector('#loginCard[open] #loginScene') && !document.body.innerText.includes('De Kelder') && !document.querySelector('#crewDialog')"), 'signed out sees login only');
  await signedOut.closeTab();
  await g.go(link.slice(base.length));
  await wait(g,action('apply'));
  check(await g.ev("return !location.hash && !document.body.innerText.includes('Daan bij de bar')"),'preview removes the fragment and withholds contact');
  await press(g,'apply');
  await wait(g,action('withdraw'));
  const id=await g.ev("return document.querySelector('[data-crew-job]').dataset.crewJob");
  check(!(await g.text('#crewDialog')).includes('Daan bij de bar'),'pending sees no handover');
  await h.go(planner+'&crew='+id);
  await wait(h,action('accept'));
  check((await h.text('#crewDialog')).includes('Noor'),'host identifies applicant on deep link');
  await capture(h,'host');
  await press(h,'accept');
  await wait(h,action('remove'));
  await overview(g,'confirmed');
  await g.go('/vandaag');
  check(await g.until(`const a=document.querySelector('#vToday.active a[data-kind=crew]');return !!a?.offsetWidth&&a.innerText.includes('Geluid')&&a.href.endsWith('/ik?crew=${id}')`),'Vandaag names the confirmed role and points to its task');
  await g.click('#vToday.active a[data-kind=crew]');
  check(await g.until(`return location.pathname.endsWith('/ik')&&document.querySelector('#ikCrew')&&document.activeElement?.dataset.crewJob==='${id}'`),'Te doen focuses the selected assignment in Mijn taken');
  await wait(g,'.crewBrief');
  const handover=await g.text('#crewDialog');
  check(handover.includes('Daan bij de bar') && handover.includes('17:45') && !handover.includes('Andere persoon') && !handover.includes('05990000'),'confirmed helper sees selected contact and times only',handover);
  await capture(g,'helper');
  check(await g.ev(`return (await (await fetch('/api/bands')).json()).length===1 && !JSON.stringify(localStorage).includes('Daan bij de bar')`),'no new membership or browser storage');
  await g.ev("window.dispatchEvent(new Event('offline'))");
  check(await g.ev("return !document.querySelector('#crewDialog')"),'losing connectivity clears sensitive content');
  await g.go('/ik?crew='+id);
  await wait(g,'.crewBrief');
  await h.send('Page.bringToFront');
  check(await h.ev(`const r=await fetch('/api/planner/events/${event.id}',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify({rev:${event.rev},day:'${day}',part:'avond',kind:'optreden',place:'De Kelder',start:'21:15'})});return r.ok`),'move the gig after confirmation');
  await g.go('/ik');
  await g.click('#noticeBtn');
  const moved=`[...document.querySelectorAll('.ntl [data-n]')].find(b=>b.textContent.includes('21:15'))`;
  check(await g.until(`return !!${moved}`), 'the outside helper receives the new time in the bell');
  await g.ev(`${moved}.click()`);
  await wait(g,'.crewBrief');
  check((await g.text('#crewDialog')).includes('Daan bij de bar')&&(await g.text('#crewDialog')).includes('21:15'),'the move keeps the helper and reopens the updated assignment');
  await h.send('Page.bringToFront');
  await h.go(planner+'&crew='+id);
  await wait(h,action('remove'));
  // Removing a helper asks in the app's own dialog (K14), never the browser's confirm.
  await h.ev("window.confirm=()=>{throw new Error('native confirm')}");
  await press(h,'remove');
  check(await h.until("const t=document.querySelector('dialog.dlg[open]:not(#crewDialog)')?.textContent||'';return t.includes('van de taak halen?')&&t.includes('toegang')"),'removing a helper asks in the app dialog and says access ends');
  await h.ev("document.querySelector('dialog.dlg[open]:not(#crewDialog) .pri').click()");
  check(await h.until("return document.getElementById('crewMessage')?.textContent.includes('weer open')"),'host can reopen the task');
  await g.send('Page.bringToFront');
  check(await g.until("return document.getElementById('crewBody')?.innerText.length>0 && !document.querySelector('.crewBrief')"),'returning guest loses access');
  await g.go(link.slice(base.length));
  check(await g.until("return document.getElementById('crewBody')?.textContent.includes('ongeldig')"),'consumed link cannot be used to sign up again');
  await regularCrew({base,h,g,day,wait,press,capture});
  finish();
} catch(e) { finish(e) }
