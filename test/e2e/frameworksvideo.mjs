// Real album and grant, in-memory connector. Chromium has no native HLS:
// emulate only its source capability and edge transport by redirecting
// the synthetic playlist to the fixture's own local MP4 before any I/O.
import { execFileSync } from 'node:child_process';
import { check, page, finish } from './cdp.mjs';
import { uploadClip } from './video-zuinig.mjs';

const [base, invite, bin, db] = process.argv.slice(2);
try {
  const p = await page(base);
  await p.join(invite, 'Robin');
  const id = await uploadClip(p);
  const grant = '/api/video/'+id+'/play';
  check(await p.ev(`return (await (await fetch('${grant}')).json()).via==='akkoord'`), 'a private video starts local');
  check(await p.ev(`return (await fetch('/api/media/share',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({ids:[${id}]})})).ok`),'share with this band');
  const acct = execFileSync('sqlite3',['-cmd','.timeout 5000',db,'SELECT min(id) FROM accounts'],{encoding:'utf8'}).trim();
  execFileSync(bin,['admin','grant','-account',acct,'-data',db]);
  await p.go('/beheer');
  await p.until(`return !!document.querySelector('#admSetup [data-journey=video] [data-setup-action]')`);
  await p.click('#admSetup [data-journey=video] [data-setup-action]');
  await p.until(`return !!document.querySelector('#fwToken')`);
  await p.ev(`document.querySelector('#fwForm').closest('details').open=true;document.querySelector('#fwToken').value='fixture'`);
  await p.click('[data-fw=connect]');
  check(await p.until(`return document.querySelector('#admFW')?.dataset.state==='Aan'`), 'the in-memory tenant is ready');
  await p.go('/beheer?tab=machines');
  const row = '#admMachineCards [data-machine="app"] [data-row="class:video"]';
  const dlg = '#admVideo[open]';
  await p.until(`return !!document.querySelector('${row} [data-video-settings]')`);
  await p.click(row+' [data-video-settings]');
  await p.until(`return !!document.querySelector('${dlg} [name=policy] option[value=frameworks]')`);
  await p.type(dlg+' [name=policy]','frameworks');
  await p.type(dlg+' [name=delivery]','frameworks');
  check(await p.ev(`return document.querySelector('${dlg} [name=copy]').checked`), 'keep a local original');
  await p.click(dlg+' .pri');
  await p.until(`return !!document.querySelector('dialog[open] [value=ok]')`);
  await p.click('dialog[open] [value=ok]');
  check(await p.until(`const r=await fetch('${grant}'); const g=await r.json();return g.via==='frameworks'&&g.hls==='https://playback.test/hls/index.m3u8'&&!!g.token&&r.headers.get('Cache-Control').includes('no-store')`,30000),'a playback policy and ready object precede the grant');
  await p.send('Network.enable',{});
  await p.send('Network.setBlockedURLs',{urls:['https://playback.test/*']});
  for (const [w,h] of [[1440,900],[390,844]]) {
    await p.size(w,h);
    await p.go('/opnames/album/n2026-12-12_avond_0');
    const tile = `.malb .mth[data-id="${id}"]`;
    await p.until(`return !!document.querySelector('${tile}')`);
    await p.ev(`const proto=HTMLMediaElement.prototype, canPlay=proto.canPlayType, source=Object.getOwnPropertyDescriptor(proto,'src');
      window.requests=0; window.adaptive=false;
      proto.canPlayType=function(t){return /mpegurl/i.test(t)?(window.adaptive?'probably':''):canPlay.call(this,t)};
      Object.defineProperty(proto,'src',{...source,set(url){
        if(String(url).startsWith('https://playback.test/')){
          const u=new URL(url);
          if(u.pathname==='/hls/index.m3u8'&&u.searchParams.get('fwjwt')?.split('.').length===3) window.requests++;
          return source.set.call(this,source.get.call(this)+'&fixture=1');
        }
        source.set.call(this,url)
      }})`);
    const video = 'dialog.mlb video';
    for (const adaptive of [false,true]) {
      await p.ev(`window.adaptive=${adaptive}`);
      // Reopen before the previous dialog's queued close event runs.
      if (adaptive) await p.ev(`document.querySelector('dialog.mlb [data-m=lbclose]').click();document.querySelector('${tile}').click()`);
      else await p.click(tile);
      check(await p.until(`const v=document.querySelector('${video}');return v?.readyState>=1 && v.getBoundingClientRect().right<=innerWidth+1`),w+' local metadata fits the lightbox');
      check(await p.ev(`return window.requests===0`),w+' opening the video alone asks for no edge');
      await p.ev(`const v=document.querySelector('${video}');v.muted=true;v.playbackRate=.5;v.currentTime=.35;void v.play().catch(()=>{})`);
      if (adaptive) {
        check(await p.until(`const v=document.querySelector('${video}');return window.requests===1&&v.dataset.adaptive&&v.readyState>=2&&!v.paused&&v.currentTime>=.35`),w+' the native player received a fresh short-lived grant');
        await p.ev(`const v=document.querySelector('${video}');window.at=v.currentTime;v.dispatchEvent(new Event('error'))`);
        check(await p.until(`const v=document.querySelector('${video}');return !v.dataset.adaptive&&!v.src.includes('fixture')&&v.readyState>=2&&!v.paused&&v.currentTime>=window.at-.05&&window.requests===1`),w+' an edge error resumes progressive playback at the watched position');
      } else {
        check(await p.until(`const v=document.querySelector('${video}');return window.requests===0&&!v.dataset.adaptive&&!v.paused&&v.currentTime>.4`),w+' unsupported native HLS stays progressive');
      }
      check(await p.ev(`return new URL(document.querySelector('dialog.mlb [download]').href).searchParams.get('v')==='o'`),w+' downloads still request the original');
      if (adaptive) {
        await p.click('dialog.mlb [data-m=lbclose]');
        check(await p.until(`return !document.querySelector('dialog.mlb video')`),w+' closing the final player releases it');
      }
    }
  }
  finish();
} catch (e) { finish(e) }
