// Public entry from the band's page and the public agenda with a separate
// visitor profile. Only the live service and browser media edges are synthetic.
import {execFileSync} from 'node:child_process';
import {page,check,finish,sleep} from './cdp.mjs';
import {hlsEdge,watchHLS} from './live-hls.mjs';
import {fake} from './live-rtc.mjs';
const [base,invite,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const call=(p,method,path,body)=>p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});
  const j=await r.json().catch(()=>null);return {status:r.status,id:j?.id,page:j?.public_url}`);
const go=async(p,path)=>{
  await p.send('Page.bringToFront');
  await p.send('Page.navigate',{url:base+path});
  await sleep(220);
  return p.until(`return location.pathname===${JSON.stringify(path)}&&document.readyState==='complete'`);
};
const shot=async(p,name,w)=>{
  if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/livepublic-${name}-${w}.png`);
};
const fits=p=>p.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&[...document.querySelectorAll('video,button:not([hidden])')].filter(el=>el.offsetWidth).every(el=>{const r=el.getBoundingClientRect();return r.left>=-1&&r.right<=innerWidth+1&&r.height>=44})`);
const movie='a[href^="/kijken/"]';
// Explicitly listed band gigs include the venue on the poster. Neither
// the regional agenda nor the viewing page receives that location.
const noPrivate=(p,poster=false)=>p.ev(`return document.body.textContent.includes('Kelderzaal')===${poster} && !document.body.textContent.match(/Besloten notitie/)&&!document.querySelector("header")?.textContent.includes("Testpersoon") && !document.querySelector('.liveChat,#vLive,script[src*="/app."]')`);
const play=async(p,w)=>{
  check(await p.ev(`return !!document.querySelector('#watch')?.offsetWidth&&!window.edges.length&&!document.querySelector('video').dataset.source`),w+' explicit play before granting access');
  check(await fits(p)&&await noPrivate(p),w+' visitor player fits and omits member controls, host and venue details');
  await shot(p,'ready',w);
  await p.click('#watch');
  check(await p.until(`return window.edges.some(e=>e.host==='playback.test'&&e.safe&&e.token)&&document.querySelector('video').srcObject?.active`,9000),w+' public playback on the signed edge');
  check(await fits(p)&&await noPrivate(p),w+' visitor playback fits with no member interface');
  const quality=await p.until(`return !!document.querySelector('[data-quality]')?.offsetWidth`,8000); // drawn once the player knows the stream's renditions
  check(quality,w+' viewer offers quality on live video');
  if(quality){
    await p.type('[data-quality]','audio');
    check(await p.until(`return window.edges.some(e=>e.sound)&&!document.querySelector('video').srcObject?.getVideoTracks().length`),w+' audio-only requests no picture');
    await p.type('[data-quality]','auto');
    check(await p.until(`return !!document.querySelector('video').srcObject?.getVideoTracks().length`),w+' automatic playback restores the picture');
  }
  await shot(p,'playing',w);
};
try{
  const owner=await page(base),visitor=await page(base);
  await visitor.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await owner.join(invite,'Testpersoon');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  check((await call(owner,'POST','/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'local synthetic video service');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");
  const day=sql("SELECT date('now','localtime')");
  const event=await call(owner,'POST','/api/planner/events',{day,part:'avond',start:'23:59',kind:'optreden',state:'bevestigd',place:'Kelderzaal',note:'Besloten notitie'});
  check(event.status===201,'tonight’s concert',event);
  const gig='/api/band/page/gigs/'+event.id;
  check((await call(owner,'PUT','/api/band/page',{region:'amsterdam',public:{on:true,gigs:true}})).status===200&&
    (await call(owner,'PUT',gig,{public:true})).status===204,'public band and concert');
  const band=new URL((await call(owner,'GET','/api/band/page')).page,base).pathname;
  const settings=await call(owner,'PUT','/api/live/events/'+event.id,{enabled:true,audience:'public'});
  check(settings.status===200,'enable broadcasting at this concert',settings);
  let poster;
  for(const [w,h,from] of [[390,844,band],[1440,900,'/uitagenda']]){
    await visitor.size(w,h);
    await go(visitor,from);
    const link=await visitor.ev(`return document.querySelector('a[href^="/kijken/"]')?.pathname`);
    // E24: one watch link per night, the same before, during and after.
    check(/^\/kijken\/[0-9a-f]{32}$/.test(link||'')&&(!poster||poster===link),w+' announced concert has its one watch link',link);
    if(!link)continue;
    poster=link;
    await visitor.click('a[href^="/kijken/"]');
    check(await visitor.until(`return location.pathname==='${poster}'&&document.querySelector('[data-countdown]')?.innerText.includes('23:59')&&
      document.body.innerText.includes('Herinner me')&&document.body.innerText.includes('Volgen')&&document.body.innerText.includes('Log in')&&
      !document.querySelector('#watch:not(:disabled),[role=log]')&&!window.edges.length`)&&await fits(visitor)&&await noPrivate(visitor),w+' private details stay off the public poster, sign-in for a reminder');
    check(await visitor.ev(`const bounds=s=>document.querySelector(s).getBoundingClientRect();
      return bounds('header').bottom<=bounds('.viewer').top&&bounds('.viewer').bottom<=bounds('footer').top&&
        bounds('.poster').width>innerWidth*.85`),w+' stacked header, full-width poster and footer');
    await shot(visitor,'poster',w);
  }
  const options={event:event.id,audience:'public',chat:true,record:true,replay:'30d',notice:true};
  check((await call(owner,'POST','/api/live/streams',options)).status===403,'no public broadcast without rights confirmation');
  const stream=await call(owner,'POST','/api/live/streams',{...options,rights:true});
  check(!!stream.id,'authorized public broadcast',stream);
  if(!stream.id)throw Error('broadcast creation failed');
  check(await owner.until(`return (await (await fetch('/api/live/streams/${stream.id}')).json()).state==='live'`,23000),'real signal before listing');
  // E28: a band's night stays on the band page; the public musician page of
  // the member who streams it does not link it.
  check((await call(owner,'PUT','/api/me/muzikantkaart',{on:true,name:'Testpersoon',instruments:['zang'],region:'amsterdam'})).status===200&&
    (await call(owner,'PUT','/api/me/muzikantkaart/public',{on:true})).status===200,'the streaming member has a public musician page');
  const mine=await fetch(base+'/muzikant/'+sql('SELECT public_slug FROM musician_cards WHERE account_id=(SELECT min(id) FROM accounts)'));
  check(mine.ok&&!(await mine.text()).includes('/kijken/'),'the band night is not on the member’s musician page');
  if(poster)check(await visitor.until(`return location.pathname==='${poster}'&&!!document.querySelector('#watch')?.offsetWidth&&!window.edges.length`,14000),'first signal turns the open poster into a player at the same link, without autoplay');
  let path;
  for(const [w,h,from] of [[390,844,band],[1440,900,'/uitagenda']]){
    await visitor.size(w,h);
    await go(visitor,from);
    const link=await visitor.ev(`const a=document.querySelector('${movie}');return a&&{path:a.pathname,label:a.textContent}`);
    check(link?.label.includes('Nu live')&&(!path||path===link.path)&&(!poster||link.path===poster)&&await noPrivate(visitor,from===band),w+' concert is findable from '+from+' under the same link',link);
    if(!link)throw Error('missing public entry');
    path=link.path;
    await shot(visitor,'entry',w);
    await visitor.click(movie);
    check(await visitor.until(`return location.pathname==='${path}'&&!!document.querySelector('#watch')`),w+' visitor reaches the concert without signing in');
    await play(visitor,w);
  }
  await hlsEdge(visitor);
  await go(visitor,path);
  await watchHLS(visitor,'signed-out live stream without RTC');
  const chat='/api/live/streams/'+stream.id+'/chat';
  check((await call(owner,'POST',chat,{action:'post',body:'Welkom iedereen'})).status===200,'member writes during the concert');
  const seesChat=()=>visitor.until(`const log=document.querySelector('[role=log]');return log?.innerText.includes('Welkom iedereen')&&log.innerText.includes('Testpersoon')&&!document.querySelector('textarea,input:not([type=hidden])')`,7000);
  check(await seesChat(),'visitor sees the message with its name, read-only');
  check((await call(visitor,'POST',chat,{action:'post',body:'Gast'})).status===401,'visitor cannot write');
  await shot(visitor,'live-chat',1440);
  const headers=await fetch(base+path);
  check(headers.headers.get('content-security-policy').includes("connect-src 'self'")&&!headers.headers.get('content-security-policy').includes('playback.test')&&!(await headers.text()).includes('fwjwt'),'landing page has no edge or token');
  const grantPage=await fetch(base+path,{method:'POST',headers:{Origin:new URL(base).origin},body:new URLSearchParams({protocol:'WHEP',part:'0'})});
  const csp=grantPage.headers.get('content-security-policy')||'';
  check(grantPage.ok&&csp.includes("connect-src 'self' https://playback.test; media-src https://playback.test")&&!csp.includes('*')&&grantPage.headers.get('referrer-policy')==='no-referrer'&&grantPage.headers.get('cache-control').includes('no-store'),'one edge allowed only for a deliberate play',grantPage.status);
  check((await call(owner,'POST','/api/live/streams/'+stream.id+'/stop',{})).status===200,'host stops live playback');
  check(await visitor.until(`return !document.querySelector('video').srcObject&&document.querySelector('.tag').textContent==='Afgelopen'`,16000),'viewer stops on end');
  check(await owner.until(`const r=await fetch('/api${path}');return r.ok&&(await r.json()).replay`,20000),'replay available after recording is finalized');
  check(await visitor.until(`return document.querySelector('a[data-replay]')?.offsetWidth&&document.body.innerText.includes('30 dagen')`,14000),'viewer gets the replay and its term after the concert');
  for(const [w,h] of [[390,844],[1440,900]]){
    await visitor.size(w,h);
    check(await visitor.ev(`const play=document.querySelector('.screen [role=status] a[data-replay]')?.getBoundingClientRect();
      return !document.querySelector('video').offsetWidth&&play?.height>=44&&play.left>=0&&play.right<=innerWidth&&play.bottom<=innerHeight`)&&await fits(visitor),
      w+' replay replaces the stopped player without leaving a loading spinner');
    await shot(visitor,'ended',w);
  }
  await go(visitor,band);
  check(await visitor.ev(`return document.querySelector('${movie}')?.textContent.includes('Terugkijken')`),'public replay on the band page');
  // M63: the band puts the public replay in the press kit as its clip. It plays as-is, as video,
  // from the chosen second on the watch page; the programmer (De zaal) taps it from the kit.
  check((await call(owner,'PUT','/api/band/presskit',{on:true,live:true,clip_kind:'replay',clip_id:stream.id,clip_start:2})).status===200,'M63: a lid picks the replay as the clip, from 0:02');
  const editor=async()=>{await owner.send('Page.bringToFront');await owner.send('Page.navigate',{url:base+'/band/bandpagina'});await sleep(300);
    return owner.until(`const s=document.querySelector('#bpClipForm select');const o=s&&[...s.querySelectorAll('optgroup[label=Terugkijken] option')].find(o=>o.value==='replay:${stream.id}');return !!o&&o.selected&&o.textContent.includes('video')&&document.querySelector('#bpClipForm [name=start]').value==='0:02'`,10000)};
  check(await editor(),'M63: the clip editor lists the public replay under Terugkijken, marked video, picked from 0:02');
  for(const scheme of ['light','dark'])for(const [w,h] of [[390,844],[1440,900]]){
    await owner.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:scheme}]});
    await owner.size(w,h);
    await editor();
    await owner.ev(`document.getElementById('bpClipForm').scrollIntoView({block:'center'})`);
    await sleep(200);
    check(await owner.ev(`return document.documentElement.scrollWidth<=innerWidth+1`),'M63: clip editor with a replay fits at '+w+' '+scheme);
    await shot(owner,'m63-editor-'+scheme,w);
  }
  await owner.send('Emulation.setEmulatedMedia',{features:[]});
  for(const scheme of ['light','dark'])for(const [w,h] of [[390,844],[1440,900]]){
    await visitor.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:scheme}]});
    await visitor.size(w,h);
    for(const [where,sel] of [['/perskit','#kitClip'],['','#pubClip']]){
      await go(visitor,band+where);
      const clip=await visitor.ev(`const c=document.querySelector('${sel}');if(!c)return null;c.scrollIntoView({block:'center'});const a=c.querySelector('a.btn');return {href:a?.getAttribute('href')||'',audio:!!c.querySelector('audio'),t:c.textContent,h:a?.getBoundingClientRect().height||0}`);
      check(!!clip&&new URL(clip.href,base).pathname===path&&new URL(clip.href,base).search==='?t=2'&&!clip.audio&&clip.t.includes('vanaf 0:02')&&clip.h>=44&&await fits(visitor),'M63: '+(where||'the band page')+' shows the replay clip as video from 0:02 at '+w+' '+scheme,clip);
      await shot(visitor,'m63'+(where?'-kit':'-page')+'-'+scheme,w);
    }
  }
  await visitor.send('Emulation.setEmulatedMedia',{features:[]});
  await visitor.size(390,844);
  await go(visitor,band+'/perskit');
  await visitor.click('#kitClip a.btn');
  check(await visitor.until(`return location.pathname===${JSON.stringify(path)}&&location.search==='?t=2'&&!!document.querySelector('#watch')?.offsetWidth`,6000),'M63: tapping the clip opens the replay on its watch page');
  await visitor.click('#watch');
  check(await visitor.until(`const v=document.querySelector('video');return v?.videoWidth===320&&v.currentTime>=1.9`,10000),'M63: the replay plays as video from the chosen second',await visitor.ev(`return document.querySelector('video')?.currentTime`));
  for(const [w,h] of [[390,844],[1440,900]]){
    await visitor.size(w,h);
    await go(visitor,band);
    await visitor.click(movie);
    check(await visitor.until(`return location.pathname==='${path}'&&/Afgelopen om [0-2]?[0-9]:[0-5][0-9]/.test(document.body.innerText)&&document.body.innerText.includes('30 dagen')`,2500),w+' replay explains when the concert ended and how long it remains');
    await watchHLS(visitor,w+' signed-out replay');
    check(await seesChat()&&await fits(visitor),w+' replay keeps the named chat within the page');
    await shot(visitor,'replay',w);
  }
  // Simulate native HLS without sending a real media request.
  await visitor.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    HTMLMediaElement.prototype.canPlayType=()=>'probably';
    Object.defineProperty(HTMLMediaElement.prototype,'src',{set(raw){const u=new URL(raw);window.signedReplay=u.hostname==='playback.test'&&u.searchParams.has('fwjwt')}});
    HTMLMediaElement.prototype.play=async()=>{};
  `});
  await go(visitor,path);
  await visitor.click('#watch');
  check(await visitor.until('return window.signedReplay===true')&&await noPrivate(visitor),'native browser receives only the signed replay');
  const userAgent=await visitor.ev('return navigator.userAgent');
  for(const [lang,ending,play] of [['en','Ended at','Play recording'],['de','Beendet um','Aufnahme abspielen'],['fr','Terminé à','Lire l’enregistrement']]){
    await visitor.send('Emulation.setUserAgentOverride',{userAgent,acceptLanguage:lang});
    await visitor.size(390,844);
    await go(visitor,path);
    check(await visitor.ev(`return document.documentElement.lang==='${lang}'&&document.querySelector('#watch')?.textContent==='${play}'&&
      document.querySelector('#details')?.innerText.includes('${ending}')&&!/[0-9]{4}-[0-9]{2}-[0-9]{2}|AM|PM|[0-9]+:[0-9]+:[0-9]+/.test(document.body.innerText)`)&&await fits(visitor),lang+' visitor replay follows the browser language with a short local time');
    await shot(visitor,'replay-'+lang,390);
  }
  const rejected=await fetch(base+path,{method:'POST',headers:{Origin:new URL(base).origin,'Accept-Language':'en'},body:new URLSearchParams({protocol:'unknown',part:'0'})});
  check(rejected.status===400&&(await rejected.text()).trim()==='Invalid selection.','invalid player selection is explained in the visitor’s language');
  check((await call(owner,'PUT',gig,{public:false})).status===204,'withdraw concert from public listings');
  check((await fetch(base+path)).status===404&&(await fetch(base+'/api'+path+'/play?protocol=HLS',{method:'POST',headers:{'X-Akkoord':'1'}})).status===404,'withdrawal invalidates the page and renewal');
  check((await fetch(base+'/api'+path+'/chat')).status===404,'withdrawal also closes public chat');
  await go(visitor,band);
  check(await visitor.ev(`return !document.querySelector('${movie}')`),'withdrawal removes the public replay');
  finish();
}catch(e){finish(e)}
