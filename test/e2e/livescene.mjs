// An event and a musician go live at the same time. Only one is followed.
// All list, follow, notification, archive and revocation checks use real routes.
import {execFileSync} from 'node:child_process';
import {page,check,finish} from './cdp.mjs';
import {fake} from './live-rtc.mjs';
const [base,bandInvite,artistInvite,listenerInvite,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const call=(p,method,path,body)=>p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});
  if(!r.ok)throw Error('${method} '+r.status);return r.json().catch(()=>null)`);
const visible=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`,12000);
const target=(p,sel)=>p.ev(`const el=document.querySelector(${JSON.stringify(sel)});el.scrollIntoView({block:'center'});
  const r=el.getBoundingClientRect();
  return r.width>=44&&r.height>=44&&r.left>=-1&&r.right<=innerWidth+1&&el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))&&document.documentElement.scrollWidth<=innerWidth+1`);
const shot=async(p,name,w)=>{
  if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/livescene-${name}-${w}.png`);
};
const live=async(p,body)=>{
  const {id}=await call(p,'POST','/api/live/streams',body);
  check(await p.until(`return (await (await fetch('/api/live/streams/${id}')).json()).state==='live'`,23000),'broadcast reaches its first signal');
  return id;
};
const stream=(id)=>`a[href="/live/${id}"]`;
try{
  const host=await page(base),artist=await page(base),listener=await page(base);
  await listener.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await host.join(bandInvite,'Noor');await artist.join(artistInvite,'Ari');await listener.join(listenerInvite,'Sam');
  const band=(await call(host,'GET','/api/me')).workspace.id;
  const bandPage='/scene/bands/'+band;
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  await call(host,'POST','/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true});
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'; UPDATE accounts SET probation_off=unixepoch()");
  await call(artist,'PUT','/api/me/muzikantkaart',{on:true,name:'Avondlicht',region:'utrecht',instruments:['bas']});
  const card=(await call(artist,'GET','/api/me/muzikantkaart')).card.id;
  await call(host,'PUT','/api/directory/profile',{listed:true,city:'Utrecht'});
  await call(host,'PUT','/api/band/page',{region:'utrecht',public:{on:true,gigs:true}});
  const day=sql("SELECT date('now','localtime')");
  const {id}=await call(host,'POST','/api/planner/events',{day,part:'avond',start:'22:00',state:'bevestigd',kind:'optreden'});
  await call(host,'PUT','/api/scene/events/'+id,{visibility:'hub',kind:'jam',region:'utrecht',address:'Kade 12',blurb:'Open podium',instruments:{bas:2},public:true});
  await call(host,'PUT','/api/live/events/'+id,{enabled:true,audience:'public',record:true,replay:'30d'});
  await listener.size(390,844);await listener.go(bandPage);
  const reminder='#tCardLive [data-live-remind]';
  check(await visible(listener,reminder)&&await target(listener,reminder)&&(await listener.text('#tCardLive')).includes('volgen'),'390: a reminder explains the follow before opting in');
  await shot(listener,'upcoming',390);
  await listener.click(reminder);
  check(await listener.until(`return !!document.querySelector('#tCardFollow [aria-pressed=true]')&&!document.querySelector('${reminder}')&&document.querySelector('#tCardLive').textContent.includes('melding')`),'the regular follow button and reminder agree');

  const show=await live(host,{event:id,audience:'public',record:true,replay:'30d',rights:true,notice:true});
  const home=await live(artist,{audience:'hub'});
  const notice=(await call(listener,'GET','/api/notices')).filter(n=>n.kind==='scene-live'&&n.what==='broadcast');
  check(notice.length===1&&notice[0].page==='/live/'+show&&notice[0].alert?.kind==='volgen','only the followed band has a bell row and an opt-in device alert');
  const slot=`[data-event-live="${id}"]`;
  for(const [w,h] of [[390,844],[1440,960]]){
    await listener.size(w,h);
    await listener.go('/scene');
    check(await visible(listener,'#scLive '+stream(show))&&await listener.ev(`return document.querySelectorAll('#scLive a').length===1&&document.querySelector('#scLive h2').textContent.includes('wie je volgt')`),w+' Voor jou shows only the followed band');
    await listener.go('/scene/luisteren');
    check(await visible(listener,'#lsLive '+stream(home))&&await target(listener,'#lsLive '+stream(show)),w+' both streams are reachable in Luisteren');
    check(await listener.ev(`const rows=[...document.querySelectorAll('#lsLive a')];return rows.map(a=>a.getAttribute('href')).join(',')==='/live/${show},/live/${home}'&&rows[1].textContent.includes('Avondlicht')`),w+' followed first, then the musician even when the latter started later');
    await shot(listener,'listening',w);
    await listener.go('/scene/spelen');
    check(await visible(listener,slot+' '+stream(show))&&await target(listener,slot+' '+stream(show)),w+' Spelen shows the play action on the matching event');
    await shot(listener,'agenda',w);
    await listener.go('/scene/muzikanten/'+card);
    check(await visible(listener,'#mpLive '+stream(home))&&await target(listener,'#mpLive '+stream(home)),w+' watch on a musician card');
    await listener.go(bandPage);
    check(await visible(listener,'#tCardLive '+stream(show))&&await target(listener,'#tCardLive '+stream(show)),w+' the broadcast replaces the reminder');
    await listener.click('#tCardLive '+stream(show));
    check(await listener.until(`return location.pathname.endsWith('/live/${show}')&&window.edges.some(e=>e.host==='playback.test'&&e.safe&&e.token)&&!document.querySelector('#vLive [data-count]')`,10000),w+' actual playback without counts');
  }
  await call(host,'POST','/api/live/streams/'+show+'/stop',{});
  await call(artist,'POST','/api/live/streams/'+home+'/stop',{});
  const replay=await listener.until(`return (await (await fetch('/api/scene/live?band=${band}')).json()).earlier.find(p=>p.event===${id}&&p.path?.startsWith('/kijken/'))?.path`,30000);
  check(!!replay,'replay is visible while its permission holds');
  for(const [w,h] of [[390,844],[1440,960]]){
    await listener.size(w,h);await listener.go('/scene/spelen');
    const link=`a[href="${replay}"]`;
    check(await visible(listener,slot+' '+link),w+' the agenda chip becomes a replay');
    await listener.go(bandPage);
    check(await visible(listener,'#tCardLive '+link)&&await target(listener,'#tCardLive '+link)&&(await listener.text('#tCardLive')).includes('Eerder live'),w+' earlier broadcasts use the same authorized replay');
    await shot(listener,'replay',w);
  }
  await call(host,'DELETE','/api/live/streams/'+show+'/replay');
  await listener.go(bandPage);
  check(await visible(listener,'#tCardName')&&!(await call(listener,'GET','/api/scene/live?band='+band)).earlier?.length&&await listener.ev(`return !document.querySelector('#tCardLive [data-replay]')`),'withdrawal removes the replay, no substitute without an authorized release');
  finish();
}catch(e){finish(e)}
