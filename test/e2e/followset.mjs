// Two visible stage screens, one set. No shared login or external data.
import {page, check, finish, sleep} from './cdp.mjs';
const [base,invite,second]=process.argv.slice(2);
const add=(p,url,body)=>p.ev(`const r=await fetch('${url}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});if(!r.ok)throw Error('fixture '+r.status);return r.json()`);
const key=(p,k)=>p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
async function action(p,name){
  const sel='[data-set-action="'+name+'"]';
  if(!await p.until(`return !!document.querySelector('${sel}')`,7000))throw Error(name+' unavailable: '+await p.text('#setLead'));
  await p.click(sel);
}
async function shot(p,w,h,section){
  await p.size(w,h); await sleep(260);
  check(await p.until(`const st=document.querySelector('#stage'),el=st.querySelector('[data-seq="${section}"]'),r=el?.getBoundingClientRect(),box=st.getBoundingClientRect();return !!r&&r.top>=box.top&&r.top<box.bottom&&r.left>=0&&r.left<box.right`),'the same section remains visible '+w);
  check(await p.ev(`const top=document.querySelector('#stage').getBoundingClientRect().top;return document.querySelector('#stageStatus').getBoundingClientRect().bottom<=top`),'clock stays clear of the sheet '+w);
  check(await p.ev(`const bar=document.querySelector('#stageNav'),x=document.querySelector('#stageX'),b=document.querySelector('#setLead button');return bar.offsetWidth<=innerWidth&&x.getBoundingClientRect().right<=innerWidth&&b.getBoundingClientRect().left>=0&&b.getBoundingClientRect().right<=x.getBoundingClientRect().left+1`),'lead control and exit fit '+w);
  if(process.env.SHOTS)await p.shot(`${process.env.SHOTS}/follow-${w}.png`);
}
try {
  const a=await page(base),b=await page(base);
  for(const p of [a,b])await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});HTMLElement.prototype.requestFullscreen=async()=>{}`});
  await a.join(invite,'Lars');await b.join(second,'Pien');
  const first=await add(a,'/api/songs',{body:'Title: De steiger\n\n[Intro]\nG D\n'});
  const long=Array.from({length:28},(_,i)=>'[Ronde '+(i+1)+']\nG       D\nLangs het water '+(i+1)+'\nEm      C\nOnder de maan\n').join('\n');
  const song=await add(a,'/api/songs',{body:'Title: Havenlicht\n\n'+long});
  const set=await add(a,'/api/setlists',{name:'Op het water',items:[{song:first.id},{song:song.id}]});
  for(const p of [a,b]){
    await p.size(1440,900);
    await p.go('/setlijsten/'+set.id);
    await p.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
    await p.click('#lMain [data-a=playall]');
    check(await p.until(`return document.querySelector('#stageQ').textContent.startsWith('1/2')`),'on stage');
  }
  await action(a,'lead');
  check(await b.until(`return document.getElementById('setLead').textContent.includes('Lars leidt')`),'the other player sees Lars');
  await action(b,'follow');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stageQ').textContent.startsWith('2/2')`),'song turn reaches the follower');
  await b.click('#stageUp');
  const transpose=await b.text('#stageT');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stageP').textContent.startsWith('2/')`),'turn reaches the matching section');
  check(transpose===await b.text('#stageT') && transpose!==await a.text('#stageT'),'separate transpose');
  await key(b,'ArrowLeft');
  check(await b.until(`return document.getElementById('setLead').textContent.includes('Weer volgen')`),'manual turn pauses following');
  await action(b,'follow');
  check(await b.until(`return document.getElementById('stageP').textContent.startsWith('2/')`),'resume jumps back to the leader');
  const section=await a.ev(`return document.querySelector('#stage .ak-page[data-page="2"] [data-seq]').dataset.seq`);
  await shot(b,1440,900,section); await shot(b,1024,1366,section); await shot(b,390,844,section);
  await action(b,'take');
  check(await a.until(`return document.getElementById('setLead').textContent.includes('Pien leidt')`),'explicit takeover');
  await action(a,'follow');
  await b.click('#stageX');
  check(await a.until(`return !!document.querySelector('[data-set-action=lead]')`),'closing the leader releases the set');
  await a.ev(`Object.defineProperty(navigator,'onLine',{configurable:true,value:false})`);
  check(await a.until(`return document.getElementById('setLead').textContent.includes('Geen verbinding')`),'offline status without blocking the stage');
  await key(a,'ArrowLeft');
  check(await a.until(`return document.getElementById('stageP').textContent.startsWith('1/') || document.getElementById('stageQ').textContent.startsWith('1/2')`),'local controls still work');
  await a.click('#stageX');
  await a.ev(`Object.defineProperty(navigator,'onLine',{configurable:true,value:true})`);

  // The lead bar (17 Dec):
  // Pien, elsewhere in the app, sees that Lars leads and follows with one tap.
  await b.size(1440,900);
  await b.go('/liedjes/'+song.id);
  check(await b.until(`return document.getElementById('leadBar').hidden`),'no bar while nobody leads');
  await a.go('/setlijsten/'+set.id);
  await a.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
  await a.click('#lMain [data-a=playall]');
  await action(a,'lead');
  check(await b.until(`const l=document.getElementById('leadBar');return !l.hidden&&l.textContent.includes('Lars leidt')&&l.textContent.includes('Op het water')`),'elsewhere in the app: "Lars leidt Op het water"',await b.text('#leadBar'));
  check(await a.ev(`return document.getElementById('leadBar').hidden`),'the leader gets no bar');
  check(await b.until(`return document.querySelector('body > main').getBoundingClientRect().bottom<=leadBar.getBoundingClientRect().top`),'desktop: the page ends above the lead bar');
  if(process.env.SHOTS)await b.shot(`${process.env.SHOTS}/leadbar-1440.png`);
  await b.size(390,844); await sleep(250);
  check(await b.ev(`const r=document.getElementById('leadBar').getBoundingClientRect(),n=document.querySelector('nav.rail')?.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.width>0&&(!n||!n.height||r.bottom<=n.top+1)`),'phone: the bar fits above the tab bar');
  if(process.env.SHOTS)await b.shot(`${process.env.SHOTS}/leadbar-390.png`);
  // The actual lead notification, song and drawing tools share the edge.
  // Keep the toast visible across all resizes. tracksplay covers real loop messages.
  await b.until(`return document.querySelector('#sLinks [data-play]')`);
  await b.click('#sLinks [data-play]');
  await b.until(`return document.querySelector('#dkSrc [data-src=metro]')`);
  await b.click('#dkSrc [data-src=metro]');
  await b.click('#pInk');
  const shots=process.env.E2E_SHOTS||process.env.SHOTS;
  for(const mode of ['row','mini']){
    if(mode==='mini')await b.click('#dkMin');
    for(const [w,h] of [[390,844],[820,1180],[1024,768],[1440,900]]){
      await b.size(w,h);
      await b.ev(`const t=document.getElementById('toast');t.hidden=false;t.textContent='Opgeslagen.'`);
      await sleep(220);
      const rects=await b.ev(`const n=document.querySelector('nav.rail');
        return [document.querySelector('main'),${mode==='mini'?'recMini':'recNow'},inkBar,leadBar,...(innerWidth<=700?[n]:[]),document.getElementById('toast')].map(e=>{
          const {top,left,right,bottom,height}=e.getBoundingClientRect();return {top,left,right,bottom,height};
        })`);
      const toast=rects.pop(),main=rects.shift(),player=rects[0];
      check(!!toast.height&&toast.top>=0&&toast.bottom<=rects[0].top&&rects.every((r,i)=>r.height>0&&r.left>=0&&r.right<=w+1&&r.bottom<=h+1&&(!i||r.top>=rects[i-1].bottom-1)),mode+' separates ink, lead, player and navigation at '+w,rects);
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
  const before=await b.ev("return {url:location.href,history:history.length,body:document.getElementById('src').value}");
  await b.click('#leadBar [data-lb=follow]');
  check(await b.until(`return !document.getElementById('stage').hidden&&document.getElementById('setLead').textContent.includes('Volgt Lars')&&document.getElementById('stageQ').textContent.startsWith('2/2')`,9000),'Volgen opens the set on stage and follows Lars to his song',await b.text('#setLead'));
  check(await b.ev(`return document.getElementById('leadBar').hidden`),'no bar on the stage you follow');
  await b.click('#stageX');
  check(await b.until(`return !document.getElementById('leadBar').hidden`),'off stage again: the bar is back');
  check(await b.ev(`return location.href===${JSON.stringify(before.url)} && history.length===${before.history} && document.getElementById('src').value===${JSON.stringify(before.body)}`),'return to the same song without routing through the set editor');
  const paused = "return !leadBar.hidden && leadBar.textContent.includes('Weer volgen')";
  check(await b.until(paused),'closing Podium pauses the selected session');
  await b.go('/planner');
  check(await b.until(paused),'reload elsewhere restores the choice without auto-following');
  await key(a,'ArrowLeft');
  check(await a.until(`return stageQ.textContent.startsWith('1/2')`),'leader changes the song during the break');
  for(const [w,h] of [[1440,900],[390,844]]){
    await b.size(w,h); await sleep(220);
    check(await b.ev(`const r=leadBar.getBoundingClientRect();return stage.hidden&&location.pathname.endsWith('/planner')&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight`),'paused follower stays in Planner at '+w);
    if(shots)await b.shot(`${shots}/return-${w}.png`);
  }
  await b.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'))");
  check(await b.until("return leadBar.textContent.includes('Offline')&&leadBar.querySelector('[data-lb=follow]').disabled"),'offline never jumps into stale stage');
  await b.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))");
  check(await b.until(paused),'reconnection keeps the pause');
  // Simulate a slow set load. A new local action cancels a late jump.
  await b.ev(`const old=window.fetch;window.fetch=async (u,o)=>{
    if(String(u).endsWith('/setlists/${set.id}')){
      window.fetch=old;
      await new Promise(resolve=>window.releaseJoin=resolve);
    }
    return old(u,o);
  }`);
  await b.click('#leadBar [data-lb=follow]');
  check(await b.until('return !!window.releaseJoin'),'return is loading the saved set');
  await b.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.releaseJoin?.()");
  check(await b.until(paused),'new interaction cancels an outstanding return');
  await b.click('#leadBar [data-lb=follow]');
  check(await b.until("return !stage.hidden && setLead.textContent.includes('Volgt Lars') && stageQ.textContent.startsWith('1/2')",9000),'one tap catches up to the latest song');
  await action(b,'pause');
  check(await b.until("return setLead.textContent.includes('Weer volgen')"),'explicit pause on stage');
  await b.click('#stageX');
  check(await b.until(paused),'still paused after leaving this stage');
  await b.click('#leadBar [data-lb=x]');
  check(await b.until(`return document.getElementById('leadBar').hidden`),'× hides it');
  await a.click('#stageX');
  check(await b.ev(`return document.getElementById('leadBar').hidden`),'nobody leads: no bar');
  // A reload while someone leads: the bar comes from GET /api/live/sets.
  await a.click('#lMain [data-a=playall]'); await action(a,'lead');
  await b.go('/planner');
  check(await b.until(`return !document.getElementById('leadBar').hidden`,8000),'after a reload the bar is there at once');
  check(await b.ev("return !leadBar.textContent.includes('Weer volgen') && stage.hidden"),'new presentation by the same leader needs its own opt-in');
  await a.click('#stageX');
} catch(e){finish(e)}
finish();
