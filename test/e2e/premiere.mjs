// An isolated runner database lets us move a scheduled minute close to now.
// The application's normal sweep promotes it, and real players join it.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';

import { clip } from './video-standalone.mjs';

const [BASE, HOST, EARLY, LATE, DB, BIN, FAN, BLOCKED] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q]);
const headers = `{'X-Akkoord':'1','Content-Type':'application/json'}`;
const position = `Number(document.querySelector('#relPage ak-preview[data-current] input')?.value)`;
const join = 'ak-premiere [data-join]';
const chat = 'ak-premiere .liveChat';
const visible = sel => `return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`;
const fits = 'return document.documentElement.scrollWidth <= innerWidth+1';
try {
  const a = await page(BASE), b = await page(BASE), c = await page(BASE);
  await a.join(HOST, 'Mira');
  await b.join(EARLY, 'Roos');
  await c.join(LATE, 'Kim');
  const fan=await page(BASE);
  await fan.join(FAN,'Tess');
  const fanID=await fan.ev(`return (await (await fetch('/api/me')).json()).id`);
  check(await a.ev(`return (await fetch('/api/members/${fanID}/tier',{method:'PUT',headers:${headers},body:JSON.stringify({tier:'aanhang'})})).ok`),'a listener joins the band audience');
  await a.send('Page.bringToFront');
  await a.size(1440,900);
  await b.size(390,844);
  await c.size(1440,900);
  const band = await a.ev(`return (await (await fetch('/api/me')).json()).workspace.id`);
  check(await b.ev(`return (await fetch('/api/scene/follow/${band}', {method:'PUT', headers:${headers},body:'{"on":true}'})).ok`),'a listener follows the band');
  await a.send('Page.bringToFront');
  const blocked=await page(BASE);
  await blocked.join(BLOCKED,'Rosa');
  for(const p of [c,blocked])check(await p.ev(`return (await fetch('/api/scene/follow/${band}',{method:'PUT',headers:${headers},body:'{"on":true}'})).ok`),'a listener follows before publication');
  const denied=await blocked.ev(`await fetch('/api/directory/profile',{method:'PUT',headers:${headers},body:'{"listed":true}'});return (await (await fetch('/api/me')).json()).workspace.id`);
  check(await a.ev(`return (await fetch('/api/blocks',{method:'POST',headers:${headers},body:JSON.stringify({band:${denied}})})).ok`),'the band blocks one of the followers');
  await a.send('Page.bringToFront');
  await a.go('/opnames');
  const id = await a.ev(`${MAKE_WAV.replace('rate*12','rate*70')}
    const post = (url,body) => fetch(url,{method:'POST',headers:${headers},body:JSON.stringify(body)});
    const src = await (await post('/api/recordings',{name:'Op de hei',day:'2026-10-10',part:'avond',size:b.length,type:'audio/wav'})).json();
    await fetch('/api/recordings/'+src.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    await post('/api/recordings/'+src.id+'/complete',{});
    return src.id`);
  const source = '/api/recordings/'+id;
  await a.until(`const r=await (await fetch('${source}')).json();return r.duration>69&&!(r.jobs||[]).some(j=>['queued','running'].includes(j.state))`,30000);
  check(await a.ev(`const url='${source}',headers=${headers}, r=await (await fetch(url)).json();
    const saved=await (await fetch(url,{method:'PUT',headers,body:JSON.stringify({name:r.name,day:r.day,part:'avond',state:'draft',duration:r.duration,rev:r.rev,chapters:[{start:1,end:67,title:'Vlieger'}],skips:[]})})).json();
    return (await fetch(url+'/publish',{method:'POST',headers,body:JSON.stringify({rev:saved.rev})})).ok`), 'a playable band take');
  const take = await a.until(`return (await (await fetch('/api/recordings')).json()).find(r=>r.take&&r.state!=='uploading')?.id`,30000);
  await a.go('/opnames/'+take);
  await a.until(visible('#rMain [data-release-take]:not([disabled])'));
  await a.click('#rMain [data-release-take]');
  await a.until(visible('#relDlg [name=when][value=schedule]'));
  await a.click('#relDlg [name=when][value=premiere]');
  await a.ev(`document.querySelector('#relDlg [name=own][value=own]:not(:checked)')?.click()`);
  await a.click('#relDlg [name=aud][value=scene]');
  await a.ev(`const f=document.querySelector('#relDlg form'), d=new Date(Date.now()+3*86400000);
    f.querySelector('[name=release_at]').value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)`);
  await a.click('#relSave');
  check(await a.until(`const d=document.querySelector('#relDone[open]');return /Première.*[0-9][0-9]:[0-9][0-9]/.test(d?.innerText)&&d.innerText.includes('1 van je aanhang en 2 volgers')&&!d.innerText.includes('Rosa')`),'a première has its own confirmation with eligible counts');
  for (const w of [390,1440]) {
    const dir=process.env.E2E_SHOTS||process.env.SHOTS;
    if(dir){await a.size(w,w===390?844:900);await sleep(250);await a.shot(`${dir}/premiere-done-${w}.png`)}
  }
  const plan=await a.until(`return (await (await fetch('/api/band/releases')).json()).releases?.find(x=>x.premiere&&x.release_at>Date.now())`);
  check(plan && !plan.public_url,'the owner schedules a première');
  check(await a.until(`const r=await (await fetch('/api/recordings/${take}')).json();
    return r.release_at===${plan.release_at} && !r.aanhang && !r.hub && !r.band_page &&
      document.querySelector('#rReleased')?.textContent.includes('Ingepland') &&
      document.querySelector('#rMain .lad-step.here')?.dataset.step==='band'`), 'scheduling preserves the existing take audience and shows the reservation');
  const url='/api/releases/'+plan.id;
  const fanSource=async early=>{
    await fan.go('/vandaag');
    check(await fan.until(visible('#noticeBtn')) && await fan.ev(`const r=await fetch('/api/recordings');
      return (!r.ok||!(await r.json()).some(x=>x.id===${take})) && !(await fetch('/api/recordings/${take}')).ok &&
        !document.querySelector('a[href$="/opnames/${take}"]') && (await fetch('${url}/audio')).ok===${!early}`),early?'no early audio or new take for fans':'the fan gets only the released audio');
  };
  await fanSource(true);
  await fan.send('Page.bringToFront');
  await fan.size(390,844);
  await fan.go('/scene/luisteren');
  const soon='[data-upcoming="'+plan.id+'"]';
  check(await fan.until(visible(soon+' [data-remind]'))&&await fan.ev(`return document.querySelector('${soon}').innerText.includes('Première')&&!document.querySelector('${soon} audio')`),'three days before a première the fan sees a silent announcement');
  await fan.click(soon+' [data-remind]');
  check(await fan.until(visible(soon+' [data-remind][aria-pressed=true]')),'one tap confirms a reminder');
  await fan.click(soon+' a');
  check(await fan.until(visible('#relSoon [data-countdown]'))&&await fan.ev(`return !!document.querySelector('#relSoon [data-remind][aria-pressed=true]')&&!document.querySelector('#relPage,ak-premiere,#relSoon audio')&&(await fetch('${url}/audio')).status===404`),'the release link shows a countdown, no chat or early audio');
  for(const w of [390,1440]){
    const dir=process.env.E2E_SHOTS||process.env.SHOTS;
    if(dir){await fan.size(w,w===390?844:900);await sleep(250);await fan.shot(`${dir}/premiere-upcoming-${w}.png`)}
  }
  await fan.go('/scene/bands/'+band);
  check(await fan.until(visible(soon+' [data-remind][aria-pressed=true]')),'the band page shares the same reminder');
  await a.send('Page.bringToFront');
  check(await b.ev(`return (await fetch('${url}')).status===404&&(await fetch('${url}/chat')).status===404`),'no early access to release or chat');
  await a.go(plan.page);
  check(await a.until(visible('#relPage [data-edit-release]'))&&await a.ev(`return !!document.querySelector('#relPage svg.relwave path[d]')`),'the owner can edit the premiere from its waveform page');
  await a.click('[data-edit-release]');
  await a.until(visible('#relDlg [name=release_at]'));
  const moved=await a.ev(`const input=document.querySelector('#relDlg [name=release_at]'),d=new Date(${plan.release_at}+86400000);
    input.value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16);input.dispatchEvent(new Event('input',{bubbles:true}));return new Date(input.value).getTime()`);
  await a.click('#relSave');
  check(await a.until(`const view=await (await fetch('${url}')).json();return location.pathname.endsWith('${plan.page}')&&view.release_at===${moved}&&view.premiere&&!document.querySelector('#relDlg[open]')`),'rescheduling moves the notification moment and keeps the owner on the page');
  sql(`UPDATE releases SET release_at=(unixepoch()+5)*1000 WHERE id=${Number(plan.id)}`);
  await a.go(plan.page);
  check(await a.until(`return /Begint over/.test(document.querySelector('[data-premiere-clock]')?.textContent)&&!document.querySelector('${chat}')`), 'countdown without chat');
  check(await a.until(visible(join),15000), 'the owner sees the premiere open without reloading');
  check(await a.until(`return /Uit sinds.*3 meldingen/.test(document.querySelector('#relPage [data-release-status]')?.textContent)`),'the scheduled sweep records the recipients');
  await a.click(join);
  check(await a.until(`return ${position}>0`), 'first viewer joins');
  await fanSource(false);
  check(await fan.ev(`return (await(await fetch('/api/notices')).json()).filter(n=>n.kind==='scene-live'&&n.page==='${plan.page}').length===1`),'the première reaches aanhang without an explicit follow');
  await b.send('Page.bringToFront');
  await b.go('/vandaag');
  await b.until(visible('#noticeBtn'));
  await b.click('#noticeBtn');
  check(await b.until(`const rows=[...document.querySelectorAll('.ntl button[data-n]')].filter(n=>n.textContent.includes('Meeluisteren'));return rows.length===1`), 'one bell notice');
  await b.ev(`[...document.querySelectorAll('.ntl button[data-n]')].find(n=>n.textContent.includes('Meeluisteren')).click()`);
  check(await b.until(visible(join)) && await b.ev(fits),'the bell opens the correct release on a phone');
  await b.click(join);
  check(await b.until(`return ${position}>0`), 'second viewer joins');
  await b.until(visible(chat+' input'));
  await b.type(chat+' input','Wat een begin!');
  await b.click(chat+' form button');
  await c.send('Page.bringToFront');
  await sleep(2200);
  await c.go(plan.page);
  check(await c.until(`return document.querySelector('${chat} .lc-log')?.textContent.includes('Wat een begin!')`), 'late arrival sees the room');
  check(await c.ev(fits),'chat and player fit on desktop');
  check(await c.ev(`const row=document.querySelector('${chat} [data-line]'),r=row.getBoundingClientRect();
    const handled=!row.querySelector('div').dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:r.x+12,clientY:r.y+12}));
    const actions=[...document.querySelectorAll('.pop.ctx [role=menuitem]')].map(b=>b.dataset.a);
    document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
    return handled&&actions.join(',')==='report'&&document.activeElement===row.querySelector('button')&&!document.querySelector('.pop.ctx')`),
    'a listener can report another message and return to it without moderator controls');
  await c.click(join);
  check(await c.until(`const x=await (await fetch('${url}')).json(), t=${position};return t>2&&Math.abs(t-(x.server_now-x.premiere_start)/1000)<2`), 'late playback starts at the shared position');
  await c.click('ak-premiere [data-restart]');
  check(await c.until(`return ${position}<2`), 'listen from the beginning independently');
  await c.click(join);
  check(await c.until(`return ${position}>2`), 'catch up again');
  sql(`UPDATE releases SET premiere_until=unixepoch()*1000-1 WHERE id=${Number(plan.id)}`);
  await c.go(plan.page);
  check(await c.until(visible('#relPage ak-preview')) && await c.ev(`return !document.querySelector('ak-premiere') && (await (await fetch('${url}/chat')).json()).closed`),'ordinary release after the shared window');
  await videoPremiere(a,b,c);
  finish();
} catch (e) { finish(e) }

// Exercise the real video release form, grant, clock and chat. Only the
// synthetic edge transport is replaced, just like frameworksvideo.mjs.
async function videoPremiere(a,b,c) {
  await a.send('Page.bringToFront');
  const account=sql("SELECT account_id FROM members WHERE display_name='Mira' LIMIT 1").toString().trim();
  execFileSync(BIN,['admin','grant','-account',account,'-data',DB]);
  check(await a.ev(`return (await fetch('/api/admin/frameworks',{method:'POST',headers:${headers},
    body:JSON.stringify({action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})})).ok`),'connect the in-memory video service');
  sql("UPDATE plans SET video=1,may_public=1 WHERE key='basis'; UPDATE video_policies SET policy='frameworks+local',delivery=1 WHERE workspace_id=0");
  check(await a.ev(`return (await fetch('/api/band/page',{method:'PUT',headers:${headers},body:'{"region":"amsterdam","public":{"on":true}}'})).ok`),'publish the band page');
  await a.go('/band/videos');
  const id=await clip(a,'#bVideos','Winterlicht','purple',75);
  const release=`#bVideos [data-video-id="${id}"] [data-archive-action=release]`;
  if (!await a.until(visible(release))) throw Error('missing video release action');
  await a.click(release);
  await a.until(visible('#relDlg [name=when][value=schedule]'));
  await a.click('#relDlg [name=when][value=premiere]');
  await a.click('#relDlg [name=own]');
  await a.click('#relDlg [name=aud][value=public]');
  await a.click('#relDlg [name=rights]');
  await a.ev(`const d=new Date(Date.now()+86400000);
    document.querySelector('#relDlg [name=release_at]').value=new Date(d-d.getTimezoneOffset()*60000).toISOString().slice(0,16)`);
  await a.click('#relSave');
  const plan=await a.until(`return (await (await fetch('/api/band/releases')).json()).releases?.find(x=>x.media_id===${id}&&x.premiere&&x.release_at>Date.now())`,30000);
  if (!plan) throw Error('video première not scheduled: '+await a.ev(`return document.getElementById('toast')?.textContent`));
  const api='/api/releases/'+plan.id;
  check(await a.until(`return (await (await fetch('${api}/play')).json()).via==='frameworks'`,45000),'delivery copy ready before première');
  check(await b.ev(`return (await Promise.all(['${api}/play','${plan.video}','${api}/chat'].map(u=>fetch(u)))).every(r=>r.status===404)`),'preparing the copy never opens playback or chat');
  sql(`UPDATE releases SET release_at=(unixepoch()-4)*1000 WHERE id=${Number(plan.id)}`);
  check(await b.until(`return (await fetch('${api}')).ok`,15000),'the normal sweep opens the video');
  const publicPath=await a.ev(`return (await (await fetch('/api/band/releases')).json()).releases.find(x=>x.id===${plan.id}).public_url`);
  if(!publicPath)throw Error('missing public première link');
  const guest=await page(BASE);
  await guest.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.MediaSource=undefined;
    const canPlay=HTMLMediaElement.prototype.canPlayType;
    HTMLMediaElement.prototype.canPlayType=function(t){return /mpegurl/i.test(t)?'':canPlay.call(this,t)};
  `});
  for(const [w,h] of [[390,844],[1440,900]]){
    await guest.size(w,h);
    await guest.send('Page.navigate',{url:BASE+publicPath});
    check(await guest.until(visible('#film'))&&await guest.ev(`return !!document.querySelector('#player')?.src`),w+' guest can listen on the release page');
    await guest.click('#film');
    check(await guest.until(`return document.querySelector('main[data-start]')&&!document.querySelector('.screen').offsetWidth&&document.body.innerText.includes('Luister naar de première')&&!document.querySelector('video').src`)&&await guest.ev(fits),w+' no-HLS première points to sound without a blank player');
  }
  const film='#relPage [data-release-video] video';
  const synced=`const v=document.querySelector('${film}'),x=await (await fetch('${api}')).json();
    return !v.paused&&v.readyState>=2&&v.currentTime>2&&Math.abs(v.currentTime-(x.server_now-x.premiere_start)/1000)<2`;
  for (const [p,adaptive] of [[b,true],[c,false]]) {
    await p.send('Page.bringToFront');
    await p.send('Network.enable',{});
    await p.send('Network.setBlockedURLs',{urls:['https://playback.test/*']});
    // The player checks native HLS support when the page mounts.
    const {identifier}=await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
      const proto=HTMLMediaElement.prototype,canPlay=proto.canPlayType,source=Object.getOwnPropertyDescriptor(proto,'src');
      window.requests=0;
      proto.canPlayType=function(t){return /mpegurl/i.test(t)?(${adaptive}?'probably':''):canPlay.call(this,t)};
      Object.defineProperty(proto,'src',{...source,set(url){
        if(String(url).startsWith('https://playback.test/')){
          const u=new URL(url);
          if(u.pathname==='/hls/index.m3u8'&&u.searchParams.get('fwjwt')?.split('.').length===3) window.requests++;
          return source.set.call(this,source.get.call(this)+'&fixture=1');
        }
        source.set.call(this,url)
      }});
    })()`});
    await p.go(plan.page);
    await p.send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
    check(await p.until(visible(join)) && await p.ev(fits),'the video and chat fit the current viewport');
    await p.ev(`document.querySelector('${film}').muted=true;`);
    await p.click(join);
    check(await p.until(synced,15000),'a late viewer joins at the server position');
    if(adaptive){
      check(await p.until(`return window.requests===1&&document.querySelector('${film}').dataset.adaptive`),'native viewer receives a scoped Frameworks grant');
      await p.ev(`document.querySelector('${film}').dispatchEvent(new Event('error'))`);
      check(await p.until(synced) && await p.ev(`return !document.querySelector('${film}').dataset.adaptive`),'edge failure retains the shared clock on the local copy');
      await p.until(visible(chat+' input'));
      await p.type(chat+' input','Mooi beeld!');
      await p.click(chat+' form button');
      await sleep(1800);
    }else{
      check(await p.ev(`return window.requests===0`),'progressive playback uses no HLS grant');
      check(await p.until(`return document.querySelector('${chat} .lc-log')?.textContent.includes('Mooi beeld!')`),'progressive playback shares the same première room');
      await p.click('ak-premiere [data-restart]');
      check(await p.until(`return document.querySelector('${film}').currentTime<2`),'start independently');
      await p.click(join);
      check(await p.until(synced),'catch up with the group');
      await p.click('ak-premiere [data-sound]');
      check(await p.until(`return ${position}>2&&document.querySelector('${film}').paused`),'listen to sound alone at the current position');
    }
    if(process.env.E2E_SHOTS)await p.shot(`${process.env.E2E_SHOTS}/premiere-video-${adaptive?390:1440}.png`);
  }
  check(await a.ev(`return (await fetch('/api/band/releases/${plan.id}',{method:'PUT',headers:${headers},body:'{"state":"withdrawn"}'})).ok`),'withdraw during the première');
  check(await c.until(visible('#relGone'),16000),'withdrawal closes the room while watching');
  check(await b.ev(`return (await Promise.all(['${api}/play','${plan.video}','${api}/chat'].map(u=>fetch(u)))).every(r=>r.status===404)`),'withdrawal revokes video, chat and new grants');
}
