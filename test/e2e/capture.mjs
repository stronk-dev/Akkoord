// Real IndexedDB and upload endpoints, deterministic MediaRecorder delivery.
// recordings.mjs separately exercises a real browser encoder and fake mic.
import { page, check, finish } from './cdp.mjs';
// K27: Toevoegen asks "Wat is het?" first; these recordings are an evening.
const pickOrigin = async p => { if (await p.until(`return !!document.querySelector('#rForm [data-origin=avond]')`, 4000)) await p.ev(`document.querySelector('#rForm [data-origin=avond]').click()`) };
const [base, invite, second, side] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;

try {
  const A = await page(base), B = await page(base);
  await A.go('/');
  await A.ev(`return new Promise((resolve,reject)=>{
    const r=indexedDB.open('akkoord-rec',1);
    r.onupgradeneeded=()=>r.result.createObjectStore('chunks',{keyPath:['id','seq']});
    r.onerror=()=>reject(r.error);
    r.onsuccess=()=>{
      const tx=r.result.transaction('chunks','readwrite');
      tx.objectStore('chunks').put({id:1,seq:0,off:0,blob:new Blob(['unowned'])});
      tx.oncomplete=()=>{r.result.close();resolve(true)};
    }
  })`);
  await A.join(invite, 'Anna'); await B.join(second, 'Bas');
  await A.go('/opnames');
  const cookies = async p => (await p.send('Network.getCookies', { urls: [base] })).cookies;
  const original = await cookies(A), other = await cookies(B);
  const switchSession = async cs => {
    await A.send('Network.clearBrowserCookies');
    await A.send('Network.setCookies', { cookies: cs.map(({name,value,path}) => ({name,value,path,url:base})) });
    await A.go('/opnames');
    await A.click('#rNew'); await pickOrigin(A);
    await A.until('return !!document.querySelector("#rForm")');
  };
  const setup = async abort => {
    await A.go('/opnames');
    await A.click('#rNew'); await pickOrigin(A);
    await A.until('return !!document.querySelector("[data-a=record]")');
    await A.ev(`
      window.w = new Uint8Array(16044);
      const v=new DataView(w.buffer);
      for(const [off,s] of [[0,'RIFF'],[8,'WAVEfmt '],[36,'data']]) w.set(new TextEncoder().encode(s),off);
      for(const [off,n] of [[4,16036],[16,16],[24,8000],[28,16000],[40,16000]]) v.setUint32(off,n,true);
      for(const [off,n] of [[20,1],[22,1],[32,2],[34,16]]) v.setUint16(off,n,true);
      for(let i=44;i<w.length;i++) w[i]=i%251;
      window.MediaRecorder=class {
        static isTypeSupported(){return true}
        mimeType='audio/wav';
        start(){this.state='recording';window.rec=this}
        part(i,j){this.ondataavailable({data:new Blob([w.slice(i,j)])})}
        stop(){this.state='inactive';this.part(12000);queueMicrotask(()=>this.onstop())}
      };
      // Hold the final transaction open past the old 300 ms delay. Or abort
      // the middle piece after the add request itself has succeeded.
      const orig=IDBObjectStore.prototype.add;
      IDBObjectStore.prototype.add=function(value,...rest){
        const r=orig.call(this,value,...rest);
        if(this.name==='pieces') r.addEventListener('success',()=>{
          if(${abort} && value.off===6000){window.aborted=true;this.transaction.abort()}
          if(!${abort} && value.off===12000){
            const until=performance.now()+450;
            const hold=()=>{if(performance.now()<until)this.get(r.result).onsuccess=hold};
            hold();
            this.transaction.addEventListener('complete',()=>window.committed=true);
          }
        });
        return r;
      };
      window.calls=[];
      const origFetch=fetch;
      window.fetch=async (url,opt)=>{
        if(typeof url==='string' && /\\/recordings\\/\\d+\\/(chunk|complete)/.test(url)){
          calls.push({url,committed:!!window.committed});
          if(!${abort}) throw new TypeError('offline');
        }
        return origFetch(url,opt);
      };
      document.querySelector('#rForm [name=name]').value='Avondtest';
    `);
    await A.send('Runtime.evaluate',{expression:"document.querySelector('[data-a=record]').click()",userGesture:true});
    await A.until("return !!document.querySelector('#micStart:enabled')");
    await A.click('#micStart');
    await A.until('return !!document.querySelector("#rRecT") && /[0-9]$/.test(location.pathname)');
    const id = await A.ev('rec.part(0,6000);rec.part(6000,12000);return +location.pathname.split("/").pop()');
    if (!abort) {
      const otherTab = await A.newTab();
      await otherTab.go('/opnames/'+id);
      await otherTab.click('.rec-recovery [data-a=del]');
      await otherTab.click('.rec-recovery [data-a=del]');
      check(await otherTab.until("return document.querySelector('#toast').textContent.includes('ander tabblad')"), 'second tab cannot discard a live capture');
      await otherTab.closeTab();
      await A.send('Page.bringToFront');
      await A.click('[data-a=recstop]');
      await A.click('[data-a=recstop]');
    }
    return id;
  };
  const id = await setup(false);
  const path = '/api/recordings/'+id;
  check(await A.until(`return document.querySelector('.rec-recovery')?.textContent.includes('Geen verbinding')`), 'offline stop offers recovery');
  check(await A.ev('return committed && calls.length===1 && calls[0].committed'), 'no final send before the delayed transaction commits');
  const digest = await A.ev('return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",w))).join()');
  if (shots) {
    for (const [width,height] of [[1440,900],[390,844]]) {
      await A.size(width,height);
      await A.ev(`document.querySelector('.rec-recovery').scrollIntoView({block:'center'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`);
      await A.shot(shots+'/capture-'+width+'.png');
    }
  }
  await switchSession(other);
  check(await A.ev(`return (await fetch('/api/me').then(r=>r.json())).name==='Bas' && !document.querySelector('.rec-recovery') && (await fetch('${path}')).status===404`), 'same device, second account cannot see the draft or recovery controls');
  await switchSession(original);
  check(await A.until(`return document.querySelector('#recRecoveries [data-a=recresume]')!=null`), 'owner can recover after reopening on the same device');
  await A.go(side.replace(base,''));
  await A.age16(); await A.click('#inbA .pri');
  await A.until("return location.pathname.startsWith('/b/zijband/')");
  await A.go('/b/zijband/opnames');
  await A.click('#rNew'); await pickOrigin(A);
  check(await A.until("return !!document.querySelector('#rForm') && !document.querySelector('.rec-recovery')"), 'same account in another band cannot recover this recording');
  await A.go('/b/testband/opnames/'+id);
  await A.ev(`const orig=fetch;window.fetch=(url,opt)=>url==='${path}'?Promise.resolve(Response.json({},{status:401})):orig(url,opt)`);
  await A.click('[data-a=recresume]');
  check(await A.until("return !document.querySelector('.rec-recovery')"), '401 clears the recovery controls');
  await A.go('/b/testband/opnames/'+id);
  check(await A.until("return !!document.querySelector('[data-a=recresume]')"), 'owner recovers after signing back in');
  await A.ev(`
    const orig=fetch;
    window.mode=404;
    window.sends=0;
    window.fetch=async (url,opt)=>{
      if(url==='${path}' && mode) return Response.json({}, {status:mode});
      if(typeof url==='string' && url.startsWith('${path}/chunk')){
        sends++;
        const r=await orig(url,opt);
        if(sends===1) throw new TypeError('lost reply');
        return r;
      }
      return orig(url,opt);
    }
  `);
  const retry=async () => {
    await A.ev("window.previous=document.querySelector('[data-a=recresume]');previous.click()");
    await A.until("return !previous.isConnected");
    await A.until(`return !!document.querySelector('[data-a=recresume]:enabled')`);
  };
  await retry();
  check((await A.text('.rec-recovery')).includes('niet bereikbaar'), '404 keeps the local recording');
  await A.ev('mode=403'); await retry();
  check((await A.text('.rec-recovery')).includes('Geen toegang') && await A.ev('return sends===0'), '403 keeps it private without replay');
  await A.ev('mode=0'); await retry();
  check(await A.ev(`return (await fetch('${path}').then(r=>r.json())).received===16044`), 'lost reply after server accepted the bytes');
  await A.click('[data-a=recresume]');
  check(await A.until(`const r=await fetch('${path}').then(r=>r.json());return r.state==='draft' && r.visibility==='private' && r.size===16044 && sends===1`), 'retry verifies acknowledged bytes and finishes one private draft');
  check(await A.ev(`const b=await fetch('${path}/audio').then(r=>r.arrayBuffer());return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b))).join()`)===digest, 'source and recovered bytes are identical');
  check(await B.ev(`return (await fetch('${path}/audio')).status===404`), 'other member still cannot play it');
  const broken=await setup(true);
  check(await A.until(`return window.aborted && document.querySelector('.rec-recovery')?.textContent.includes('alleen in dit tabblad')`), 'transaction abort stops recording and identifies volatile audio');
  check(await A.ev(`return !calls.length && !document.querySelector('[data-a=recresume]') && (await fetch('/api/recordings/${broken}').then(r=>r.json())).state==='uploading'`), 'no shifted tail and no completion');
  await A.ev(`HTMLAnchorElement.prototype.click=function(){window.rescue={name:this.download,url:this.href}}`);
  await A.click('[data-a=recdownload]');
  check(await A.until(`return window.rescue?.name.includes('onvolledig') && (await fetch(rescue.url).then(r=>r.blob())).size===16044`), 'in-memory rescue retains all available bytes and labels the file incomplete');
  await A.click('.rec-recovery [data-a=del]'); await A.click('.rec-recovery [data-a=del]');
  check(await A.until(`return (await fetch('/api/recordings/${broken}')).status===404 && !document.querySelector('.rec-recovery')`), 'explicit discard removes the unfinished recording');
  await A.go('/opnames');
  await A.click('#rNew'); await pickOrigin(A);
  check(await A.until(`return document.querySelector('#rForm') && !document.querySelector('.rec-recovery')`), 'finished and discarded drafts no longer offered');
  check(await A.ev(`return new Promise(resolve=>{
    const r=indexedDB.open('akkoord-rec');
    r.onsuccess=async()=>{
      const count=name=>new Promise(done=>{const q=r.result.transaction(name).objectStore(name).count();q.onsuccess=()=>done(q.result)});
      resolve(await count('drafts')===0 && await count('pieces')===0 && await count('chunks')===1);
    }
  })`), 'cleanup preserves unowned legacy bytes without adopting them');
  // Real browser encoder, fake microphone, no server codecs. Switch
  // inputs, lose one, listen privately, then start with no server ID.
  await A.send('Page.bringToFront');
  await A.ev(`
    const media=navigator.mediaDevices, get=media.getUserMedia.bind(media);
    window.testTracks=[];window.inputs=['One','Two'];window.denied=true;
    media.enumerateDevices=async()=>inputs.map(id=>({kind:'audioinput',label:id,deviceId:id}));
    media.getUserMedia=async o=>{
      if(denied)throw new DOMException('Denied','NotAllowedError');
      const id=o.audio.deviceId?.exact||inputs[0]; delete o.audio.deviceId;
      if(!inputs.includes(id))throw new DOMException('Unavailable','NotFoundError');
      const stream=await get(o),track=stream.getAudioTracks()[0], settings=track.getSettings();
      testTracks.push(track);
      track.getSettings=()=>({...settings,deviceId:id,channelCount:2,sampleRate:48000});
      return stream;
    };
    navigator.storage.estimate=async()=>({quota:200e6,usage:20e6});
    navigator.storage.persist=async()=>false;
    window.posts=[];
    const send=window.fetch;
    window.fetch=async (url,opt)=>{
      if(url==='/api/recordings'&&opt?.method==='POST'){
        const data=JSON.parse(opt.body); posts.push(data);
        const res=await send(url,opt);
        if(posts.length===1){window.lost=(await res.json()).id;throw new Error('dropped receipt')}
        return res;
      }
      return send(url,opt);
    };
  `);
  const tap=sel=>A.send('Runtime.evaluate',{expression:`document.querySelector('${sel}').click()`,userGesture:true});
  await tap('[data-a=record]');
  check(await A.until("return document.querySelector('#micError')?.textContent.includes('Geen toegang') && micStart.disabled"),'permission rejection is actionable');
  await A.ev("denied=false");
  await tap('#micRefresh');
  check(await A.until("return !micStart.disabled && micInput.options.length===2 && micSettings.textContent.includes('48 kHz') && micStorage.textContent.includes('180 MB') && micStorage.textContent.includes('Weinig')"),'reported settings, quota and storage warning');
  await A.ev("micInput.value='Two';micInput.dispatchEvent(new Event('change'))");
  check(await A.until("return testTracks.length===2&&testTracks[0].readyState==='ended'&&!micStart.disabled&&micInput.value==='Two'"),'selecting an input releases the old one');
  await A.ev("inputs=['One'];navigator.mediaDevices.dispatchEvent(new Event('devicechange'))");
  check(await A.until("return micStart.disabled&&!micRefresh.hidden&&testTracks[1].readyState==='ended'"),'unplug prevents a silent start');
  await tap('#micRefresh');
  await A.until('return !micStart.disabled');
  const screenshot=async (name,sel)=>{
    for(const [w,h] of [[1440,900],[390,844]]){
      await A.size(w,h);
      await A.ev(`await new Promise(r=>setTimeout(r,150))`);
      check(await A.ev(`const el=document.querySelector('${sel}'),r=el.getBoundingClientRect();
        const close=el.querySelector('#micClose')?.getBoundingClientRect();
        return r.width&&r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1&&(!close||close.top>=0&&close.bottom<innerHeight)`),name+' fits '+w);
      if(shots)await A.shot(shots+'/'+name+'-'+w+'.png');
    }
  };
  await screenshot('mic-check','#micCheck');
  await tap('#micTest');
  check(await A.until("return !micPreview.hidden && micPreview.src.startsWith('blob:') && !posts.length",13000),'ten-second test stays on device');
  await tap('#micPreview');
  await A.ev("await micPreview.play();micPreview.pause()");
  await A.click('#micDiscard');
  check(await A.ev("return micPreview.hidden&&!micPreview.hasAttribute('src')"),'discard revokes the sample');
  await A.click('#micClose');
  check(await A.until("return !document.querySelector('#micCheck')&&testTracks.every(t=>t.readyState==='ended')"),'close releases all inputs');
  const network=offline=>A.send('Network.emulateNetworkConditions',{offline,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await network(true);
  await A.ev(`Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>false});
    document.querySelector('#rForm [name=name]').value='Zonder netwerk'`);
  await tap('[data-a=record]');
  await A.until("return !!document.querySelector('#micStart:enabled')");
  await tap('#micStart');
  check(await A.until("return !!document.querySelector('.rrec')&&!posts.length"),'local start before any server request');
  await A.ev("testTracks.at(-1).dispatchEvent(new Event('mute'))");
  check(await A.until("return !rRecMute.hidden"),'muted track shows warning');
  await A.ev("testTracks.at(-1).dispatchEvent(new Event('unmute'))");
  await A.until("return rRecMute.hidden && rRecT.textContent!=='0:00'");
  await A.click('[data-a=recmark]');
  await screenshot('mic-recording','.rrec');
  await A.ev("testTracks.at(-1).stop()");
  check(await A.until("return !!document.querySelector('.rec-recovery [data-a=reccontinue]:enabled')&&!posts.length&&!document.querySelector('.rec-recovery').textContent.includes('ontbreken')"),'clean track end seals offline recording with continuation');
  await tap('[data-a=reccontinue]');
  await A.until("return !!document.querySelector('#micStart:enabled')");
  await tap('#micStart');
  await A.until("return !!document.querySelector('#rRecT') && rRecT.textContent!=='0:00'");
  await A.click('[data-a=recstop]');
  check(await A.ev("return !!document.querySelector('[data-a=recstop][data-armed]')&&testTracks.at(-1).readyState==='live'"),'a single accidental tap cannot stop a take');
  await A.click('[data-a=recstop]');
  check(await A.until("return document.querySelectorAll('.rec-recovery [data-a=recresume]:enabled').length===2 && !posts.length"),'two sealed local segments, neither registered');
  // Leave the durable prefix of a third capture as if its tab crashed
  // before the final data event. It must remain available, never uploaded.
  await A.ev(`return new Promise((resolve,reject)=>{
    const open=indexedDB.open('akkoord-rec');
    open.onsuccess=()=>{
      const tx=open.result.transaction(['drafts','pieces'],'readwrite');
      const ds=tx.objectStore('drafts'), ps=tx.objectStore('pieces');
      const q=ds.getAll();
      q.onsuccess=()=>{
        const d=q.result[0],id=-8,name='Onvolledige proef';
        ds.add({...d,id,name,request:{...d.request,name,client_id:crypto.randomUUID()},saved:4,sealed:false,ended:false});
        ps.add({who:d.who,id,off:0,blob:new Blob(['test'])});
      };
      tx.oncomplete=()=>{open.result.close();resolve(true)};
      tx.onabort=()=>reject(tx.error);
    }
  })`);
  await network(false);
  await A.ev("delete navigator.onLine;window.dispatchEvent(new Event('online'))");
  check(await A.until("return !!window.lost && posts.length>=2"),'simulate loss of first server response');
  const match=await A.ev('return {first:posts[0].client_id,id:lost}');
  await A.go('/b/testband/opnames');
  check(await A.until(`const list=await (await fetch('/api/recordings')).json();
    const first=list.find(r=>r.id===${match.id}),second=list.find(r=>r.continuation_of===${match.id});
    return list.filter(r=>r.name.startsWith('Zonder netwerk')).length===2 &&
      [first,second].every(r=>r?.state==='draft'&&r.visibility==='private'&&r.duration>0&&r.channels===2)`,18000),'reopen retries lost receipt once and links both private WebM files');
  check(await A.until(`const r=await (await fetch('/api/recordings/${match.id}')).json();
    return r.chapters.some(c=>c.marks?.some(m=>m.label==='Markering 1' && m.t>0 && m.t<=r.duration))`),'live marker survives offline delivery');
  check(await A.ev(`const a=new Audio('/api/recordings/${match.id}/audio');
    return await new Promise(resolve=>{a.oncanplay=()=>resolve(true);a.onerror=()=>resolve(false)})`),'WebM plays with ffmpeg disabled');
  await A.click('#rDraftStatus');
  check(await A.until(`const d=document.querySelector('.rec-recovery');
    return d?.textContent.includes('Onvolledige proef')&&!d.querySelector('[data-a=recresume]')&&
      !(await (await fetch('/api/recordings')).json()).some(r=>r.name==='Onvolledige proef')`),'crash before registration leaves only the incomplete local copy');
  await A.click('[data-a=recdiscard]');await A.click('[data-a=recdiscard]');
  check(await A.until("return document.querySelector('#rDraftStatus')?.hidden&&!document.querySelector('.rec-recovery')"),'local queue empty after confirmation and deliberate discard');
  finish();
} catch(e) { finish(e) }
