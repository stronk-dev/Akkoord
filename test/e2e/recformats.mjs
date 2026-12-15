// Browser test of decoding recordings in pieces (music/containers.ts): each
// small test tone (testdata/audio: MP3, ADTS AAC, M4A, fragmented M4A, FLAC,
// Ogg Opus, Ogg Vorbis, WebM Opus) is uploaded, analysed again from the
// server copy in pieces of 4 KB, and exported as WAV. The export must be as
// long as the file and continuous: no silent gaps and no jumps where pieces meet.
// usage: node test/e2e/recformats.mjs <baseURL> <invite>
import { readFileSync } from 'node:fs';
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const FILES = ['tone.mp3', 'tone.aac', 'tone.m4a', 'tone-frag.m4a', 'tone.flac', 'tone.opus.ogg', 'tone.vorbis.ogg', 'tone.webm'];

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.go('/opnames');
  await A.ev(`localStorage.setItem('akkoord.test.piece','4096')`);
  for (const name of FILES) {
    const b64 = readFileSync(new URL(`../../testdata/audio/${name}`, import.meta.url)).toString('base64');
    const id = await A.ev(`const b=Uint8Array.from(atob(${JSON.stringify(b64)}),c=>c.charCodeAt(0)),h={'Content-Type':'application/json','X-Akkoord':'1'};
      const r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-01',size:b.length})})).json();
      await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
      await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}});
      return r.id`);
    await A.go(`/opnames/${id}/bewerken`);
    await A.until(`return document.querySelector('#reSugg [data-e=propose]')`);
    await A.ev(`document.getElementById('reSugg').open=true;document.querySelector('#reSugg [data-e=propose]').click()`);
    const rec = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.peaks?.length&&r.duration>0&&r`, 20000);
    check(rec && Math.abs(rec.duration - 4) < 0.15 && rec.peaks.length >= 8, `${name}: analysed in pieces`, rec && { d: rec.duration, peaks: rec.peaks.length });
    // Keep everything (a tone is no song: the proposal skips it all), then export.
    await A.until(`const b=document.querySelector('#reSide .re-segs button.skip');if(!b)return true;b.click();document.body.dispatchEvent(new KeyboardEvent('keydown',{key:'o',bubbles:true}));return false`, 8000);
    await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.skips.length===0`, 8000);
    await A.click('[data-e=done]');
    await A.until(`return document.querySelector('#rMain [data-a=export]')`);
    await A.click('[data-a=export]');
    await A.until(`return document.querySelector('#rExport [data-a=exgo]:not([disabled])')`);
    await A.click('#rExport [data-a=exgo]');
    const w = await A.until(`const a=document.getElementById('rExLink');if(!a)return null;const v=new DataView(await (await fetch(a.href)).arrayBuffer());
      const rate=v.getUint32(24,true),n=v.getUint32(40,true)/2,x=new Int16Array(n);for(let i=0;i<n;i++)x[i]=v.getInt16(44+2*i,true);
      let run=0,longest=0,jump=0,gapAt=0,jumpAt=0;const a0=Math.round(rate*0.1),a1=n-Math.round(rate*0.1);
      for(let i=a0;i<a1;i++){if(Math.abs(x[i])<30){run++;if(run>longest){longest=run;gapAt=i/rate}}else run=0;const j=Math.abs(x[i]-x[i-1]);if(j>jump){jump=j;jumpAt=i/rate}}
      return {seconds:n/rate,gap:longest/rate,gapAt,jump,jumpAt}`, 20000);
    check(w && Math.abs(w.seconds - rec.duration) < 0.05 && w.gap < 0.003 && w.jump < 5000, `${name}: exported WAV is continuous`, w ?? await A.ev(`return [location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''), document.getElementById('rExport')?.textContent.replace(/\\s+/g,' ').slice(0,300)]`));
    await A.click('[data-a=export]');
  }
  finish();
} catch (e) {
  finish(e);
}
