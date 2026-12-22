// Real event, archive worker, ffmpeg media, private trays and band sharing.
// Only the camera and provider are synthetic. No external traffic.
import { releaseClip } from './video-standalone.mjs';
import {execFileSync} from 'node:child_process';
import {page, check, finish} from './cdp.mjs';
import {hlsEdge,watchHLS} from './live-hls.mjs';
import {fake} from './live-rtc.mjs';

const [base, invite, second, bin, db] = process.argv.slice(2);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', db, q], {encoding:'utf8'}).trim();
const post = (p, url, body) => p.ev(`const r=await fetch(${JSON.stringify(url)},{method:'POST',
  headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});
  return {status:r.status,j:await r.json().catch(()=>null)}`);
const visible = (p, sel, ms=12000) => p.until(`return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`, ms);
const shot = async (p, name, w) => {
  if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/livearchive-${name}-${w}.png`);
};
const fit = (p, sel) => p.ev(`const el=document.querySelector(${JSON.stringify(sel)}),r=el.getBoundingClientRect();
  return r.width>0&&r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`);
const tile = id => `#rnMedia .mtray [data-m=open][data-id="${id}"]`;
const media = id => '/api/media/'+id;
const status = (p, url) => p.ev(`return (await fetch(${JSON.stringify(url)})).status`);
const ready = (p, night, stream, clip) => p.until(`const r=await fetch('/api/media?night=${night}');
  return r.ok&&(await r.json()).tray.find(it=>it.state==='ready'&&it.source_stream===${stream}&&!!it.source_moment===${clip})`, 55000);

try {
  const host=await page(base), member=await page(base);
  await host.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await host.size(390,844);
  await host.join(invite,'Noor');
  await member.join(second,'Bas');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  check((await post(host,'/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true})).status===200,'connect synthetic video service');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");
  const day=sql("SELECT date('now','localtime')");
  const event=await post(host,'/api/planner/events',{day,kind:'repetitie',part:'avond',state:'bevestigd'});
  check(event.status===201,'create a rehearsal for tonight');
  const id=event.j.id, path='/afspraak/'+id, night=`n${day}_avond_${id}`;
  await host.go(path);
  check(await visible(host,'[data-bc=settings]'),'390: configure the event from its day page');
  await host.click('[data-bc=settings]');
  await host.click('.bc [name=enabled]');
  await host.click('.bc [data-start]');
  check(await visible(host,'[data-bc=open]'),'390: event now offers a live broadcast');
  await host.click('[data-bc=open]');
  check(await host.until(`return !!window.constraints&&document.querySelector('.bc [data-start]')?.disabled===false`),'synthetic camera ready');
  await host.click('.bc [name=record]');
  check(await host.ev(`return document.querySelector('.bc [name=session]').checked`),'rehearsal offers a session recording by default');
  await host.click('.bc [name=session]');
  await host.click('.bc [name=device]');
  check(await host.ev(`return !document.querySelector('.bc [name=device]').checked&&!document.querySelector('.bc [name=session]').checked&&document.querySelector('.bc [name=record]').checked`),'record the stream without a second device copy or an automatic session');
  await host.click('.bc [data-start]');
  check(await host.until(`return !!document.querySelector('.bc-air [data-mark]:enabled')?.offsetWidth&&window.edges.some(e=>e.host==='ingest.test'&&e.safe)`,19000),'host is live and recording');
  const stream=await host.ev(`return (await (await fetch('/api/live/streams')).json())[0].id`);
  const api='/api/live/streams/'+stream;
  // A five-second synthetic chapter cannot depend on the speed of browser
  // polling. Use the same signed-in moment endpoint as a rewind to second one.
  const at=await host.until(`const s=await (await fetch('${api}')).json();return s.now>=s.started*1000+1000&&s.started*1000+1000`);
  check((await post(host,api+'/moments',{from:at,to:at})).status===201,'mark a point during the broadcast');
  await host.ev(`const b=document.querySelector('.bc-air [data-stop]');b.focus();b.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))`);
  check(await host.until(`return !document.querySelector('.bc-air[open]')`,10000),'holding stop finalizes the recording');

  const source=await ready(host,night,stream,false);
  check(source?.name==='Uitzending.mp4'&&source.mine&&!source.shared&&source.can_clip&&source.duration>4&&!source.session_recording,'the playable original reaches only the host’s tray at this event',source);
  if (!source) throw Error('archive did not arrive at '+night);
  for(const [w,h] of [[390,844],[1440,960]]){
    await host.size(w,h);
    const video='.bc-after[open] [data-after=video]';
    const offered=await visible(host,video,3500);
    check(offered,w+' finished archive opens from the stop screen');
    if(offered){
      check(await fit(host,'.bc-after')&&await host.ev(`return document.querySelector('.bc-after [data-after=night]')?.href.includes('/opnames/sessie/${night}')&&!document.querySelector('.bc-after [data-after=audio]')`),w+' the recording points at this exact evening without inventing a take');
      // E27: the stop screen says the band can watch it back, with the streamer's switch.
      check(await visible(host,'.bc-after[open] [data-members] [data-after=members]')&&await host.ev(`return /band/i.test(document.querySelector('.bc-after [data-members-state]').textContent)`),w+' the stop screen says the band can watch it back and offers Intrekken');
      await shot(host,'ready',w);
      await host.click(video);
      check(await visible(host,'dialog.mlb[open] [data-archive-action=clip]')&&await host.ev(`return document.querySelector('dialog.mlb[open] [download]')?.href.includes('/media/${source.id}/')`),w+' open the saved video with its clip action');
      await host.click('dialog.mlb[open] [data-m=lbclose]');
      // T66: Uitbrengen on the stop screen starts the sheet with this stream as its source.
      check(await visible(host,'.bc-after[open] [data-after=release]'),w+' the stop screen offers Uitbrengen');
      await host.click('.bc-after[open] [data-after=release]');
      check(await visible(host,'#relDlg[open] [name=title]')&&await fit(host,'#relDlg')&&await host.ev(`const d=document.querySelector('#relDlg');
        return d.querySelector('[name=kind]').value==='live'&&d.querySelector('[name=title]').value==='Uitzending'&&!!d.querySelector('[data-source-preview]')`),w+' Uitbrengen opens the sheet with the stream as its source');
      await host.click('#relDlg [data-rel=no]');
      check(await host.until(`return !document.querySelector('#relDlg[open]')&&!!document.querySelector('.bc-after[open]')`,12000),w+' closing the sheet returns to the stop screen');
    }
  }
  await host.click('.bc-after [data-after=night]');
  check(await visible(host,tile(source.id)),'the stop screen opens the private tray at the same rehearsal');
  const url=media(source.id);
  check(await status(member,url)===404&&await status(member,url+'/file?v=o')===404&&await status(member,url+'/clips')===404,'a bandmate cannot inspect, download or list marks on the private source');
  check((await post(member,url+'/clips',{from:0,to:1000})).status===404,'a bandmate cannot clip the private source');
  check(await host.ev(`return (await (await fetch('${url}/clips')).json()).marks.includes(1000)`),'the owner’s live mark is available on the saved recording');

  // E27 (P0-34): the bandmate who missed it watches back at once, from the
  // night and the ended player, while the original stays in the host's tray.
  const archive='/api/live/streams/'+stream+'/archive';
  const back='#vAfspraak.active .bc-event [data-replay-night]';
  const playing=`const v=document.querySelector('#vLive video');return location.pathname.endsWith('/live/${stream}')&&!!v?.getAttribute('src')?.includes('/archive/file')&&v.readyState>=1&&v.duration>4`;
  // E27 review: Terugkijken klaar. Once the video is ready the bandmate is
  // told once (bell; push and mail under "events"), with only the band and a
  // fixed line; the row opens the player. The streamer hears nothing.
  const told=await member.until(`const l=await (await fetch('/api/notices')).json();return l.find(n=>n.kind==='scene-live'&&n.what==='replay'&&n.page==='/live/${stream}')`,30000);
  check(!!told&&told.alert?.kind==='events'&&told.alert?.path==='/live/'+stream&&/: de livestream is terug te kijken$/.test(told.alert?.body||'')&&!told.following,'the bandmate is told once the replay is ready, under events, with a fixed line',told);
  check(await host.ev(`return !(await (await fetch('/api/notices')).json()).some(n=>n.what==='replay')`),'the streamer is not told about their own replay');
  await member.size(390,844);
  await member.send('Page.bringToFront');
  await member.go('/liedjes');
  await member.click('#noticeBtn');
  const row=await member.until(`const b=[...document.querySelectorAll('#insp .ntl button[data-n]')].find(b=>/livestream is terug te kijken/.test(b.textContent));if(!b)return false;b.dataset.e2eReplay='1';return b.textContent.trim()`,10000);
  check(!!row,'390: the bell shows Terugkijken klaar',row);
  await shot(member,'terugkijken-bel',390);
  if(row){
    await member.click('#insp [data-e2e-replay]');
    check(await member.until(`return location.pathname.endsWith('/live/${stream}')&&!!document.querySelector('#vLive')`,10000),'one tap on the bell row opens the player',await member.ev(`return location.pathname`));
  }
  for(const [w,h] of [[390,844],[1440,960]]){
    await member.size(w,h);
    await member.send('Page.bringToFront');
    await member.go(path);
    check(await visible(member,back),w+' the night offers Terugkijken to a bandmate');
    await member.click(back);
    check(await member.until(playing,20000),w+' Terugkijken opens the whole stream in the player');
    if(await member.ev(`return !!document.querySelector('#vLive [data-archive]')?.offsetWidth`))await member.click('#vLive [data-archive]');
    check(await member.until(`const v=document.querySelector('#vLive video');return !v.paused&&v.currentTime>0.3`,12000),w+' the bandmate’s replay plays');
    check(await visible(member,'#vLive [data-share] [data-watch-share]'),w+' the ended player offers Link delen');
    check(await fit(member,'#vLive .bc-main'),w+' the replay fits');
    await shot(member,'terugkijken',w);
  }
  check(await status(member,url)===404&&await status(member,url+'/file?v=o')===404&&await status(member,archive+'/file?v=o')===404,'Terugkijken opens no tray item and no download of the original');
  const outsider=await page(base);
  await outsider.send('Page.navigate',{url:base+'/healthz'});
  await outsider.until(`return location.pathname==='/healthz'&&document.readyState==='complete'`);
  check(await status(outsider,archive+'/file?v=s')===401&&await status(outsider,archive)===401&&await status(outsider,'/api/live/events/'+id+'/replays')===401,'a signed-out visitor gets nothing');
  // The streamer withdraws it from the ended player, and turns it back on.
  await host.send('Page.bringToFront');
  await host.size(390,844);
  await host.go('/live/'+stream);
  check(await visible(host,'#vLive [data-members] [data-members-switch]'),'the streamer finds the band’s Terugkijken switch on the ended player');
  await host.click('#vLive [data-members-switch]');
  check(await host.until(`return (await (await fetch('${archive}')).json()).members===false`),'Intrekken withdraws it for the band');
  check(await status(member,archive+'/file?v=s')===404&&await status(host,archive+'/file?v=s')===200,'withdrawn: the bandmate loses it, the streamer keeps it');
  await member.send('Page.bringToFront');
  await member.go('/live/'+stream);
  check(await member.until(`return /uitgezet/.test(document.querySelector('#vLive [data-cover]')?.textContent)&&!document.querySelector('#vLive [data-archive]')`),'withdrawn: the bandmate is told, without a player');
  await member.go(path);
  await visible(member,'#vAfspraak.active .afhead');
  await new Promise(r=>setTimeout(r,1500)); // the Live row loads after the page
  check(await member.ev(`return !document.querySelector('${back}')`),'withdrawn: the night offers no Terugkijken');
  await host.send('Page.bringToFront');
  await host.go('/live/'+stream);
  check(await visible(host,'#vLive [data-members-switch]'),'the switch is there again');
  await host.click('#vLive [data-members-switch]');
  check(await host.until(`return (await (await fetch('${archive}')).json()).members===true`)&&await status(member,archive+'/file?v=s')===200,'Weer aanzetten gives it back to the band');

  for (const [w,h,theme] of [[390,844,'light'],[1440,960,'dark']]) {
    await host.size(w,h);
    await host.go(path+'?fase=erna');
    await host.ev(`document.documentElement.dataset.theme='${theme}'`);
    const link=`#vAfspraak.active a[href*="/opnames/sessie/${night}?deel=opnames"]`;
    check(await visible(host,link),w+' event links to recordings of this evening');
    await host.click(link);
    check(await visible(host,tile(source.id))&&await fit(host,'#rnMedia .mtray'),w+' night opens with the private recording in view');
    await host.click(tile(source.id));
    const action='dialog.mlb[open] [data-archive-action=clip]';
    check(await visible(host,action)&&await host.until(`const v=document.querySelector('dialog.mlb[open] video');return v?.readyState>=1&&v.duration>4`,12000),w+' original has playable media and a clip action');
    const rel='dialog.mlb[open] [data-archive-action=release]';
    if(!await visible(host,rel)){
      check(false,w+' the full stream offers Uitbrengen in the night viewer',await host.ev(`const d=document.querySelector('dialog.mlb[open]');
        return {buttons:[...(d?.querySelectorAll('[data-archive-action]')??[])].map(b=>b.dataset.archiveAction+':'+b.offsetWidth+':'+Math.round(b.getBoundingClientRect().top)),
          item:(await (await fetch('/api/media?night=${night}')).json()).tray.filter(it=>it.id===${source.id}).map(it=>[it.kind,it.state,it.warn,it.duration,it.mine])}`));
      throw Error('No Uitbrengen in the night viewer at '+w);
    }
    await host.click(rel);
    check(await visible(host,'#relDlg[open] [name=title]')&&await fit(host,'#relDlg')&&await host.ev(`return document.querySelector('#relDlg [name=kind]').value==='live'`),w+' open full stream as a live release');
    await host.click('#relDlg [data-rel=no]');
    await host.until(`return !document.querySelector('#relDlg[open]')`,12000);
    await host.click(action);
    check(await visible(host,'#archiveClip[open] [data-marks] button')&&await fit(host,'#archiveClip'),w+' clip dialog and saved mark fit');
    await host.click('#archiveClip [data-marks] button');
    check(await host.ev(`return document.querySelector('#archiveClip [name=from]').valueAsNumber===1000`),w+' choosing the live mark sets the beginning');
    await host.type('#archiveClip [name=to]','500');
    check(await host.ev(`return document.querySelector('#archiveSave').disabled`),w+' no backwards clip');
    await host.type('#archiveClip [name=to]','3000');
    check(await host.ev(`const b=document.querySelector('#archiveSave');b.scrollIntoView({block:'center'});
      const r=b.getBoundingClientRect();return !b.disabled&&b.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))&&
      [...document.querySelectorAll('#archiveClip input[type=range]')].every(i=>i.offsetHeight>=44)`),w+' both ranges are touch-sized and save is reachable');
    await shot(host,'range',w);
    if(w===390) {
      await host.click('#archiveClip [data-cancel]');
      check(await host.until(`return !document.querySelector('#archiveClip[open]')&&!!document.querySelector('dialog.mlb[open]')`),'cancel returns to the original');
      await host.click('dialog.mlb [data-m=lbclose]');
    } else {
      await host.click('#archiveSave');
      check(await host.until(`return !document.querySelector('#archiveClip[open]')`),'saving returns to the evening');
      await host.click('dialog.mlb [data-m=lbclose]');
    }
  }

  const clip=await ready(host,night,stream,true);
  check(clip?.name==='Fragment.mp4'&&clip.mine&&!clip.shared&&!clip.can_clip&&clip.duration>=1.8&&clip.duration<2.4,'the 1–3 second range becomes a separate private clip',clip);
  if (!clip) throw Error('clip did not reach the owner’s tray');
  check(await status(member,media(clip.id))===404,'the other member cannot open the unsent clip');
  check(await visible(host,tile(clip.id))&&await visible(host,tile(source.id)),'the open tray gains a clip alongside the original');
  await host.click(tile(clip.id));
  const film=await releaseClip(host,'dialog.mlb[open]',clip.id);
  await host.click('dialog.mlb[open] [data-m=lbclose]');
  check(await status(member,film.video)===200&&await status(member,media(clip.id))===404&&await status(member,url)===404,'release of a clip exposes neither private tray item');
  await host.click(`#rnMedia [data-m=pick][data-id="${source.id}"]`);
  check(await host.until(`return document.querySelector('#rnMedia [data-m=share]')?.textContent.includes('(1)')&&!document.querySelector('#rnMedia [data-m=pick][data-id="${source.id}"]').checked`),'share only the clip');
  await host.click('#rnMedia [data-m=share]');
  check(await host.until(`return !!document.querySelector('#rnMedia .malb > .mgrid [data-id="${clip.id}"]')&&!!document.querySelector('${tile(source.id)}')`),'the source stays private');
  await member.go('/opnames/album/'+night);
  const shared=`.malb > .mgrid [data-m=open][data-id="${clip.id}"]`;
  check(await visible(member,shared)&&await status(member,url)===404,'bandmate gets the shared clip without its source');
  check(await member.ev(`const v=await (await fetch('${media(clip.id)}')).json();
    return !v.source_stream&&!v.source_moment&&!v.session_recording&&!document.querySelector('.malb [data-id="${source.id}"]')`),'the shared item reveals no private stream identifiers or association');
  await member.click(shared);
  check(await member.until(`const v=document.querySelector('dialog.mlb[open] video');return v?.readyState>=1&&v.duration>=1.8&&v.duration<2.4&&!document.querySelector('dialog.mlb [data-archive-action]:not([data-archive-action="public"])')`,12000),'the bandmate can play only the selected range');

  // Listing a shared clip is a separate, revocable step. The band still
  // has the clip after withdrawal and never receives the original.
  await host.send('Page.bringToFront');
  check(await host.ev(`return (await fetch('/api/band/page',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify({region:'utrecht',public:{on:true,takes:true}})})).ok`),'visible public band page');
  await host.size(390,844);await host.go('/opnames/album/'+night);
  check(await visible(host,shared),'390: open the shared clip independently');
  await host.click(shared);
  const manage='dialog.mlb[open] [data-archive-action=public]';
  check(await visible(host,manage),'shared archive offers publication');
  await host.click(manage);
  check(await visible(host,'#archivePublic [data-publish]:disabled')&&await fit(host,'#archivePublic'),'390: a new rights decision is required');
  await shot(host,'publish',390);
  await host.click('#archivePublic [name=rights]');
  check(await visible(host,'#archivePublic [data-publish]:enabled'),'permission enables publication');
  await host.click('#archivePublic [data-publish]');
  const listed=await host.until(`return document.querySelector('#archivePublic [data-view]')?.getAttribute('href')`,55000);
  check(!!listed&&await status(member,'/api'+listed)===200,'the clip reaches the public player');
  const visitor=await page(base);
  await hlsEdge(visitor);
  await visitor.size(390,844);
  await visitor.send('Page.bringToFront');
  await visitor.send('Page.navigate',{url:base+listed});
  await watchHLS(visitor,'signed-out archive clip');
  check(await visitor.ev("return !document.querySelector('[role=log]')"),'a published clip never inherits the source chat');
  await shot(visitor,'visitor',390);
  await host.send('Page.bringToFront');
  await host.click('#archivePublic [data-close]');
  await host.size(1440,960);await host.go('/opnames/album/'+night);
  await visible(host,shared);await host.click(shared);await visible(host,manage);await host.click(manage);
  check(await visible(host,'#archivePublic [data-unpublish]')&&await fit(host,'#archivePublic'),'1440: the listing survives reopening');
  await shot(host,'withdraw',1440);
  await host.click('#archivePublic [data-unpublish]');
  check(await visible(host,'#archivePublic [data-publish]:disabled')&&await status(member,'/api'+listed)===404,'withdrawal invalidates the video link');
  check(await status(member,media(clip.id))===200&&await status(member,url)===404,'only the shared clip remains visible to the band');
  await host.click('#archivePublic [data-close]');

  // The host did not opt into an automatic session. Link the original later,
  // after sharing a clip, and verify that the new audio has its own privacy.
  for(const [w,h] of [[390,844],[1440,960]]){
    await host.size(w,h);
    await host.go('/opnames/sessie/'+night+'?deel=opnames');
    check(await visible(host,tile(source.id)),w+' reopen the original in the evening tray');
    await host.click(tile(source.id));
    const action='dialog.mlb[open] [data-archive-action=session]';
    check(await visible(host,action),w+' host can use the stream as the recording of an evening');
    await host.click(action);
    const select='#archiveSession[open] [name=night]';
    check(await visible(host,select)&&await host.until(`return !!document.querySelector('${select} option[value="${night}"]')`),w+' this rehearsal is offered as a destination');
    await host.type(select,night);
    check(await fit(host,'#archiveSession')&&await host.ev(`return document.querySelector('${select}').value==='${night}'&&!document.querySelector('#archiveSession [data-save]').disabled`),w+' confirm the destination in a fitting dialog');
    await shot(host,'session',w);
    if(w===390){
      await host.click('#archiveSession [data-cancel]');
      check(await host.until(`return !document.querySelector('#archiveSession[open]')&&!(await (await fetch('${url}')).json()).session_recording`),'cancel leaves the archived source unlinked');
    } else await host.click('#archiveSession [data-save]');
  }
  const session=await host.until(`const r=await fetch('${url}/session');if(!r.ok)return false;
    const s=await r.json();return ['ready','failed'].includes(s.status)&&s`,55000);
  check(session?.status==='ready'&&session.recording>0&&session.night===night,'the later audio belongs to the selected rehearsal',session);
  if(!session?.recording)throw Error('session conversion did not yield an audio recording');
  const audio='/api/recordings/'+session.recording;
  check(await host.ev(`const r=await fetch('${audio}');if(!r.ok)return false;const rec=await r.json();
    return rec.state==='draft'&&rec.visibility==='private'&&rec.duration>4`),'host receives a separate private audio draft');
  check(await status(member,audio)===404&&await status(member,url+'/session')===404&&await status(member,url)===404,'sharing the clip discloses neither the source nor the later session recording');

  finish();
} catch(e) {finish(e)}
