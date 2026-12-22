// An event and a musician go live at the same time. Only one is followed.
// All list, follow, notification, archive and revocation checks use real routes.
import {execFileSync} from 'node:child_process';
import {page,check,finish,sleep} from './cdp.mjs';
import {key} from './menus.mjs';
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
const musician='AvondlichtCollectiefAanHetNoorderstrand';
const focus=async(p,sel)=>{
  await p.ev(`const el=document.querySelector(${JSON.stringify(sel)});el.scrollIntoView({block:'center',behavior:'instant'});el.focus({preventScroll:true})`);
  await sleep(120);
};
async function menu(p,sel,w,action,how='right'){
  await focus(p,sel);
  const el=`document.querySelector(${JSON.stringify(sel)})`;
  if(how==='keyboard'){
    for(const type of ['rawKeyDown','keyUp'])await p.send('Input.dispatchKeyEvent',{type,key:'F10',code:'F10',windowsVirtualKeyCode:121,modifiers:8});
  }else if(how==='press'){
    await p.ev(`const el=${el},r=el.getBoundingClientRect();el.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,isPrimary:true,pointerType:'touch',clientX:r.left+16,clientY:r.top+10}))`);
    await sleep(610);
    await p.ev(`${el}.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,isPrimary:true,pointerType:'touch'}))`);
  }else{
    const point=await p.ev(`const r=${el}.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
    for(const type of ['mousePressed','mouseReleased'])await p.send('Input.dispatchMouseEvent',{type,...point,button:'right',clickCount:1});
  }
  check(await p.until(`const m=document.querySelector('.pop.ctx');if(!m)return false;const r=m.getBoundingClientRect();
    const commands=[...m.querySelectorAll('button[data-ci]')].map(b=>b.textContent.trim());
    return m.contains(document.activeElement)&&r.left>=-1&&r.right<=innerWidth+1&&r.top>=-1&&r.bottom<=innerHeight+1&&
      commands[0]===${JSON.stringify(action)}&&commands[1]==='Openen in nieuw tabblad'&&
      (commands.length===2?${action==='Terugkijken'}:commands.length===3&&commands[2]==='Link kopiëren'&&${action!=='Terugkijken'})`,3500),w+' '+how+' menu fits and only offers allowed destinations for '+action);
}
async function escape(p,sel,w){
  await key(p,'Escape');
  check(await p.until(`return !document.querySelector('.pop.ctx')&&document.activeElement===document.querySelector(${JSON.stringify(sel)})`),w+' Escape restores focus to the same live row');
}
const stream=(id)=>`a[href$="/live/${id}"]`;
try{
  const host=await page(base),artist=await page(base),listener=await page(base);
  await listener.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await host.join(bandInvite,'Noor');await artist.join(artistInvite,'Ari');await listener.join(listenerInvite,'Sam');
  const band=(await call(host,'GET','/api/me')).workspace.id;
  const bandPage='/scene/bands/'+band;
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  await call(host,'POST','/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true});
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'; UPDATE accounts SET probation_off=unixepoch()");
  await call(artist,'PUT','/api/me/muzikantkaart',{on:true,name:musician,region:'utrecht',instruments:['bas']});
  const card=(await call(artist,'GET','/api/me/muzikantkaart')).card.id;
  await call(host,'PUT','/api/directory/profile',{listed:true,city:'Utrecht'});
  await call(host,'PUT','/api/band/page',{region:'utrecht',public:{on:true,gigs:true}});
  const day=sql("SELECT date('now','localtime')");
  const {id}=await call(host,'POST','/api/planner/events',{day,part:'avond',start:'22:00',state:'bevestigd',kind:'optreden'});
  await call(host,'PUT','/api/scene/events/'+id,{visibility:'hub',kind:'jam',region:'utrecht',address:'Kade 12',blurb:'Open podium',instruments:{bas:2},public:true});
  await call(host,'PUT','/api/live/events/'+id,{enabled:true,audience:'public',record:true,replay:'30d'});
  for(const [w,h] of [[390,844],[1440,960]]){
    await listener.size(w,h);await listener.go(bandPage);
    const next='#tCardLive a[href^="/kijken/agenda/"]';
    check(await listener.until(`return !!document.querySelector('${next}')?.offsetWidth`,3000),w+' band page links to the concert poster');
    if(!await listener.ev(`return !!document.querySelector('${next}')`))continue;
    await listener.click(next);
    check(await listener.until(`return document.querySelector('[data-countdown]')?.innerText.includes('22:00')&&!!document.querySelector('button[data-live-remind]')?.offsetWidth&&
      !!document.querySelector('button[data-follow]')?.offsetWidth&&!window.edges.length`),w+' signed-in listener can follow or ask for a reminder before the first signal');
    await shot(listener,'poster',w);
  }
  await listener.size(390,844);await listener.go(bandPage);
  const reminder='#tCardLive [data-live-remind]';
  check(await visible(listener,reminder)&&await target(listener,reminder)&&(await listener.text('#tCardLive')).includes('volgen'),'390: a reminder explains the follow before opting in');
  await shot(listener,'upcoming',390);
  await menu(listener,'#tCardLive .bc-next a',390,'Afspraak openen','keyboard');
  await escape(listener,'#tCardLive .bc-next a',390);
  check(await visible(listener,reminder),'menu opening does not opt in to a reminder');
  await listener.click(reminder);
  check(await listener.until(`return !!document.querySelector('#tCardFollow [aria-pressed=true]')&&!document.querySelector('${reminder}')&&document.querySelector('#tCardLive').textContent.includes('melding')`),'the regular follow button and reminder agree');

  const show=await live(host,{event:id,audience:'public',record:true,replay:'30d',rights:true,notice:true});
  const home=await live(artist,{audience:'hub'});
  const notice=(await call(listener,'GET','/api/notices')).filter(n=>n.kind==='scene-live'&&n.what==='broadcast');
  check(notice.length===1&&notice[0].page==='/live/'+show&&notice[0].alert?.kind==='volgen','only the followed band has a bell row and an opt-in device alert');
  const slot=`[data-event-live="${id}"]`;
  for(const [w,h] of [[390,844],[1440,960]]){
    await listener.size(w,h);
    await listener.go('/live/'+home);
    const follow='#vLive [data-volg=card]';
    const available=await listener.until(`return !!document.querySelector('${follow}')?.offsetWidth`,3500);
    check(available,w+' viewer can follow the musician from the live player');
    if(available){
      await listener.click(follow);
      check(await listener.until(`return document.querySelector('${follow}')?.getAttribute('aria-pressed')==='true'`),w+' follows on the live screen');
      await listener.click(follow);
      check(await listener.until(`return document.querySelector('${follow}')?.getAttribute('aria-pressed')==='false'`),w+' can undo following');
    }
    await listener.go('/scene');
    check(await visible(listener,'#scLive '+stream(show))&&await listener.ev(`return document.querySelectorAll('#scLive a').length===1&&document.querySelector('#scLive h2').textContent.includes('wie je volgt')`),w+' Voor jou shows only the followed band');
    await listener.go('/scene/luisteren');
    check(await visible(listener,'#lsLive '+stream(home))&&await target(listener,'#lsLive '+stream(show)),w+' both streams are reachable in Luisteren');
    check(await listener.ev(`const rows=[...document.querySelectorAll('#lsLive a')];return rows.map(a=>a.getAttribute('href')).join(',')==='/live/${show},/live/${home}'&&rows[1].textContent.includes('Avondlicht')`),w+' followed first, then the musician even when the latter started later');
    const title='#lsLive '+stream(home)+' b';
    check(await listener.ev(`const title=document.querySelector('${title}');
      const rows=[...document.querySelectorAll('#lsLive .bc-link')];
      return title.textContent===${JSON.stringify(musician)}&&rows.length===2&&rows.every(a=>a.scrollWidth<=a.clientWidth+1&&a.getBoundingClientRect().right<=innerWidth+1)&&
       rows[0].getBoundingClientRect().bottom<=rows[1].getBoundingClientRect().top`),w+' both entries and the unbroken musician name fit');
    check(await listener.ev(`const b=document.querySelector('${title}'),s=getSelection();s.selectAllChildren(b);
      const native=b.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));s.removeAllRanges();
      const f=document.querySelector('#scListenFilters [name=genre]');
      return native&&f.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))&&!document.querySelector('.pop.ctx')`),w+' selected text and the filter retain their native menus');
    await shot(listener,'listening',w);
    await menu(listener,'#lsLive '+stream(home),w,'Kijken',w===390?'press':'right');
    await shot(listener,'menu',w);
    await escape(listener,'#lsLive '+stream(home),w);
    await menu(listener,'#lsLive '+stream(show),w,'Kijken','keyboard');
    check(await listener.ev(`let url='';const clipboard=navigator.clipboard,prior=clipboard.writeText;
      clipboard.writeText=async v=>{url=v};
      try{document.querySelector('.pop.ctx [data-ci="2"]').click()}finally{clipboard.writeText=prior}
      return url.startsWith(location.origin+'/')&&url.endsWith('/live/${show}')&&!url.includes('?')&&!url.includes('#')`),w+' copying targets the chosen internal live destination without a grant');
    await listener.go('/scene/spelen');
    check(await visible(listener,slot+' '+stream(show))&&await target(listener,slot+' '+stream(show)),w+' Spelen shows the play action on the matching event');
    check(await listener.ev(`const event=document.querySelector('#scList a[data-ev="${id}"]');
      return event.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}))&&!document.querySelector('.pop.ctx')`),w+' ordinary calendar link keeps its browser menu');
    await shot(listener,'agenda',w);
    await menu(listener,slot+' '+stream(show),w,'Kijken');
    await escape(listener,slot+' '+stream(show),w);
    await listener.go('/scene/muzikanten/'+card);
    check(await visible(listener,'#mpLive '+stream(home))&&await target(listener,'#mpLive '+stream(home)),w+' watch on a musician card');
    check(await listener.ev(`return ['#mpTitle','#mpLive a','.mphero'].every(s=>{const el=document.querySelector(s),r=el.getBoundingClientRect();return el.scrollWidth<=el.clientWidth+1&&r.left>=-1&&r.right<=innerWidth+1})`),w+' the musician card can display the long title');
    await shot(listener,'musician',w);
    await listener.go(bandPage);
    check(await visible(listener,'#tCardLive '+stream(show))&&await target(listener,'#tCardLive '+stream(show)),w+' the broadcast replaces the reminder');
    await menu(listener,'#tCardLive '+stream(show),w,'Kijken','keyboard');
    await listener.click('.pop.ctx [data-ci="0"]');
    check(await listener.until(`return location.pathname.endsWith('/live/${show}')&&window.edges.some(e=>e.host==='playback.test'&&e.safe&&e.token)&&!document.querySelector('#vLive [data-count]')`,10000),w+' actual playback without counts');
    const quality='#vLive [data-quality]';
    check(await listener.ev(`return !!document.querySelector('${quality}')?.offsetWidth&&/[0-2]?[0-9]:[0-5][0-9](?!:)/.test(document.querySelector('#vLive [data-title]').textContent)&&
      !/AM|PM|\\d+:\\d+:\\d+/.test(document.querySelector('#vLive [data-title]').textContent)`),w+' quality control and local short time');
    if(await listener.ev(`return !!document.querySelector('${quality}')`)){
      await listener.type(quality,'audio');
      check(await listener.until(`return window.edges.some(e=>e.sound)`),w+' audio-only from the quality selector');
      await listener.type(quality,'auto');
    }
    await shot(listener,'viewer',w);
  }
  await call(host,'POST','/api/live/streams/'+show+'/stop',{});
  await call(artist,'POST','/api/live/streams/'+home+'/stop',{});
  const replay=await listener.until(`return (await (await fetch('/api/scene/live?band=${band}')).json()).earlier.find(p=>p.event===${id}&&p.path?.startsWith('/kijken/'))?.path`,30000);
  check(!!replay,'replay is visible while its permission holds');
  for(const [w,h] of [[1440,960],[390,844]]){
    await listener.size(w,h);
    if(w===390)await listener.go('/live/'+show);
    check(await listener.until(`return document.querySelector('#vLive [data-replay]')?.getAttribute('href')==='${replay}'&&document.querySelector('#vLive').innerText.includes('30 dagen')`,13000),w+' ended player links to authorized replay with its term');
    await shot(listener,'ended',w);
  }
  await listener.go('/live/'+home);
  check(await listener.until(`return document.querySelector('#vLive')?.innerText.includes('geen terugkijkversie')&&!document.querySelector('#vLive a[data-replay]')`),'unrecorded concert offers no replay');
  // A second archived performance exercises distinct destinations on one card.
  const second=(await call(host,'POST','/api/planner/events',{day,part:'middag',start:'15:00',state:'bevestigd',kind:'optreden'})).id;
  await call(host,'PUT','/api/scene/events/'+second,{visibility:'hub',kind:'jam',region:'utrecht',address:'Kade 12',blurb:'Middagconcert',instruments:{bas:2},public:true});
  await call(host,'PUT','/api/live/events/'+second,{enabled:true,audience:'public',record:true,replay:'30d'});
  const later=await live(host,{event:second,audience:'public',record:true,replay:'30d',rights:true,notice:true});
  await call(host,'POST','/api/live/streams/'+later+'/stop',{});
  check(await listener.until(`return (await (await fetch('/api/scene/live?band=${band}')).json()).earlier.length===2`,30000),'a second performance is ready on the same card');
  for(const [w,h] of [[390,844],[1440,960]]){
    await listener.size(w,h);await listener.go('/scene/spelen');
    const link=`a[href="${replay}"]`;
    check(await visible(listener,slot+' '+link),w+' the agenda chip becomes a replay');
    await listener.go(bandPage);
    check(await visible(listener,'#tCardLive '+link)&&await target(listener,'#tCardLive '+link)&&(await listener.text('#tCardLive')).includes('Eerder live'),w+' earlier broadcasts use the same authorized replay');
    check(await listener.ev(`const rows=[...document.querySelectorAll('#tCardLive [data-replay]')];
      return rows.length===2&&rows[0].href!==rows[1].href&&rows[0].getBoundingClientRect().bottom<=rows[1].getBoundingClientRect().top&&rows.every(a=>a.scrollWidth<=a.clientWidth+1)`),w+' multiple replays remain distinct on one card');
    await shot(listener,'replay',w);
    await menu(listener,'#tCardLive '+link,w,'Terugkijken');
    check(await listener.ev(`let path='';const open=window.open;
      window.open=url=>{path=new URL(url).pathname};
      try{document.querySelector('.pop.ctx [data-ci="1"]').click()}finally{window.open=open}
      return path===document.querySelector('#tCardLive ${link}').pathname`),w+' replay opens outside the workspace without adding any band prefix');
  }
  // The account overrides this browser's Dutch preference on both sides
  // of the link from the signed-in viewer to the isolated replay page.
  for(const [lang,ending,play] of [['en','Ended at','Play recording'],['de','Beendet um','Aufnahme abspielen'],['fr','Terminé à','Lire l’enregistrement']]){
    // Use the member's language picker. The isolated replay page has no
    // app settings sync, while the app paints from its local cache first.
    await listener.go('/ik/instellingen#weergave');
    await listener.until(`return !!document.querySelector('[data-lang="${lang}"]')`);
    await listener.click(`[data-lang="${lang}"]`);
    check(await listener.until(`return document.documentElement.lang==='${lang}'&&document.querySelector('[data-lang="${lang}"].on')&&
      (await (await fetch('/api/me/settings')).json()).settings?.lang==='${lang}'`,12000),lang+' viewer preference is saved and active');
    await listener.go('/live/'+show);
    check(await listener.until(`const view=document.querySelector('#vLive');return document.documentElement.lang==='${lang}'&&view?.innerText.includes('${ending}')&&
      /[0-2][0-9]:[0-5][0-9]/.test(view.innerText)&&!/[0-9]{4}-[0-9]{2}-[0-9]{2}|AM|PM|[0-9]+:[0-9]+:[0-9]+/.test(view.innerText)`,3000),lang+' signed-in viewer uses a short local time',await listener.ev(`return [document.documentElement.lang,document.querySelector('#vLive')?.innerText]`));
    await listener.send('Page.navigate',{url:base+replay});
    check(await listener.until(`return location.pathname==='${replay}'&&document.documentElement.lang==='${lang}'&&document.querySelector('#watch')?.textContent==='${play}'&&
      document.querySelector('#details')?.innerText.includes('${ending}')&&!/[0-9]{4}-[0-9]{2}-[0-9]{2}|AM|PM|[0-9]+:[0-9]+:[0-9]+/.test(document.body.innerText)`,3000),lang+' replay keeps the account language and short time');
    await shot(listener,'replay-'+lang,1440);
  }
  await call(host,'DELETE','/api/live/streams/'+later+'/replay');
  await call(host,'DELETE','/api/live/streams/'+show+'/replay');
  await listener.go(bandPage);
  check(await visible(listener,'#tCardName')&&!(await call(listener,'GET','/api/scene/live?band='+band)).earlier?.length&&await listener.ev(`return !document.querySelector('#tCardLive [data-replay]')`),'withdrawal removes the replay, no substitute without an authorized release');
  finish();
}catch(e){finish(e)}
