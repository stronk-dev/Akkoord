// Real permission, stream, chat mount, selection and playback API. Only the
// media boundary is synthetic. No external traffic or microphone access.
import {execFileSync} from 'node:child_process';
import {page,check,sleep,finish} from './cdp.mjs';
const [base,invite,second,bin,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q],{encoding:'utf8'}).trim();
const post=(p,url,body)=>p.ev(`const r=await fetch(${JSON.stringify(url)},{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(body)})});return {status:r.status,j:await r.json()}`);
const visible=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})?.offsetWidth`,12000);
const fit=(p,sel)=>p.ev(`const el=document.querySelector(${JSON.stringify(sel)});return el.offsetWidth>0&&el.scrollWidth<=el.clientWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`);
const fake=()=>{
  const canvas=document.createElement('canvas'),g=canvas.getContext('2d');
  canvas.width=320;canvas.height=180;
  setInterval(()=>{g.fillStyle='#19282b';g.fillRect(0,0,320,180);g.fillStyle='white';g.fillText('Studio '+Date.now(),25,55)},100);
  const local=({audio,video})=>{
    const stream=video?canvas.captureStream(10):new MediaStream();
    if(audio){
      const ctx=new AudioContext(),tone=ctx.createOscillator(),dest=ctx.createMediaStreamDestination();
      tone.connect(dest);tone.start();void ctx.resume();
      stream.addTrack(dest.stream.getAudioTracks()[0]);
    }
    return stream;
  };
  Object.defineProperty(navigator,'mediaDevices',{value:{getUserMedia:async opts=>{window.constraints=opts;return local(opts)},enumerateDevices:async()=>[]}});
  window.RTCPeerConnection=class{
    iceGatheringState='complete';connectionState='connected';senders=[];recv=[];
    addTransceiver(t,o){
      if(o.direction==='recvonly'){this.recv.push(t);return}
      this.senders.push({track:t,getParameters:()=>({encodings:[{}]}),setParameters:async()=>{},async replaceTrack(t){this.track=t}});
    }
    getSenders(){return this.senders}
    async getStats(){return new Map()}
    async createOffer(){return {type:'offer',sdp:'v=0'}}
    async setLocalDescription(o){this.localDescription=o}
    async setRemoteDescription(){
      if(this.recv.length)local({audio:true,video:this.recv.includes('video')}).getTracks().forEach(track=>this.ontrack({track}));
    }
    close(){this.connectionState='closed'}
  };
  const fetchSameOrigin=window.fetch.bind(window);
  window.edges=[];
  window.fetch=(input,init)=>{
    const u=new URL(input.url||input,location.href);
    if(u.origin===location.origin){
      // Simulate transient responses only on the viewer's status read.
      // Grants, mutations, event settings and permissions remain real.
      const state=sessionStorage.getItem('fixtureSignal');
      if(state&&/\/live\/streams\/\d+$/.test(u.pathname)){
        if(state==='down')return Promise.resolve(new Response('{}',{status:503}));
        return fetchSameOrigin(input,init).then(async r=>r.ok?Response.json({...await r.json(),state}):r);
      }
      return fetchSameOrigin(input,init);
    }
    if(!['ingest.test','playback.test'].includes(u.hostname))throw Error('unexpected external request');
    if(init.method==='POST')window.edges.push({host:u.hostname,token:u.searchParams.has('fwjwt'),offset:u.searchParams.get('startunix'),sound:u.searchParams.has('video'),safe:init.credentials==='omit'&&init.referrerPolicy==='no-referrer'&&init.headers['Content-Type']==='application/sdp'});
    return Promise.resolve(new Response('v=0',{status:201,headers:{Location:'/session'}}));
  };
  const native=HTMLMediaElement.prototype.canPlayType;
  HTMLMediaElement.prototype.canPlayType=function(mime){return /mpegurl/i.test(mime)?'':native.call(this,mime)};
};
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
    await a.click('.bc [data-start]');
    check(await visible(a,'.bc-air [data-stop]'),w+' broadcasting');
    check(await a.until(`return window.edges.some(e=>e.host==='ingest.test'&&e.safe)&&document.querySelector('.bc-air [data-count]')?.textContent.includes('4')`,19000),w+' WHIP and private viewer count');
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
    sql(`UPDATE live_streams SET started_at=started_at-180 WHERE id=${id}`);
    await b.go(day);
    await b.ev(`document.documentElement.dataset.theme='${theme}'`);
    check(await visible(b,'.bc-event a'),w+' viewer finds the broadcast on the appointment');
    await b.click('.bc-event a');
    check(await b.until(`return location.pathname.endsWith('/live/${id}')&&window.edges.some(e=>e.host==='playback.test'&&e.safe&&e.token)&&!document.querySelector('#vLive [data-count]')`,9000),w+' WHEP with short grant, no count');
    check(await fit(b,'#vLive .bc-stage'),w+' viewer fits');
    await shot(b,'watch',w);
    await b.click('#vLive [data-unmute]');
    await b.click('#vLive [data-first]');
    check(await b.until(`return Number(window.edges.at(-1)?.offset)<=-175`),w+' start from the beginning');
    await b.click('#vLive [data-edge]');
    check(await b.until(`return !window.edges.at(-1).offset`),w+' back to live');
    await b.click('#vLive [data-back]');
    check(await b.until(`return Number(window.edges.at(-1).offset)<=-29`),w+' rewind thirty seconds');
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
    await hold(a,true);
    check(await a.until(`return !document.querySelector('.bc-air[open]')`,10000),w+' deliberate hold ends the show');
    check(await b.until(`return document.querySelector('#vLive [data-controls]')?.hidden&&document.querySelector('#vLive [data-cover]')?.textContent.includes('Afgelopen')`,11000),w+' viewer sees end, not a stale picture');
    check((await post(b,'/api/live/streams/'+id+'/play',{})).status===404,w+' cannot renew after stop');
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
