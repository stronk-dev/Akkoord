// Real personal card, account recordings, authorized discovery and notices.
// The camera, media edges and delivery provider are synthetic.
import {execFileSync} from 'node:child_process';
import {page,check,finish} from './cdp.mjs';
import {fake} from './live-rtc.mjs';
const [base,invite,second,third,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const call=(p,method,url,body)=>p.ev(`const r=await fetch(${JSON.stringify(url)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const visible=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`,12000);
const front=p=>p.send('Page.bringToFront');
const choose=(p,key,value)=>p.ev(`const field=document.querySelector('.bc[open] [name=${key}]');field.value=${JSON.stringify(String(value))};field.dispatchEvent(new Event('change',{bubbles:true}))`);
const shot=async(p,name,w)=>{
  if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/livehome-${name}-${w}.png`);
};
const fit=(p,sel)=>p.ev(`const el=document.querySelector(${JSON.stringify(sel)}),r=el.getBoundingClientRect();
  return r.width>0&&r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`);
const onAir=async p=>{
  await p.click('.bc [data-start]');
  check(await p.until(`return !!document.querySelector('.bc-air .liveChat form input')?.offsetWidth&&window.edges.some(e=>e.host==='ingest.test'&&e.safe)`,26000),'live signal opens host chat');
  return Number(sql("SELECT max(id) FROM live_streams WHERE state='live'"));
};
const stop=async p=>{
  await front(p);
  await p.ev(`const b=document.querySelector('.bc-air [data-stop]');b.focus();b.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))`);
  check(await p.until(`return !document.querySelector('.bc-air[open]')`,10000),'holding stop ends the transmission');
};
const watch=async(p,id)=>{
  check(await p.until(`return location.pathname.endsWith('/live/${id}')&&window.edges.some(e=>e.host==='playback.test'&&e.safe&&e.token)&&!document.querySelector('#vLive [data-count]')`,12000),'the player has an authorized grant and no viewer count');
  check(await visible(p,'#vLive .liveChat form input')&&await fit(p,'#vLive .bc-stage'),'chat and player fit');
};
try{
  const host=await page(base),member=await page(base),fan=await page(base);
  for(const p of [host,member,fan]){
    await p.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
    await p.size(390,844);
  }
  await host.join(invite,'Noor');await member.join(second,'Bas');await fan.join(third,'Roos');
  await front(host);
  await host.go('/ik/muzikantkaart');
  check(await visible(host,'#mkOn:not(:checked)'),'card starts private');
  await host.ev(`const f=document.querySelector('#mkForm');f.name.value='Avondlicht';f.instruments.value='zang';f.dispatchEvent(new Event('input'))`);
  await host.click('#mkOn');await host.click('#mkForm .pri');
  await host.click('#mkTabs [data-mktab=eigenwerk]');
  check(await visible(host,'#mkPublic')&&!await host.ev(`return !!document.querySelector('#mkLive button')?.offsetWidth`),'no start control without live service');
  const card=(await call(host,'GET','/api/me/muzikantkaart')).j.card;
  const band=(await call(host,'GET','/api/me')).j.workspace.id;
  const channel='/scene/muzikanten/'+card.id,follow='/api/muzikanten/'+card.id+'/follow';
  check((await call(fan,'PUT',follow,{on:true})).status===200,'listener follows the card');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  check((await call(host,'POST','/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'local synthetic tenant connected');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");
  const ev=await call(host,'POST','/api/planner/events',{day:sql("SELECT date('now','localtime')"),kind:'repetitie',part:'avond',state:'bevestigd'});
  check(ev.status===201,'confirmed rehearsal created for today');

  await host.go('/ik');
  check(await visible(host,'#ovLive button')&&await fit(host,'#ovLive button'),'390: start in Ik');
  await host.click('#ovLive button');
  check(await visible(host,'.bc [data-start]:enabled')&&await host.ev(`const f=k=>document.querySelector('.bc [name='+k+']');
    return f('target').value==='0'&&f('target').options.length===2&&f('audience').value==='hub'&&!f('record').checked&&f('device').checked&&f('chat').checked&&!f('session')`),'card default, server audience, optional recording and no band session');
  await choose(host,'target',ev.j.id);
  check(await visible(host,'.bc [name=enabled]'),'disabled rehearsal offers its own settings');
  await host.click('.bc [name=enabled]');await host.click('.bc [data-start]');
  check(await host.until(`return !document.querySelector('.bc [name=enabled]')&&!!document.querySelector('.bc [data-start]:enabled')&&document.querySelector('.bc [name=target]').value==='${ev.j.id}'`),'saving opens that same event');
  await host.click('.bc [name=record]');
  check(await visible(host,'.bc [name=session]:checked'),'band rehearsal permits automatic association');
  await choose(host,'target',0);
  check(await host.until(`return !!document.querySelector('.bc [data-start]:enabled')&&!document.querySelector('.bc [name=session]')&&document.querySelector('.bc [name=audience]').value==='hub'`),'switching back forgets all session options');
  await choose(host,'audience','followers');await host.click('.bc [name=record]');
  check(await fit(host,'.bc .bc-layout')&&await fit(host,'.bc [name=target]')&&await fit(host,'.bc-footer'),'390: target, preview and start fit');
  await shot(host,'setup',390);
  const first=await onAir(host),url='/api/live/streams/'+first;
  check((await call(member,'GET',url)).status===404,'bandmate without a follow is excluded from a followers-only stream');
  await front(fan);
  await fan.go(channel);
  check(await visible(fan,`#mpLive a[href="/live/${first}"]`),'card offers this stream');
  await fan.go('/scene');
  check(await visible(fan,`#scLive a[href="/live/${first}"]`)&&await fit(fan,'#scLive a'),'Scene offers the same stream');
  check(await fan.ev(`const a=document.querySelector('#scLive a'),s=getComputedStyle(a);
    a.scrollIntoView({block:'center'});const r=a.getBoundingClientRect();
    return !!a.querySelector('.bc-play svg')&&r.height>=52&&s.textDecorationLine==='none'&&a.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`),'discovery is one full touch row with a play icon');
  await shot(fan,'scene',390);
  await fan.go('/scene/luisteren');
  check(await visible(fan,`#lsLive a[href="/live/${first}"]`),'Luisteren shares its live section with performances');
  await fan.go('/vandaag');await visible(fan,'#noticeBtn');await fan.click('#noticeBtn');
  check(await fan.until(`return [...document.querySelectorAll('.ntl button[data-n]')].filter(n=>n.textContent.includes('Avondlicht')&&n.textContent.includes('Kijken')).length===1`),'one live notice for the follower');
  await fan.ev(`[...document.querySelectorAll('.ntl button[data-n]')].find(n=>n.textContent.includes('Kijken')).click()`);
  await watch(fan,first);
  await call(fan,'PUT',follow,{on:false});
  check((await call(fan,'POST',url+'/play',{})).status===404&&!(await call(fan,'GET','/api/notices')).j.some(n=>n.page==='/live/'+first),'unfollowing removes the notice and prevents a new grant');
  await stop(host);
  const video=await host.until(`return (await (await fetch('/api/me/videos')).json()).items.find(v=>v.source_stream===${first}&&v.state==='ready')`,55000);
  check(video&&!video.shown,'recording reaches the private collection');
  check(await host.until(`const d=document.querySelector('.bc-after[open]');return d?.querySelector('[data-after=video]')?.href.endsWith('#video-${video.id}')&&d.querySelector('[data-after=audio]')?.href.includes('/ik/opnames#upload-')&&d.querySelector('[data-replay]')?.hidden`,25000),'personal video and device audio lead to the private account');
  check(await host.until(`return (await (await fetch('/api/me/opnames')).json()).recordings.some(r=>r.name.includes('Live gaan')&&r.state==='ready')`,25000),'device audio goes to the private account');
  check(!(await call(fan,'GET','/api/muzikanten/'+card.id)).j.videos?.length,'archiving never publishes the video');

  await host.size(1440,960);await member.size(1440,960);
  await host.go('/ik/muzikantkaart#eigenwerk');
  check(await visible(host,`#mkVideos [data-video-id="${video.id}"]`)&&await visible(host,'#mkLive button'),'1440: the card has the recording and a new start control');
  await host.click('#mkLive button');await visible(host,'.bc [data-start]:enabled');
  const restricted=await host.ev(`return document.querySelector('.bc [name=audience] option[value=public]').disabled`);
  if(restricted)check(await host.ev(`return /·/.test(document.querySelector('.bc [name=audience] option[value=public]').textContent)`),'public restriction is explained');
  else{
    await choose(host,'audience','public');
    check(await visible(host,'.bc [name=rights]')&&await visible(host,'.bc [data-start]:disabled'),'public requires rights confirmation');
  }
  await choose(host,'audience','band');
  check(await visible(host,'.bc [name=band]')&&await visible(host,'.bc [data-start]:disabled'),'no implicit audience band');
  await choose(host,'band',band);await host.click('.bc [name=device]');
  check(await visible(host,'.bc [data-start]:enabled')&&await fit(host,'.bc .bc-layout')&&await host.ev(`return document.querySelector('.bc [data-summary]').textContent.includes('Kaartband')`),'1440: explicit band shown in summary');
  await shot(host,'setup',1440);
  const next=await onAir(host);
  await front(member);await member.go(channel);
  check(await visible(member,`#mpLive a[href="/live/${next}"]`),'chosen band can watch without a follow');
  await member.click('#mpLive a');await watch(member,next);
  check((await call(fan,'GET','/api/live/streams/'+next)).status===404,'outside band cannot view');
  await stop(host);
  // The account owner can end a public replay without deleting the original.
  sql('UPDATE accounts SET probation_off=unixepoch() WHERE id=(SELECT min(id) FROM accounts)');
  await host.go('/ik/muzikantkaart#eigenwerk');await visible(host,'#mkLive button');
  await host.click('#mkLive button');await visible(host,'.bc [data-start]:enabled');
  await choose(host,'audience','public');
  check(await visible(host,'.bc [name=rights]')&&await visible(host,'.bc [data-start]:disabled'),'no public performance before the rights tick');
  await host.click('.bc [name=rights]');await host.click('.bc [name=device]');
  await host.click('.bc [name=record]');await choose(host,'replay','30d');
  const publicId=await onAir(host);
  await stop(host);
  const replay=await host.until(`return (await (await fetch('/api/me/videos')).json()).items.find(v=>v.source_stream===${publicId}&&v.state==='ready'&&v.can_public)`,55000);
  check(replay&&!replay.shown,'public replay is distinct from showing the archive on the card');
  check(await host.until(`const d=document.querySelector('.bc-after[open]');return d?.querySelector('[data-replay]')?.innerText.includes('30 dagen')&&d.innerText.includes('De chat blijft')&&d.querySelector('[data-after=video]')?.href.endsWith('#video-${replay.id}')`),'the public term, chat and exact hidden original appear together');
  await host.click('.bc-after [data-after=video]');
  const article=`#ownVideos [data-video-id="${replay.id}"]`,manage=article+' [data-archive-action=public]';
  check(await visible(host,manage),'private library offers management of this replay');
  await host.click(manage);
  check(await visible(host,'#archivePublic [data-revoke]')&&!await host.ev(`return !!document.querySelector('#archivePublic [data-publish]')`),'no band publication of a personal performance');
  const replayPath=await host.until(`return document.querySelector('#archivePublic [data-view]')?.getAttribute('href')`,19000);
  check(!!replayPath,'owner receives a playback link');
  await host.click('#archivePublic [data-revoke]');
  check(await host.until(`return !document.querySelector('#archivePublic [data-revoke]')`),'withdraw replay');
  await host.click('#archivePublic [data-close]');
  check(await host.until(`return !!document.querySelector('${article}')&&!document.querySelector('${manage}')`),'original remains in the library after withdrawal');
  check((await call(fan,'GET','/api'+replayPath)).status===404,'withdrawn replay link no longer resolves');

  // Warn performers before RSVP. Another organiser can stop an active jam.
  const jam=(await call(host,'POST','/api/planner/events',{day:sql("SELECT date('now','localtime')"),kind:'optreden',part:'middag',state:'bevestigd',start:'15:00'})).j.id;
  check((await call(host,'PUT','/api/scene/events/'+jam,{visibility:'hub',kind:'jam',region:'utrecht',instruments:{bas:1}})).status===200,'open jam on Scene');
  check((await call(host,'PUT','/api/live/events/'+jam,{enabled:true,rev:0,audience:'hub',chat:true,record:true})).status===200,'organiser schedules live and recording');
  await front(fan);await fan.go('/scene/'+jam);
  check(await visible(fan,'#scMine [data-live-notice]')&&await fan.ev(`const n=document.querySelector('#scMine [data-live-notice]');return n.textContent.includes('opgenomen')&&n.getBoundingClientRect().bottom<=document.querySelector('#scRsvp').getBoundingClientRect().top+1`),'390: recording notice precedes participation');
  await fan.ev(`document.querySelector('#scMine').scrollIntoView({block:'center'})`);
  await shot(fan,'jam',390);
  await front(host);await host.go('/scene/'+jam);
  check(await visible(host,'#scEvent [data-bc=open]'),'organiser starts from the event on Scene');
  await host.click('#scEvent [data-bc=open]');await visible(host,'.bc [name=notice]');
  await host.click('.bc [name=notice]');await host.click('.bc [name=device]');
  const activeJam=await onAir(host);
  await front(fan);await fan.go('/scene/'+jam);
  check(await visible(fan,'#scEvent .bc-event a'),'the visitor can watch from the event');
  await fan.click('#scEvent .bc-event a');await watch(fan,activeJam);
  check(!await fan.ev(`return !!document.querySelector('#vLive [data-emergency]')?.offsetWidth`)&&(await call(fan,'POST','/api/live/streams/'+activeJam+'/stop',{})).status===404,'ordinary viewer has no stop authority');
  await front(member);await member.go('/scene/'+jam);
  await visible(member,'#scEvent .bc-event a');await member.click('#scEvent .bc-event a');
  check(await visible(member,'#vLive [data-emergency]')&&await fit(member,'#vLive [data-emergency]'),'1440: co-organiser has an emergency stop');
  await member.click('#vLive [data-emergency]');await visible(member,'dialog.dlg[open] [value=ok]');
  await member.click('dialog.dlg[open] [value=ok]');
  await front(host);
  check(await host.until(`return !document.querySelector('.bc-air[open]')`,17000),'streamer stops after organiser action');
  finish();
}catch(e){finish(e)}
