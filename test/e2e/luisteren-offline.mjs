// A fan keeps a cover and an original on their phone. Switch off the
// connection while the first plays and let the native player advance.
import { page, check, sleep, browserSend, sessionSend } from './cdp.mjs';
import { uploadRound } from './listenshots.mjs';

const req = (p,method,path,body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});
  if (!r.ok) throw Error(r.status+' on ${path}');return r.status===204?null:r.json()`);
const find = (p,sel) => p.until(`return !!document.querySelector(${JSON.stringify(sel)})`,10000);
const list = '[data-listen=lijst] ';
const keys = `const names=(await caches.keys()).filter(k=>k.startsWith('akkoord-listen-'));
 const paths=(await Promise.all(names.map(async n=>(await (await caches.open(n)).keys()).map(q=>new URL(q.url).pathname)))).flat();`;
export async function listenOffline(BASE,INV,FAN) {
  const A=await page(BASE), F=await page(BASE);
  await A.join(INV,'Robin');
  await F.join(FAN,'Merel');
  const fan=await req(F,'GET','/api/me');
  await req(A,'PUT','/api/members/'+fan.id+'/tier',{tier:'aanhang'});
  const src=await uploadRound(A,'Nachtbus');
  const done=await A.until(`const r=await (await fetch('/api/recordings/${src.id}')).json();return r.rlow&&r.proxy&&r.duration>11&&r`,30000);
  check(done?.rlow,'recording has both listening copies');
  const rec=await req(A,'PUT','/api/recordings/'+src.id,{name:src.name,day:src.day,part:'avond',state:'draft',duration:done.duration,rev:done.rev,
    chapters:[{start:0,end:5,title:'Hoek'},{start:5,end:11,title:'Rondje'}],skips:[]});
  await req(A,'POST','/api/recordings/'+src.id+'/publish',{rev:rec.rev});
  const takes=await A.until(`const l=(await (await fetch('/api/recordings')).json()).filter(r=>r.take&&r.rlow&&r.proxy);return l.length===2&&l`,30000);
  const post=async(i,title,own_work)=>req(A,'POST','/api/band/releases',{recording:takes[i].id,title,audience:'aanhang',own_work});
  const cover=await post(0,'Hoek',false), song=await post(1,'Rondje',true);
  await F.size(390,844);
  await F.go('/scene/luisteren');
  check(await F.until('return !!navigator.serviceWorker.controller'),'service worker ready');
  for(const x of [cover,song]) {
    const row=`[data-listen=nieuw] [data-release="${x.id}"] `;
    check(await find(F,row+'[data-ls-options]'),'release visible');
    await F.click(row+'[data-ls-options]');
    await F.click(row+'[data-save-release]');
    check(await find(F,list+`[data-release="${x.id}"]`),'saved to the private list');
  }
  check(await F.ev(`${keys}return paths.length===0&&!document.querySelector('${list}a[download]')`),'a normal save never caches audio or offers a download');
  await F.ev(`Object.defineProperty(navigator,'connection',{configurable:true,value:{effectiveType:'3g'}})`);
  await F.click(list+'[data-play-release]');
  check(await F.until(`const a=document.querySelector('#recAudio');return a.src.endsWith('/releases/${song.id}/audio?v=rlow')&&!a.paused&&a.currentTime>0`),'3G selects the low copy automatically');
  await F.click('#recNow [data-n=close]');
  for(const w of [1440,390]) {
    await F.size(w,w===390?844:900);
    await F.ev(`document.querySelector('[data-travel-all]').scrollIntoView({block:'center',behavior:'instant'})`);
    await sleep(220);
    check(await F.ev(`const b=document.querySelector('[data-travel-all]'),r=b.getBoundingClientRect();return r.height>=44&&r.left>=0&&r.right<=innerWidth&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`), 'save control is tappable at '+w);
    if(process.env.E2E_SHOTS) await F.shot(process.env.E2E_SHOTS+'/onderweg-'+w+'.png');
  }
  await F.click('[data-travel-all]');
  check(await F.until(`${keys}return paths.length===2&&names[0]==='akkoord-listen-${fan.account}'&&document.querySelector('[data-travel-play]')?.textContent.includes('(2)')`,15000),'both copies kept, including cover');
  await F.go('/scene/luisteren');
  check(await find(F,'[data-travel-play]:not([hidden])'),'copies available after reload');
  await F.click('[data-travel-play]');
  const starts=title=>F.until(`const a=document.querySelector('#recAudio');return a.src.startsWith('blob:')&&!a.paused&&a.currentTime>0&&navigator.mediaSession.metadata?.title==='${title}'`);
  check(await starts(song.title),'saved queue starts newest first');
  const sessions=new Map();
  const net=async offline=>{
    const cond={offline,latency:0,downloadThroughput:-1,uploadThroughput:-1};
    const {targetInfos}=await browserSend('Target.getTargets');
    for (const t of targetInfos.filter(t=>t.type==='service_worker'&&t.browserContextId===F.ctx&&t.url.startsWith(BASE))) {
      if (!sessions.has(t.targetId)) sessions.set(t.targetId,(await browserSend('Target.attachToTarget',{targetId:t.targetId,flatten:true})).sessionId);
      const sid=sessions.get(t.targetId);
      await sessionSend(sid,'Network.enable');
      await sessionSend(sid,'Network.emulateNetworkConditions',cond);
    }
    await F.send('Network.emulateNetworkConditions',cond);
  };
  await F.send('Network.enable');
  await net(true);
  check(await F.until(`try { await fetch('/api/scene/luisteren');return false } catch {return !navigator.onLine}`),'feed is unreachable');
  await F.ev(`const a=document.querySelector('#recAudio');a.currentTime=a.duration-.3`);
  check(await starts(cover.title),'native ended advances to cached cover in airplane mode');
  await F.click('#recNow [data-n=close]');
  await F.go('/b/'+fan.workspace.slug+'/scene/luisteren');
  check(await find(F,'#scListening [data-travel-play]')&&await F.ev(`return !document.querySelector('#scTabs')&&!(await caches.keys()).some(n=>n.startsWith('akkoord-data-member-'))`),'offline restart exposes only the player and no band data');
  await F.click('[data-travel-play]');
  check(await starts(song.title),'the fan can reopen the saved queue without a connection');
  await F.click('#recNow [data-n=close]');
  await req(A,'PUT','/api/band/releases/'+cover.id,{state:'withdrawn'});
  await net(false);
  check(await F.until(`${keys}return paths.length===1&&paths[0]==='/_listening/${song.id}'`,10000),'reconnect drops withdrawn cover');
  await req(A,'PUT','/api/band/releases/'+song.id,{state:'withdrawn'});
  await F.go('/agenda');
  check(await F.until(`${keys}return paths.length===0`,10000),'starting on a different page also rechecks saved tracks');
}
