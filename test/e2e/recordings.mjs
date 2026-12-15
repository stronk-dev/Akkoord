// Browser test of session recordings: from the planner's day to the upload
// form, a WAV generated in the page (talk, a song, silence, talk, a song) sent
// in two chunks, the browser's analysis proposing chapters and skips, chapters
// from the event's setlist, publishing, a second member listening (playback
// jumps over the skipped talk), the song's Meer panel, and resuming an upload
// that was broken off.
// usage: node test/e2e/recordings.mjs <baseURL> <invite1> <invite2>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2] = process.argv.slice(2);
const DAY = '2026-12-12';

// A WAV at 44.1 kHz stereo: 22.9 MB, so the 16 MB chunks make two requests.
const MAKE_WAV = `
  const rate=44100, sec=130, n=rate*sec, data=new Int16Array(n*2);
  let seed=7; const r=()=>{seed=(seed*1664525+1013904223)>>>0;return seed/2**32};
  const put=(i,v)=>{const s=Math.max(-32767,Math.min(32767,Math.round(v*32767)));data[2*i]=s;data[2*i+1]=s};
  const chords=[[110,138.6,164.8],[98,123.5,146.8],[87.3,110,130.8],[82.4,103.8,123.5]];
  const music=(a,b)=>{for(let i=a*rate;i<b*rate;i++){const t=i/rate,ch=chords[Math.floor(t/2)%4];let s=0;
    for(const f of ch)for(let h=1;h<=4;h++)s+=0.05/h*Math.sin(2*Math.PI*f*h*t);
    const bt=t%0.5,e8=t%0.25;s+=bt<0.12?Math.exp(-bt*30)*(0.35*Math.sin(2*Math.PI*55*bt)+0.25*(r()*2-1)):0;s+=e8<0.04?Math.exp(-e8*90)*0.08*(r()*2-1):0;put(i,s)}};
  const talk=(a,b)=>{let i=a*rate;const end=b*rate;while(i<end){const syl=3+Math.floor(r()*6);
    for(let k=0;k<syl&&i<end;k++){const len=Math.round((0.1+r()*0.15)*rate),f0=100+r()*80,amp=0.15+r()*0.2;let ph=0;
      for(let j=0;j<len&&i+j<end;j++){const env=Math.sin(Math.PI*j/len)**2;ph+=f0/rate;put(i+j,amp*env*(2*(ph%1)-1)*0.6)}
      i+=len+Math.round((0.04+r()*0.08)*rate)}
    i+=Math.round((0.3+r()*0.6)*rate)}};
  const quiet=(a,b)=>{for(let i=a*rate;i<b*rate;i++)put(i,(r()*2-1)*0.0003)};
  talk(0,15); music(15,65); quiet(65,72); talk(72,80); music(80,130);
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,2,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*4,true);v.setUint16(32,4,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  window.__wav=new File([b],'repetitie.wav',{type:'audio/wav',lastModified:Date.parse('${DAY}T21:00:00')});`;
const pick = (sel) => `const dt=new DataTransfer();dt.items.add(window.__wav);const i=document.querySelector(${JSON.stringify(sel)});i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`;
const post = (path, body) => `return (await fetch(${JSON.stringify(path)},{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})})).json()`;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  const tap = (P, sel) => P.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });

  // Two songs on a setlist, played at a rehearsal in the planner.
  await A.go('/liedjes');
  const s1 = await A.ev(post('/api/songs', { body: 'Title: Eerste nummer\n\n[Intro]\nC G\n' }));
  const s2 = await A.ev(post('/api/songs', { body: 'Title: Tweede nummer\n\n[Intro]\nAm F\n' }));
  const set = await A.ev(post('/api/setlists', { name: 'Repetitieset', items: [{ song: s1.id }, { break: true }, { song: s2.id }] }));
  const ev = await A.ev(post('/api/planner/events', { day: DAY, part: 'avond', kind: 'repetitie', start: '20:00', place: 'Oefenruimte', setlist: set.id }));
  check(s1.id && s2.id && set.id && ev.id, 'songs, setlist and rehearsal made', { s1, s2, set, ev });

  // Planner day -> "Opname toevoegen".
  await A.go('/planner/' + DAY.slice(0, 7));
  await A.click(`.pday[data-day="${DAY}"] .dn`);
  check(await A.until(`return !!document.querySelector('#plRecs a[href="/opnames?dag=${DAY}"]')`), 'planner day: recordings section with an add link');
  await A.click(`#plRecs a[href="/opnames?dag=${DAY}"]`);
  check(await A.until(`return location.pathname==='/opnames'&&document.getElementById('vRec').classList.contains('active')&&document.querySelector('#rForm [name=day]')?.value==='${DAY}'`), 'add link opens the upload form for that day');
  check(await A.ev(`return document.querySelector('[data-nav=opnames]').classList.contains('on')`), 'rail: Opnames is on');

  // Pick the file; the form keeps the planner's day and picks its only event.
  await A.ev(MAKE_WAV);
  await A.ev(pick('#rFile'));
  check(await A.until(`const f=document.getElementById('rForm');return f&&!f.querySelector('[type=submit]').disabled&&f.querySelector('[name=event]').value==='${ev.id}'&&f.querySelector('[name=name]').value==='repetitie'`), 'file picked: name, day and event filled in',
    await A.ev(`const f=document.getElementById('rForm');return f&&[f.querySelector('[name=event]').value,f.querySelector('[name=day]').value,f.querySelector('[name=name]').value]`));
  await A.ev(`window.__chunks=[];const f0=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('/chunk'))window.__chunks.push(String(u));return f0(u,o)}`);
  await A.click('#rForm [type=submit]');
  const id = await A.until(`const m=/^\\/opnames\\/(\\d+)$/.exec(location.pathname);return m&&+m[1]`, 8000);
  check(id > 0, 'upload starts: URL points at the recording', id);

  const rec = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state==='draft'&&r.chapters.length&&r.peaks.length&&r`, 60000);
  check(rec && rec.size === 130 * 44100 * 4 + 44 && rec.ext === 'wav', 'upload complete: a draft WAV of the right size', rec && { size: rec.size, ext: rec.ext, state: rec.state });
  check((await A.ev(`return window.__chunks.length`)) === 2, 'sent in two chunks', await A.ev(`return window.__chunks`));
  check(rec && Math.abs(rec.duration - 130) < 0.5, 'duration reported', rec?.duration);
  check(rec && rec.event === ev.id && rec.setlist === set.id && rec.part === 'avond', 'linked to the rehearsal, setlist through the event', rec && { event: rec.event, setlist: rec.setlist, part: rec.part });
  const chs = rec?.chapters ?? [], skips = rec?.skips ?? [];
  check(chs.length === 2 && Math.abs(chs[0].start - 15) < 3 && Math.abs(chs[0].end - 65) < 3 && Math.abs(chs[1].start - 80) < 3 && chs[1].end > 127, 'analysis: two songs as chapters', chs);
  check(skips.length >= 2 && skips.some(s => s.start < 1 && Math.abs(s.end - 15) < 3) && skips.some(s => Math.abs(s.start - 65) < 3 && Math.abs(s.end - 80) < 3), 'analysis: the talk and silence as skips', skips);
  check(rec && rec.peaks.length > 100 && rec.peaks.length <= 8000, 'waveform peaks stored', rec?.peaks.length);
  check(await A.until(`return document.querySelectorAll('#rChaps > li[data-i]').length===2&&document.querySelector('#rChaps input[data-f=title]')`), 'editor shows the chapters (draft opens in edit mode)');

  // Chapters get the setlist's songs, in order, breaks skipped.
  await A.click('[data-a=assign]');
  const named = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.chapters[0]?.song===${s1.id}&&r.chapters[1]?.song===${s2.id}&&r`, 8000);
  check(named && named.chapters[0].title === 'Eerste nummer' && named.chapters[1].item === 2, 'chapters linked to the setlist songs', named?.chapters);

  await A.click('[data-a=publish]');
  check(await A.until(`return (await (await fetch('/api/recordings/${id}')).json()).state==='published'`), 'published');

  // Bas listens; playback jumps over the talk between the songs.
  await B.go('/opnames/' + id);
  check(await B.until(`return document.querySelectorAll('#rChaps > li[data-i]').length===2&&!document.querySelector('#rChaps input')&&document.querySelector('#rList [data-id="${id}"]')`), 'second member: the recording, chapters in listen mode');
  check(await B.until(`const a=document.getElementById('recAudio');return a.readyState>=1&&Math.abs(a.duration-130)<0.5`), 'audio loads from the server');
  const gap = skips.find(s => s.start > 30);
  await B.ev(`const a=document.getElementById('recAudio');a.currentTime=${gap.start - 1.2};window.__t=[];a.addEventListener('timeupdate',()=>window.__t.push(a.currentTime))`);
  await B.ev(`document.getElementById('rSpeed').value='1.5';document.getElementById('rSpeed').dispatchEvent(new Event('change',{bubbles:true}))`);
  await tap(B, '#rPlay');
  const jumped = await B.until(`return document.getElementById('recAudio').currentTime>${gap.end + 0.3}`, 10000);
  const times = await B.ev(`document.getElementById('recAudio').pause();return window.__t`);
  check(jumped && !times.some(t => t > gap.start + 0.6 && t < gap.end - 0.1), 'playback skips the skipped range', { gap, times: times.map(t => +t.toFixed(2)) });
  check(await B.ev(`return document.querySelector('#rChaps li.now')?.dataset.i`) === '1', 'the second chapter is now playing');

  // The song's Meer panel lists its take.
  await B.go('/liedjes/' + s2.id);
  await B.click('#sInfo');
  check(await B.until(`return document.querySelector('#sRecs .rsong a[href^="/opnames/${id}?t="]')`), 'song panel: the take is listed');

  // Resume: a broken-off upload continues from what the server has.
  await A.go('/opnames');
  await A.ev(MAKE_WAV); // a reload: make the same file again
  const half = 1 << 20;
  const r2 = await A.ev(`const r=await (await fetch('/api/recordings',{method:'POST',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify({name:'Tweede poging',day:'${DAY}',size:window.__wav.size})})).json();
    const c=await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:window.__wav.slice(0,${half})});
    localStorage.setItem('akkoord.rec.pending',JSON.stringify([{id:r.id,name:'repetitie.wav',size:window.__wav.size,modified:window.__wav.lastModified}]));
    return {id:r.id,status:c.status}`);
  await A.go('/opnames/' + r2.id);
  check(await A.until(`return document.getElementById('rResume')&&document.getElementById('rMain').textContent.includes('onderbroken')`), 'an interrupted upload asks for the file again', r2);
  await A.ev(MAKE_WAV);
  await A.ev(`window.__chunks=[];const f0=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('/chunk'))window.__chunks.push(String(u));return f0(u,o)}`);
  await A.ev(pick('#rResume'));
  check(await A.until(`const r=await (await fetch('/api/recordings/${r2.id}')).json();return r.state==='draft'&&r.received===r.size`, 60000), 'resumed upload completes');
  check((await A.ev(`return window.__chunks[0]`))?.endsWith(`offset=${half}`), 'resumed from the server offset', await A.ev(`return window.__chunks`));

  // Delete removes it for everyone.
  await A.until(`return document.querySelector('#rMain [data-a=del]')`, 20000);
  await A.click('#rMain [data-a=del]'); await A.click('#rMain [data-a=del]');
  check(await A.until(`return (await fetch('/api/recordings/${r2.id}')).status===404`), 'delete');
  finish();
} catch (e) {
  finish(e);
}
