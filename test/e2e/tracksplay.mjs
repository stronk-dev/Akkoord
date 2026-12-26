// Browser test of a song's tracks in use (docs/TRACKS.md, agent S): Meespelen
// with the uploaded Instrumentaal (the sheet follows its clock), slow-down with
// the pitch kept and a looped section, the Origineel as the default source and
// legacy timing on the original, Meezingen (lines scroll with the karaoke
// track; nothing of it for aanhang), and a stem group's mixer (mute/solo set
// the gains, stems stay in sync, rate applies to all). The listening volume
// (Player volume, 16 Dec, listen.ts): Muziek and Klik in the dock,
// 0–200 % through Web Audio (the master gain and what reaches the output),
// mute, ↑/↓, double-click to 100 %, remembered after a reload, the stems
// through their own GainNodes, the control in Meezingen.
// usage: node test/e2e/tracksplay.mjs <baseURL> <invite> [screenshot dir] (or E2E_SHOTS)
import { sources } from './song-actions.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV, SHOTS = process.env.E2E_SHOTS] = process.argv.slice(2);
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
  await P.type('#inbName', name); await P.age16(); await P.click('#inbA .pri');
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
  const shot = async name => { if (SHOTS) { await A.ev(`document.activeElement?.blur()`); await sleep(400); await A.shot(`${SHOTS}/${name}.png`) } };
  const key = async k => { for (const type of ['rawKeyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: k, code: k, windowsVirtualKeyCode: k === 'ArrowUp' ? 38 : 40 }) };
  // What reaches the output (an analyser after the master gain), averaged over a moment.
  const rms = () => A.ev(`await new Promise(r=>setTimeout(r,300));let m=0;for(let i=0;i<6;i++){m+=await akListen.rms();await new Promise(r=>setTimeout(r,70))}return m/6`);
  const setVol = p => A.ev(`const r=document.querySelector('#dkMus .vc-r');r.value='${p}';r.dispatchEvent(new Event('input',{bubbles:true}))`);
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
  // What each upload is (docs/TRACKS.md): its kind, the song, and for stems the group and label.
  const T = (id, kind, extra = {}) => call(A, 'PUT', `/api/recordings/${id}/track`, { kind, song, stem_group: '', stem_label: '', own_work: false, ...extra });
  const set = [await T(ids.orig, 'original'), await T(ids.backing, 'backing'), await T(ids.karaoke, 'karaoke'),
    await T(ids.bas, 'stem', { stem_group: 'mixgroup1', stem_label: 'Bas' }), await T(ids.drums, 'stem', { stem_group: 'mixgroup1', stem_label: 'Drums' }), await T(ids.zang, 'stem', { stem_group: 'mixgroup1', stem_label: 'Zang' })];
  check(set.every(r => r.status === 200), 'setup: the six uploads are the song\'s tracks', set.map(r => r.status));

  // A real reference chapter alongside a karaoke track, with one second of pre-roll.
  const ref = await up('Repetitie', 220), path = `/api/recordings/${ref}`;
  const draft = (await call(A, 'PUT', path, {
    name: 'Repetitie', day: '2026-12-16', rev: (await call(A, 'GET', path)).j.rev, state: 'draft', duration: 16,
    chapters: [{ start: 1, end: 15, song }], skips: [],
  })).j;
  await call(A, 'POST', path + '/share', { band: true, rev: draft.rev });
  check((await call(A, 'PUT', '/api/recordings/refs', { song, recording: ref })).status === 200, 'setup: reference chapter');

  // ---- Meespelen: the Origineel is the default, the Instrumentaal plays and the sheet follows ----
  await A.go(`/liedjes/${song}`);
  await A.until(`return !!document.querySelector('#sLinks [data-play]')&&document.querySelectorAll('#pages .ak-sh').length>=4`);
  // Measure the actual page, shell and scroll positions, not just the bar.
  const sheetGeometry = () => A.ev(`return [scrollY, ...['main','#vSongs .song','#pages','#pages .pw:not([hidden])'].flatMap(selector=>{
    const e=document.querySelector(selector),r=e.getBoundingClientRect();
    return [r.left,r.top,r.width,r.height,e.scrollTop];
  })]`);
  const baseline = new Map();
  for(const [w,h] of [[390,844],[1024,768],[1440,900]]){
    await A.size(w,h); await sleep(220);
    baseline.set(w,await sheetGeometry());
    await shot('along-before-'+w);
  }
  async function stableSheet(w,label) {
    const before=baseline.get(w),after=await sheetGeometry();
    check(after.every((x,i)=>Math.abs(x-before[i])<=1),label+' keeps the page, sheet scale and scroll position at '+w,{before,after});
  }
  // A live update supersedes the first permission check before it returns.
  // Keep the first request pending until the fresh list has chosen a source.
  await A.ev(`const original=window.fetch;
    const gate=new Promise(resolve=>window.releaseTracks=resolve);
    window.fetch=async(...args)=>{
      if(!String(args[0]?.url??args[0]).includes('/songs/${song}/tracks?practice=1')) return original(...args);
      window.fetch=original;
      const response=await original(...args);
      window.initialTracksHeld=true;
      await gate;
      return response;
    }`);
  await A.size(390,844); await sleep(220);
  await tap('#sLinks [data-play]');
  check(await A.until('return window.initialTracksHeld'), 'Meespelen: first permission response held');
  check(await A.ev('return dkSrc.hidden&&recNow.offsetHeight<=72'),'opening on the phone does not cover the song with the picker');
  await tap('#dkPlay');
  await A.ev("dispatchEvent(new Event('judgechange'))");
  check(await A.until(`return document.querySelectorAll('#dkSrc [data-src^=t]:not([data-src^="take:"])').length===3&&!!document.querySelector('#dkSrc [data-src^=g]')`, 8000),
    'Meespelen: Origineel, Instrumentaal, Karaoke and the stem group are sources',
    await A.ev(`return document.getElementById('dkSrc')?.textContent`));
  check(await A.until(`const b=document.querySelector('#dkSrc [aria-pressed=true]');return b&&b.dataset.src==='t${ids.orig}'&&document.getElementById('plAudio')?.src.includes('/recordings/${ids.orig}/audio')`),
    'anchor: a newer check selects the Origineel without waiting for the older response');
  check(await A.until('return !plAudio.paused&&plAudio.currentTime>0'),'immediate play waits for the selected source');
  await A.ev('plAudio.pause();plAudio.currentTime=0;window.releaseTracks()');
  await A.size(1440,900); await sleep(230);
  check(await A.until(`return !recNow.hidden && !!recNow.querySelector(':scope > .np-ctl [data-n=play]') && !!recNow.querySelector('.np-wave[aria-valuemax="16"]')`),'Meespelen uses Nu speelt and the shared scrubber');
  // The personal click reads the active media clock. It must leave the
  // recording, player speed and song metadata alone.
  const clickSlot = '#dkPrac [data-audio-click]:not([hidden])';
  await tap(clickSlot);
  check(await A.until("return document.querySelector('#audioClick[open] #acBpm')?.value==='120'"), 'personal click starts from the song tempo');
  await tap('#acTap');
  check(await A.ev("return !acStatus.textContent.includes('accent')&&!acStop.disabled"), 'first tap sets phase without a downbeat');
  await tap('#acOne');
  check(await A.ev("return document.activeElement===acTitle"), 'the pulse panel opens without summoning the tempo keyboard');
  await A.ev('acBpm.focus()'); // touch activation can leave focus in the number field
  await tap('#acHalf');
  check(await A.ev("return acBpm.value==='60'"), 'half the pulse, not the recording');
  await tap('#acDouble');
  await A.ev("acOffset.value='80';acOffset.dispatchEvent(new Event('input',{bubbles:true}))");
  check(await A.ev("return acStatus.textContent.includes('accent')&&acShift.textContent==='80 ms later'&&plAudio.currentTime===0&&plAudio.playbackRate===1"), 'explicit accent and delay leave the track untouched');
  for (const [w,h] of [[390,844],[1440,900]]) {
    await A.size(w,h); await sleep(220);
    check(await A.ev(`const r=acClose.getBoundingClientRect(),body=audioClick.querySelector('.acBody');
      return r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&body.scrollWidth<=body.clientWidth+1&&acBpm.value==='120'`),
      'personal click keeps its controls and close button in view at '+w);
    await shot('click-'+w);
  }
  await A.ev(`window.pulses=[];window.realStart=OscillatorNode.prototype.start;
    OscillatorNode.prototype.start=function(at){pulses.push(at);return realStart.call(this,at)};
    plAudio.playbackRate=0.75;await plAudio.play()`);
  check(await A.until('return pulses.length>=2'), 'active click schedules over the playing track');
  await tap('#acReset');
  check(await A.ev("return acStop.disabled&&acOffset.value==='0'&&!plAudio.paused&&plAudio.playbackRate===0.75"), 'reset clears phase and stops only the pulse');
  await A.ev(`OscillatorNode.prototype.start=realStart;plAudio.pause();plAudio.currentTime=0;plAudio.playbackRate=1`);
  await tap('#acClose');
  await A.ev('window.stageClickNode=dkPrac.querySelector("[data-audio-click]");window.stageRateNode=dkRate;window.stagePitchNode=dkPrac.querySelector("[data-pitch]")');
  await A.click('#sStage');
  check(await A.until("return stageAudio.contains(stageClickNode)&&stageAudio.contains(stageRateNode)&&stageAudio.contains(stagePitchNode)&&!stagePlay.querySelector('svg')"),'Podium uses the actual player controls and distinguishes page turning');
  check(await A.ev(`return stageTune.offsetWidth>0&&stageRateNode.offsetWidth>0&&stagePitchNode.offsetWidth>0&&
    stageTools.scrollWidth<=stageTools.clientWidth+1&&stageTune.getBoundingClientRect().right<=stageX.getBoundingClientRect().left`),
    'desktop stage keeps the tuning, rate and pitch controls clear of Close');
  await shot('stage-audio-1440');
  await A.ev("dkRate.value='0.75';dkRate.dispatchEvent(new Event('change'))");
  check(await A.until("return plAudio.playbackRate===0.75&&stageSpd.textContent==='100%'"),'stage player speed changes audio only');
  await A.click('#stageX');
  check(await A.until("return dkPrac.contains(stageClickNode)&&dkPrac.contains(stageRateNode)&&dkPrac.contains(stagePitchNode)&&dkRate.value==='0.75'"),'same controls and rate return to Meespelen');
  await A.ev("dkRate.value='1';dkRate.dispatchEvent(new Event('change'))");
  // A real waveform has opaque peaks away from the centre line. The
  // coloured chapter bands alone are translucent and cannot satisfy this.
  const realPeaks = `const c=recNow.querySelector('.np-wave canvas');if(!c||!c.width||c.clientHeight<60)return false;
    const px=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
    let hits=0;for(let x=0;x<c.width;x+=4)for(let y=2;y<c.height*.47;y++){
      if(px[(y*c.width+x)*4+3]>140){hits++;break}
    }return hits>c.width/20`;
  if(ff)check(await A.until(realPeaks,8000),'uploaded original paints actual audio peaks on the practice timeline');
  await tap('#dkAB [data-n=ab]');await tap('#recNow [data-n=f15]');await tap('#dkAB [data-n=ab]');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='true'&&!recNow.querySelector('.np-loop').hidden`),'A–B loops the selected range on the practice waveform');
  await tap('#dkSec');
  await tap('#recNow [data-n=b15]');
  for(const [w,h] of [[1440,900],[1024,768],[390,844]]){
    await A.size(w,h); await sleep(220);
    check(await A.ev(`return [recNow,dkPlay,dkMin,dkSrc,dkRate,dkCount].every(e=>{ const r=e.getBoundingClientRect();return e.scrollWidth<=e.clientWidth+1&&r.left>=0&&r.right<=innerWidth+1 })`),'expanded practice controls fit at '+w);
    await shot('along-'+w);
    await stableSheet(w,'Meespelen');
    const end=await A.ev(`const sc=document.getElementById('pages'), top=sc.scrollTop;
      sc.scrollTop=sc.scrollHeight;
      const bottom=Math.max(...[...sc.querySelectorAll('.pw:not([hidden]),.pnav')].map(e=>e.getBoundingClientRect().bottom));
      const limit=recNow.getBoundingClientRect().top;
      sc.scrollTop=top;
      return {bottom,limit}`);
    check(end.bottom<=end.limit+1,'last line and page controls can scroll clear of Meespelen at '+w,end);
    if(w===390){
      check(await A.ev(`return !recNow.querySelector(".np-move").offsetWidth&&recNow.offsetHeight<=72&&[dkPlay,dkSources,dkMore].every(b=>b.offsetHeight>=44)&&!dkCount.offsetWidth&&!dkRate.offsetWidth&&recNow.getBoundingClientRect().bottom<=document.querySelector("nav.rail").getBoundingClientRect().top+1`),'phone keeps one row with play, source and Meer above navigation');
      check(await A.ev(`const r=pages.getBoundingClientRect();return (recNow.getBoundingClientRect().top-r.top)/r.height>=.75`),'at least three quarters of the actual sheet remain visible');
      await tap('#dkMore');
      check(await A.ev(`return dkMore.getAttribute('aria-expanded')==='true'&&dkCount.offsetWidth>0&&dkRate.offsetWidth>0`),'Meer reveals the practice options');
      await sleep(180);
      await stableSheet(w,'Meer');
      await shot('along-more-390');
      await tap('#dkMore');
    }else check(await A.ev('return !dkMore.offsetWidth&&dkRate.offsetWidth&&dkCount.offsetWidth'),'practice options directly available at '+w);
  }
  await A.size(1440,900);
  await sleep(220);
  const panelRect=()=>A.settled(`const r=recNow.getBoundingClientRect();return {left:r.left,top:r.top,right:r.right,bottom:r.bottom}`);
  const original=await panelRect();
  const grip=await A.ev(`const r=recNow.querySelector('.np-move').getBoundingClientRect();
    window.originalAudio=plAudio;return {x:r.x+r.width/2,y:r.y+r.height/2}`);
  for(const [type,dx,dy] of [['mousePressed',0,0],['mouseMoved',-440,-85],['mouseReleased',-440,-85]]){
    await A.send('Input.dispatchMouseEvent',{type,button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1,x:grip.x+dx,y:grip.y+dy});
  }
  const dragged=await panelRect();
  check(Math.abs(dragged.left-original.left+440)<2&&Math.abs(dragged.top-original.top+85)<2,'dragging the handle moves only the player',{original,dragged});
  await stableSheet(1440,'Dragging Meespelen');
  await shot('along-moved-1440');
  await A.size(820,680); await sleep(200);
  const constrained=await panelRect();
  check(constrained.left>=88&&constrained.top>=0&&constrained.right<=820&&constrained.bottom<=680,'moved player stays reachable after shrinking the window',constrained);
  await A.size(1440,900); await sleep(220);
  const moveKey=key=>A.ev(`const b=recNow.querySelector('.np-move');b.focus({preventScroll:true});b.dispatchEvent(new KeyboardEvent('keydown',{key:'${key}',bubbles:true,cancelable:true}))`);
  await moveKey('ArrowLeft');
  check(Math.abs((await panelRect()).left-dragged.left+24)<2,'arrow key moves the player without seeking');
  await moveKey('Home');
  check(Math.abs((await panelRect()).left-original.left)<2&&await A.ev('return plAudio===originalAudio&&plAudio.currentTime===0'),'Home restores the player without replacing or seeking the audio');
  await tap('.np-move');
  check((await panelRect()).left<120,'click switches sides without a drag');
  await tap('.np-move');
  // The dock stays beside an open inspector instead of hiding (band leader, 17 Dec: one player that never hides).
  await A.until(`const b=document.getElementById('sRecBtn');return b&&!b.hidden`, 8000);
  await sources(A);
  await A.until(`return !document.getElementById('insp').hidden`, 8000); await sleep(250);
  { const g = await A.ev(`const d=document.querySelector('#recNow.np-along'),r=d.getBoundingClientRect(),q=document.getElementById('insp').getBoundingClientRect();return {disp:getComputedStyle(d).display,l:r.left,r:r.right,w:r.width,il:q.left}`);
    check(g.disp !== 'none' && g.w > 200 && g.r <= g.il + 1 && g.l >= 88, 'Meespelen stays beside the inspector', g); }
  await A.click('#inspX'); await A.until(`return document.getElementById('insp').hidden`);
  await A.ev(`const b=document.getElementById('dkCount');b.getAttribute('aria-pressed')==='true'&&b.click()`);
  check(await A.ev(`return dkSrc.hidden&&dkSources.getAttribute('aria-expanded')==='false'`),'selected source leaves the controls clear');
  await tap('#dkSources');
  check(await A.ev(`return !dkSrc.hidden&&dkSources.getAttribute('aria-expanded')==='true'`),'source header offers all alternatives');
  await tap(`#dkSrc [data-src=t${ids.backing}]`);
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${ids.backing}/audio')&&document.getElementById('plAudio').duration>15`, 8000),
    'Meespelen picks the uploaded Instrumentaal as its player');
  check(await A.ev(`return JSON.parse(localStorage.getItem('akkoord.play.src')||'{}')`).then(m => Object.values(m).includes(`track:t${ids.backing}`)), 'the pick is remembered per song');
  await tap('#recNow.np-along [data-a=play]');
  check(await A.until(`const a=document.getElementById('plAudio');return !a.paused&&a.currentTime>0.3`), 'the Instrumentaal plays');
  await A.ev('window.testSource = plAudio');
  await A.click('#dkMin');
  check(await A.until(`return recNow.hidden&&!recMini.hidden&&!plAudio.paused&&plAudio===testSource&&recMini.textContent.includes('Instrumentaal')`),'folding Meespelen preserves the source and shows the shared mini');
  await A.click('#recMini [data-m=play]');
  check(await A.until('return plAudio.paused'),'mini pauses the practice track');
  // One skip size in every recording player (the leader, 23 Dec: "Alleen ±15"), the mini too.
  const t0=await A.ev('return plAudio.currentTime');
  check(await A.ev(`const b=recMini.querySelector('[data-m=back]'),f=recMini.querySelector('[data-m=fwd]');return /15/.test(b?.getAttribute('aria-label')||'')&&/15/.test(f?.getAttribute('aria-label')||'')`),'mini: its skip pair is ±15');
  await A.click('#recMini [data-m=fwd]');
  check(await A.until(`return Math.abs(plAudio.currentTime-Math.min(${t0}+15,plAudio.duration))<0.6`),'mini seeks the same clock, 15 s',[t0,await A.ev('return plAudio.currentTime')]);
  await A.click('#recMini [data-m=back]');
  check(await A.until(`return Math.abs(plAudio.currentTime-${t0})<0.6`),'mini −15 s returns to the same place',[t0,await A.ev('return plAudio.currentTime')]);
  await A.ev('plAudio.currentTime=5'); // a place inside the first section that full-screen must keep
  const views=[[1440,900],[1024,768],[390,844]];
  for(const [w,h] of views){
    await A.size(w,h); await sleep(120);
    check(await A.ev(`const r=recMini.getBoundingClientRect();return recMini.scrollWidth<=recMini.clientWidth+1&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1`),'mini fits at '+w);
    await stableSheet(w,'Folding Meespelen');
    await shot('along-mini-'+w);
  }
  await A.size(1440,900);
  await A.click('#recMini [data-m=expand]');
  await A.ev('window.testPanel=recNow;window.testRate=dkRate;window.testPicker=dkSources');
  await A.click('#recNow [data-n=full]');
  check(await A.until('return !!document.querySelector("#playerFull[open] #dkPlay")&&testSource===plAudio&&plAudio.currentTime>=5'),'practice expands full-screen without reloading the source');
  for(const [w,h] of views){
    await A.size(w,h); await sleep(160);
    check(await A.ev(`return testPanel===recNow&&testRate===dkRate&&testPicker===dkSources&&plAudio===testSource&&
      [...document.querySelectorAll('#playerFull [data-exit],#dkPlay,#dkRate,#dkSec')].every(e=>{const r=e.getBoundingClientRect();return e.offsetWidth>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1})`),'same player, practice controls and clock fit full screen at '+w);
    await shot('along-full-'+w);
    if(w===390)await A.click('#playerFull [data-panel]');
    check(await A.ev(`return !pfPanel.hidden&&pfPanel.contains(dkSources)&&pfPanel.contains(dkCount)&&!pfPanel.querySelector('[data-item]')&&pfPanel.scrollWidth<=pfPanel.clientWidth+1`),'song tools replace the recording queue at '+w);
    if(w===390){
      await A.click('#dkSources');
      check(await A.ev('return !dkSrc.hidden&&dkSrc.offsetWidth>0'),'source chooser works in the full-screen phone sheet');
      await shot('along-full-tools-'+w);
      await A.click('#dkSources');
      await A.click('#pfPanel [data-fold]');
    }
  }
  await A.click('#playerFull [data-exit]');
  check(await A.ev('return testPanel===recNow&&testRate===dkRate&&testPicker===dkSources&&recNow.contains(dkSources)&&recNow.contains(dkCount)&&dkSrc.hidden'),'original source controls return on exit');
  await A.size(1440,900);
  await A.click('#dkPlay');
  check(await A.until('return !plAudio.paused && plAudio===testSource'),'practice resumes the same clock after full-screen');
  check(await A.ev(`return !document.getElementById('dkPitch')&&!!document.querySelector('#dkPrac [data-pitch]')&&!document.querySelector('#pitchDialog[open]')`), 'tuning is a separate explicit choice on the shared transport');
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='0'`), 'chords follow: Couplet lit at the start');
  await tap('#pages [data-seq="1"] .ak-sh');
  check(await A.until(`return document.querySelector('#pages .ak-now')?.dataset.seq==='1'&&document.getElementById('dkSec').textContent.startsWith('Refrein')`),
    'chords follow: tapping Refrein repeats it from its start and lights it', await A.text('#dkSec'));
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='true'&&document.querySelector('#pages [data-seq="1"]').classList.contains('ak-rep')`), 'one tap on the name: Refrein repeats, the sheet says so by the name');

  // ---- slow-down (pitch kept) and loop ----
  check(await A.ev(`return !document.getElementById('dkPrac').hidden&&!document.getElementById('dkRate').hidden`), 'practice row: loop and speed for an uploaded track');
  await A.ev(`const s=document.getElementById('dkRate');s.value='0.5';s.dispatchEvent(new Event('change'))`);
  const sp = await A.ev(`const a=document.getElementById('plAudio');const t0=a.currentTime,w0=performance.now();await new Promise(r=>setTimeout(r,1500));return {rate:a.playbackRate,pitch:a.preservesPitch,adv:(a.currentTime-t0)/((performance.now()-w0)/1000)}`);
  check(sp.rate === 0.5 && sp.pitch === true && sp.adv > 0.3 && sp.adv < 0.7, 'slow-down: 50 %, pitch kept, the clock runs at half speed', sp);
  await tap('#pages [data-seq="1"] .ak-sh'); // a second tap on the name: no longer repeating, it plays on
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='false'&&!document.querySelector('#pages .ak-rep')`), 'a second tap on the name stops repeating');
  await A.ev(`plAudio.currentTime=8.5`); // well inside Refrein, past the reaction-time grace
  await tap('#recNow.np-along [data-a=loop]'); // the section playing, unstamped backing, four of eleven bars into 16 s
  check(await A.until(`return document.getElementById('dkSec').getAttribute('aria-pressed')==='true'&&dkSec.textContent.includes('0:05.8–0:11.6')`), 'loop: Herhaal sectie loops the Refrein', await A.text('#dkSec'));
  await A.ev(`const s=document.getElementById('dkRate');s.value='1';s.dispatchEvent(new Event('change'))`);
  const loopEnd = await A.ev(`return +document.getElementById('dkSec').textContent.match(/–(\\d+):(\\d+)/).slice(1).reduce((m,s)=>m*60+ +s,0)`);
  await A.ev(`document.getElementById('plAudio').currentTime=${loopEnd - 0.4}`);
  check(await A.until(`const a=document.getElementById('plAudio');return !a.paused&&a.currentTime>=5.8&&a.currentTime<6.9`, 4000), 'loop: at its end the track jumps back to the Refrein',
    await A.ev(`return document.getElementById('plAudio').currentTime`));
  await tap('#recNow.np-along [data-a=loop]');
  check(await A.ev(`return document.getElementById('dkSec').getAttribute('aria-pressed')==='false'`), 'loop off');

  // ---- Herhaal sectie with the instrument on your lap (K77): a phone on the stand, one coarse touch, or the pedal ----
  await A.size(390, 844); await sleep(250);
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await A.ev(`if(recNow.classList.contains('np-more'))dkMore.click();const a=plAudio;a.currentTime=1;if(a.paused)await a.play()`);
  const touchOn = async sel => {
    const p = await A.ev(`const e=document.querySelector(${JSON.stringify(sel)});e.scrollIntoView({block:'center'});await new Promise(r=>setTimeout(r,120));const r=e.getBoundingClientRect(),x=r.left+Math.min(r.width/2,40),y=r.top+r.height/2;return {x,y,top:document.elementFromPoint(x,y)?.closest(${JSON.stringify(sel)})===e}`);
    check(p.top, `${sel}: nothing covers it at 390`, p);
    await A.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: p.x, y: p.y }] }); await sleep(40);
    await A.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await sleep(120);
  };
  await touchOn('#pages [data-seq="1"] .ak-sh');
  check(await A.until(`const a=plAudio;return dkSec.getAttribute('aria-pressed')==='true'&&document.querySelector('#pages [data-seq="1"]').classList.contains('ak-rep')&&!a.paused&&a.currentTime>=5.8&&a.currentTime<7.5`),
    '390, touch: one tap on Refrein repeats it from its start', await A.ev(`return {p:dkSec.getAttribute('aria-pressed'),t:plAudio.currentTime}`));
  const row = await A.ev(`return ['dkSec','dkSlow'].map(id=>{const e=document.getElementById(id),r=e.getBoundingClientRect();return {id,h:r.height,in:e.offsetWidth>0&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1,text:e.textContent}})`);
  check(row.every(x => x.in && x.h >= 44) && row[0].text.includes('Refrein') && row[1].text.includes('100%'), '390: the compact player says what repeats, with Langzamer beside it (44 px targets)', row);
  await shot('k77-repeat-390');
  await touchOn('#dkSlow');
  check(await A.until(`return dkRate.value==='0.9'&&Math.abs(plAudio.playbackRate-0.9)<.01&&plAudio.preservesPitch&&dkSlow.textContent.includes('90%')`), '390: Langzamer is one step slower, pitch kept', await A.ev(`return {v:dkRate.value,r:plAudio.playbackRate}`));
  await touchOn('#pages [data-seq="1"] .ak-sh');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='false'&&!document.querySelector('#pages .ak-rep')&&!plAudio.paused&&dkSlow.hidden`), '390: a second tap on the name plays on without repeating');
  // J40: paused, the first tap on a name repeats that section and starts it (no separate Afspelen with the instrument in hand).
  await A.ev(`dkPlay.click();await new Promise(r=>setTimeout(r,200))`);
  check(await A.until(`return plAudio.paused`), '390: paused before the name tap');
  await touchOn('#pages [data-seq="1"] .ak-sh');
  check(await A.until(`const a=plAudio;return dkSec.getAttribute('aria-pressed')==='true'&&document.querySelector('#pages [data-seq="1"]').classList.contains('ak-rep')&&!a.paused&&a.currentTime>=5.8&&a.currentTime<7.5`),
    '390, paused: one tap on Refrein repeats it and plays (no Afspelen first)', await A.ev(`return {p:dkSec.getAttribute('aria-pressed'),paused:plAudio.paused,t:plAudio.currentTime}`));
  await touchOn('#pages [data-seq="1"] .ak-sh');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='false'&&!plAudio.paused`), '390: and the next tap plays on');
  // The pedal: once mapped on this device, one press repeats the section playing, again plays on.
  await A.ev(`stagePedal.click()`);
  await A.until(`return document.querySelector('#pedalDlg [data-p=set][data-a=loop]')`);
  await A.ev(`document.querySelector('#pedalDlg [data-p=set][data-a=loop]').click()`);
  const press = async code => { for (const type of ['rawKeyDown', 'keyUp']) await A.send('Input.dispatchKeyEvent', { type, key: 'b', code, windowsVirtualKeyCode: 66 }) };
  await press('KeyB');
  check(await A.until(`return document.querySelector('#pedalDlg tr[data-act=loop]')?.textContent.includes('B')`), 'pedal: B is mapped to Herhaal sectie');
  await A.ev(`document.querySelector('#pedalDlg [data-p=x]').click()`);
  await A.until(`return !document.querySelector('#pedalDlg[open]')`);
  await A.ev(`plAudio.currentTime=1;await new Promise(r=>setTimeout(r,300))`);
  await press('KeyB');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='true'&&document.querySelector('#pages .ak-rep')?.dataset.seq==='0'`), 'pedal: one press repeats the section playing (Couplet)',
    await A.ev(`return {p:dkSec.getAttribute('aria-pressed'),rep:document.querySelector('#pages .ak-rep')?.dataset.seq,t:plAudio.currentTime,map:localStorage.getItem('akkoord.pedal'),dlg:!!document.querySelector('#pedalDlg'),toast:document.getElementById('toast')?.textContent}`));
  await press('KeyB');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='false'`), 'pedal: a second press plays on');
  // Reaction time: the press comes just after Couplet ended (Refrein starts at 5.8 s): Couplet repeats.
  await A.ev(`plAudio.currentTime=6.6;await new Promise(r=>setTimeout(r,250))`);
  await press('KeyB');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='true'&&document.querySelector('#pages .ak-rep')?.dataset.seq==='0'&&plAudio.currentTime<5.8`), 'pedal within 2 s of a new section repeats the one that just ended',
    await A.ev(`return {p:dkSec.getAttribute('aria-pressed'),rep:document.querySelector('#pages .ak-rep')?.dataset.seq,t:plAudio.currentTime}`));
  await press('KeyB');
  check(await A.until(`return dkSec.getAttribute('aria-pressed')==='false'`), 'pedal: and again plays on');
  await A.ev(`localStorage.removeItem('akkoord.pedal');dkRate.value='1';dkRate.dispatchEvent(new Event('change'))`);
  await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  await A.size(1440, 900); await sleep(200);

  // ---- the listening volume: Muziek and Klik, 0–200 % through Web Audio ----
  const lab = await A.ev(`const d=document.querySelector('#recNow.np-along'),r=d.querySelector('#dkMus .vc-r');return {mus:d.querySelector('#dkMus .vc-l')?.textContent,klik:d.querySelector('.dk-klik .vc-l')?.textContent,btn:!!d.querySelector('#dkMus [data-lvb]'),max:r?.max,v:r?.value,klik2:!!d.querySelector('.dk-klik #dkVol')}`);
  check(lab.mus === 'Muziek' && lab.klik === 'Klik' && lab.btn && lab.max === '200' && lab.v === '100' && lab.klik2, 'Nu speelt: "Muziek" (a speaker and a 0–200 % slider at 100 %) and "Klik" each have their own volume', lab);
  check(!(await A.ev(`return akListen.probe(document.getElementById('plAudio')).routed`)), 'at 100 % the track plays from the plain element, as before');
  await setVol(50);
  check(await A.until(`const s=akListen.state(),p=akListen.probe(document.getElementById('plAudio'));return s.vol===0.5&&!p.routed&&Math.abs(p.volume-0.5)<0.01`), '50 % where the element can do it (not iOS): the element\'s own volume, no Web Audio (keeps playing on a locked screen)');
  await A.ev(`globalThis.akForceIOSVol=true`); await setVol(49); await setVol(50); // from here: iOS, which ignores an element's volume
  check(await A.until(`const s=akListen.state(),p=akListen.probe(document.getElementById('plAudio'));return s.vol===0.5&&p.routed&&s.ctx==='running'&&Math.abs(s.master-0.5)<0.01&&!s.limiter`), '50 %: the track goes through Web Audio, master gain 0.5, no limiter', await A.ev(`return akListen.state()`));
  // Measured early in the 16 s track (not into its end), playing at normal speed.
  await A.ev(`const a=document.getElementById('plAudio');a.playbackRate=1;a.currentTime=1;if(a.paused)await a.play()`);
  await A.until(`const a=document.getElementById('plAudio');return !a.paused&&a.currentTime>1.2`);
  const r50 = await rms();
  await setVol(100);
  const r100 = await rms();
  await setVol(200);
  check(await A.until(`const s=akListen.state();return s.vol===2&&s.limiter&&s.master>1.8`), '200 %: +6 dB, through the limiter', await A.ev(`return akListen.state()`));
  const r200 = await rms();
  check(r50 > 0.01 && Math.abs(r100 / r50 - 2) < 0.25 && Math.abs(r200 / r100 - 2) < 0.25, 'what reaches the output follows: 50 % is half of 100 %, 200 % twice it (the limiter\'s makeup divided out)', { r50, r100, r200 });
  check(await A.ev(`const r=document.querySelector('#dkMus .vc-r');return r.getAttribute('aria-valuetext')==='200 % (+6,0 dB)'&&/Volume: 200 %/.test(document.querySelector('#dkMus [data-lvb]').dataset.tip)`), 'the value in % in the slider\'s aria-valuetext and the tooltip', await A.ev(`return document.querySelector('#dkMus .vc-r').getAttribute('aria-valuetext')`));
  await A.ev(`document.querySelector('#dkMus .vc-r').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  check(await A.until(`const s=akListen.state();return s.vol===1&&!s.limiter&&document.querySelector('#dkMus .vc-r').value==='100'`), 'double-click: back to 100 %');
  await tap('#dkMus [data-lvb]');
  check(await A.until(`const s=akListen.state();return s.muted&&s.master<0.01&&document.querySelector('#dkMus [data-lvb]').getAttribute('aria-pressed')==='true'`), 'the speaker button mutes (master gain 0, the button pressed)');
  const rm = await rms();
  check(rm < 0.003, 'muted: silence at the output', rm);
  await tap('#dkMus [data-lvb]');
  check(await A.until(`const s=akListen.state();return !s.muted&&s.master>0.99`), 'and unmutes');
  await A.ev(`document.getElementById('dkPlay').focus()`);
  await key('ArrowUp');
  check(await A.until(`return akListen.state().vol===1.05&&document.querySelector('#dkMus .vc-r').value==='105'&&!document.getElementById('lvFlash').hidden`), '↑ with the focus in Nu speelt: 105 %, shown briefly', await A.ev(`return akListen.state().vol`));
  await key('ArrowDown'); await key('ArrowDown');
  check(await A.until(`return akListen.state().vol===0.95`), '↓ twice: 95 %');
  await A.ev(`const r=document.querySelector('#dkMus .vc-r');r.focus()`);
  await key('ArrowUp');
  check(await A.until(`return akListen.state().vol===1`), 'on the slider ↑ is a 5 % step too (not the range\'s 1 %)');


  // ---- anchor against the Origineel: legacy times stay on this clock ----
  await tap('#recNow.np-along [data-a=orig]');
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${ids.orig}/audio')&&document.getElementById('dkOrig').hidden`), 'Origineel als klok switches to the Origineel');
  await A.until(`return document.getElementById('plAudio').duration>15`);
  await A.ev(`document.getElementById('plAudio').currentTime=10`);
  await A.until(`return Math.abs(document.getElementById('plAudio').currentTime-10)<0.05`);
  await A.ev(`const a=document.getElementById('plAudio');a.pause();a.currentTime=10`);
  await sleep(200);
  check(await A.until(`return !document.querySelector('[data-a=mark]')&&!dkAlign.hidden&&dkTiming.textContent.includes('Overgenomen')`),'legacy stamps are reviewable only on the original');
  await tap('#dkSing');
  check(await A.until(`return document.getElementById('sing')&&plAudio.src.includes('/recordings/${ids.orig}/audio')`),'an explicitly selected original stays selected in Meezingen');
  await tap('[data-sg=close]');
  await tap('#dkSources'); await tap(`#dkSrc [data-src="t${ids.karaoke}"]`);
  check(await A.until(`return dkTiming.textContent.startsWith('Secties geschat')&&plAudio.src.includes('/recordings/${ids.karaoke}/audio')`),'karaoke does not inherit the original clock',await A.text('#dkTiming'));

  // ---- Meezingen: the karaoke track plays, lines scroll ----
  check(await A.ev(`return !document.getElementById('dkSing').hidden`), 'Meezingen offered to a member');
  await tap('#recNow.np-along [data-a=sing]');
  check(await A.until(`return !!document.getElementById('sing')&&document.querySelectorAll('#sing .sg-l').length===4`), 'Meezingen opens with the four sung lines', await A.ev(`return document.querySelectorAll('#sing .sg-l').length`));
  check(await A.until(`return document.getElementById('plAudio')?.src.includes('/recordings/${ids.karaoke}/audio')`), 'Meezingen plays the Karaoke track');
  check(await A.until(`return !!document.querySelector('#sing .sg-vol [data-lv] .vc-r')`), 'Meezingen: the volume control in its bar');
  await key('ArrowUp');
  check(await A.until(`return akListen.state().vol===1.05&&document.querySelector('#sing .sg-vol .vc-r').value==='105'`), 'Meezingen: ↑ turns the music up 5 %', await A.ev(`return akListen.state().vol`));
  await key('ArrowDown');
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
  // The final line only lasts 0.75 s. Measure a sustained line before the instrumental bridge.
  await onAt(8, WORDS[2]);
  await sleep(900); // the smooth scroll
  const sizes = await A.ev(`const o=document.querySelector('#sing .sg-l.on'),r=o.getBoundingClientRect(),b=document.querySelector('#sing .sg-lines').getBoundingClientRect();return {font:parseFloat(getComputedStyle(o).fontSize),mid:(r.top+r.bottom)/2-b.top,h:b.height}`);
  check(sizes.font >= 40 && sizes.mid > sizes.h * 0.15 && sizes.mid < sizes.h * 0.75, 'big text, the current line near the middle', sizes);
  await shot('vol-sing-1440');
  await A.size(390, 844); await sleep(300); await shot('vol-sing-390');
  await A.ev(`document.querySelector('#sing .sg-vol [data-lvb]').click()`);
  check(await A.until(`const p=document.getElementById('lvPop');return p&&p.classList.contains('vc-dark')&&!!p.querySelector('.vc-r')`), 'Meezingen on a phone: the slider pops out from the speaker button');
  await shot('vol-sing-390-pop');
  await A.ev(`document.querySelector('#sing .sg-vol [data-lvb]').click()`);
  await A.size(1440, 900); await sleep(200);
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return !document.getElementById('sing')&&!recNow.hidden`), 'Esc closes only Meezingen');

  // A chosen take wins over karaoke. Corrections use chapter time and never change the song.
  const sheet = await A.ev(`return document.getElementById('src').value`);
  const time = async t => A.ev(`const a=document.getElementById('plAudio');a.pause();a.currentTime=${t}`);
  await tap('#dkSources');
  await tap('#dkSrc [data-src=ref]');
  await A.until(`return document.getElementById('plAudio').duration>15`);
  if(ff)check(await A.until(realPeaks,8000),'selected reference paints peaks from the recording');
  await shot('along-reference-1440');
  // The reset exercise below is specifically for the estimated chapter
  // clock. Decline a local trial first, keeping the suggested timing intact.
  if(await A.ev(`return !!document.querySelector('#dkReview [data-trial=hide]')`)){
    await tap('#dkReview [data-trial=hide]');
    check(await A.until(`return !!document.querySelector('#dkReview [data-trial=try]')&&!document.querySelector('#pages .ak-singing')`),'turning off a trial restores the estimated sheet before manual alignment');
  }
  await time(15);
  await tap('#dkPlay');
  check(await A.until(`return !plAudio.paused && plAudio.currentTime>=1 && plAudio.currentTime<3`), 'replay starts at the chapter, skipping the pre-roll');
  await time(4);
  await tap('#dkSing');
  check(await A.until(`const a=document.getElementById('plAudio');return a.src.includes('/recordings/${ref}/audio')&&a.paused&&a.currentTime===4&&document.querySelector('#sing .sg-status')?.textContent.includes('geschat')`),
    'Meezingen keeps the paused reference and flags estimated timings');
  await tap('[data-sg=align]');
  await tap('#sing [data-i="0"]');
  check(await A.ev(`return document.getElementById('plAudio').currentTime===4&&!document.querySelector('[data-sg=reset]').hidden`), 'align moves the lyric, not the audio');
  await time(8);
  await tap('[data-sg=rest]');
  await time(12);
  await tap('#sing [data-i="2"]');
  await time(10);
  check(await A.until(`return !document.querySelector('#sing .sg-l.on')&&document.querySelector('#sing .sg-l.nx')?.dataset.i==='2'`), 'extended solo: no active lyric and the chorus comes next');
  await shot('sing-take-1440');
  await tap('#sing [data-i="1"]');
  check(await A.until(`return Math.abs(document.getElementById('plAudio').currentTime-6)<0.05`), 'line seeks interpolate in take time before the solo');
  await A.size(390, 844);
  await shot('sing-take-390');
  check(await A.ev(`const buttons=[...document.querySelectorAll('#sing .sg-sync button:not([hidden])')];
    return buttons.length===4 && buttons.every(b=>{const r=b.getBoundingClientRect();
      return r.left>=0 && r.right<=innerWidth && b.scrollWidth<=b.clientWidth+1 && r.height>=44})`),
    'phone: all four timing actions fit and labels remain readable');
  check(await A.ev(`const r=s=>document.querySelector('#sing '+s).getBoundingClientRect();
    const x=r('[data-sg=close]'), play=r('[data-sg=play]');
    return x.right<=innerWidth && x.left>innerWidth-75 && x.top>=0 && x.bottom<=play.top &&
      r('.sg-lines').width<=innerWidth && r('.sg-lines').height>innerHeight/2`),
    'phone: close stays in the top right above the transport, with room for lyrics');
  await tap('[data-sg=reset]');
  await tap('#sing [data-i="1"]');
  check(await A.until(`return Math.abs(document.getElementById('plAudio').currentTime-(1+14*2/11))<0.05&&document.getElementById('src').value===${JSON.stringify(sheet)}`), 'reset restores original line targets and the sheet is untouched');
  await tap('[data-sg=close]');
  await A.size(1440, 900);

  // ---- stems: mute/solo changes the gains, in sync, rate on all ----
  await tap('#dkSources');
  await tap('#dkSrc [data-src=gmixgroup1]');
  check(await A.until(`return document.querySelectorAll('#followTracks audio.pl-stem').length===3&&[...document.querySelectorAll('#followTracks audio.pl-stem')].every(a=>a.duration>15)`, 8000), 'stems: one player per part');
  // A stem's gain: its own GainNode (listen.ts probe), which iOS honours; the element stays at full volume.
  const gainsJs = `return JSON.stringify(Object.fromEntries([...document.querySelectorAll('#followTracks audio.pl-stem')].map(a=>{const p=akListen.probe(a);return [a.dataset.stem,Math.round((p.own??(a.muted?0:a.volume))*100)/100]})))`;
  const gains = async want => (await A.until(`${gainsJs.replace('return ', 'const v=')};return v===${JSON.stringify(want)}&&v`, 2000)) || A.ev(gainsJs);
  const route = await A.ev(`return [...document.querySelectorAll('#followTracks audio.pl-stem')].map(a=>akListen.probe(a))`);
  check(route.length === 3 && route.every(p => p.routed && p.own === 1 && p.volume === 1 && !p.muted), 'stems: every part plays through its own GainNode into the listening volume', route);
  const ui = () => A.ev(`return Object.fromEntries([...document.querySelectorAll('#dkMix .dk-stem')].map(s=>[s.querySelector('b').textContent,+s.dataset.gain]))`);
  check(JSON.stringify(await ui()) === '{"Bas":1,"Drums":1,"Zang":1}', 'mixer: Bas, Drums, Zang at full', await ui());
  await tap('#dkMix .dk-stem[data-i="0"] [data-a=mute]');
  check(await gains('{"Bas":0,"Drums":1,"Zang":1}') === '{"Bas":0,"Drums":1,"Zang":1}', 'mute Bas: its gain is 0', await gains('-'));
  await tap('#dkMix .dk-stem[data-i="2"] [data-a=solo]');
  check(await gains('{"Bas":0,"Drums":0,"Zang":1}') === '{"Bas":0,"Drums":0,"Zang":1}', 'solo Zang: only Zang sounds', await gains('-'));
  await tap('#dkMix .dk-stem[data-i="0"] [data-a=mute]');
  await tap('#dkMix .dk-stem[data-i="0"] [data-a=solo]');
  check(await gains('{"Bas":1,"Drums":0,"Zang":1}') === '{"Bas":1,"Drums":0,"Zang":1}', 'solo Bas too: Bas and Zang', await gains('-'));
  await tap('#dkMix .dk-stem[data-i="2"] [data-a=solo]'); await tap('#dkMix .dk-stem[data-i="0"] [data-a=solo]');
  await A.ev(`const r=document.querySelector('#dkMix [data-vol="1"]');r.value='0.4';r.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await gains('{"Bas":1,"Drums":0.4,"Zang":1}') === '{"Bas":1,"Drums":0.4,"Zang":1}', 'volume slider: Drums at 40 %', await gains('-'));
  check(JSON.stringify(await ui()) === '{"Bas":1,"Drums":0.4,"Zang":1}', 'the mixer shows the gains', await ui());
  await A.ev(`const s=document.getElementById('dkRate');s.value='0.75';s.dispatchEvent(new Event('change'))`);
  await tap('#recNow.np-along [data-a=play]');
  await sleep(1800);
  const sync = await A.ev(`const a=[...document.querySelectorAll('#followTracks audio.pl-stem')];return {t:a.map(x=>x.currentTime),r:a.map(x=>x.playbackRate),p:a.map(x=>x.paused),pp:a.map(x=>x.preservesPitch)}`);
  check(sync.p.every(p => !p) && Math.max(...sync.t) - Math.min(...sync.t) < 0.25 && sync.t[0] > 0.5, 'stems play together, in sync', sync);
  check(sync.r.every(r => Math.abs(r - 0.75) < 0.03) && sync.pp.every(Boolean), 'slow-down applies to every stem (pitch kept)', sync);
  await shot('vol-dock-stems-1440');
  await A.size(820, 1180); await sleep(300); await shot('vol-dock-stems-820');
  await A.size(390, 844); await sleep(300); await tap('#dkMore'); await shot('vol-dock-stems-390');
  check(await A.ev(`const r=document.querySelector('#dkMus .vc-s');return getComputedStyle(r).display==='none'`), 'phone: Nu speelt shows the speaker button, not the slider');
  await A.ev(`document.querySelector('#dkMus [data-lvb]').click()`);
  const pop = await A.until(`const p=document.getElementById('lvPop');if(!p)return null;const r=p.getBoundingClientRect();return {l:r.left,r:r.right,t:r.top,b:r.bottom,w:innerWidth,h:innerHeight}`);
  check(pop && pop.l >= 0 && pop.r <= pop.w && pop.t >= 0 && pop.b <= pop.h, 'phone: the slider pops out on screen', pop);
  await shot('vol-dock-stems-390-pop');
  await A.ev(`document.querySelector('#dkMus [data-lvb]').click()`);
  check(await A.until(`return !document.getElementById('lvPop')`), 'and closes again');
  await A.size(1440, 900); await sleep(200);
  await tap(`#pages [data-seq="1"] .ak-sh`);
  await sleep(500);
  const seek = await A.ev(`return [...document.querySelectorAll('#followTracks audio.pl-stem')].map(x=>x.currentTime)`);
  check(seek.every(t => t >= 5.8 && t < 7) && Math.max(...seek)-Math.min(...seek)<0.12, 'a seek moves every stem', seek);
  // Leave the playing sheet, retain the same source, and keep status above the mini.
  await A.ev('window.testPart=document.querySelector("#followTracks audio.pl-stem")');
  for(const [w,h] of [[1440,900],[390,844]]){
    await A.size(w,h);
    await A.ev("if(dkSec.getAttribute('aria-pressed')==='true')dkSec.click()");
    await tap('#pages [data-seq="1"] .ak-sh'); // one tap on the name: Refrein repeats
    await A.ev("window.savedPosition=recNow.scrollTop;window.savedSource=dkSources.textContent");
    await tap(w === 390 ? 'nav.rail [data-nav=agenda]' : '[data-nav=setlijsten]'); // the phone bar's Agenda holds Setlijsten (U85)
    check(await A.until(`return (vSets.classList.contains('active')||vAgenda.classList.contains('active'))&&recNow.hidden&&recMini.offsetWidth&&!testPart.paused&&testPart.isConnected`),'leaving the song folds playback without interrupting it at '+w);
    check(await A.until(`const t=document.getElementById('toast');return !t.hidden&&t.getBoundingClientRect().bottom<=recMini.getBoundingClientRect().top`),'loop toast clears the mini at '+w);
    const room=await A.ev(`return document.querySelector('main').clientHeight`);
    await tap('#recMini [data-m=expand]');
    await sleep(220);
    check(await A.ev(`return recNow.offsetHeight>0&&document.querySelector('main').clientHeight===${room}&&!testPart.paused`),'practice panel floats over the page at '+w);
    check(await A.ev(`const p=recNow.getBoundingClientRect(),b=dkPlay.getBoundingClientRect(),wv=recNow.querySelector('.np-wave').getBoundingClientRect();
      return wv.height>0&&wv.top>=p.top&&b.height>=44&&b.bottom<=p.bottom+1`),'reopening shows the waveform and play button above the timing tools at '+w);
    await shot('along-open-setlist-'+w);
    await tap('#dkMin');
    await shot('along-setlist-'+w);
    await A.ev('history.back()');
    await A.until(`return vSongs.matches('.active.has-song')&&document.querySelector('#pages [data-seq="1"] .ak-sh')`);
    check(await A.until(`return !recNow.hidden&&recNow.offsetWidth>0&&testPart.isConnected&&dkSec.getAttribute('aria-pressed')==='true'`),'same practice loop after returning at '+w);
    check(await A.ev('return dkSources.textContent===savedSource&&Math.abs(recNow.scrollTop-savedPosition)<2'),'return preserves practice source and scroll at '+w);
    await tap('#dkSec');
  }
  await A.size(1440,900);
  await tap('#recNow.np-along [data-a=close]');

  // ---- remembered on this device ----
  await A.go(`/liedjes/${song}`);
  await A.until(`return !!document.querySelector('#sLinks [data-play]')`);
  await tap('#sLinks [data-play]');
  await A.until(`return document.querySelector('#dkMus .vc-r')`);
  await setVol(150);
  check(await A.ev(`return JSON.parse(localStorage.getItem('akkoord.listen')).v`) === 1.5, 'the volume is stored on this device');
  await A.go(`/liedjes/${song}`);
  await tap('#sLinks [data-play]');
  check(await A.until(`return akListen.state().vol===1.5&&document.querySelector('#dkMus .vc-r')?.value==='150'&&document.querySelector('#dkMus .vc').classList.contains('vc-boost')`), 'after a reload: still 150 % (a boost, shown as such)', await A.ev(`return akListen.state()`));
  await A.ev(`document.querySelector('#dkMus [data-lvb]').dispatchEvent(new MouseEvent('dblclick',{bubbles:true}))`);
  await tap('#recNow.np-along [data-a=close]');

  // ---- aanhang: no Meezingen, no lyrics anywhere ----
  const G = await newPage(BASE);
  const SPY = `(()=>{const f=window.fetch;window.__net=[];window.fetch=async(...a)=>{const r=await f(...a);try{const u=String(a[0]&&a[0].url||a[0]);if(u.includes('/api/'))r.clone().text().then(t=>window.__net.push([u,r.status,t])).catch(()=>{})}catch{}return r}})()`;
  await G.send('Page.addScriptToEvaluateOnNewDocument', { source: SPY });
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
