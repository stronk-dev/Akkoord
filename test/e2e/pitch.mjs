// Exercise the actual speaker route, not a mock processor or an assumed
// playbackRate. The same journey runs with and without server ffmpeg.
import { page, check, finish, sleep } from './cdp.mjs';
import { mkdirSync } from 'node:fs';
const [base, invite, second, variant] = process.argv.slice(2);
const shots = process.env.E2E_SHOTS || process.env.SHOTS;
async function shot(p, name) {
  if (!shots) return;
  mkdirSync(shots,{recursive:true});
  await sleep(220);
  await p.shot(`${shots}/pitch-${variant}-${name}.png`);
}
const request = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{
  method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(body)})});
  return {status:r.status,ok:r.ok,json:await r.json().catch(()=>null)}`);
const get = (p,path) => request(p,'GET',path);

// A tap from the last node connected to the destination. AnalyserNode has
// no outgoing connection, so the test cannot change the audible gain.
function speaker() {
  // The listening bus connects its limiter first. Other contexts (the
  // silent waveform decoder and the metronome) can start after playback.
  // Never move the meter to their destinations.
  let listening;
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function(...args) {
    const result = connect.apply(this,args);
    if (this instanceof DynamicsCompressorNode && args[0] === this.context.destination) listening = this.context;
    if (this.context === listening && args[0] === listening.destination) {
      const probe = window.__speaker = this.context.createAnalyser();
      probe.fftSize = 16384;
      connect.call(this,probe);
    }
    return result;
  };
  window.__hz = () => {
    const a=window.__speaker;
    if (!a) return 0;
    const values=new Float32Array(a.fftSize);
    a.getFloatTimeDomainData(values);
    let first=0,last=0,n=0;
    for(let i=1;i<values.length;i++) if(values[i-1]<=0&&values[i]>0) {
      last=i-values[i]/(values[i]-values[i-1]);
      if (!n++) first=last;
    }
    return n>30?(n-1)*a.context.sampleRate/(last-first):0;
  };
}
async function sine() {
  const rate=24000,n=rate*36,b=new Uint8Array(44+2*n),v=new DataView(b.buffer);
  const u32=(i,x)=>v.setUint32(i,x,true);
  const tag=(i,text)=>[...text].forEach((ch,j)=>v.setUint8(i+j,ch.charCodeAt(0)));
  tag(0,'RIFF');u32(4,b.length-8);tag(8,'WAVEfmt ');u32(16,16);u32(20,65537);
  u32(24,rate);u32(28,rate*2);u32(32,1048578);tag(36,'data');u32(40,n*2);
  for(let i=0;i<n;i++)v.setInt16(44+2*i,12000*Math.sin(i*440*2*Math.PI/rate),true);
  const headers={'X-Akkoord':'1','Content-Type':'application/json'};
  const {id}=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({
    name:'Stemtoon',day:'2026-12-10',type:'audio/wav',size:b.length})})).json();
  const path='/api/recordings/'+id;
  for (const [part,method,body] of [['chunk?offset=0','PUT',b],['complete','POST',undefined]]) {
    const r=await fetch(path+'/'+part,{method,headers,body});
    if(!r.ok)throw Error(part+' failed '+r.status);
  }
  return id;
}
async function tone(p,cents,message) {
  const want=440*2**(cents/1200);
  await sleep(500);
  const ok=await p.until(`return Math.abs(1200*Math.log2(__hz()/${want}))<10`,3000);
  check(ok,message,{measured:await p.ev('return __hz()'),want,player:ok ? null : await p.ev(`const a=document.querySelector('#plAudio')??document.querySelector('#recAudio');return [a?.currentTime,a?.paused,a?.readyState,window.__speaker?.context.state,document.querySelector('#recNow [data-pitch]')?.textContent]`)});
}
try {
  const A=await page(base), B=await page(base);
  await A.join(invite,'Noor'); await B.join(second,'Bas');
  for (const P of [A,B]) await P.send('Page.addScriptToEvaluateOnNewDocument',{source:`(${speaker.toString()})()`});
  const ff=(await get(A,'/api/recordings/caps')).json.ffmpeg;
  if (variant==='noff') check(!ff,'ffmpeg explicitly disabled');
  else console.log('ffmpeg available:',ff);
  const song=(await request(A,'POST','/api/songs',{body:'Title: Stemtoon\n\n[Intro @0:00]\nA E\n'})).json;
  const id=await A.ev(`return (${sine.toString()})()`), path='/api/recordings/'+id;
  const ready=await A.until(`const r=await (await fetch('${path}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`,30000);
  const draft=(await request(A,'PUT',path,{name:'Stemtoon',day:'2026-12-10',rev:ready.rev,state:'draft',
    duration:36,chapters:[{start:0,end:36,song:song.id}],skips:[]})).json;
  check((await get(B,path+'/tuning')).status===404,'private correction hidden');
  await A.size(1440,900);
  await A.go('/opnames/'+id);
  await A.until('return document.getElementById("rPlay")');
  await A.click('#rPlay');
  check(await A.until('return !recAudio.paused && recAudio.currentTime>.2'),'original plays');
  await A.click('[data-pitch]:not([hidden])');
  check(await A.until('return !!document.querySelector("#pitchDialog [data-cents]")'),'uploader has fine tuning');
  check(await A.ev(`return pitchHeading.textContent==='Toon en mix'&&!!pitchDialog.querySelector('[data-tm-rate]')&&!!pitchDialog.querySelector('[data-audio-click]')`),'the take opens the shared sheet with tempo and pulse');
  await A.type('#pitchDialog [data-steps]','2');
  await tone(A,200,'personal +2 semitones shifts the speaker sine');
  check(await A.ev('return recAudio.playbackRate===1&&!recAudio.paused'),'pitch leaves playback speed unchanged');
  check((await get(A,path+'/tuning')).json.cents===0,'personal setting never changes band tuning');
  await A.type('#pitchDialog [data-cents]','30');
  await tone(A,230,'preview adds 30 cents to the personal key');
  check(await A.ev(`return document.querySelector('#pitchDialog [data-cents]').max==='50'&&!!document.querySelector('#pitchDialog [data-cent-semis]')`),'correction is a semitone plus a ±50 cent fine control');
  await A.type('#pitchDialog [data-cent-semis]','1');
  await tone(A,330,'a semitone plus 30 cents of correction on top of the personal key');
  check(await A.ev(`return document.querySelector('#pitchDialog [data-cents]').value==='30'`),'the fine part stays when the semitone changes');
  await A.type('#pitchDialog [data-cent-semis]','0');
  await A.click('#pitchDialog [data-fine="1"]');
  await A.click('#pitchDialog [data-fine="-1"]');
  check(await A.ev(`return document.querySelector('#pitchDialog [data-cent-value]').textContent==='+30 cent'`),'the −/+ buttons step one cent');
  await shot(A,'1440');
  await A.click('#pitchDialog [data-save-cents]');
  check(await A.until(`return document.querySelector('#pitchDialog [role=status]')?.textContent.includes('opgeslagen')`),'saved shared correction');
  await A.click('#pitchDialog [data-original]');
  await tone(A,0,'bypass restores the unmodified sine');
  await A.click('#pitchDialog [data-reset-pitch]');
  await tone(A,30,'band tuning without personal transpose');
  await A.size(390,844);
  check(await A.ev(`const b=pitchDialog.getBoundingClientRect();return b.left>=0&&b.right<=innerWidth+1&&pitchDialog.scrollWidth<=pitchDialog.clientWidth+1&&b.top>=0`),'phone pitch controls fit');
  await shot(A,'390');
  await A.click('#pitchDialog [data-close-pitch]');
  await A.ev('recAudio.pause()');
  check((await request(A,'POST',path+'/share',{band:true,rev:draft.rev})).ok,'share without incrementing chapter revision');
  const heard=await get(B,path+'/tuning');
  check(heard.json.cents===30&&!heard.json.writable,'listener reads shared correction');
  check((await request(B,'PUT',path+'/tuning',{...heard.json,cents:0})).status===403,'listener cannot retune the recording');
  // Alleen voor mij: a member who may not save for the band corrects it on her own device.
  await B.size(390,844);
  await B.go('/opnames/'+id);
  await B.until('return document.getElementById("rPlay")');
  await B.click('#rPlay');
  check(await B.until('return !recAudio.paused && recAudio.currentTime>.2'),'listener plays the shared take');
  await tone(B,30,'listener hears the band correction');
  await B.click('[data-pitch]:not([hidden])');
  check(await B.until(`return !!document.querySelector('#pitchDialog [data-save-mine]')&&!document.querySelector('#pitchDialog [data-save-cents]')`),'listener gets Alleen voor mij, not Opslaan voor de band');
  await B.type('#pitchDialog [data-cents]','-20');
  await B.type('#pitchDialog [data-cent-semis]','-1');
  await tone(B,-120,'listener auditions a semitone and 20 cents down');
  await shot(B,'mine-390');
  await B.click('#pitchDialog [data-save-mine]');
  check(await B.until(`return document.querySelector('#pitchDialog [role=status]')?.textContent.includes('alleen voor jou')&&document.querySelector('[data-pitch]:not([hidden])').textContent.includes('(alleen jij)')`),'own correction saved and named on the chip');
  check(await B.ev(`return Object.keys(localStorage).some(k=>k.startsWith('akkoord.tune.')&&localStorage[k]==='-120')`),'own correction kept on this device');
  check((await get(B,path+'/tuning')).json.cents===30,'own correction never changes the band value');
  await B.click('#pitchDialog [data-close-pitch]');
  await B.ev('recAudio.pause()');
  await B.go('/opnames/'+id);
  await B.until('return document.getElementById("rPlay")');
  await B.click('#rPlay');
  check(await B.until('return !recAudio.paused && recAudio.currentTime>.2'),'listener plays again after a reload');
  await tone(B,-120,'own correction comes back on this device');
  await B.click('[data-pitch]:not([hidden])');
  await B.until(`return !!document.querySelector('#pitchDialog [data-clear-mine]')`);
  await B.click('#pitchDialog [data-clear-mine]');
  await tone(B,30,'clearing returns to the band correction');
  await B.click('#pitchDialog [data-close-pitch]');
  await B.ev('recAudio.pause()');
  check((await request(A,'PUT','/api/recordings/refs',{song:song.id,recording:id})).ok,'set reference');
  // The song chart and its reference take start at my saved key. A
  // performance overrides that key, including an explicit zero shift.
  check((await request(A,'PUT','/api/songs/'+song.id+'/myview',{semis:2,capo:null})).ok,'save the personal song key');
  await A.size(1440,900);
  await A.go('/opnames/'+id);
  await A.until('return !!document.querySelector("#rPlay")');
  await A.click('#rPlay');
  await tone(A,230,'standalone recording uses the saved song key and band tuning');
  check(await A.ev("return !Object.keys(localStorage).some(k=>k.startsWith('akkoord.pitch.'))"),'no per-recording key written');
  const playAlong = async opener => {
    await A.click(opener);
    await A.until("return !!document.querySelector('#dkSrc [data-src=ref]')");
    await A.ev("if (!document.querySelector('#plAudio')?.src) document.querySelector('#dkSrc [data-src=ref]')?.click()");
    check(await A.until("const el=document.querySelector('#plAudio');return el?.readyState>=2 && el.duration>0"),opener+' reference decoded');
    await A.ev("if (document.querySelector('#plAudio')?.paused) document.getElementById('dkPlay').click()");
    check(await A.until("const el=document.querySelector('#plAudio');return el && !el.paused && el.currentTime>0.15"),opener+' clock advances before measuring the speaker');
  };
  await A.go('/liedjes/'+song.id);
  check(await A.until("return document.querySelector('#pages .ak-c')?.textContent==='B'"),'personal sheet A to B');
  await playAlong('#sLinks [data-play]');
  await tone(A,230,'Meespelen uses the personal key shown on the sheet');
  await A.size(390,844);
  check(await A.until(`const b=document.querySelector('#dkPrac [data-pitch]');return b?.offsetHeight>=44 && b.getBoundingClientRect().right<=innerWidth && dkMore.getAttribute('aria-expanded')==='false'`),'phone offers Toon en mix before Meer');
  await A.click('#dkPrac [data-pitch]');
  await A.click('#pitchDialog [data-key-step="-1"]');
  check(await A.until("return /^(Bb|A#)$/.test(document.querySelector('#pages .ak-c')?.textContent)"),'the shared sheet moves the song key');
  await tone(A,130,'the active take follows the new chart key');
  await A.click('#pitchDialog [data-key-step="1"]');
  await A.click('#pitchDialog [data-close-pitch]');
  await A.size(1440,900);
  check(await A.until(`return document.querySelector('#pages .ak-c')?.textContent==='B'`),
    'closing the key editor restores the chosen practice key before entering a set');
  const stageSet=(await request(A,'POST','/api/setlists',{name:'Op de repetitie',items:[{song:song.id,transpose:0},{song:song.id,transpose:-2,bpm:120},{break:true}]})).json;
  await A.go('/setlijsten/'+stageSet.id);
  await A.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await A.click('#lMain [data-a=playall]');
  check(await A.until("return !stage.hidden && stage.querySelector('.ak-c')?.textContent==='A'"),'unshifted set entry replaces personal key');
  check(await A.until("return document.querySelector('#plAudio')?.readyState>=2 && plAudio.paused && stageSrc.querySelector('[data-ss=play]').offsetWidth>=44"),'Podium prepares the first reference paused');
  await playAlong('#stagePlayAlong');
  await tone(A,30,'stage plays the set key with recording correction');
  check(await A.until(`return !!document.querySelector('#stageSrc [data-pitch]')?.offsetWidth`),'stage bar has a chip with the player expanded');
  await A.click('#stageSrc [data-pitch]');
  await A.click('#pitchDialog [data-key-step="1"]');
  await A.click('#pitchDialog [data-close-pitch]');
  check(await A.until("return /^(Bb|A#)$/.test(stage.querySelector('.ak-c')?.textContent)"),'temporary stage shift changes the chart');
  await tone(A,130,'stage shift moves the speaker by the same semitone');
  const practiceView = (await get(A,'/api/songs/'+song.id+'/myview')).json;
  check(practiceView.semis===2,'stage shift leaves practice key intact', practiceView);
  // The same song twice: the temporary shift and the old clock stop.
  const advance = () => A.ev("stage.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight',bubbles:true}))");
  await A.ev("window.firstClock=plAudio; if(dkCount.getAttribute('aria-pressed')!=='true')dkCount.click()");
  await advance();
  check(await A.until("return stageQ.textContent.startsWith('2/3') && document.querySelector('#plAudio')?.readyState>=2 && plAudio!==window.firstClock && plAudio.paused && plAudio.currentTime<.1 && plAudio.playbackRate===1 && dkBpm.textContent==='120'"),
    'the next occurrence prepares a new paused clock at set tempo');
  await A.click('#stageSrc [data-ss=play]');
  check(await A.ev("return plAudio.paused && dkPlay.dataset.on==='true'"),'one tap starts the count-in before the recording');
  check(await A.until("return !plAudio.paused && plAudio.currentTime>.1"),'the new stage occurrence plays after the count-in');
  await tone(A,-170,'the repeated slot has its own set key plus the recording correction');
  await advance();
  check(await A.until("return !!stage.querySelector('.ak-pause') && !document.querySelector('#plAudio') && stageSrc.hidden"),'a set break stops the performance');

  const linked=(await request(A,'POST','/api/songs',{body:'Title: Luisterbron\nLink: https://www.youtube.com/watch?v=Example_123\n\n[Intro]\nG D\n'})).json;
  const set=(await request(A,'POST','/api/setlists',{name:'Op het podium',items:[{song:song.id,transpose:-2,capo:1},{song:linked.id}]})).json;
  await A.go('/setlijsten/'+set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=listen]')`);
  await A.click('#lMain [data-a=listen]');
  check(await A.until(`return stage.hidden && recAudio.paused && document.querySelector('#plAudio')?.paused===false && plAudio.currentTime>.1`),'Luisteren uses the same play-along transport off stage');
  await tone(A,-170,'gig transpose plus shared cents ignores capo');
  check(await A.ev(`return document.querySelector('#lItems .tr b').textContent==='−1' && recMini.textContent.includes('Optreden −1')`),'set row and mini both show a whole tone down');
  check(await A.ev(`return !!document.querySelector('#recMini [data-pitch]')?.offsetWidth`),'the setlist queue exposes Toon en mix before expansion');
  await A.click('#recMini [data-m=expand]');
  check(await A.until(`return document.querySelector('#recNow [data-pitch]').textContent.startsWith('−1 optreden · +30 ct')`),'player chip names the gig key and the fine tuning');
  await A.click('#recNow [data-pitch]');
  await A.click('#pitchDialog [data-original]');
  await tone(A,0,'setlist original remains selectable');
  await A.click('#pitchDialog [data-close-pitch]');
  await A.click('#recNow [data-n=collapse]');
  await A.ev("Object.defineProperty(navigator,'onLine',{value:false,configurable:true})");
  await A.click('#lItems [data-a=listenlink]');
  check(await A.until("return !!document.querySelector('#recNow.np-along')&&document.querySelector('#lItems [aria-current=step]')?.dataset.i==='1'"),'manual link replaces the take queue and keeps its cue');
  await A.click('#recNow.np-along [data-a=close]');
  check(await A.until("return !document.querySelector('#lItems [aria-current=step]')"),'closing the link clears its cue');
  finish();
} catch(e) { finish(e) }
