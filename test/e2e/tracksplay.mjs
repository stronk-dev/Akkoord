// Browser test of a song's tracks in use (docs/TRACKS.md, agent S): Meespelen
// with the uploaded Instrumentaal (the sheet follows its clock), slow-down with
// the pitch kept and a looped section, the Origineel as the default source and
// the clock that Markeer stamps, Meezingen (lines scroll with the karaoke
// track; nothing of it for aanhang), and a stem group's mixer (mute/solo set
// the gains, stems stay in sync, rate applies to all).
// usage: node test/e2e/tracksplay.mjs <baseURL> <invite>
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const WORDS = ['regenboogtrein', 'zeppelinzand', 'wolkenkrabber', 'maanbriefje'];
const SONG = `Title: Sporenlied
Tempo: 120

[Couplet @0:01]
C        G
${WORDS[0]} op het spoor
Am       F
${WORDS[1]} in de wind

[Refrein @0:07]
F   G   C
${WORDS[2]} zingt mee
G
${WORDS[3]} gaat door

[Brug]
Am G

[Slot @0:13]
C
`;
// 16 s at 8 kHz mono: a tone (different per track) so the files differ.
const UPLOAD = (name, hz) => `
  const rate=8000, sec=16, n=rate*sec, data=new Int16Array(n);
  for(let i=0;i<n;i++)data[i]=Math.round(6000*Math.sin(2*Math.PI*${hz}*i/rate));
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const rec=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-16',size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+rec.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+rec.id+'/complete',{method:'POST',headers:H});
  return rec.id;`;

// ---------------------------------------------------------------------------
// TEMP until agent L lands: remove at merge.
// The tracks endpoint (GET /api/songs/{id}/tracks, docs/TRACKS.md) is built by
// agent L in parallel. Until then this answers it in the page with the
// contract's shape, for recordings uploaded through the normal pipeline. It
// only steps in when the server answers 404. At merge: give the uploads their
// kind/song/stem_group/stem_label through L's API (or upload form) and drop
// SHIM and the Page.addScriptToEvaluateOnNewDocument call below.
const SHIM = tracks => `(()=>{const f=window.fetch,T=${JSON.stringify(tracks)};window.fetch=async(...a)=>{
  const u=String(a[0]&&a[0].url||a[0]),m=/\\/api\\/(?:b\\/[^/]+\\/)?songs\\/(\\d+)\\/tracks(?:\\?|$)/.exec(u);
  if(!m)return f(...a);
  const r=await f(...a);if(r.status!==404)return r;
  return new Response(JSON.stringify(T.filter(t=>t.song===+m[1])),{status:200,headers:{'Content-Type':'application/json'}})}})()`;
// ---------------------------------------------------------------------------

// invite (tiers.mjs): the lid A makes a link for a tier, P joins, A lets them in.
async function invite(A, P, tier, name) {
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('input[name=invTier][value=${tier}]')`);
  await A.ev(`document.querySelector('input[name=invTier][value=${tier}]').click()`);
  await A.click('[data-b=inv]');
  const link = await A.until(`const m=document.getElementById('bMsg');return !m.hidden&&m.querySelector('a')?.getAttribute('href')`);
  await P.send('Page.bringToFront');
  await P.go(link);
  await P.until(`return !document.querySelector('#inbName').hidden`);
  await P.type('#inbName', name); await P.click('#inbA .pri');
  const pin = await P.until(`return document.querySelector('#inbT .plate')?.textContent`);
  await A.send('Page.bringToFront');
  await A.go('/band/leden');
  await A.until(`return [...document.querySelectorAll('#requests .grant')].some(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)})`);
  await A.ev(`[...document.querySelectorAll('#requests .grant')].find(g=>g.querySelector('.plate')?.textContent===${JSON.stringify(pin)}).querySelector('[data-allow]').click()`);
  await P.send('Page.bringToFront');
  await P.until(`return document.getElementById('who')?.textContent.includes(${JSON.stringify(name)})`, 9000);
}

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  await A.size(1440, 900);
  const tap = sel => A.send('Runtime.evaluate', { expression: `document.querySelector(${JSON.stringify(sel)}).click()`, userGesture: true });
  const song = (await call(A, 'POST', '/api/songs', { body: SONG })).j.id;
  const ff = (await call(A, 'GET', '/api/recordings/caps')).j?.ffmpeg;
  const up = async (name, hz) => {
    const id = await A.ev(UPLOAD(name, hz));
    const ok = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`, 30000);
    if (!ok) throw new Error('upload ' + name);
    return id;
  };
  const ids = { orig: await up('Origineel', 330), backing: await up('Zonder zang', 262), karaoke: await up('Karaoke', 294),
    bas: await up('Bas', 110), drums: await up('Drums', 150), zang: await up('Zang', 440) };
  const T = (id, kind, extra = {}) => ({ id, name: '', kind, song, stem_group: null, stem_label: null, own_work: 0, ...extra });
  const TRACKS = [T(ids.orig, 'original'), T(ids.backing, 'backing'), T(ids.karaoke, 'karaoke'),
    T(ids.bas, 'stem', { stem_group: 'mix1', stem_label: 'Bas' }), T(ids.drums, 'stem', { stem_group: 'mix1', stem_label: 'Drums' }), T(ids.zang, 'stem', { stem_group: 'mix1', stem_label: 'Zang' })];
  await A.send('Page.addScriptToEvaluateOnNewDocument', { source: SHIM(TRACKS) }); // TEMP until agent L lands

  // ---- Meespelen: the Origineel is the default, the Instrumentaal plays and the sheet follows ----
  await A.go(`/liedjes/${song}`);
  await A.until(`return !!document.querySelector('#sLinks [data-play]')&&document.querySelectorAll('#pages .ak-sh').length>=4`);
  await tap('#sLinks [data-play]');
  check(await A.until(`return document.querySelectorAll('#dkSrc [data-src^=t]').length===3&&!!document.querySelector('#dkSrc [data-src^=g]')`, 8000),
    'Meespelen: Origineel, Instrumentaal, Karaoke and the stem group are sources',
    await A.ev(`return document.getElementById('dkSrc')?.textContent`));
  check(await A.until(`const b=document.querySelector('#dkSrc [aria-pressed=true]');return b&&b.dataset.src==='t${ids.orig}'&&document.getElementById('plAudio')?.src.includes('/recordings/${ids.orig}/audio')`),
    'anchor: with no pick, the Origineel is the default source (its clock times the stamps)');
  await A.ev(`const b=document.getElementById('dkCount');b.getAttribute('aria-pressed')==='true'&&b.click()`);
  await tap(`#dkSrc [data-src=t${ids.backing}]`);
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${ids.backing}/audio')&&document.getElementById('plAudio').duration>15`, 8000),
    'Meespelen picks the uploaded Instrumentaal as its player');
  check(await A.ev(`return JSON.parse(localStorage.getItem('akkoord.play.src')||'{}')`).then(m => Object.values(m).includes(`track:t${ids.backing}`)), 'the pick is remembered per song');
  await tap('#dock [data-a=play]');
  check(await A.until(`const a=document.getElementById('plAudio');return !a.paused&&a.currentTime>0.3`), 'the Instrumentaal plays');
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='0'`), 'chords follow: Couplet lit at the start');
  await tap('#pages [data-seq="1"] .ak-sh');
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='1'&&document.getElementById('dkSec').textContent.startsWith('Refrein')`),
    'chords follow: tapping Refrein seeks the track there and lights it', await A.text('#dkSec'));

  // ---- slow-down (pitch kept) and loop ----
  check(await A.ev(`return !document.getElementById('dkPrac').hidden&&!document.getElementById('dkRate').hidden`), 'practice row: loop and speed for an uploaded track');
  await A.ev(`const s=document.getElementById('dkRate');s.value='0.5';s.dispatchEvent(new Event('change'))`);
  const sp = await A.ev(`const a=document.getElementById('plAudio');const t0=a.currentTime,w0=performance.now();await new Promise(r=>setTimeout(r,1500));return {rate:a.playbackRate,pitch:a.preservesPitch,adv:(a.currentTime-t0)/((performance.now()-w0)/1000)}`);
  check(sp.rate === 0.5 && sp.pitch === true && sp.adv > 0.3 && sp.adv < 0.7, 'slow-down: 50 %, pitch kept, the clock runs at half speed', sp);
  await tap('#pages [data-seq="1"] .ak-sh'); // 0:07
  await tap('#dock [data-a=loop]');
  check(await A.until(`return document.getElementById('dkLoop').getAttribute('aria-pressed')==='true'&&/0:07/.test(document.getElementById('dkLoop').textContent)`), 'loop: Herhaal sectie loops the Refrein', await A.text('#dkLoop'));
  await A.ev(`const s=document.getElementById('dkRate');s.value='1';s.dispatchEvent(new Event('change'))`);
  const loopEnd = await A.ev(`return +document.getElementById('dkLoop').textContent.match(/–(\\d+):(\\d+)/).slice(1).reduce((m,s)=>m*60+ +s,0)`);
  await A.ev(`document.getElementById('plAudio').currentTime=${loopEnd - 0.4}`);
  check(await A.until(`const a=document.getElementById('plAudio');return !a.paused&&a.currentTime>=7&&a.currentTime<8.5`, 4000), 'loop: at its end the track jumps back to the Refrein',
    await A.ev(`return document.getElementById('plAudio').currentTime`));
  await tap('#dock [data-a=loop]');
  check(await A.ev(`return document.getElementById('dkLoop').getAttribute('aria-pressed')==='false'`), 'loop off');

  // ---- transpose note ----
  await A.ev(`document.getElementById('sStage')?.click()`);
  if (await A.until(`return !document.getElementById('stage').hidden`, 3000)) {
    await A.ev(`document.getElementById('stageUp').click()`);
    check(await A.until(`const n=document.getElementById('dkPitch');return n&&!n.hidden&&/1 halve toon hoger/.test(n.textContent)`), 'transposed on stage: a note says the audio is not pitch-shifted',
      await A.ev(`return document.getElementById('dkPitch')?.outerHTML`));
    await A.ev(`document.getElementById('stageDn').click()`);
    await A.ev(`document.getElementById('stageX').click()`);
    await A.until(`return document.getElementById('stage').hidden`, 3000);
    await A.ev(`const d=document.getElementById('dock');d.classList.contains('dk-min')&&d.querySelector('[data-a=min]').click()`);
  } else check(false, 'stage opens');

  // ---- anchor against the Origineel: Markeer stamps on its clock ----
  await tap('#dock [data-a=orig]');
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${ids.orig}/audio')&&document.getElementById('dkOrig').hidden`), 'Origineel als klok switches to the Origineel');
  await A.until(`return document.getElementById('plAudio').duration>15`);
  await A.ev(`document.getElementById('plAudio').currentTime=10`);
  await A.until(`return Math.abs(document.getElementById('plAudio').currentTime-10)<0.05`);
  await A.ev(`const a=document.getElementById('plAudio');a.pause();a.currentTime=10`);
  await sleep(200);
  await tap('#dock [data-a=mark]');
  check(await A.until(`return /\\[Brug @0:10\\]/.test(document.getElementById('src').value)`), 'Markeer stamps the untimed Brug at the Origineel\'s 0:10',
    await A.ev(`return document.getElementById('src').value.split('\\n').filter(l=>l.startsWith('[')).join(' ')`));

  // ---- Meezingen: the karaoke track plays, lines scroll ----
  check(await A.ev(`return !document.getElementById('dkSing').hidden`), 'Meezingen offered to a member');
  await tap('#dock [data-a=sing]');
  check(await A.until(`return !!document.getElementById('sing')&&document.querySelectorAll('#sing .sg-l').length===4`), 'Meezingen opens with the four sung lines', await A.ev(`return document.querySelectorAll('#sing .sg-l').length`));
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${ids.karaoke}/audio')`), 'Meezingen plays the Karaoke track');
  await A.until(`return document.getElementById('plAudio').duration>15`);
  const onAt = async (t, w) => {
    await A.ev(`const a=document.getElementById('plAudio');a.pause();a.currentTime=${t}`);
    const get = `const o=document.querySelector('#sing .sg-l.on');return o?[o.textContent,document.querySelector('#sing .sg-l.nx')?.textContent||'']:null`;
    await A.until(`${get.replace('return ', 'const v=')};return v&&v[0].includes(${JSON.stringify(w)})`, 3000);
    return A.ev(get);
  };
  const l1 = await onAt(1.5, WORDS[0]);
  check(l1?.[0].includes(WORDS[0]) && l1?.[1].includes(WORDS[1]), 'Meezingen at 0:01.5: line 1 lit, line 2 dimmed next', l1);
  const l2 = await onAt(5, WORDS[1]);
  check(l2?.[0].includes(WORDS[1]), 'Meezingen at 0:05: line 2 (interpolated inside the Couplet)', l2);
  const l3 = await onAt(8, WORDS[2]);
  check(l3?.[0].includes(WORDS[2]) && l3?.[1].includes(WORDS[3]), 'Meezingen at 0:08: the Refrein line, the next dimmed', l3);
  await A.ev(`document.querySelector('#sing .sg-l[data-i="3"]').click()`);
  check(await A.until(`return document.querySelector('#sing .sg-l.on')?.dataset.i==='3'`), 'tapping a line sings from there');
  await A.ev(`document.querySelector('#sing [data-sg=play]').click()`);
  check(await A.until(`return !document.getElementById('plAudio').paused`), 'Meezingen: play from the big screen');
  await sleep(900); // the smooth scroll
  const sizes = await A.ev(`const o=document.querySelector('#sing .sg-l.on'),r=o.getBoundingClientRect(),b=document.querySelector('#sing .sg-lines').getBoundingClientRect();return {font:parseFloat(getComputedStyle(o).fontSize),mid:(r.top+r.bottom)/2-b.top,h:b.height}`);
  check(sizes.font >= 40 && sizes.mid > sizes.h * 0.15 && sizes.mid < sizes.h * 0.75, 'big text, the current line near the middle', sizes);
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return !document.getElementById('sing')`), 'Esc closes Meezingen');

  // ---- stems: mute/solo changes the gains, in sync, rate on all ----
  await tap('#dkSrc [data-src=gmix1]');
  check(await A.until(`return document.querySelectorAll('#dkMedia audio.pl-stem').length===3&&[...document.querySelectorAll('#dkMedia audio.pl-stem')].every(a=>a.duration>15)`, 8000), 'stems: one player per part');
  const gains = () => A.ev(`return Object.fromEntries([...document.querySelectorAll('#dkMedia audio.pl-stem')].map(a=>[a.dataset.stem,a.muted?0:a.volume]))`);
  const ui = () => A.ev(`return Object.fromEntries([...document.querySelectorAll('#dkMix .dk-stem')].map(s=>[s.querySelector('b').textContent,+s.dataset.gain]))`);
  check(JSON.stringify(await ui()) === '{"Bas":1,"Drums":1,"Zang":1}', 'mixer: Bas, Drums, Zang at full', await ui());
  await tap('#dkMix .dk-stem[data-i="0"] [data-a=mute]');
  check(JSON.stringify(await gains()) === '{"Bas":0,"Drums":1,"Zang":1}', 'mute Bas: its gain is 0', await gains());
  await tap('#dkMix .dk-stem[data-i="2"] [data-a=solo]');
  check(JSON.stringify(await gains()) === '{"Bas":0,"Drums":0,"Zang":1}', 'solo Zang: only Zang sounds', await gains());
  await tap('#dkMix .dk-stem[data-i="0"] [data-a=mute]');
  await tap('#dkMix .dk-stem[data-i="0"] [data-a=solo]');
  check(JSON.stringify(await gains()) === '{"Bas":1,"Drums":0,"Zang":1}', 'solo Bas too: Bas and Zang', await gains());
  await tap('#dkMix .dk-stem[data-i="2"] [data-a=solo]'); await tap('#dkMix .dk-stem[data-i="0"] [data-a=solo]');
  await A.ev(`const r=document.querySelector('#dkMix [data-vol="1"]');r.value='0.4';r.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(JSON.stringify(await gains()) === '{"Bas":1,"Drums":0.4,"Zang":1}', 'volume slider: Drums at 40 %', await gains());
  check(JSON.stringify(await ui()) === '{"Bas":1,"Drums":0.4,"Zang":1}', 'the mixer shows the gains', await ui());
  await A.ev(`const s=document.getElementById('dkRate');s.value='0.75';s.dispatchEvent(new Event('change'))`);
  await tap('#dock [data-a=play]');
  await sleep(1800);
  const sync = await A.ev(`const a=[...document.querySelectorAll('#dkMedia audio.pl-stem')];return {t:a.map(x=>x.currentTime),r:a.map(x=>x.playbackRate),p:a.map(x=>x.paused),pp:a.map(x=>x.preservesPitch)}`);
  check(sync.p.every(p => !p) && Math.max(...sync.t) - Math.min(...sync.t) < 0.25 && sync.t[0] > 0.5, 'stems play together, in sync', sync);
  check(sync.r.every(r => Math.abs(r - 0.75) < 0.03) && sync.pp.every(Boolean), 'slow-down applies to every stem (pitch kept)', sync);
  await tap(`#pages [data-seq="1"] .ak-sh`);
  await sleep(500);
  const seek = await A.ev(`return [...document.querySelectorAll('#dkMedia audio.pl-stem')].map(x=>x.currentTime)`);
  check(seek.every(t => t >= 7 && t < 8.5), 'a seek moves every stem', seek);
  await tap('#dock [data-a=close]');

  // ---- aanhang: no Meezingen, no lyrics anywhere ----
  const G = await newPage(BASE);
  const SPY = `(()=>{const f=window.fetch;window.__net=[];window.fetch=async(...a)=>{const r=await f(...a);try{const u=String(a[0]&&a[0].url||a[0]);if(u.includes('/api/'))r.clone().text().then(t=>window.__net.push([u,r.status,t])).catch(()=>{})}catch{}return r}})()`;
  await G.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
  await G.send('Page.addScriptToEvaluateOnNewDocument', { source: SHIM(TRACKS) }); // TEMP until agent L lands
  await invite(A, G, 'aanhang', 'Groupie');
  await G.send('Page.bringToFront');
  await G.go(`/liedjes/${song}`);
  await G.until(`return /^\\/(b\\/[a-z0-9-]+\\/)?overleg/.test(location.pathname)`);
  await sleep(800);
  const leak = await G.ev(`const w=${JSON.stringify(WORDS)};const hit=s=>w.find(x=>String(s).includes(x));
    return {dom:hit(document.documentElement.outerHTML)||'',net:(window.__net||[]).filter(n=>hit(n[2])).map(n=>n[0]),sing:!!document.getElementById('sing')||!!document.getElementById('dkSing')}`);
  check(!leak.dom && !leak.net.length && !leak.sing, 'aanhang: no Meezingen and no lyric in the DOM or any response', leak);
  const r = await call(G, 'GET', `/api/songs/${song}`);
  check(r.status === 403 || r.status === 404, 'aanhang: the song (and its lyrics) is refused by the server', r.status);
} catch (e) { finish(e) }
finish();
