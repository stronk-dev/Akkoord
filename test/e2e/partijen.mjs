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
  const song = (await request(A,'POST','/api/songs',{body:'Title: De blauwe trein\n\n[Intro @0:00]\nC G Am F\n\n[Refrein @0:12]\nF G C\n'})).json;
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
  const result = await get(A,parts);
  check(result.json?.state==='ready' && result.json?.bytes>0 && !!result.json.model, 'model provenance and bytes recorded',result.json);
  await denied(B,path,'another member after processing');
  await denied(C,path,'an unrelated band');
  check((await request(A,'PUT',path+'/helpers',{members:[helper]})).ok &&
    (await get(B,parts)).json?.state==='ready','an invited helper can practise along');
  await request(A,'PUT',path+'/helpers',{members:[]});
  await denied(B,path,'a former helper');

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
  await B.go('/opnames/'+id);
  await click(B,'#rPlay');
  await click(B,'#rParts [data-parts-open]');
  await use(B,'mix');
  await audience(false);
  check(await B.until(`return !document.querySelector('#parts[open], audio.rp-stem')`), 'withdrawal closes the mixer');
  await denied(B,path,'a listener after withdrawal');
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
  finish();
} catch (e) { finish(e) }
