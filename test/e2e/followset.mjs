// Two independent members, plus a second device. Start in an empty band.
import {page, check, finish, sleep} from './cdp.mjs';
const [base,invite,second]=process.argv.slice(2);
const add=(p,url,body)=>p.ev(`const r=await fetch('${url}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});if(!r.ok)throw Error('fixture '+r.status);return r.json()`);
const key=(p,k)=>p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
const shots=process.env.E2E_SHOTS||process.env.SHOTS;
const nav=(p,path)=>p.ev(`history.pushState(null,'',${JSON.stringify(path)});dispatchEvent(new PopStateEvent('popstate'))`);
const at=(p,path)=>p.until(`return location.pathname.endsWith(${JSON.stringify(path)})`);
const status=(p,txt)=>p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && (samen.textContent.includes(${JSON.stringify(txt)})||(!samenResume.hidden&&samenResume.textContent.includes(${JSON.stringify(txt)})))`);
async function action(p,name){
  if(name==='Weer volgen'){await p.click('#samenResume');return}
  if(!await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'"))throw Error('control unavailable '+await p.text('#samen'));
  await p.click('#samen');
  const ok=await p.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`);
  if(!ok)throw Error(name+' unavailable: '+await p.ev("return document.querySelector('.ctx')?.innerText+' '+samen.textContent"));
}
async function shot(p,w,h,section){
  await p.size(w,h); await sleep(260);
  check(await p.until(`const st=document.querySelector('#stage'),el=st.querySelector('[data-seq="${section}"]'),r=el?.getBoundingClientRect(),box=st.getBoundingClientRect();return !!r&&r.top>=box.top&&r.top<box.bottom&&r.left>=0&&r.left<box.right`),'the same section remains visible '+w);
  check(await p.ev(`const top=document.querySelector('#stage').getBoundingClientRect().top;return document.querySelector('#stageStatus').getBoundingClientRect().bottom<=top`),'clock stays clear of the sheet '+w);
  check(await p.ev(`const bar=document.querySelector('#stageNav'),x=document.querySelector('#stageX'),b=document.querySelector('#samen');return bar.offsetWidth<=innerWidth&&x.getBoundingClientRect().right<=innerWidth&&b.getBoundingClientRect().left>=0&&b.getBoundingClientRect().right<=x.getBoundingClientRect().left+1`),'lead control and exit fit '+w);
  if(shots)await p.shot(`${shots}/follow-${w}.png`);
}
try {
  const a=await page(base),b=await page(base);
  for(const p of [a,b])await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});HTMLElement.prototype.requestFullscreen=async()=>{}`});
  await a.join(invite,'Lars');await b.join(second,'Pien');
  await a.size(1440,900);await b.size(390,844);
  await a.go('/planner');await b.go('/liedjes');
  const c=await b.newTab();
  await c.send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(Document.prototype,'hidden',{get:()=>false})"});
  await c.go('/setlijsten');
  check(await a.ev("return !(await (await fetch('/api/setlists')).json()).length && !(await (await fetch('/api/songs')).json()).length"),'empty rehearsal');
  await action(a,'Sessie starten');
  check(await status(a,'Jij leidt · Planner'),'starts in Planner');
  check(await status(b,'Lars leidt')&&await at(b,'/liedjes'),'invitation leaves phone alone');
  const initial=await b.ev("return history.length");
  await b.ev(`window.visits=[];const old=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('seen=1'))window.visits.push(u);return old(u,o)}`);
  await action(b,'Volgen');
  check(await at(b,'/planner')&&await status(b,'Volgt Lars'),'follows before a set or song exists');
  check(await at(c,'/setlijsten'),'another device is not enrolled');
  await action(c,'Volgen');
  check(await at(c,'/planner'),'second device opts in');
  if(shots){await a.shot(shots+'/samen-1440.png');await b.shot(shots+'/samen-390.png')}
  const event=await add(a,'/api/planner/events',{day:'2026-12-17',part:'avond',kind:'repetitie',start:'20:00',place:'Haven'});
  await nav(a,'/planner/2026-12');
  check(await at(b,'/planner/2026-12'),'calendar month');
  await a.until(`return !!document.querySelector('#plGrid [data-day="2026-12-17"]')`);
  await a.click('#plGrid [data-day="2026-12-17"]');
  check(await b.until(`return !insp.hidden && location.search.includes('dag=2026-12-17')`),'opening a day shares its read view');
  check(await b.ev('return !visits.length'),'following never marks the calendar seen');
  await a.click('#inspX');
  check(await b.until("return insp.hidden && !location.search"),'closing day shares the month again');
  await nav(a,'/repetitie/'+event.id);
  check(await at(b,'/repetitie/'+event.id),'opens rehearsal');
  await nav(b,'/grepen');
  check(await status(b,'Weer volgen'),'local visit pauses one device');
  await action(a,'Privé kijken');await nav(a,'/band/leden');await sleep(330);
  check(await at(c,'/repetitie/'+event.id)&&await status(a,'Privé'),'leader can hold a shared view');
  await action(a,'Verder leiden');
  check(await at(c,'/band/leden')&&await at(b,'/grepen'),'live device follows, paused device stays');
  await nav(a,'/ik/privacy');await sleep(350);
  check(await at(c,'/band/leden')&&await status(a,'Privé'),'personal detour stays local');
  await nav(a,'/opnames');
  check(await at(c,'/opnames'),'next shared view follows automatically');
  await action(b,'Weer volgen');
  check(await at(b,'/opnames')&&await status(b,'Volgt Lars'),'latest view after independent pause');
  const rec=await a.ev(`const headers={'Content-Type':'application/json','X-Akkoord':'1'};
    const r=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Test',day:'2026-12-17',size:128})})).json();
    const data=new Uint8Array(128);data.set([73,68,51,4]);
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers,body:data});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers});return r.id`);
  await nav(a,'/opnames/'+rec);await sleep(420);
  check(await at(b,'/opnames')&&await status(a,'Privé'),'private round stays local');
  await nav(a,'/planner/2026-12');
  check(await at(b,'/planner/2026-12'),'explicit month');
  await a.ev(`const r=await fetch('/api/recordings/${rec}/share',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:'{"band":true}'});if(!r.ok)throw Error('share '+r.status)`);
  await b.ev(`window.seen=[];const old=window.fetch;window.fetch=(u,o)=>{if(String(u).endsWith('/seen'))window.seen.push(u);return old(u,o)}`);
  await nav(a,'/opnames/'+rec);
  check(await at(b,'/opnames/'+rec),'shared recording opens');
  await sleep(350);
  check(await b.ev("return !seen.length && ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'no read receipt or playback');
  await a.ev('history.back()');
  check(await at(b,'/planner/2026-12'),'Back follows leader');
  await c.closeTab();
  const first=await add(a,'/api/songs',{body:'Title: De steiger\n\n[Intro]\nG D\n'});
  const long=Array.from({length:28},(_,i)=>'[Ronde '+(i+1)+']\nG       D\nLangs het water '+(i+1)+'\nEm      C\nOnder de maan\n').join('\n');
  const song=await add(a,'/api/songs',{body:'Title: Havenlicht\n\n'+long});
  const set=await add(a,'/api/setlists',{name:'Op het water',items:[{song:first.id},{song:song.id}]});
  await nav(a,'/liedjes/'+first.id);
  check(await at(b,'/liedjes/'+first.id)&&await b.until("return src.value.includes('De steiger')"),'opens the band sheet');
  check(await b.ev('return history.length==='+ (initial+1)),'only local exploration adds history');
  await b.ev("const dialog=document.createElement('dialog');dialog.id='localWork';document.body.append(dialog);dialog.showModal()");
  await nav(a,'/band/leden');
  check(await status(b,'Weer volgen')&&await at(b,'/liedjes/'+first.id),'blocking dialog pauses incoming visits');
  await b.ev("localWork.close();localWork.remove()");
  await nav(a,'/liedjes/'+first.id);
  await a.until("return src.value.includes('De steiger')");
  await sleep(230);
  await action(b,'Weer volgen');
  check(await status(b,'Volgt Lars'),'caught up after finishing local work');
  await a.click('#sStage');await sleep(260);
  check(await b.ev('return stage.hidden'),'Podium stays a local preference');
  await a.click('#stageX');
  check(await status(a,'Jij leidt')&&await status(b,'Volgt Lars'),'closing Podium preserves session');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'explicit stop clears followers');
  for(const p of [a,b]){
    await p.size(1440,900);
    await p.go('/setlijsten/'+set.id);
    await p.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
    await p.click('#lMain [data-a=playall]');
    check(await p.until(`return document.querySelector('#stageQ').textContent.startsWith('1/2')`),'on stage');
  }
  await action(a,'Sessie starten');
  check(await b.until(`return document.getElementById('samen').textContent.includes('Lars leidt')`),'the other player sees Lars');
  await action(b,'Volgen');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stageQ').textContent.startsWith('2/2')`),'song turn reaches the follower');
  await b.click('#stageUp');
  const transpose=await b.text('#stageT');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stageP').textContent.startsWith('2/')`),'turn reaches the matching section');
  check(transpose===await b.text('#stageT') && transpose!==await a.text('#stageT'),'separate transpose');
  await key(b,'ArrowLeft');
  check(await status(b,'Weer volgen'),'manual turn pauses following');
  await action(b,'Weer volgen');
  check(await b.until(`return document.getElementById('stageP').textContent.startsWith('2/')`),'resume jumps back to the leader');
  const section=await a.ev(`return document.querySelector('#stage .ak-page[data-page="2"] [data-seq]').dataset.seq`);
  await shot(b,1440,900,section); await shot(b,1024,1366,section); await shot(b,390,844,section);
  await action(b,'Overnemen');
  check(await status(a,'Pien leidt'),'explicit takeover requires fresh opt-in');
  await action(a,'Volgen');
  check(await status(a,'Volgt Pien'),'former leader joins');
  await b.click('#stageX');
  check(await a.until(`return stage.hidden&&location.pathname.endsWith('/setlijsten/${set.id}')`)&&await status(b,'Jij leidt'),'closing leader stage shares underlying set');
  await action(b,'Stoppen');
  check(await status(a,'Samen'),'stopped');
  await b.size(1440,900);
  await b.go('/liedjes/'+song.id);
  await a.click('#lMain [data-a=playall]');
  await action(a,'Sessie starten');
  check(await status(b,'Lars leidt'),'invitation on a song');
  check(await b.ev(`return !document.querySelector('#leadBar,#setLead') && !!document.querySelector('.top #samen')`),'only the shell control');
  await b.until(`return document.querySelector('#sLinks [data-play]')`);
  await b.click('#sLinks [data-play]');
  await b.until(`return document.querySelector('#dkSrc [data-src=metro]')`);
  await b.click('#dkSrc [data-src=metro]');
  await b.click('#pInk');
  for(const mode of ['row','mini']){
    if(mode==='mini')await b.click('#dkMin');
    for(const [w,h] of [[390,844],[820,1180],[1024,768],[1440,900]]){
      await b.size(w,h);
      await b.ev(`const t=document.getElementById('toast');t.hidden=false;t.textContent='Opgeslagen.'`);
      await sleep(220);
      const rects=await b.ev(`const n=document.querySelector('nav.rail');
        return [document.querySelector('main'),${mode==='mini'?'recMini':'recNow'},inkBar,...(innerWidth<=700?[n]:[]),document.getElementById('toast')].map(e=>{
          const {top,left,right,bottom,height}=e.getBoundingClientRect();return {top,left,right,bottom,height};
        })`);
      const toast=rects.pop(),main=rects.shift(),player=rects[0];
      check(!!toast.height&&toast.top>=0&&toast.bottom<=rects[0].top&&rects.every((r,i)=>r.height>0&&r.left>=0&&r.right<=w+1&&r.bottom<=h+1&&(!i||r.top>=rects[i-1].bottom-1)),mode+' separates ink, player and navigation at '+w,rects);
      check(main.height>0&&main.bottom<=rects[1].top+1&&main.bottom>=player.bottom-1,mode+' reserves only docked controls at '+w,{main,rects});
      if(mode==='row'&&w===390)check(player.height<=72,'one-row phone player with both toolbars',player);
      if(shots)await b.shot(`${shots}/bottom-${mode}-${w}.png`);
    }
  }
  await b.ev("document.getElementById('toast').hidden=true");
  await b.click('#inkBar [data-a=close]');
  await b.click('#recMini [data-m=x]');
  await b.size(1440,900);
  await key(a,'ArrowRight');
  await action(b,'Volgen');
  check(await status(b,'Volgt Lars')&&await b.ev('return stage.hidden'),'set slot follows on the ordinary sheet');
  await action(b,'Pauzeren');
  const paused="return !samenResume.hidden";
  await b.go('/planner');
  check(await b.until(paused),'reload restores only a paused choice');
  await key(a,'ArrowLeft');
  check(await a.until("return stageQ.textContent.startsWith('1/2')"),'leader changes song');
  for(const [w,h] of [[1440,900],[390,844]]){
    await b.size(w,h); await sleep(220);
    check(await b.ev(`const r=samenGroup.getBoundingClientRect();return stage.hidden&&location.pathname.endsWith('/planner')&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight&&document.querySelector('.top').scrollWidth<=innerWidth+1`),'paused in Planner at '+w);
    if(shots)await b.shot(`${shots}/return-${w}.png`);
  }
  await b.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'))");
  check(await status(b,'Offline'),'offline keeps local view');
  await b.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))");
  check(await b.until(paused),'reconnection keeps the pause');
  await b.ev(`const old=window.fetch;window.fetch=async (u,o)=>{
    if(String(u).endsWith('/setlists/${set.id}')){
      window.fetch=old;
      await new Promise(resolve=>window.releaseJoin=resolve);
    }
    return old(u,o);
  }`);
  await action(b,'Weer volgen');
  check(await b.until('return !!window.releaseJoin'),'loading saved set');
  await b.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.releaseJoin?.()");
  check(await b.until(paused)&&await at(b,'/planner'),'interaction cancels pending return');
  await action(b,'Weer volgen');
  check(await at(b,'/liedjes/'+first.id)&&await status(b,'Volgt Lars'),'one tap to latest slot');
  await action(b,'Loslaten');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'left the session');
  await action(a,'Sessie starten');
  await b.go('/planner');
  check(await status(b,'Lars leidt')&&await at(b,'/planner'),'reload sees invitation without automatic movement');
  await action(a,'Stoppen');
  await a.click('#stageX');
} catch(e){finish(e)}
finish();
