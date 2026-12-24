// An explicitly enabled local test separator + a synthetic WAV. Exercise
// playback and authorisation here. This test makes no claim about model quality.
import { page, check, finish, sleep } from './cdp.mjs';
import { mkdirSync } from 'node:fs';
const [base, invite, second, outside] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS;
async function shot(p, name) {
  if (!shots) return;
  mkdirSync(shots, { recursive: true });
  await sleep(220);
  await p.shot(`${shots}/partijen-${name}.png`);
}
const request = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{
  method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})});
  return {status:r.status,ok:r.ok,json:await r.json().catch(()=>null)}`);
const get = (p,path) => request(p,'GET',path);
const click = async (p,sel) => {
  if (!await p.until(`const b=document.querySelector(${JSON.stringify(sel)});return b&&b.offsetWidth>0&&!b.disabled`))
    throw Error('Control missing: ' + sel);
  await p.click(sel);
};

async function upload() {
  const hz = 16000, frames = 36 * hz, data = new Uint8Array(44 + 2 * frames), view = new DataView(data.buffer);
  const u32 = (i,x) => view.setUint32(i,x,true);
  const tag = (i,text) => [...text].forEach((ch,j) => data[i+j] = ch.charCodeAt(0));
  tag(0,'RIFF'); u32(4,data.length - 8); tag(8,'WAVEfmt '); u32(16,16); u32(20,65537);
  u32(24,hz); u32(28,hz*2); u32(32,1048578); tag(36,'data'); u32(40,frames*2);
  for (let i=0;i<hz;i++) {
    const t = 2*Math.PI*i/hz;
    view.setInt16(44+2*i,4200*(Math.sin(t*82) + Math.sin(t*340) + Math.sin(t*1400) + Math.sin(t*4100)),true);
  }
  for (let i=1;i<36;i++) data.copyWithin(44+i*hz*2,44,44+hz*2);
  const headers = { 'X-Akkoord':'1','Content-Type':'application/json' };
  const { id } = await (await fetch('/api/recordings', { method:'POST', headers,
    body:JSON.stringify({name:'Vrijdag in de studio',day:'2026-12-11',type:'audio/wav',size:data.length}) })).json();
  const path = '/api/recordings/'+id;
  for (const [part,method,body] of [['chunk?offset=0','PUT',data],['complete','POST',undefined]]) {
    const r = await fetch(path+'/'+part,{ method,headers,body });
    if (!r.ok) throw Error(part + ' failed ' + r.status);
  }
  return path;
}
async function denied(p,path,who) {
  const responses = await p.ev(`return Promise.all(['/parts','/audio?v=part:vocals','/audio?v=part:no-bass&download=1'].map(async tail=>
    (await fetch('${path}'+tail,{headers:{Range:'bytes=0-9'}})).status))`);
  check(responses.every(n => n===404 || n===401 || n===403),who+' cannot read status, stems or practice files',responses);
}
async function fit(p,w) {
  check(await p.ev(`const d=document.querySelector('#parts[open]'),b=d.getBoundingClientRect(),x=d.querySelector('[data-pclose]').getBoundingClientRect();
    return d.scrollWidth<=d.clientWidth+1&&b.right<=innerWidth+1&&b.left>=-1&&b.top>=-1&&b.bottom<=innerHeight+1&&x.top>=0&&x.bottom<=innerHeight`),
    w+' px: no sideways scroll and close button stays reachable');
}
const selected = name => `document.querySelector('#parts [data-preset="${name}"]')?.getAttribute('aria-pressed')==='true'`;
const use = async (p,name) => {
  await click(p,`#parts [data-preset="${name}"]`);
  check(await p.until(`return ${selected(name)}`),name+' selected');
};

try {
  const A = await page(base), B = await page(base), C = await page(base);
  await A.join(invite,'Noor'); await B.join(second,'Bas'); await C.join(outside,'Kees');
  const helper = (await get(B,'/api/me')).json.id;
  await request(A,'PUT','/api/planner/roles',{roles:['bas']});
  const song = (await request(A,'POST','/api/songs',{body:'Title: De blauwe trein\nKey: C\nTempo: 110\n\n[Intro @0:00]\nC G Am F\nDe blauwe trein dendert door\n\n[Refrein @0:12]\nF G C\n'})).json;
  const share = (await request(A,'POST','/api/songs/'+song.id+'/share',{})).json;
  await A.size(1440,900);
  await A.go('/opnames');
  const path = await A.ev(`return (${upload.toString()})()`), parts = path+'/parts', id = path.split('/').pop();
  const audience = async band => {
    const r = await get(A,path);
    check((await request(A,'POST',path+'/share',{band,rev:r.json.rev})).ok,band?'share session':'withdraw session');
  };
  await A.go('/opnames/'+id);
  check(await A.until(`return !!document.querySelector('#rParts [data-parts-state=queued],#rParts [data-parts-state=running]')`,3200),
    'processing status while the original is playable');
  await click(A,'#rPlay');
  check(await A.until('return !recAudio.paused && recAudio.currentTime>0 && !recAudio.src.includes("part:")'), 'original starts without waiting');
  await denied(B,path,'another band member during private processing');
  check(await A.until("return !!document.querySelector('#rParts [data-parts-state=ready]')",15000),'ready from live job completion without reloading');
  check(await A.until(`const li=document.querySelector('#rJobs li[data-kind=parts]');return li?.dataset.state==='done'&&li.textContent.includes('Partijen')&&li.textContent.includes('Klaar')`), 'Verwerking uses the live, authorised Partijen status (W45)');
  const result = await get(A,parts);
  check(result.json?.state==='ready' && result.json?.bytes>0 && !!result.json.model, 'model provenance and bytes recorded',result.json);
  await denied(B,path,'another member after processing');
  await denied(C,path,'an unrelated band');
  check((await request(A,'PUT',path+'/helpers',{members:[helper]})).ok &&
    (await get(B,parts)).json?.state==='ready','an invited helper can practise along');
  await request(A,'PUT',path+'/helpers',{members:[]});
  await denied(B,path,'a former helper');

  await click(A,'[data-pitch="'+id+'"]');
  check(await A.until(`return pitchDialog.querySelector('[data-tm-part]')?.textContent.includes('Zonder mij')&&pitchDialog.querySelector('[data-tm-part="no-bass"]')?.textContent.includes('Zonder mij')`),'the player sheet offers the personal minus-one preset first: the bassist\'s own stem');
  check(await A.ev(`return !pitchDialog.querySelector('[data-me-note]')`),'a stem of her own: nothing to explain');
  await click(A,'#pitchDialog [data-tm-part="no-drums"]');
  check(await A.until(`return decodeURIComponent(recAudio.src).includes('part:no-drums')&&pitchDialog.querySelector('[data-tm-part="no-drums"]').getAttribute('aria-pressed')==='true'`),'the sheet selects a playable part');
  await click(A,'#pitchDialog [data-tm-part="all"]');
  await click(A,'#pitchDialog [data-close-pitch]');
  await click(A,'#rParts [data-parts-open]');
  const start = await A.ev('recAudio.currentTime=6;return recAudio.currentTime');
  await use(A,'no-vocals');
  check(await A.until(`return !recAudio.paused && decodeURIComponent(recAudio.src).includes('part:no-vocals') && recAudio.currentTime>=${start}-.2 && recAudio.currentTime<${start}+3`),
    'switch to a single backing file at the same song position');
  await use(A,'vocals');
  await use(A,'no-bass');
  check(await A.until(`return decodeURIComponent(recAudio.src).includes('part:no-bass') && !recAudio.paused`), 'a bassist can listen without bass');
  const file = await A.ev(`const a=document.querySelector('#parts [data-part-download="no-bass"]');
    const r=await fetch(a.href), blob=await r.blob();
    window.localCopy=URL.createObjectURL(blob);
    return {ok:r.ok,size:blob.size,type:blob.type,attachment:r.headers.get('Content-Disposition'),href:a.href}`);
  check(file.ok && file.size>1000 && file.type.startsWith('audio/') && /attachment/i.test(file.attachment),
    'download is a standalone audio file',file);
  check(await A.ev(`const r=await fetch(${JSON.stringify(file.href)},{headers:{Range:'bytes=0-15'}});
    return r.status===206 && (await r.arrayBuffer()).byteLength===16`), 'practice file supports range requests');
  await use(A,'mix');
  const vocals = '#parts [data-part=vocals]', bass = '#parts [data-part=bass]';
  check(await A.until(`const a=[...document.querySelectorAll('audio.rp-stem')];return a.length===4 && a.every(el=>!el.paused&&el.currentTime>0&&Math.abs(el.currentTime-recAudio.currentTime)<.25)`),
    'four mixer tracks play in sync');
  await click(A,bass+' [data-pmute]');
  check(await A.until(`return akListen.probe(document.querySelector('audio.rp-stem[data-stem="Bas"]')).own<.01`),'mute reaches the bass gain');
  await click(A,bass+' [data-pmute]');
  await click(A,vocals+' [data-psolo]');
  check(await A.until(`return akListen.probe(document.querySelector('audio.rp-stem[data-stem="Bas"]')).own<.01`),'vocal solo silences the other instruments');
  await click(A,vocals+' [data-psolo]');
  await A.type(bass+' [data-pgain]', '35');
  check(await A.until(`return Math.abs(akListen.probe(document.querySelector('audio.rp-stem[data-stem="Bas"]')).own-.35)<.01`),'slider updates the gain');
  await fit(A,1440); await shot(A,'mixer-1440');
  await use(A,'all');
  check(await A.until(`return !recAudio.paused && !decodeURIComponent(recAudio.src).includes('part:') && !document.querySelector('.rp-stem')`),
    'Alles returns to one original and tears down the mixer');
  await click(A,'#parts [data-pclose]');
  await click(A,'nav.rail a[href="/liedjes"]');
  await click(A,'#recMini [data-m=expand]');
  await click(A,'#npParts [data-parts-open]');
  await use(A,'no-vocals');
  await click(A,'#parts [data-pclose]');
  await click(A,'#recNow [data-n=full]');
  await click(A,'#pfParts [data-parts-open]');
  check(await A.ev(`return ${selected('no-vocals')}`),'recording, Nu speelt and full-screen controls share the same selection');
  await A.size(390,844);
  await use(A,'mix');
  await fit(A,390); await shot(A,'mixer-390');
  await use(A,'no-bass');
  await click(A,'#parts [data-pclose]');
  await A.ev('recAudio.pause()');

  // Use only bytes previously saved by the user. There is no service-worker audio cache.
  await A.send('Network.enable');
  const offline = value => A.send('Network.emulateNetworkConditions',{offline:value,latency:0,downloadThroughput:-1,uploadThroughput:-1});
  await offline(true);
  try {
    check(await A.ev(`const el=new Audio(localCopy);await el.play();await new Promise(r=>setTimeout(r,350));
      const ok=!navigator.onLine && !el.paused && el.duration>35 && el.currentTime>0;el.pause();URL.revokeObjectURL(localCopy);return ok`),
      'the saved preset plays offline as a single file');
  } finally { await offline(false) }
  await A.go('/opnames/'+id);
  await click(A,'#rPlay');
  check(await A.until(`return decodeURIComponent(recAudio.src).includes('part:no-bass') && !recAudio.paused`),'the preset survives reopening on this device');
  await A.ev('recAudio.pause()');
  await audience(true);
  await denied(C,path,'an unrelated band after sharing');
  await C.closeTab();
  const visitor = await page(base);
  await visitor.go(share.path);
  check(await visitor.ev(`return !document.querySelector('[data-parts-open],a[href*="part:"]')`),'the song share has no parts controls or downloads');
  await denied(visitor,path,'a signed-out share visitor');
  await visitor.closeTab();
  // W82: a sax player has no stem of his own (horns sit in Rest with guitar and keys):
  // Zonder mij mutes nobody else and the dialog says so plainly.
  await request(B,'PUT','/api/planner/roles',{roles:['saxofoon']});
  await B.go('/opnames/'+id);
  await click(B,'#rPlay');
  await click(B,'#rParts [data-parts-open]');
  check(await B.until(`return document.querySelector('#parts [data-me-note=shared]')?.textContent.includes('geen eigen partij')`),'sax: the dialog says his instrument has no part of its own');
  check(await B.ev(`return ![...document.querySelectorAll('#parts [data-preset]')].some(b=>b.textContent.includes('(jij)'))`),'sax: no preset is marked as his');
  const dark = on => B.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:on?'dark':'light'}]});
  for (const w of [390,1440]) { await B.size(w,w===390?844:900); await fit(B,w); await shot(B,'w82-sax-'+w); await dark(true); await shot(B,'w82-sax-'+w+'-dark'); await dark(false); }
  await B.size(1440,900);
  // A backing singer: Zonder zang is his, and it says that lead and backing vocals are one part.
  await request(B,'PUT','/api/planner/roles',{roles:['tweede stem']});
  await B.go('/opnames/'+id);
  await click(B,'#rPlay');
  await click(B,'#rParts [data-parts-open]');
  check(await B.until(`return document.querySelector('#parts [data-preset=no-vocals]')?.textContent.includes('(jij)')&&document.querySelector('#parts [data-me-note=vocals]')?.textContent.includes('één partij')`),'backing vocals: Zonder zang is his, with the plain note that all singing goes');
  await shot(B,'w82-zang-1440');
  await use(B,'mix');
  await audience(false);
  check(await B.until(`return !document.querySelector('#parts[open], audio.rp-stem')`), 'withdrawal closes the mixer');
  await denied(B,path,'a listener after withdrawal');
  // Same recording, two performances. A shared listener must receive only
  // the selected chapter's own clock, also on the separated variants.
  await A.size(1440,900);
  await A.go('/liedjes/'+song.id);
  const draft = (await request(A,'PUT',path,{
    name:'Twee rondes',day:'2026-12-11',state:'draft',duration:36,rev:(await get(A,path)).json.rev,
    chapters:[{start:2,end:18,song:song.id,title:'Eerste ronde'}, {start:20,end:34,song:song.id,title:'Tweede ronde'}],
    skips:[{start:6,end:8}],
  })).json;
  check(draft.chapters?.length===2,'linked two performances with pre-roll, skip and post-roll');
  const select = (p,id,value) => p.ev(`const el=document.getElementById('${id}');el.value=${JSON.stringify(value)};el.dispatchEvent(new Event('change',{bubbles:true}))`);
  const first = 'take:'+id+':'+draft.chapters[0].id;
  await click(A,'#sLinks [data-play]');
  check(await A.until(`return document.querySelector('#dkTake')?.textContent.includes('Eigen ronde')&&!document.querySelector('[data-src=newest]')`),'private owner has explicit choices outside shared shortcuts');
  await click(A,'#recNow.np-along [data-a=close]');
  await request(A,'PUT',path+'/helpers',{members:[helper]});
  await B.go('/liedjes/'+song.id);
  await click(B,'#sLinks [data-play]');
  check(await B.until(`return document.querySelector('#dkTake')?.textContent.includes('Meehelpen')`),'helper sees invited chapters only');
  await click(B,`#dkTake [data-src="${first}"]`);
  check(await B.until(`return plAudio.readyState>0&&plAudio.currentTime===2&&!dkPartLabel.hidden`),'invited chapter starts at 2s and offers its ready parts');
  await request(A,'PUT',path+'/helpers',{members:[]});
  check(await B.until(`return !document.querySelector('#plAudio,#dkTake')&&!dkNote.hidden&&!dkSrc.hidden`),'revoking a helper drops its source, opens the picker and explains why');
  await click(B,'#recNow.np-along [data-a=close]');
  await audience(true);
  await request(A,'PUT','/api/recordings/refs',{song:song.id,recording:+id,chapter:draft.chapters[0].id});
  // The earlier chapter has a skip. The faster set tempo must not
  // override the singer's own key with the performance transposition.
  const rehearsal = (await request(A,'POST','/api/setlists',{name:'Koptelefoon',items:[{song:song.id,bpm:125,transpose:4}]})).json;
  const gigDay = new Date(Date.now()+3*86400000).toISOString().slice(0,10);
  check((await request(A,'POST','/api/planner/events',{day:gigDay,part:'avond',kind:'optreden',setlist:rehearsal.id})).ok,'a gig with a faster set tempo');
  for(const [instrument,section] of [['drums','Refrein'],['zang','Intro']]) {
    check((await request(B,'POST','/api/practice/work',{song:song.id,section,part:'role:'+instrument,part_label:instrument,instrument})).ok,'worklist '+instrument);
  }
  const personal = semis => request(B,'PUT','/api/songs/'+song.id+'/myview',{semis,capo:null});
  check((await personal(2)).ok,'personal key D');
  for (const [w,h] of [[390,844],[1440,900]]) {
    await B.size(w,h);
    await B.go('/oefenen?lijst=1');
    await click(B,'#prWork [data-lesson][href*="no-drums"]');
    check(await B.until(`return plAudio.readyState>0&&decodeURIComponent(plAudio.src).includes('/recordings/${id}/audio?v=part:no-drums')&&
      plAudio.playbackRate===.8&&dkSec.getAttribute('aria-pressed')==='true'&&dkSec.textContent.includes('Refrein')&&dkBpm.textContent==='125'&&
      [...document.querySelectorAll('[data-audio-click].on')].some(b=>b.textContent.includes('125'))`),w+' drums muted, repeat chorus, 80% with the 125 BPM set click');
    await shot(B,'drums-'+w);
    await click(B,'#dkPlay');
    check(await B.until('return !plAudio.paused&&plAudio.currentTime>8&&plAudio.currentTime<18',6000),w+' chorus starts in the reference chapter');
    await B.ev('plAudio.currentTime=17.85');
    check(await B.until('return !plAudio.paused&&plAudio.currentTime>8&&plAudio.currentTime<17.5'),w+' the chorus loops within the chapter');
    await click(B,'#recNow.np-along [data-a=close]');
    await B.go('/oefenen?lijst=1');
    await click(B,'#prWork [data-lesson][href*="no-vocals"]');
    check(await B.until(`return document.querySelector('#sing [data-sg=play]')?.offsetWidth>0&&
      plAudio.readyState>0&&decodeURIComponent(plAudio.src).includes('part:no-vocals')&&plAudio.playbackRate===.8&&
      dkSec.getAttribute('aria-pressed')==='true'&&sMine.dataset.tip.includes('C → D')`),w+' vocals muted, Meezingen in the personal key');
    await shot(B,'vocals-'+w);
    await click(B,'#sing [data-sg=close]');
    await click(B,'#recNow.np-along [data-a=close]');
  }
  await personal(0);
  await B.go('/liedjes/'+song.id);
  const votes = (await get(B,'/api/recordings/judge')).json.takes;
  const secondRun = votes.find(t=>t.chapter===draft.chapters[1].id);
  check((await request(B,'PUT','/api/recordings/judge',{key:secondRun.key,rating:1,rev:0})).ok,'the listener rated the second take Goed');
  await B.size(1440,900);
  await click(B,'#sLinks [data-play]');
  check(await B.until(`return ['ref','newest','favourite'].every(k=>document.querySelector('#dkSrc [data-src="'+k+'"]')?.offsetWidth>0)`),'one picker offers the reference, newest and personal Goed shortcut');
  await shot(B,'takes-1440');
  await B.size(1024,768); await shot(B,'takes-1024');
  await B.size(390,844);
  await shot(B,'takes-390');
  check(await B.ev(`return dkSrc.scrollWidth<=dkSrc.clientWidth+1&&dkTake.offsetWidth<=dkSrc.clientWidth`),'take choices fit at 390');
  await click(B,'#dkSrc [data-src=favourite]');
  check(await B.until(`return plAudio.readyState>0&&plAudio.currentTime===20`),'Mijn favoriet resolves this member’s vote');
  await click(B,'#dkSources'); await click(B,'#dkSrc [data-src=ref]');
  check(await B.until(`return plAudio.readyState>0&&plAudio.currentTime===2&&dkTime.textContent.endsWith('/ 0:14')`),'reference uses the earlier chapter minus its skip');
  await click(B,'#dkMore');
  await B.ev(`if(dkCount.getAttribute('aria-pressed')==='true')dkCount.click()`);
  await select(B,'dkRate','0.75');
  await click(B,'#dkSec');
  await click(B,'#dkPlay');
  await B.ev('plAudio.currentTime=5.8');
  check(await B.until('return !plAudio.paused&&plAudio.currentTime>=8&&plAudio.currentTime<10'),'playing jumps the skip');
  await select(B,'dkTakePart','no-bass');
  check(await B.until(`return decodeURIComponent(plAudio.src).includes('part:no-bass')&&!plAudio.paused&&plAudio.currentTime>=8&&plAudio.playbackRate===0.75&&dkSec.getAttribute('aria-pressed')==='true'`),'minus bass keeps chapter, speed and loop');
  await B.ev('plAudio.currentTime=15.8');
  check(await B.until('return !plAudio.paused&&plAudio.currentTime>=2&&plAudio.currentTime<4'),'section loop wraps in chapter time');
  await click(B,'#dkSec');
  await B.ev('plAudio.currentTime=17.8');
  check(await B.until('return plAudio.paused&&Math.abs(plAudio.currentTime-18)<.05'),'chapter stops before the next performance');
  await click(B,'#recNow.np-along [data-a=close]');
  // On a phone Meespelen sits beside Podium under the song's header (U86).
  check(await B.ev(`return document.querySelector('#sLinks [data-play]')?.offsetWidth>0`),'Meespelen is on the song row');
  await click(B,'#sLinks [data-play]');
  check(await B.until(`return decodeURIComponent(plAudio.src).includes('part:no-bass')&&plAudio.currentTime===2&&dkTakePart.value==='no-bass'`),'the saved reference and part reopen at the chapter start');
  check(await B.until(`return dkRate.value==='0.75'&&plAudio.playbackRate===0.75`),'the song reopens at this member’s practice speed');
  await click(B,'#dkMore');
  await select(B,'dkTakePart','mix');
  check(await B.until(`const a=[...document.querySelectorAll('#followTracks audio')];return a.length===4&&a.every(el=>el.readyState>0&&el.currentTime===2)`),'the take mixer seeks every part to the chapter');
  await shot(B,'take-mix-390');
  await B.ev('window.originalMixer=dkMix');
  await click(B,'#recNow [data-n=full]');
  await click(B,'#playerFull [data-panel]');
  check(await B.ev(`return pfPanel.contains(originalMixer)&&dkMix.querySelectorAll('.dk-stem').length===4&&dkTakePart.value==='mix'`),'same take mixer in the phone sheet');
  await shot(B,'take-mix-full-390');
  await click(B,'#pfPanel [data-fold]');
  await click(B,'#playerFull [data-exit]');
  check(await B.ev('return recNow.contains(originalMixer)&&dkTakePart.value==="mix"'),'original mixer returns on leaving full screen');
  await click(B,'#dkPlay');
  await audience(false);
  check(await B.until(`return !document.querySelector('#followTracks audio,#dkTake')&&!dkNote.hidden&&!dkSrc.hidden&&dkNote.textContent.includes('niet meer beschikbaar')`),'withdrawal stops all four parts with an explicit choice of fallback');
  await denied(B,path,'former shared listener after practice');
  await click(B,'#recNow.np-along [data-a=close]');
  // Reclassify the uncut source as a private original. The same set is
  // available alongside the sheet without another job or a public URL.
  const converted = await request(A,'PUT',path+'/track',{kind:'original',song:song.id,own_work:false});
  check(converted.ok,'the uploader can reuse the same recording as the song original',converted.status);
  check(!(await get(B,'/api/songs/'+song.id+'/tracks')).json?.original?.length,'private original stays out of the bandmate’s track picker');
  await A.size(1440,900);
  await A.go('/liedjes/'+song.id);
  await click(A,'#sLinks [data-play]');
  const source = suffix => `#dkSrc [data-src="t${id}${suffix}"]`;
  await A.until(`return document.querySelector('#dkSrc [aria-pressed=true]') && document.getElementById('dkSrc').hidden`);
  await click(A,'#dkSources');
  await click(A,source('-no-vocals'));
  check(await A.until(`const a=document.querySelector('#plAudio');return a && a.readyState>=1 && decodeURIComponent(a.src).includes('part:no-vocals')`),'Meespelen offers the ready backing file');
  await A.ev('document.querySelector("#plAudio").currentTime=8');
  await click(A,'#dkSources');
  await click(A,source('-parts'));
  check(await A.until(`const a=document.querySelector('#plAudio');return document.querySelectorAll('#dkMix .dk-stem').length===4 && a.currentTime>=7.8`),'Meespelen keeps the song clock when switching to four parts');
  await click(A,'#dkSources');
  await click(A,source(''));
  check(await A.until(`return !document.querySelector('#dkMix .dk-stem') && !decodeURIComponent(document.querySelector('#plAudio').src).includes('part:')`),'return to the ordinary track clears the mixer');
  // The same song from a different surface, including a real four-stem
  // mix. Starting a performance must not overwrite the slower practice rate.
  check(await A.ev('return !dkPartLabel.hidden'),'a whole track also has the preset picker');
  await click(A,'#dkPrac [data-pitch]');
  await click(A,'#pitchDialog [data-tm-rate="0.8"]');
  await click(A,'#pitchDialog [data-tm-part="no-drums"]');
  check(await A.until(`return dkTakePart.value==='no-drums'&&decodeURIComponent(plAudio.src).includes('part:no-drums')&&plAudio.playbackRate===.8`),'track and mix sheet agree on the part and practice speed');
  await click(A,'#pitchDialog [data-close-pitch]');
  await A.go('/opnames/'+id);
  await click(A,'#rPlay');
  check(await A.until(`return decodeURIComponent(recAudio.src).includes('part:no-drums')&&recAudio.playbackRate===.8`),'the recording opens with this song’s preset and practice rate');
  await click(A,'[data-pitch="'+id+'"]');
  await click(A,'#pitchDialog [data-tm-part="mix"]');
  await click(A,'#pitchDialog [data-mute="0"]');
  await A.type('#pitchDialog [data-gain="2"]','0.55');
  await click(A,'#pitchDialog [data-close-pitch]');
  for(const [w,h] of [[390,844],[1440,900]]){
    await A.size(w,h);
    await A.go('/liedjes/'+song.id);
    await click(A,'#sLinks [data-play]');
    check(await A.until(`return dkTakePart.value==='mix'&&dkRate.value==='0.8'&&document.querySelectorAll('#dkMix .dk-stem').length===4`),'one song mix and speed on return at '+w);
    await click(A,'#dkPrac [data-pitch]');
    check(await A.until(`return pitchDialog.querySelector('[data-mute="0"]')?.getAttribute('aria-pressed')==='true'&&pitchDialog.querySelector('[data-gain="2"]')?.value==='0.55'`),'stem mute and gain return in Toon en mix at '+w);
    await shot(A,'practice-mix-'+w);
    await click(A,'#pitchDialog [data-close-pitch]');
    await click(A,'#sStage');
    check(await A.until(`return !stage.hidden&&dkRate.value==='1'&&[...document.querySelectorAll('#followTracks audio')].every(a=>a.playbackRate===1)&&dkTakePart.value==='mix'`),'a stage run starts at 100% with the chosen mix at '+w);
  }
  finish();
} catch (e) { finish(e) }
