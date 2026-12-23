// Recordings on a server without ffmpeg (started with -ffmpeg none): the
// browser does all of it, as before Opnames 2. An upload is analysed in the
// page, nothing is derived on the server, the player streams the original,
// and the export panel offers only the browser's own renders.
// usage: node test/e2e/recnoff.mjs <baseURL> <invite>
import { page as newPage, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);

// 40 s mono WAV at 22.05 kHz: talk-like bursts, a steady tone, silence.
const MAKE_WAV = `
  const rate=22050, sec=40, n=rate*sec, data=new Int16Array(n);
  for(let i=0;i<n;i++){const t=i/rate;let v=0;
    if(t>=5&&t<35)v=0.3*Math.sin(2*Math.PI*220*t)+0.2*Math.sin(2*Math.PI*330*t)+(t%0.5<0.05?0.3*Math.sin(2*Math.PI*60*t):0);
    else if(t<4)v=(Math.floor(t*4)%2)*0.2*Math.sin(2*Math.PI*150*t);
    data[i]=Math.round(v*32767)}
  const b=new Uint8Array(44+data.byteLength),w=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');w.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');w.setUint32(16,16,true);w.setUint16(20,1,true);w.setUint16(22,1,true);
  w.setUint32(24,rate,true);w.setUint32(28,rate*2,true);w.setUint16(32,2,true);w.setUint16(34,16,true);tag(36,'data');w.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  window.__wav=new File([b],'zonder-ffmpeg.wav',{type:'audio/wav',lastModified:Date.parse('2026-12-13T20:00:00')});`;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  const caps = await A.ev(`return (await fetch('/api/recordings/caps')).json()`);
  check(caps.ffmpeg === false, 'caps: no ffmpeg on this server', caps);
  await A.go('/opnames');
  await A.click('#rNew');
  await A.until(`return document.getElementById('rFile')`);
  await A.ev(MAKE_WAV);
  await A.ev(`const dt=new DataTransfer();dt.items.add(window.__wav);const i=document.getElementById('rFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  await A.until(`return !document.querySelector('#rForm [type=submit]').disabled`);
  await A.click('#rForm [type=submit]');
  const id = await A.until(`const m=/^\\/opnames\\/(\\d+)(?:\\/bewerken)?$/.exec(location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),''));return m&&+m[1]`, 8000);
  const rec = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state==='draft'&&r.peaks?.length&&r`, 30000);
  check(rec && rec.visibility === 'private' && Math.abs(rec.duration - 40) < 0.3, 'uploaded and analysed in the browser, in the own round', rec && { v: rec.visibility, d: rec.duration });
  check(rec && !rec.probed && !rec.proxy && !rec.peak_rate && !(rec.jobs?.length), 'nothing derived on the server', rec && { probed: rec.probed, proxy: rec.proxy, jobs: rec.jobs });
  check(await A.ev(`const r=await fetch('/api/recordings/${id}/peaks');const j=await r.json();return r.status===200&&j.rate===0&&j.levels.length===0`), 'no server peaks: an empty answer, not an error');
  check(await A.ev(`return (await fetch('/api/recordings/${id}/render',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:'{"kind":"short"}'})).status`) === 503, 'server renders refused (503)');
  // keep everything (the analysis may have called this synthetic sound talk)
  await A.ev(`const r=await (await fetch('/api/recordings/${id}')).json();await fetch('/api/recordings/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},
    body:JSON.stringify({name:r.name,day:r.day,state:r.state,duration:r.duration,chapters:[],skips:[],rev:r.rev})})`);
  await A.go('/opnames/' + id);
  const au = `document.getElementById('recAudio')`;
  check(await A.until(`return ${au}.src.endsWith('/recordings/${id}/audio')&&${au}.readyState>=1`), 'the player streams the original', await A.ev(`return ${au}.src`));
  await A.click('[data-a=export]');
  check(await A.until(`return document.querySelector('#rExport [data-a=exgo]')&&!document.querySelector('#rExport [data-a=exsrv]')`), 'export: only the browser\'s renders');
  await A.click('#rExport [data-a=exgo]');
  const wav = await A.until(`const a=document.getElementById('rExLink');if(!a)return null;const b=new DataView(await (await fetch(a.href)).arrayBuffer());return {rate:b.getUint32(24,true),bytes:b.byteLength}`, 30000);
  check(wav && wav.rate > 0 && wav.bytes > 44, 'the browser export still works', wav || await A.ev(`return document.getElementById('rExport').textContent`));

  // "Selectie publiceren" without ffmpeg: this browser cuts the selection and uploads it.
  await A.ev(`const r=await (await fetch('/api/recordings/${id}')).json();await fetch('/api/recordings/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},
    body:JSON.stringify({name:r.name,day:r.day,state:r.state,duration:r.duration,chapters:[{start:5,end:20,title:'Een'},{start:20,end:35,title:'Twee'}],skips:[{start:10,end:12}],rev:r.rev})})`);
  await A.go('/opnames/' + id + '/bewerken');
  await A.until(`return document.querySelector('#rePub:not([disabled])')`);
  await A.click('#rePub');
  await A.until(`return document.querySelectorAll('#rReview .rReviewList input').length===2`);
  await A.ev(`document.querySelectorAll('#rReview .rReviewList input')[1].click()`); // leave out "Twee"
  // Lose one request before it reaches the app. Retry completion only.
  await A.ev(`const send=window.fetch; window.completions=0;
    window.fetch=async (input,opts)=>{
      if(opts?.method==='POST'&&String(input).endsWith('/complete')&&++window.completions===1)return new Response('{}',{status:503});
      return send(input,opts);
    }`);
  await A.click('#rReview [data-pick=publish]');
  const ed = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.published?.length===1&&r.published[0].state==='published'&&r.published[0].take&&r`, 60000);
  check(await A.ev('return window.completions===2'), 'retry an interrupted completion without rendering again');
  const tid = ed?.published[0].take;
  check(ed && ed.published[0].chapter === ed.chapters[0].id, 'selection published from this browser: a take of the first chapter', ed?.published);
  const wavOf = id => A.ev(`const r=await (await fetch('/api/recordings/${id}')).json();const b=new DataView(await (await fetch('/api/recordings/${id}/audio')).arrayBuffer());
    return {take:r.take,id:r.id,rev:r.rev,chid:r.chapters[0]?.id,visibility:r.visibility,type:r.type,peaks:r.peaks?.length,chapters:r.chapters,seconds:(b.byteLength-44)/(b.getUint32(24,true)*b.getUint16(22,true)*2)}`);
  const edr = await wavOf(tid);
  check(edr.take && edr.visibility === 'band' && edr.type === 'audio/wav' && edr.peaks > 100 && Math.abs(edr.seconds - 13) < 0.01 && edr.chapters.length === 1 && edr.chapters[0].start === 0,
    'an independent WAV for the band, just that audio, with its waveform', edr);
  // A longer skip in the published chapter: "Bijwerken" gives the same take the new audio.
  await A.ev(`const r=await (await fetch('/api/recordings/${id}')).json();r.skips=[{start:10,end:14}];await fetch('/api/recordings/${id}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},
    body:JSON.stringify({name:r.name,day:r.day,state:r.state,duration:r.duration,chapters:r.chapters,skips:r.skips,rev:r.rev})})`);
  await A.go('/opnames/' + id + '/bewerken');
  check(await A.until(`return document.querySelector('#reSide .re-segs .re-chip.changed')?.textContent.startsWith('gewijzigd')&&document.querySelector('#rePub[data-e=pubupd]:not([disabled])')&&document.getElementById('rePubL').textContent==='Bijwerken'&&document.getElementById('rePubN').textContent.includes('1')`),
    'editor: the changed song\'s chip says "gewijzigd" and the toolbar offers "Bijwerken (1)"', await A.ev(`return [document.querySelector('#reSide .re-segs')?.innerHTML.slice(0,600),document.getElementById('rePub')?.outerHTML]`));
  // This time the app consumes the replacement and only the reply is lost.
  await A.ev(`const send=window.fetch; window.lostReply=false; document.getElementById('toast').hidden=true;
    window.fetch=async (input,opts)=>{
      const response=await send(input,opts);
      if(!window.lostReply&&opts?.method==='POST'&&String(input).endsWith('/complete')&&response.ok){
        window.lostReply=true; throw new TypeError('lost reply');
      }
      return response;
    }`);
  await A.click('#rePub');
  check(await A.until(`return window.lostReply && document.querySelector('#toast:not([hidden])')?.textContent.includes('Gepubliceerd')`,60000),'verify publication after losing the replacement reply');
  check(await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.published?.[0]?.state==='published'`, 60000), 'after Bijwerken the chapter is published again');
  const upd = await wavOf(tid);
  check(upd.id === tid && upd.rev > edr.rev && upd.chid === edr.chid && Math.abs(upd.seconds - 11) < 0.01 && (await A.ev(`return (await (await fetch('/api/recordings')).json()).filter(r=>r.take).length`)) === 1,
    'the same take, new audio (rendered here again), no second take', upd);
  check((await A.ev(`return (await (await fetch('/api/recordings/${id}')).json()).visibility`)) === 'private', 'the source stays in the own round');
  // A browser-rendered take must be an independent file even without
  // a server encoder. Use the actual phone controls and keep the same id.
  await A.size(390, 844);
  await A.go('/opnames/' + id);
  check(await A.until(`const r=await fetch('/api/recordings/${id}/process');return r.ok && (await r.json()).token &&
    document.querySelector('.view.active .objhead .objmore')?.offsetWidth>0`, 15000), '390: ready to process this session');
  await A.click('.view.active .objhead .objmore');
  check(await A.until(`const b=[...document.querySelectorAll('.pop.sheet [role=menuitem]')].find(x=>x.textContent.includes('Hele opname verwerken'));
    if(!b?.offsetWidth || b.disabled)return false;b.click();return true`), '390: the uploader can open the preview from the session menu');
  check(await A.until(`const d=document.querySelector('dialog.dlg[open]');return d?.textContent.includes('Blijft bewaard') &&
    d.textContent.includes('Gaat definitief weg') && d.textContent.includes('Eén hoofdstuk heeft geen take') && d.scrollWidth<=d.clientWidth+1 && d.querySelector('button[value=ok]').textContent==='Bron definitief wissen'`),
    '390: the irreversible action is separate from the preview and fits the phone');
  await A.click('dialog.dlg[open] button[value=ok]');
  check(await A.until(`return location.pathname.endsWith('/opnames/${tid}') &&
    document.querySelector('#rMain .rsrc')?.textContent.includes('Hele opname verwerkt') &&
    (await fetch('/api/recordings/${id}/audio')).status===404`, 15000), 'processing opens the retained take, with no source audio left');
  const kept = await wavOf(tid);
  check(kept.id===tid && kept.chid===upd.chid && kept.seconds===upd.seconds, 'the same independent take still plays', kept);
  check(await A.ev(`return (await fetch('/api/recordings/${id}/publish',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
    body:JSON.stringify({rev:${ed.rev}})})).status===404 && (await fetch('/api/recordings/${tid}/recut')).status===410`),
    'the removed source cannot publish again and the take explains why another cut is unavailable');
  finish();
} catch (e) {
  finish(e);
}
