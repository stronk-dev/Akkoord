// Real IndexedDB and upload endpoints, deterministic MediaRecorder delivery.
// recordings.mjs separately exercises a real browser encoder and fake mic.
import { page, check, finish } from './cdp.mjs';
const [base, invite, second, side] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;

try {
  const A = await page(base), B = await page(base);
  await A.join(invite, 'Anna'); await B.join(second, 'Bas');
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
  await A.go('/opnames');
  const cookies = async p => (await p.send('Network.getCookies', { urls: [base] })).cookies;
  const original = await cookies(A), other = await cookies(B);
  const switchSession = async cs => {
    await A.send('Network.clearBrowserCookies');
    await A.send('Network.setCookies', { cookies: cs.map(({name,value,path}) => ({name,value,path,url:base})) });
    await A.go('/opnames');
    await A.click('#rNew');
    await A.until('return !!document.querySelector("#rForm")');
  };
  const setup = async abort => {
    await A.go('/opnames');
    await A.click('#rNew');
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
    await A.until('return !!document.querySelector("#rRecT")');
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
  await A.click('#inbA .pri');
  await A.until("return location.pathname.startsWith('/b/zijband/')");
  await A.go('/b/zijband/opnames');
  await A.click('#rNew');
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
  await A.click('#rNew');
  check(await A.until(`return document.querySelector('#rForm') && !document.querySelector('.rec-recovery')`), 'finished and discarded drafts no longer offered');
  check(await A.ev(`return new Promise(resolve=>{
    const r=indexedDB.open('akkoord-rec');
    r.onsuccess=async()=>{
      const count=name=>new Promise(done=>{const q=r.result.transaction(name).objectStore(name).count();q.onsuccess=()=>done(q.result)});
      resolve(await count('drafts')===0 && await count('pieces')===0 && await count('chunks')===1);
    }
  })`), 'cleanup preserves unowned legacy bytes without adopting them');
  finish();
} catch(e) { finish(e) }
