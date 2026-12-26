// Real permission, stream, chat mount, selection and playback API. Only the
// media boundary is synthetic. No external traffic or microphone access.
import {fake} from './live-rtc.mjs';
import {execFileSync} from 'node:child_process';
import {page,check,sleep,finish} from './cdp.mjs';
const [base,invite,second,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const post=(p,url,body)=>p.ev(`const r=await fetch(${JSON.stringify(url)},{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})});return {status:r.status,j:await r.json()}`);
const visible=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`,12000);
const fit=(p,sel)=>p.ev(`const el=document.querySelector(${JSON.stringify(sel)});return el.offsetWidth>0&&el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`);
const hold=async(p,complete)=>{
  await p.ev(`const b=document.querySelector('.bc-air [data-stop]');b.focus();b.dispatchEvent(new KeyboardEvent('keydown',{key:' ',bubbles:true}))`);
  if(!complete){
    await sleep(160);
    await p.ev(`document.querySelector('.bc-air [data-stop]').dispatchEvent(new KeyboardEvent('keyup',{key:' ',bubbles:true}))`);
    await sleep(1000);
  }
};
const shot=async(p,name,w)=>{
  if(process.env.E2E_SHOTS)await p.shot(process.env.E2E_SHOTS+'/live-'+name+'-'+w+'.png');
};
try{
  const a=await page(base),b=await page(base);
  for(const p of [a,b])await p.send('Page.addScriptToEvaluateOnNewDocument',{source:'('+fake.toString()+')()'});
  await a.join(invite,'Noor');await b.join(second,'Bas');
  execFileSync(bin,['admin','grant','-account',sql('SELECT min(id) FROM accounts'),'-data',db]);
  const ready=await post(a,'/api/admin/frameworks',{action:'connect',endpoint:'https://frameworks.test/graphql',token:'fake',rev:0,confirm:true});
  check(ready.status===200,'local synthetic tenant connected');
  sql("UPDATE plans SET live=1,video=1,may_public=1 WHERE key='basis'");
  const ev=await post(a,'/api/planner/events',{day:sql("SELECT date('now','localtime')"),kind:'repetitie',part:'avond',state:'bevestigd'});
  check(ev.status===201,'confirmed rehearsal created');
  const event=ev.j.id,day='/afspraak/'+event;
  for(const [w,h,theme] of [[390,844,'light'],[1440,960,'dark']]){
    for(const p of [a,b]){
      await p.size(w,h);await p.go(day);
      await p.ev(`document.documentElement.dataset.theme='${theme}'`);
    }
    if(w===390){
      check(await visible(a,'[data-bc=settings]'),'member can configure a live event');
      await a.click('[data-bc=settings]');
      await a.click('.bc [name=enabled]');
      await a.click('.bc [data-start]');
    }
    check(await visible(a,'[data-bc=open]'),w+' begin from the actual event');
    // E24: the night's Live block shares its one watch link before the stream.
    check(await a.until(`return /^\\/kijken\\/[0-9a-f]{32}$/.test(document.querySelector('.bc-event [data-watch-share]')?.dataset.watchShare||'')&&document.querySelector('.bc-event [data-watch-share]').offsetHeight>=44`,5000),w+' Link delen on the night’s Live block');
    {
      await a.ev(`window.__shared=[];navigator.share=async d=>{window.__shared.push(d.url)}`);
      await a.click('.bc-event [data-watch-share]');
      check(await a.until(`return window.__shared.length===1&&new URL(window.__shared[0]).pathname===document.querySelector('.bc-event [data-watch-share]').dataset.watchShare`,3000),w+' Link delen hands the watch link to the share sheet');
    }
    await a.click('[data-bc=open]');
    check(await a.until(`return !document.querySelector('.bc [data-start]')?.disabled&&window.constraints?.video?.height?.max===720`),w+' single 720p source');
    check(await a.ev(`return !document.querySelector('.bc [name=record]').checked&&document.querySelector('.bc [name=chat]').checked&&document.querySelector('.bc [name=device]').checked&&document.querySelector('.bc [name=audience]').value==='band'`),w+' audience, chat and recording defaults');
    await shot(a,'before',w);
    check(await fit(a,'.bc .bc-layout'),w+' live preparation fits');
    await a.ev(`document.documentElement.dataset.theme='${theme==='dark'?'light':'dark'}'`);
    check(await fit(a,'.bc .bc-layout'),w+' alternate theme fits');
    await a.ev(`document.documentElement.dataset.theme='${theme}'`);
    await a.click('.bc [name=record]');
    check(await a.ev(`return document.querySelector('.bc [name=session]').checked`),w+' rehearsal selected for session recording');
    await a.click('.bc [data-trial]');
    check(await a.until(`const v=document.querySelector('.bc-air video');if(!v?.srcObject||!window.edges.some(e=>e.host==='ingest.test'&&e.safe))return false;
      window.soundcheck=v.srcObject;return !document.querySelector('.bc-air .liveChat form')`,19000),w+' private soundcheck with camera, no chat');
    const trial=Number(sql("SELECT max(id) FROM live_streams WHERE trial=1 AND state!='ended'"));
    check(trial>0&&(await post(b,'/api/live/streams/'+trial+'/play',{})).status===404&&
      !Number(sql('SELECT count(*) FROM live_recordings WHERE stream_id='+trial)),w+' no trial audience or saved pre-roll');
    const open=await a.until(`const b=document.querySelector('.bc-air [data-promote]:enabled');return b?.offsetHeight>=56&&b.textContent.includes('Nu live gaan')`,19000);
    check(open,w+' go live in one tap from the private soundcheck');
    if(!open)throw Error('No promotion from the running trial');
    await shot(a,'trial',w);
    await a.click('.bc-air [data-promote]');
    check(await a.until(`return window.edges.some(e=>e.host==='ingest.test'&&e.safe)&&document.querySelector('.bc-air [data-count]')?.textContent.includes('4')`,19000),w+' WHIP and private viewer count');
    check(await a.until(`return !!document.querySelector('.bc-air [data-share-slot] [data-watch-share]')?.offsetWidth`,8000),w+' Link delen on the streamer screen while live');
    // E79: Kijklinks beside Link delen for a stream that is not Openbaar, inside the screen.
    check(await a.ev(`const b=document.querySelector('.bc-air [data-share-slot] [data-kijk-open]')?.getBoundingClientRect();return !!b&&b.height>=44&&b.left>=0&&b.right<=innerWidth`),w+' Kijklinks on the streamer screen while live');
    check(await a.ev(`return document.querySelector('.bc-air video').srcObject===window.soundcheck&&window.edges.filter(e=>e.host==='ingest.test').length===1`)&&
      sql('SELECT trial||record||session||chat FROM live_streams WHERE id='+trial)==='0111',w+' same ingest and camera, original recording and chat choices');
    const stopBox=await a.ev(`const el=document.querySelector('.bc-air [data-stop]'),b=el.getBoundingClientRect();
      return {height:b.height,bottom:b.bottom,viewport:innerHeight,hit:el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))}`);
    check(await fit(a,'.bc-air .bc-stage')&&stopBox.height>=56&&stopBox.bottom<=stopBox.viewport+1&&stopBox.hit,w+' stop is large and visible',stopBox);
    await shot(a,'broadcast',w);
    await hold(a,false);
    check(await visible(a,'.bc-air [data-stop]')&&(await a.text('.bc-air [data-info]')).includes('Houd vast'),w+' short press explains hold to stop');
    await a.click('.bc-air [data-audio]');
    check(await a.until(`return document.querySelector('.bc-air video').srcObject.getVideoTracks().length===0&&document.querySelector('.bc-air video').srcObject.getAudioTracks()[0].readyState==='live'`),w+' audio survives camera stop');
    await a.click('.bc-air [data-mark]');
    check(await a.until(`return (await (await fetch('/api/live/streams/'+(await (await fetch('/api/live/streams')).json())[0].id)).json()).moments.length===1`),w+' host mark saved');
    const id=Number(sql("SELECT max(id) FROM live_streams WHERE state='live'"));
    // Advance the clock for both the stream and its growing recording.
    const firstPart=()=>Number(sql(`SELECT object_id FROM live_recordings WHERE stream_id=${id} ORDER BY recorded_at,object_id LIMIT 1`));
    for(let i=0;i<80&&!firstPart();i++)await sleep(100);
    const part=firstPart();
    check(part>0,w+' recording available for rewind');
    sql(`BEGIN; UPDATE live_streams SET started_at=started_at-180 WHERE id=${id};
      UPDATE live_recordings SET recorded_at=(SELECT started_at FROM live_streams WHERE id=${id}) WHERE object_id=${part}; COMMIT;`);
    // E23: a lid who does not follow her own band hears it is live (bell, under
    // "events") and finds Nu live on Vandaag: one tap Kijken opens the player.
    const told=(await (await b.ev(`return fetch('/api/notices').then(r=>r.json())`))).filter(n=>n.kind==='scene-live'&&n.what==='broadcast');
    check(told.length===1&&told[0].page==='/live/'+id&&told[0].alert?.kind==='events'&&told[0].alert?.body==='Avondband is nu live'&&!told[0].following,w+' own band notice for a lid without a follow, once, under events',told);
    const watch=`#tLive #tLiveWatch[href="/live/${id}"]`;
    // S58: the rehearsal's own appointment window (three hours before its
    // start until four after, UX §4af) must not push Nu live below the first
    // screen. Pin the start each way, so the check does not depend on the
    // hour the runner happens to run at. S60: before the start Straks asks
    // Kom je? with Kan / Kan niet, in view under a Nu live tile only as tall
    // as its content; once the rehearsal has begun it says since when and
    // asks nothing; after its window it leaves Straks.
    const clock=sql("SELECT strftime('%H:%M','now','localtime')");
    const at=m=>sql(`SELECT strftime('%H:%M','now','localtime','${m} minutes')`);
    const cases=[
      ['before the start',clock<'23:00'?at(60):null],
      ['under way',clock>='01:00'?at(-60):null],
      ['outside the window',clock>='04:10'?at(-245):at(185)],
    ];
    const vdag=sql("SELECT date('now','localtime')");
    for(const [when,start] of cases){
      if(!start){console.log('skip '+when+' at '+clock);continue}
      const inside=when!=='outside the window',key={'before the start':'before','under way':'underway'}[when]??'outside';
      sql(`UPDATE events SET start='${start}' WHERE id=${event}`);
      await b.go('/');
      const st=await b.ev(`const s=await (await fetch('/api/me/start')).json();return {appt:s.widgets.some(x=>x.id==='straks'&&x.r===0),first:s.widgets[0]?.id}`);
      check(st.appt===inside,w+' rehearsal pinned '+when,st);
      check(st.first==='live',w+' Nu live leads Vandaag '+when,st);
      check(await visible(b,watch),w+' Vandaag shows Nu live with Kijken '+when);
      await b.ev(`document.documentElement.dataset.theme='${theme}'`);
      await shot(b,'vandaag-nulive-'+key+'-'+theme,w);
      if(process.env.E2E_SHOTS){
        const other=theme==='dark'?'light':'dark';
        await b.ev(`document.documentElement.dataset.theme='${other}'`);await sleep(200);
        await shot(b,'vandaag-nulive-'+key+'-'+other,w);
        await b.ev(`document.documentElement.dataset.theme='${theme}'`);
      }
      const tileBox=await b.ev(`const t=document.querySelector('#tLive'),a=t.querySelector('#tLiveWatch'),r=a.getBoundingClientRect();
        return {text:t.textContent.replace(/\\s+/g,' ').trim(),h:r.height,top:r.top,bottom:r.bottom,vh:innerHeight,hit:a.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),fit:document.documentElement.scrollWidth<=innerWidth+1,tile:Math.round(t.getBoundingClientRect().height),need:Math.round(a.getBoundingClientRect().bottom-t.getBoundingClientRect().top)}`);
      check(/Nu live/.test(tileBox.text)&&/Avondband/.test(tileBox.text)&&/Begonnen/.test(tileBox.text)&&tileBox.h>=44&&tileBox.top>=0&&tileBox.bottom<=tileBox.vh&&tileBox.hit&&tileBox.fit,w+' Nu live is in view, its Kijken a full target, '+when,tileBox);
      // S60: on a phone the tile ends about a padding under Kijken, no empty red below it.
      if(w===390)check(tileBox.tile-tileBox.need<=40,w+' Nu live is as tall as its content '+when,tileBox);
      if(inside){
        // Straks stays right under it.
        const order=await b.ev(`const ids=[...document.querySelectorAll('[data-w]')].filter(e=>e.offsetWidth).sort((x,y)=>{const a=x.getBoundingClientRect(),b=y.getBoundingClientRect();return a.top-b.top||a.left-b.left}).map(e=>e.dataset.w);return ids.slice(0,2).join(',')`);
        check(order==='live,straks',w+' Straks follows Nu live in its window',order);
      }
      const straks=await b.ev(`const t=document.querySelector('#tStraks');const ans=[...(t?.querySelectorAll('[data-kom-ans][data-day="${vdag}"]')??[])];
        const fold=innerHeight-(innerWidth<701?70:0);
        return {text:(t?.textContent??'').replace(/\\s+/g,' ').trim(),line:t?.querySelector('.tl')?.textContent??'',kom:!!t?.querySelector('#tKom[data-kom="${event}"]'),ans:ans.map(x=>{const r=x.getBoundingClientRect(),h=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {a:x.dataset.komAns,top:Math.round(r.top),bottom:Math.round(r.bottom),fold,hit:x===h||x.contains(h)}})}`);
      if(when==='before the start'){
        check(straks.kom&&straks.ans.length===2&&straks.ans.every(x=>x.top>=0&&x.bottom<=x.fold&&x.hit),w+' before the start: Kom je? with Kan and Kan niet in view under Nu live',straks);
      }else if(when==='under way'){
        check(new RegExp('Bezig sinds '+start).test(straks.text)&&!straks.kom&&!straks.ans.length&&!/nog jouw antwoord/.test(straks.line),w+' under way: Straks says Bezig sinds '+start+' and asks no Kom je?',straks);
      }else if(clock>='04:10'){
        const nx=await b.ev(`const s=await (await fetch('/api/me/start')).json();return (s.widgets.find(x=>x.id==='straks')?.data?.next??[]).map(e=>e.id)`);
        check(!nx.includes(event)&&!straks.kom&&!straks.ans.length&&!/Bezig/.test(straks.text),w+' after its window the rehearsal leaves Straks',{nx,straks});
      }
    }
    sql(`UPDATE events SET start=NULL WHERE id=${event}`);
    await shot(b,'vandaag',w);
    await b.click(watch);
    check(await b.until(`return location.pathname.endsWith('/live/${id}')&&!!document.querySelector('#vLive')`,9000),w+' one tap from Vandaag opens the player');
    await b.go(day);
    await b.ev(`document.documentElement.dataset.theme='${theme}'`);
    check(await visible(b,'.bc-event a'),w+' viewer finds the broadcast on the appointment');
    // Model the initial response while the provider still has the first
    // recording pending. Keep the actual grant and all later replies.
    if(w===1440)await b.ev(`const actual=window.fetch;window.fetch=async (...args)=>{
      const r=await actual(...args);
      if(!r.ok||!new URL(args[0].url||args[0],location.href).pathname.endsWith('/streams/${id}/play'))return r;
      window.fetch=actual;window.joinedBeforeReady=true;
      return Response.json({...await r.json(),parts:[]});
    }`);
    await b.click('.bc-event a');
    check(await b.until(`return location.pathname.endsWith('/live/${id}')&&window.edges.some(e=>e.host==='playback.test'&&e.safe&&e.token)&&!document.querySelector('#vLive [data-count]')`,9000),w+' WHEP with short grant, no count');
    check(await b.until(`const v=document.querySelector('#vLive video');return v&&!v.canPlayType('application/vnd.apple.mpegurl')&&v.srcObject?.active&&!v.paused&&v.currentTime>0`),w+' live video plays without native HLS');
    check(await fit(b,'#vLive .bc-stage'),w+' viewer fits');
    await shot(b,'watch',w);
    if(w===1440){
      // Check the usable areas, including overflow inside the player.
      for(const [width,height] of [[1366,768],[1536,864],[1920,1080],[1440,900]]){
        await b.size(width,height);
        const box=await b.ev(`await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
          const stage=document.querySelector('#vLive .bc-stage'), q=s=>stage.querySelector(s);
          const main=q('.bc-main'), screen=q('.bc-screen'), chat=q('.liveChat'), bar=q('[data-seek] input');
          const video=screen.getBoundingClientRect(), panel=chat.getBoundingClientRect(), track=bar.getBoundingClientRect();
          const hit=el=>{const r=el.getBoundingClientRect();return el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
          return {fit:[stage,main,chat,q('[data-controls]')].every(e=>e.scrollWidth<=e.clientWidth+1),
            monitor:Math.round(video.width/main.clientWidth*100),height:video.height,track:Math.round(track.width/main.clientWidth*100),
            alongside:panel.left>=video.right&&panel.top<video.top&&panel.bottom>=track.bottom,
            reachable:[bar,q('[data-play]'),q('[data-back]'),q('[data-clip]'),q('.liveChat input')].every(hit)}`);
        check(box.fit&&box.monitor>=98&&box.height>=height*.48&&box.track>=96&&box.alongside&&box.reachable,
          width+' viewer uses both columns with timeline, clip and composer in reach',box);
        await shot(b,'workspace',width);
      }
    }
    await b.click('#vLive [data-unmute]');
    const seek=async(button,condition,label)=>{
      const before=await b.ev('return window.edges.length');
      await b.click(`#vLive [data-${button}]`);
      const ok=await b.until(`const e=window.edges.at(-1), max=Number(document.querySelector('#vLive [data-seek] input').max);
        return window.edges.length>${before}&&e.safe&&e.token&&e.offset===null&&(${condition})`);
      check(ok,w+' '+label,ok?undefined:await b.ev('return window.edges.at(-1)'));
    };
    if(w===1440)check(await b.ev('return !!window.joinedBeforeReady'),'initial live grant predates the recording');
    const ready=()=>sql(`SELECT state FROM fw_objects WHERE id=${part}`)==='ready';
    for(let i=0;i<100&&!ready();i++)await sleep(100);
    check(ready(),w+' the recording is playable by the first seek');
    await seek('first',`Number(e.part)===${part}&&e.start===null`,'start at the beginning of the recording');
    // Back to live while the grant takes 1.5 s: the request still asks for the live edge, not a second or two behind it.
    await b.ev(`sessionStorage.setItem('fixturePlayDelay','1500')`);
    await seek('edge','e.part===null&&e.start===null','back to live');
    await b.ev(`sessionStorage.removeItem('fixturePlayDelay')`);
    await seek('back',`Number(e.part)===${part}&&e.start!==null&&Math.abs(max-Number(e.start)-30)<=3`,'rewind thirty seconds');
    await b.click('#vLive [data-audio]');
    check(await b.until(`return window.edges.at(-1).sound`),w+' viewer requests audio only');
    await b.click('#vLive [data-clip]');
    check(await visible(b,'.bc [data-range=from]'),w+' private clip selection');
    await b.click('.bc [data-save]');
    check(await b.until(`return (await (await fetch('/api/live/streams/${id}')).json()).moments.some(m=>m.from<m.to)`),w+' selection saved separately from the owner’s mark');
    if(w===390){
      for(const [state,line] of [['starting','Binnenkort live'],['interrupted','even weg'],['down','elke minuut']]){
        await b.ev(`sessionStorage.setItem('fixtureSignal','${state}')`);
        await b.go('/live/'+id);
        check(await b.until(`return document.querySelector('#vLive [data-cover]')?.textContent.includes('${line}')&&!window.edges.length`),w+' honest viewer state for '+state);
      }
      await b.ev(`sessionStorage.removeItem('fixtureSignal')`);
      await b.go('/live/'+id);
      check(await visible(b,'#vLive [data-unmute]'),'viewer recovers');
    }
    await visible(a,'.bc-air .liveChat form input');
    await a.type('.bc-air .liveChat form input','Fijne avond '+w);
    await a.click('.bc-air .liveChat form [type=submit]');
    check(await a.until(`return document.querySelector('.bc-air .lc-log')?.innerText.includes('Fijne avond ${w}')`),w+' host closes with a message');
    await hold(a,true);
    check(await a.until(`return !document.querySelector('.bc-air[open]')`,10000),w+' deliberate hold ends the show');
    const after='.bc-after[open]';
    const ended=await a.until(`return document.querySelector('${after}')?.innerText.includes('Klaar.')`,2500);
    check(ended,w+' stopping opens a persistent after-stream page');
    if(ended){
      check(await fit(a,after)&&await a.ev(`const d=document.querySelector('${after}');return d.innerText.includes('4 kijkers')&&d.innerText.includes('Opnames')&&!!d.querySelector('[data-after=night]')`),w+' audience, audio and evening fit the host screen');
      check(await a.until(`return !!document.querySelector('${after} [data-link]:not([hidden]) [data-watch-share]')?.offsetWidth`,6000),w+' Link delen on the after page');
      await shot(a,'after',w);
      await a.click(after+' [data-after=chat]');
      check(await a.until(`return document.querySelector('${after} .lc-log')?.innerText.includes('Fijne avond ${w}')&&!document.querySelector('${after} .liveChat form')?.offsetWidth`,12000),w+' read the completed stream chat');
      const take=await a.until(`return document.querySelector('${after} a[data-after=audio]')?.getAttribute('href')`,35000);
      check(take&&/\/opnames\/\d+/.test(take)&&await a.ev(`return (await fetch('/api/recordings/'+decodeURI('${take}').split('/opnames/')[1].split('/')[0])).ok`),w+' saved sound links to the real private recording',take);
      if(take){
        await a.click(after+' [data-after=audio]');
        check(await a.until(`return location.pathname.includes('/opnames/'+decodeURI('${take}').split('/opnames/')[1].split('/')[0])&&!document.querySelector('${after}')`),w+' open the uploaded recording');
      }
    }
    check(await b.until(`return document.querySelector('#vLive [data-controls]')?.hidden&&document.querySelector('#vLive [data-cover]')?.textContent.includes('Afgelopen')`,11000),w+' viewer sees end, not a stale picture');
    check((await post(b,'/api/live/streams/'+id+'/play',{})).status===404,w+' cannot renew after stop');
    check(await b.until(`const s=await (await fetch('/api/me/start')).json();return !s.widgets.some(x=>x.id==='live')&&!(await (await fetch('/api/notices')).json()).some(n=>n.kind==='scene-live'&&n.what==='broadcast')`,8000),w+' Nu live and the notice go when the stream stops');
  }
  await a.go(day);
  await visible(a,'[data-bc=open]');
  await a.click('[data-bc=open]');
  await a.until(`return !!document.querySelector('.bc [data-start]:enabled')`);
  await a.click('.bc [name=device]');
  await a.click('.bc [data-start]');
  check(await a.until(`return document.querySelector('.bc-air [data-count]')?.textContent.includes('4')`,19000),'start without a recording');
  await hold(a,true);
  check(await a.until(`const d=document.querySelector('.bc-after[open]');return d?.innerText.includes('geen video')&&d.innerText.includes('7 dagen')&&!d.querySelector('[data-after=video],[data-after=audio]')`,5000),'no recording promises no video or sound, and names chat expiry');
  if(await a.ev(`return !!document.querySelector('.bc-after[open]')`)){
    await shot(a,'no-recording',1440);
    await a.click('.bc-after [data-after=done]');
    check(await a.until(`return !document.querySelector('.bc-after[open]')&&!!document.querySelector('[data-bc=open]')`),'done returns to the event');
  }
  await a.go(day);
  check(await visible(a,'[data-bc=open]'),'next show can be prepared');
  await a.click('[data-bc=open]');
  await a.click('.bc [data-mode]');
  await a.click('.bc [data-start]');
  check(await visible(a,'.bc [data-secret] input'),'encoder preview receives destination');
  check(await a.ev(`return document.querySelector('.bc [data-secret] input').value==='rtmps://ingest.test/live'&&document.querySelectorAll('.bc [data-secret] input').length===2`),'OBS address and key are separate');
  check(await b.ev(`return !(await (await fetch('/api/live/streams')).json()).length`),'no preview viewers');
  await a.click('.bc .ovClose');
  finish();
}catch(e){finish(e)}
