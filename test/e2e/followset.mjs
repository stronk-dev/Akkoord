// Two independent members, plus a second device. Start in an empty band.
import {page, check, finish, sleep} from './cdp.mjs';
const [base,invite,second]=process.argv.slice(2);
const add=(p,url,body)=>p.ev(`const r=await fetch('${url}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});if(!r.ok)throw Error('fixture '+r.status);return r.json()`);
const key=(p,k)=>p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
const shots=process.env.E2E_SHOTS||process.env.SHOTS;
const nav=(p,path)=>p.ev(`history.pushState(null,'',${JSON.stringify(path)});dispatchEvent(new PopStateEvent('popstate'))`);
const at=(p,path)=>p.until(`return location.pathname.endsWith(${JSON.stringify(path)})`);
const status=(p,txt)=>p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && (samen.textContent.includes(${JSON.stringify(txt)})||(!samenResume.hidden&&samenResume.textContent.includes(${JSON.stringify(txt)})))`);
async function action(p,name){
  if(name==='Weer volgen'){await p.click('#samenResume');return}
  if(!await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'"))throw Error('control unavailable '+await p.text('#samen'));
  // On Podium with nobody leading, Samen reads Samen leiden and the first tap starts leading (no menu, P54b).
  if(name==='Sessie starten'&&await p.ev("return samen.dataset.mode==='start'")){
    if(!await p.ev("return !stage.hidden&&samen.textContent==='Samen leiden'"))throw Error('Samen leiden off Podium: '+await p.text('#samen'));
    await p.click('#samen');return}
  await p.click('#samen');
  const ok=await p.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`);
  if(!ok)throw Error(name+' unavailable: '+await p.ev("return document.querySelector('.ctx')?.innerText+' '+samen.textContent"));
}
// Chunks across screen sizes (UX §4aq). An original song: 8 section occurrences, 34 lines, an 11-line solo.
const pair=(c,l)=>c+'\n'+l;
const ref=['[Refrein]',pair('C       G','Bel maar, bel maar'),pair('D                 Em','ik hoor je wel van ver'),pair('C       G','bel maar, bel maar'),pair('D               G','tot ik bij je ben')].join('\n');
const solo='[Solo]\n'+Array.from({length:11},(_,i)=>{const x=['Em','C','G','D'],y=['C','G','D','Em'],z=['G','D','Em','C'];return `${x[i%4]}   ${y[i%4]}   ${z[i%4]}   D`}).join('\n');
const c1=['[Couplet 1]',pair('G                D','De straat is nat, de lampen gaan aan'),pair('Em                 C',"ik fiets naar huis met wind in m'n jas"),pair('G                 D','de bakker veegt zijn stoep nog een keer'),pair('Em                 C','en zwaait alsof het zaterdag was')].join('\n');
const c2=['[Couplet 2]',pair('G                  D','De brug gaat open, boten gaan voor'),pair('Em                C','ik tel de masten, een, twee, drie'),pair('G                   D','een meeuw die lacht om wie er staat te wachten'),pair('Em                C','ik neurie zacht een oude melodie')].join('\n');
const outro=['[Outro]',pair('C       G','Bel maar, bel maar'),'C   D   G   G'].join('\n');
const BELMAAR='Title: Bel maar\nArtist: Voorbeeld\nKey: G\n\n'+['[Intro]\nG   D   Em   C',c1,ref,c2,ref,solo,ref,outro].join('\n\n')+'\n';
// Every line, heading and grip diagram of the screen on show lies inside its chunk and inside the stage.
const OFF=`(()=>{const st=document.getElementById('stage'),box=st.getBoundingClientRect(),pg=st.querySelector('.ak-screen:not([hidden])');
  if(!pg)return 'no screen';const bad=[];
  for(const c of pg.querySelectorAll('.ak-chunk')){const cr=c.getBoundingClientRect();
    if(c.classList.contains('over'))bad.push('chunk '+c.dataset.chunk+' scrolls');
    for(const l of c.querySelectorAll('section.ak-b>div,.ak-dg,.ak-t,.ak-s')){const r=l.getBoundingClientRect();if(!r.height)continue;
      if(r.top<Math.max(box.top,cr.top)-1||r.bottom>Math.min(box.bottom,cr.bottom)+1||r.left<Math.max(0,cr.left)-1||r.right>Math.min(innerWidth,cr.right)+1)bad.push(c.dataset.chunk+' '+l.className+' '+(l.textContent||'').trim().slice(0,24))}}
  return bad.slice(0,6).join(' · ')})()`;
// Which sections each chunk holds, by chunk number: the same on every device when the breaks are shared.
const PLAN=`(()=>{const m={};for(const c of document.querySelectorAll('#stage .ak-chunk')){const g=new Map();
  for(const x of c.querySelectorAll('section.ak-b')){const k=x.dataset.s+'#'+x.dataset.o;if(!g.has(k))g.set(k,new Set());for(const e of x.querySelectorAll('[data-ln],[data-r]'))g.get(k).add(e.dataset.ln??e.dataset.r)}
  m[c.dataset.chunk]=[...g].map(([k,v])=>k.split('#')[0]+':'+v.size).join('|')}
  return JSON.stringify(Object.keys(m).sort((x,y)=>x-y).map(k=>m[k]))})()`;
const settled=p=>p.until("return !document.getElementById('stage').classList.contains('moving')");
// A finger on Podium (CDP touch): a tap at a fraction of the width, a swipe from one fraction to another.
const fingers=async(p,on)=>p.send('Emulation.setTouchEmulationEnabled',{enabled:on,maxTouchPoints:5});
async function tapAt(p,fx){const [w,h]=await p.ev('return [innerWidth,innerHeight]');
  await p.send('Input.synthesizeTapGesture',{x:Math.round(w*fx),y:Math.round(h*0.55),duration:60,tapCount:1,gestureSourceType:'touch'});await sleep(400)}
async function swipe(p,f0,f1){const [w,h]=await p.ev('return [innerWidth,innerHeight]'),y=Math.round(h*0.55);
  await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:Math.round(w*f0),y,id:1}]});
  for(let i=1;i<=8;i++){await p.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x:Math.round(w*(f0+(f1-f0)*i/8)),y,id:1}]});await sleep(16)}
  await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await sleep(400)}
// A screen that joined late may scroll inside a chunk it does not fit; every other line stays on screen.
const LATE=`(()=>{const st=document.getElementById('stage'),box=st.getBoundingClientRect(),pg=st.querySelector('.ak-screen:not([hidden])');
  if(!pg)return 'no screen';const bad=[];
  for(const c of pg.querySelectorAll('.ak-chunk')){const cr=c.getBoundingClientRect(),cb=c.querySelector('.ak-cb');
    if(c.classList.contains('over')){if(getComputedStyle(cb).overflowY!=='auto')bad.push('chunk '+c.dataset.chunk+' cannot scroll');continue}
    for(const l of c.querySelectorAll('section.ak-b>div')){const r=l.getBoundingClientRect();if(!r.height)continue;
      if(r.top<Math.max(box.top,cr.top)-1||r.bottom>Math.min(box.bottom,cr.bottom)+1)bad.push(c.dataset.chunk+' '+(l.textContent||'').trim().slice(0,24))}}
  return bad.slice(0,6).join(' · ')})()`;
async function shot(p,w,h,section){
  await p.size(w,h); await sleep(260);
  check(await p.until(`const st=document.querySelector('#stage'),el=st.querySelector('[data-seq="${section}"]'),r=el?.getBoundingClientRect(),box=st.getBoundingClientRect();return !!r&&r.top>=box.top&&r.top<box.bottom&&r.left>=0&&r.left<box.right`),'the same section remains visible '+w);
  check(await p.ev(`const top=document.querySelector('#stage').getBoundingClientRect().top;return document.querySelector('#stageStatus').getBoundingClientRect().bottom<=top`),'clock stays clear of the sheet '+w);
  check(await p.ev(`const bar=document.querySelector('#stageNav'),x=document.querySelector('#stageX'),b=document.querySelector('#samen');return bar.offsetWidth<=innerWidth&&x.getBoundingClientRect().right<=innerWidth&&b.getBoundingClientRect().left>=0&&b.getBoundingClientRect().right<=x.getBoundingClientRect().left+1`),'lead control and exit fit '+w);
  if(shots)await p.shot(`${shots}/follow-${w}.png`);
  if(w===390){
    check(await p.ev("return stageMore.offsetWidth>0&&stageTools.scrollWidth<=stageTools.clientWidth+1&&stageTools.scrollHeight<=stageTools.clientHeight+1&&!document.querySelector('#toast.background-news')?.offsetWidth"),'phone stage has no clipped tools or recording announcement');
    await p.click('#stageMore');
    check(await p.ev("return stageSpd.offsetWidth>0&&stageTune.offsetWidth>0&&stageTools.scrollWidth<=stageTools.clientWidth+1"),'additional stage tools are reachable without horizontal clipping');
    if(shots)await p.shot(`${shots}/stage-more-390.png`);
    await p.click('#stageMore');
  }
}
try {
  const a=await page(base),b=await page(base);
  for(const p of [a,b])await p.send('Page.addScriptToEvaluateOnNewDocument',{source:`Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'});HTMLElement.prototype.requestFullscreen=async()=>{}`});
  await a.join(invite,'Lars');await b.join(second,'Pien');
  await a.size(1440,900);await b.size(390,844);
  await a.go('/planner');await b.go('/liedjes');
  const c=await b.newTab();
  await c.send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(Document.prototype,'hidden',{get:()=>false})"});
  await c.go('/setlijsten');
  check(await a.ev("return !(await (await fetch('/api/setlists')).json()).length && !(await (await fetch('/api/songs')).json()).length"),'empty rehearsal');
  await action(a,'Sessie starten');
  check(await status(a,'Jij leidt · Agenda'),'starts in Agenda');
  check(await status(b,'Lars leidt')&&await at(b,'/liedjes'),'invitation leaves phone alone');
  const initial=await b.ev("return history.length");
  await b.ev(`window.visits=[];const old=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('seen=1'))window.visits.push(u);return old(u,o)}`);
  await action(b,'Volgen');
  check(await at(b,'/planner')&&await status(b,'Volgt Lars'),'follows before a set or song exists');
  check(await at(c,'/setlijsten'),'another device is not enrolled');
  await action(c,'Volgen');
  check(await at(c,'/planner'),'second device opts in');
  if(shots){await a.shot(shots+'/samen-1440.png');await b.shot(shots+'/samen-390.png')}
  const event=await add(a,'/api/planner/events',{day:'2026-12-17',part:'avond',kind:'repetitie',start:'20:00',place:'Haven'});
  await nav(a,'/planner/2026-12');
  check(await at(b,'/planner/2026-12'),'calendar month');
  await a.until(`return !!document.querySelector('#plGrid [data-day="2026-12-17"]')`);
  await a.click('#plGrid [data-day="2026-12-17"]');
  check(await b.until(`return !insp.hidden && location.search.includes('dag=2026-12-17')`),'opening a day shares its read view');
  check(await b.ev('return !visits.length'),'following never marks the calendar seen');
  await a.click('#inspX');
  check(await b.until("return insp.hidden && !location.search"),'closing day shares the month again');
  await nav(a,'/repetitie/'+event.id);
  const rehearsal='/opnames/sessie/n2026-12-17_avond_'+event.id;
  check(await at(b,rehearsal)&&await b.until("return location.search==='?deel=agenda'"),'legacy rehearsal opens its canonical agenda');
  await nav(b,'/grepen');
  check(await status(b,'Weer volgen'),'local visit pauses one device');
  await action(a,'Privé kijken');await nav(a,'/band/leden');await sleep(330);
  check(await at(c,rehearsal)&&await status(a,'Privé'),'leader can hold a shared view');
  await action(a,'Verder leiden');
  check(await at(c,'/band/leden')&&await at(b,'/grepen'),'live device follows, paused device stays');
  await nav(a,'/ik/privacy');await sleep(350);
  check(await at(c,'/band/leden')&&await status(a,'Privé'),'personal detour stays local');
  await nav(a,'/opnames');
  check(await at(c,'/opnames'),'next shared view follows automatically');
  await action(b,'Weer volgen');
  check(await at(b,'/opnames')&&await status(b,'Volgt Lars'),'latest view after independent pause');
  const first=await add(a,'/api/songs',{body:'Title: De steiger\n\n[Intro]\nG D\n'});
  const rec=await a.ev(`const headers={'Content-Type':'application/json','X-Akkoord':'1'};
    // A playable 30-second mono recording, also used to test Luisteren.
    const data=new Uint8Array(44+30*16000),v=new DataView(data.buffer);
    const tag=(i,s)=>data.set(new TextEncoder().encode(s),i), u=(i,n)=>v.setUint32(i,n,true);
    tag(0,'RIFF');u(4,data.length-8);tag(8,'WAVEfmt ');u(16,16);u(20,65537);
    u(24,8000);u(28,16000);u(32,1048578);tag(36,'data');u(40,data.length-44);
    const r=await (await fetch('/api/recordings',{method:'POST',headers,body:JSON.stringify({name:'Test',day:'2026-12-17',type:'audio/wav',size:data.length})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers,body:data});
    await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers});
    const ff=(await(await fetch('/api/recordings/caps')).json()).ffmpeg;
    let src;
    for(let i=0;i<80;i++){
      src=await(await fetch('/api/recordings/'+r.id)).json();
      if(src.state!=='uploading'&&(!ff||src.probed))break;
      await new Promise(resolve=>setTimeout(resolve,100));
    }
    const update=await fetch('/api/recordings/'+r.id,{method:'PUT',headers,body:JSON.stringify({name:src.name,day:src.day,state:'draft',rev:src.rev,duration:30,chapters:[{start:0,end:30,song:${first.id}}],skips:[]})});
    if(!update.ok)throw Error('fixture duration '+update.status);return r.id`);
  await nav(a,'/opnames/'+rec);await sleep(420);
  check(await at(b,'/opnames')&&await status(a,'Privé'),'private round stays local');
  await nav(a,'/planner/2026-12');
  check(await at(b,'/planner/2026-12'),'explicit month');
  await a.ev(`const r=await fetch('/api/recordings/${rec}/share',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:'{"band":true}'});if(!r.ok)throw Error('share '+r.status)`);
  await b.ev(`window.seen=[];const old=window.fetch;window.fetch=(u,o)=>{if(String(u).endsWith('/seen'))window.seen.push(u);return old(u,o)}`);
  await b.ev(`const old=window.fetch;window.fetch=async (u,o)=>{
    if(location.pathname.endsWith('/opnames/${rec}') && String(u).endsWith('/api/recordings/${rec}') && !window.releaseRecording){
      await new Promise(resolve=>window.releaseRecording=resolve);
    }
    return old(u,o);
  }`);
  await nav(a,'/opnames/'+rec);
  check(await at(b,'/opnames/'+rec)&&await b.until('return !!window.releaseRecording'),'shared recording starts loading');
  check(await a.until("return !!document.querySelector('#rMain [data-a=f15]') && samen.textContent.includes('Opname')"),'leader can cue while a peer loads');
  check(await b.ev("return !seen.length && ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'no read receipt or playback');
  await a.click('#rMain [data-a=f15]');
  const cued="return document.getElementById('rSamen')?.textContent.includes('0:15') && document.getElementById('rTime')?.textContent.includes('0:15')";
  check(await b.until(cued),'the new position can open before the stale read completes');
  await b.ev('window.releaseRecording?.()');
  await sleep(180);
  check(await b.ev(cued),'a deliberate recording cue updates the idle view',await b.ev("return [document.getElementById('rTime')?.textContent,document.getElementById('rSamen')?.textContent,samen.textContent]"));
  check(await b.ev("return !seen.length && ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'a cue does not play audio or mark the recording seen');
  await a.ev('history.back()');
  check(await at(b,'/planner/2026-12'),'Back follows leader');
  await c.closeTab();
  const long=Array.from({length:44},(_,i)=>'[Ronde '+(i+1)+']\nG       D\nLangs het water '+(i+1)+'\nEm      C\nOnder de maan\n').join('\n');
  const song=await add(a,'/api/songs',{body:'Title: Havenlicht\n\n'+long});
  const set=await add(a,'/api/setlists',{name:'Op het water',items:[{song:first.id},{song:song.id,transpose:3,capo:1}]});
  await nav(a,'/liedjes/'+first.id);
  check(await at(b,'/liedjes/'+first.id)&&await b.until("return src.value.includes('De steiger')"),'opens the band sheet');
  await nav(a,'/sessies');
  check(await at(b,'/sessies'),'shared session directory');
  await nav(a,'/liedjes');
  check(await at(b,'/liedjes/'+first.id)&&await b.until("return vSongs.matches('.active.has-song') && pages.offsetWidth>0 && sTitle.textContent.includes('De steiger')"),'returning to Liedjes opens the visible sheet without another selection');
  await a.click('#sInfo');
  check(await b.until("return !insp.hidden && !!inspB.querySelector('[data-song-actions]')"),'Liedacties opens on the phone');
  await a.size(1440,480);
  await b.size(390,530);
  await a.ev('inspB.scrollTop=inspB.scrollHeight');
  check(await b.until("return inspB.scrollTop>0 && inspB.scrollTop+inspB.clientHeight>=inspB.scrollHeight-2"),'read panel shares relative scroll across viewports');
  await a.click('#inspX');
  check(await b.until("return insp.hidden"),'shared panel closes');
  await a.size(1440,900);
  await b.size(1440,900);
  check(await b.until("return vSongs.querySelector('.slist').offsetWidth>0"),'library is visible on the wider screen');
  await a.click('#pList');
  check(await b.until("return !vSongs.querySelector('.slist').offsetWidth && pages.offsetWidth>0"),'collapsed desktop library keeps the sheet visible');
  await a.click('#pList');
  check(await b.until("return vSongs.querySelector('.slist').offsetWidth>0"),'library reopens');
  await b.size(390,844);
  await a.click('#sRecBtn');
  check(await b.until("return !insp.hidden && !!inspB.querySelector('#sRecs') && ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'Bronnen opens without playback');
  await a.click('#inspX');
  check(await b.until("return insp.hidden"),'closing Bronnen restores phone sheet');
  check(await b.ev('return history.length==='+ (initial+1)),'only local exploration adds history');
  await b.ev("const dialog=document.createElement('dialog');dialog.id='localWork';document.body.append(dialog);dialog.showModal()");
  await nav(a,'/band/leden');
  check(await status(b,'Weer volgen')&&await at(b,'/liedjes/'+first.id),'blocking dialog pauses incoming visits');
  await b.ev("localWork.close();localWork.remove()");
  await nav(a,'/liedjes/'+first.id);
  await a.until("return src.value.includes('De steiger')");
  await sleep(230);
  await action(b,'Weer volgen');
  check(await status(b,'Volgt Lars'),'caught up after finishing local work');
  await a.click(`#sList [data-k="b${song.id}"]`);
  check(await b.until("return src.value.includes('Havenlicht')"),'clicking a library result updates the other device');
  await a.ev("pLayout.value='scroll';pLayout.dispatchEvent(new Event('change'))");
  check(await a.until("return pages.classList.contains('scroll') && pages.scrollHeight>pages.clientHeight"),'leader can scroll the long sheet');
  await a.ev("pages.scrollTop=pages.scrollHeight*.4");
  check(await b.until("return pages.scrollTop>pages.clientHeight"),'sheet scroll crosses desktop to phone');
  await a.ev('pages.scrollTop=0');
  check(await b.until("return pages.scrollTop===0"),'first section can be cued again');
  await a.ev("pLayout.value='auto';pLayout.dispatchEvent(new Event('change'))");
  const nextPage='#pages [data-pg="1"]';
  if(await a.until(`return !!document.querySelector('${nextPage}')`)){
    await a.click(nextPage);
    check(await b.until("return pages.scrollTop>0 || pages.querySelector('.pnav span')?.textContent.startsWith('2')"),'preview page reaches scrolling phone');
  }else check(false,'leader has page controls');
  const fromPreview=await a.ev("return pages.querySelector('.pw:not([hidden]) [data-seq]')?.dataset.seq");
  await a.click('#sStage');
  check(await b.until("return !stage.hidden&&stage.textContent.includes('Havenlicht')"),'Podium follows from an ordinary phone sheet');
  check(await a.until(`const el=stage.querySelector('[data-seq="${fromPreview}"]'),r=el?.getBoundingClientRect();return !!r&&r.left>=0&&r.left<innerWidth`),'opening Podium keeps the section from the sheet');
  // Leading on Podium, a turn moves the current chunk (UX §4aq) on the phone too.
  const curSeq=p=>p.ev("return stage.querySelector('.ak-page:not([hidden]) .ak-chunk.cur [data-seq]')?.dataset.seq");
  await key(a,'ArrowRight');
  const next=await curSeq(a);
  check(next!==undefined&&await b.until(`const el=stage.querySelector('.ak-page:not([hidden]) .ak-chunk.cur [data-seq="${next}"]'),r=el?.getBoundingClientRect();return !!r&&r.top>=stage.getBoundingClientRect().top-1&&r.top<stage.getBoundingClientRect().bottom&&r.left>=0&&r.left<innerWidth`),'a turn moves the current chunk on the phone');
  await b.click('#stageX');
  await a.ev("for(let i=0;i<60;i++)document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
  check(await b.until("return stage.hidden && pages.scrollTop===0")&&await status(b,'Volgt Lars'),'local sheet preference preserves following',await b.ev("return [stage.hidden,pages.scrollTop,samen.textContent,pages.querySelector('[data-seq]')?.dataset.seq]"));
  await action(b,'Weergave weer volgen');
  check(await b.until("return !stage.hidden"),'one action follows presentation again');
  await a.click('#stageX');
  check(await b.until('return stage.hidden'),'closing solo stage restores sheet');
  check(await status(a,'Jij leidt')&&await status(b,'Volgt Lars'),'closing Podium preserves session');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'explicit stop clears followers');
  await b.size(1440,900);
  await a.go('/setlijsten/'+set.id);
  await a.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
  await action(a,'Sessie starten');
  check(await b.until(`return document.getElementById('samen').textContent.includes('Lars leidt')`),'the other player sees Lars');
  await action(b,'Volgen');
  check(await at(b,'/setlijsten/'+set.id),'follows saved set while still reading');
  await a.click('#lMain [data-a=playall]');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')"),'only leader presses Spelen');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stageQ').textContent.startsWith('2/2')`),'song turn reaches the follower');
  await b.click('#stageUp');
  const transpose=await b.text('#stageT');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stageP').textContent.startsWith('Stuk 2/')`),'the turn reaches chunk 2 on the other screen');
  check(transpose===await b.text('#stageT') && transpose!==await a.text('#stageT'),'separate transpose');
  // Looking ahead on your own screen keeps following; Naar nu brings you back.
  await key(b,'ArrowRight');
  check(await status(b,'Volgt Lars')&&await b.until('return !stageNow.hidden'),'a follower looks ahead and keeps following');
  await b.click('#stageNow');
  check(await b.until('return stageNow.hidden')&&await status(b,'Volgt Lars'),'Naar nu returns to the current chunk');
  const section=await a.ev(`return document.querySelector('#stage .ak-page:not([hidden]) .ak-chunk.cur [data-seq]').dataset.seq`);
  await shot(b,1440,900,section); await shot(b,1024,1366,section); await shot(b,390,844,section);
  await action(b,'Overnemen');
  check(await status(a,'Pien leidt'),'explicit takeover requires fresh opt-in');
  await action(a,'Volgen');
  check(await status(a,'Volgt Pien'),'former leader joins');
  await b.click('#stageX');
  check(await a.until(`return stage.hidden&&location.pathname.endsWith('/setlijsten/${set.id}')`)&&await status(b,'Jij leidt'),'closing leader stage shares underlying set');
  await nav(b,'/planner');
  check(await at(a,'/planner'),'leave the set for another shared page');
  await action(b,'Terug naar de set');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('2/2')"),'leader resumes the saved occurrence');
  check(await a.until(`return !stage.hidden&&stageQ.textContent.startsWith('2/2')`),'other device resumes the same slot');
  await b.click('#stageX');
  check(await at(a,'/planner'),'closing the resumed set returns to the Agenda');
  await action(b,'Stoppen');
  check(await status(a,'Samen'),'stopped');
  await nav(a,'/setlijsten/'+set.id);
  await a.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await b.size(1440,900);
  await b.go('/liedjes/'+song.id);
  await a.click('#lMain [data-a=playall]');
  await action(a,'Sessie starten');
  check(await status(b,'Lars leidt'),'invitation on a song');
  check(await b.ev(`return !document.querySelector('#leadBar,#setLead') && !!document.querySelector('.top #samen')`),'only the shell control');
  await b.until(`return document.querySelector('#sLinks [data-play]')`);
  await b.click('#sLinks [data-play]');
  await b.until(`return document.querySelector('#dkSrc [data-src=metro]')`);
  await b.click('#dkSrc [data-src=metro]');
  await b.click('#pInk');
  for(const mode of ['row','mini']){
    if(mode==='mini')await b.click('#dkMin');
    for(const [w,h] of [[390,844],[820,1180],[1024,768],[1440,900]]){
      await b.size(w,h);
      await b.ev(`const t=document.getElementById('toast');t.hidden=false;t.textContent='Opgeslagen.'`);
      await sleep(220);
      const rects=await b.ev(`const n=document.querySelector('nav.rail');
        return [document.querySelector('main'),${mode==='mini'?'recMini':'recNow'},inkBar,...(innerWidth<=700?[n]:[]),document.getElementById('toast')].map(e=>{
          const {top,left,right,bottom,height}=e.getBoundingClientRect();return {top,left,right,bottom,height};
        })`);
      const toast=rects.pop(),main=rects.shift(),player=rects[0];
      check(!!toast.height&&toast.top>=0&&toast.bottom<=rects[0].top&&rects.every((r,i)=>r.height>0&&r.left>=0&&r.right<=w+1&&r.bottom<=h+1&&(!i||r.top>=rects[i-1].bottom-1)),mode+' separates ink, player and navigation at '+w,rects);
      check(main.height>0&&main.bottom<=rects[1].top+1&&main.bottom>=player.bottom-1,mode+' reserves only docked controls at '+w,{main,rects});
      if(mode==='row'&&w===390)check(player.height<=72,'one-row phone player with both toolbars',player);
      if(shots)await b.shot(`${shots}/bottom-${mode}-${w}.png`);
    }
  }
  await b.ev("document.getElementById('toast').hidden=true");
  await b.click('#inkBar [data-a=close]');
  await b.click('#recMini [data-m=x]');
  await b.size(1440,900);
  await key(a,'ArrowRight');
  await action(b,'Volgen');
  check(await b.until("return !stage.hidden && stageQ.textContent.startsWith('2/2')"),'late join already at slot two');
  await b.click('#stageX');
  check(await at(b,'/liedjes/'+song.id)&&await status(b,'Volgt Lars')&&await b.ev('return stage.hidden'),'set slot follows on the ordinary sheet');
  check(await b.until("return sSub.textContent.includes('Set · 2 · +1½ · capo 1') && src.readOnly && src.value.includes('G       D')"),'sheet preserves gig key and capo without changing the source');
  if(shots)await b.shot(shots+'/sheet-set-1440.png');
  await action(b,'Pauzeren');
  check(await b.ev("return sSub.textContent.includes('Set · 2')"),'a local pause does not change the gig key');
  const paused="return !samenResume.hidden";
  await b.click('#mineNote [data-m=band]');
  check(await b.until("return !sSub.textContent.includes('Set · 2')&&!src.readOnly"),'return to editable band key without changing the saved chart');
  await b.go('/planner');
  check(await b.until(paused),'reload restores only a paused choice');
  await key(a,'ArrowLeft');
  check(await a.until("return stageQ.textContent.startsWith('1/2')"),'leader changes song');
  for(const [w,h] of [[1440,900],[390,844]]){
    await b.size(w,h); await sleep(220);
    check(await b.ev(`const r=samenGroup.getBoundingClientRect();return stage.hidden&&location.pathname.endsWith('/planner')&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight&&document.querySelector('.top').scrollWidth<=innerWidth+1`),'paused in Planner at '+w);
    if(shots)await b.shot(`${shots}/return-${w}.png`);
  }
  await b.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'))");
  check(await status(b,'Offline'),'offline keeps local view');
  await b.ev("Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))");
  check(await b.until(paused),'reconnection keeps the pause');
  await b.ev(`const old=window.fetch;window.fetch=async (u,o)=>{
    if(String(u).endsWith('/setlists/${set.id}')){
      window.fetch=old;
      await new Promise(resolve=>window.releaseJoin=resolve);
    }
    return old(u,o);
  }`);
  await action(b,'Weer volgen');
  check(await b.until('return !!window.releaseJoin'),'loading saved set');
  await b.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.releaseJoin?.()");
  check(await b.until(paused)&&await at(b,'/planner'),'interaction cancels pending return');
  await action(b,'Weer volgen');
  check(await b.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/2')`)&&await status(b,'Volgt Lars'),'one tap to latest slot');
  await action(b,'Loslaten');
  await b.click('#stageX');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'left the session');
  await action(a,'Sessie starten');
  await b.go('/planner');
  check(await status(b,'Lars leidt')&&await at(b,'/planner'),'reload sees invitation without automatic movement');
  await action(a,'Stoppen');
  await a.click('#stageX');
  // A repeated song, then a break. No implicit player command and no
  // persistent edits to the plan during the unplanned performance.
  const plays=()=>a.ev("return JSON.stringify(await (await fetch('/api/played')).json())");
  const originalPlays=await plays();
  const plan=await add(a,'/api/setlists',{name:'Herhaling',items:[{song:first.id,bpm:92},{song:first.id,bpm:118},{break:true,note:'Water'},{song:song.id}]});
  await a.go('/setlijsten/'+plan.id);
  await a.until("return document.querySelectorAll('#lMain [data-a=play]').length>=2");
  await a.ev("document.querySelectorAll('#lMain [data-a=play]')[1].click()");
  await action(a,'Sessie starten');
  check(await status(b,'Lars leidt'),'a fresh set can be followed');
  await action(b,'Volgen');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('2/4')"),'start from the second occurrence');
  for(const p of [a,b]) check(await p.until("return stage.textContent.includes('118 bpm')"),'both readers get the saved tempo of the second occurrence');
  const pick=async(p,title)=>{
    await action(p,'Tussendoor');
    if(!await p.until("return !!document.querySelector('#tussendoor [data-id]')"))throw Error('missing picker');
    await p.type('#tussendoor input',title);
  };
  await pick(a,'haven');
  check(await a.ev("return tussendoor.querySelectorAll('[data-id]').length===1 && tussendoor.querySelector('strong').textContent==='Havenlicht'"),'search the band library locally');
  if(shots)await a.shot(shots+'/picker-1440.png');
  await a.click('#tussendoor [data-ready]');
  check(await b.ev("return stageQ.textContent.startsWith('2/4')"),'preparing keeps band at current slot');
  await action(a,'Nu spelen');
  check(await b.until("return !stage.hidden&&!stageQ.textContent&&stage.textContent.includes('Havenlicht')"),'call a library song without a set edit');
  check(await b.ev("return recNow.hidden && ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'joining a request leaves PA silent');
  await action(b,'Meespelen hier');
  check(await b.until("return !!document.querySelector('#dkSrc [data-src=metro]')&&!dkSrc.hidden"),'one local source picker on phone');
  check(await a.ev('return !document.querySelector("#dkSrc")'),'other device remains independent');
  await b.click('#dkSrc [data-src=metro]');
  await b.click('#dkMin');
  await action(a,'Terug naar de set');
  check(await b.until("return stageQ.textContent.startsWith('2/4')"),'return to exact repeat');
  check(await b.ev("return !!document.querySelector('#dkPlay')&&document.querySelectorAll('#recNow').length===1"),'remote cue does not replace local transport');
  await b.click('#recMini [data-m=x]');
  await pick(a,'Nog niet in de band');
  await a.click('#tussendoor .td-import');
  check(await a.until("return document.querySelector('#imLookup [name=title]')?.value==='Nog niet in de band'"),'search miss opens importer without an external lookup');
  await a.click('#songImport [data-tab=Text]');
  const extra='Title: Los zand\nArtist: Voorbeeld\n\n[Intro]\nC F Am G\n';
  await a.type('#imRaw',extra);await a.click('#imShow');
  check(await b.ev("return stageQ.textContent.startsWith('2/4')"),'an instrumental preview stays private');
  await a.click('#imSave');
  check(await b.until("return !stage.hidden&&stage.textContent.includes('Los zand')"),'explicit save and call reaches the phone');
  await action(a,'Verder met 3');
  check(await b.until("return stageQ.textContent.startsWith('3/4')&&stage.textContent.includes('Water')"),'next planned slot preserves breaks');
  await key(a,'ArrowRight');
  check(await b.until("return stageQ.textContent.startsWith('4/4')"),'pedal continues from the break');
  check(await a.ev(`const r=await(await fetch('/api/setlists/${plan.id}')).json();return r.rev===${plan.rev}&&r.items.length===4`),'set stays unchanged');
  await action(a,'Stoppen');
  await a.click('#stageX');
  await b.click('#stageX');
  check(await plays()===originalPlays,'a detour and its return write no false plays');
  await a.ev(`const r=await fetch('/api/recordings/refs',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({song:${first.id},recording:${rec}})});if(!r.ok)throw Error('reference '+r.status)`);
  const listen=await add(a,'/api/setlists',{name:'Luisterlijst',items:[{song:song.id},{song:first.id},{break:true},{song:first.id}]});
  await a.go('/setlijsten/'+listen.id);
  await action(a,'Sessie starten');
  check(await status(b,'Lars leidt'),'listening session available');
  await action(b,'Volgen');
  check(await at(b,'/setlijsten/'+listen.id),'same listening list');
  await a.click('#lMain [data-a=listen]');
  const row=i=>`return document.querySelector('#lItems [aria-current=step]')?.dataset.i==='${i}' && stage.hidden`;
  check(await b.until(row(1))&&await a.until("return !recAudio.paused"),'Luisteren skips the missing take on both screens');
  await a.click('#recMini [data-m=qnext]');
  check(await b.until(row(3))&&await a.until(row(3)),'same take after a break marks its distinct occurrence');
  check(await b.ev("return recAudio.paused && recMini.hidden"),'following a listening queue stays silent');
  if(shots)await b.shot(shots+'/listening-390.png');
  await a.click('#recMini [data-m=x]');
  check(await b.until("return !document.querySelector('#lItems [aria-current=step]')"),'closing the queue clears the cue');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'listening session ends');
  await b.go('/planner');
  await action(b,'Sessie starten');
  check(await status(b,'Jij leidt'),'phone owns the session before preparing');
  await pick(b,'Los zand');
  check(await b.ev("const r=tussendoor.getBoundingClientRect();return r.left>=0 && r.right<=innerWidth && r.top>=0 && r.bottom<=innerHeight && tussendoor.scrollWidth<=tussendoor.clientWidth+1"),'phone picker fits');
  if(shots)await b.shot(shots+'/picker-390.png');
  await b.click('#tussendoor [data-call]');
  check(await b.until("return !stage.hidden&&stage.textContent.includes('Los zand')"),'call without a set');
  await pick(b,'In de wacht');
  await b.click('#tussendoor .td-import');
  await b.click('#songImport [data-tab=Text]');
  await b.type('#imRaw',extra);await b.click('#imShow');
  await b.click('#imSave');
  check(await b.until("return !!document.querySelector('dialog.dlg[open] [value=ok]')"),'a matching title and artist offer the saved chart');
  await b.click('dialog.dlg[open] button[type=button]');
  check(await b.until("return !imSave.disabled&&imBody.value.includes('Los zand')"),'declining the existing sheet preserves the preview');
  await b.type('#imBody',extra.replace('Los zand','In de wacht'));
  await b.ev(`const old=window.fetch;window.fetch=async (u,o)=>{
    if(String(u).endsWith('/api/songs')&&o?.method==='POST'){
      window.fetch=old;await new Promise(resolve=>window.releaseSave=resolve);
    }
    return old(u,o);
  }`);
  await b.click('#imSave');
  check(await b.until('return !!window.releaseSave'),'save in flight');
  await action(a,'Overnemen');
  check(await status(b,'Lars leidt'),'leader changes during import');
  await b.ev('window.releaseSave?.()');
  check(await b.until("return !document.querySelector('#songImport[open]')")&&await a.ev(`const l=await(await fetch('/api/songs')).json();return l.some(x=>x.title==='In de wacht') && stage.hidden && location.pathname.endsWith('/setlijsten/${listen.id}')`),'late save adds the chart without taking the band along');
  await action(a,'Stoppen');
  await b.click('#stageX');
  // Chunks: a laptop leads, a phone and a tablet follow (UX §4aq). One set of breaks, one turn for everyone,
  // nothing off-screen for anyone; then the phone leads the laptop, a tablet rotates mid-song, and the overlap line.
  {
    const mid=await add(a,'/api/songs',{body:BELMAAR});
    // Ink drawn on the sheet before: a mark on the solo's sixth row and one on the second chorus only.
    const strokes=[{id:'s1',tool:'pen',w:3,s:'Solo',o:0,k:'c:5',p:[[0,0.2],[3,0.3],[6,0.2]]},{id:'r1',tool:'pen',w:3,s:'Refrein',o:1,k:'l:ik hoor je wel van ver',p:[[0,0.2],[3,0.3],[6,0.2]]}];
    await a.ev(`const r=await fetch('/api/ink/${mid.id}/0',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({base:0,strokes:${JSON.stringify(strokes)}})});if(!r.ok)throw Error('ink '+r.status)`);
    const t=await b.newTab();
    await t.send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(Document.prototype,'hidden',{get:()=>false});HTMLElement.prototype.requestFullscreen=async()=>{}"});
    await a.size(1440,900);await b.size(390,844);await t.size(1180,820);
    for(const p of [b,t])await p.go('/liedjes');
    for(const p of [b,t])check(await status(p,'Samen'),'no session before the chunk session',await p.text('#samen'));
    // Noor opens Podium before the song, then starts Samen from it: the band joins straight into Podium.
    await a.go('/liedjes/'+mid.id);await a.until("return src.value.includes('Bel maar')");
    await a.ev('document.activeElement?.blur?.()');
    await a.click('#sStage');await a.until("return !stage.hidden");
    check(await a.until("return samen.textContent==='Samen leiden'&&samen.dataset.mode==='start'"),'on Podium with nobody leading, Samen offers to lead in one tap',await a.ev("return samen.textContent"));
    await action(a,'Sessie starten');
    check(await status(a,'Jij leidt'),'the laptop leads the chunk session',await a.ev("return [samen.textContent,location.pathname]"));
    for(const p of [b,t]){check(await status(p,'Lars leidt'),'invited to the chunk session',[await p.ev("return [samen.textContent,location.pathname,await (await fetch('/api/live/sessions')).text()]"),await a.ev("return [location.pathname,await (await fetch('/api/live/sessions')).text()]")]);await action(p,'Volgen')}
    const devices=[[a,'laptop'],[b,'phone'],[t,'tablet']];
    for(const [p,n] of devices)check(await p.until("return !stage.hidden&&!!stage.querySelector('.ak-chunk')&&stageP.textContent.startsWith('Stuk 1/')"),'Podium shows chunks on the '+n);
    // Before the first turn the breaks follow the screens that joined; then they are the same everywhere.
    let same=false;
    for(let i=0;i<40&&!same;i++){const [x,y,z]=[await a.ev('return '+PLAN),await b.ev('return '+PLAN),await t.ev('return '+PLAN)];same=x===y&&y===z&&x!=='[]';if(!same)await sleep(250)}
    check(same,'every device cuts the song at the same breaks',[await a.ev('return '+PLAN),await b.ev('return '+PLAN)]);
    const N=+(await a.ev("return (stageP.textContent.match(/Stuk \\d+\\/(\\d+)/)||[])[1]||0"));
    check(N>=3,'the phone needs several chunks for this song',N);
    check(await a.ev("return stageP.textContent.includes('maat: Pien (telefoon)')"),'the leader sees which screen sets the size',await a.text('#stageP'));
    check(await a.ev("return stage.querySelectorAll('.ak-screen:not([hidden]) .ak-chunk').length>=2")&&await t.ev("return stage.querySelectorAll('.ak-screen:not([hidden]) .ak-chunk').length>=2"),'laptop and tablet show several chunks side by side');
    check(await b.ev("return stage.querySelectorAll('.ak-screen:not([hidden]) .ak-chunk').length===1"),'the phone shows one chunk');
    // The strip follows the chunk: each chunk's diagrams are exactly the chords in that chunk.
    const strips=await a.ev(`return [...document.querySelectorAll('#stage .ak-chunk')].map(c=>[[...new Set([...c.querySelectorAll('.ak-chead .ak-dg')].map(d=>d.dataset.sym))].sort().join(' '),[...new Set([...c.querySelectorAll('.ak-cb .ak-c')].map(x=>x.textContent.trim()))].sort().join(' ')])`);
    check(strips.some(x=>x[0])&&strips.every(([d,c])=>d===c),'each chunk\'s strip holds exactly the chords of that chunk',strips);
    check(await a.ev("return !!document.querySelector('#stage .ak-chunk[data-chunk=\"0\"] .ak-chead .ak-t')")&&await a.ev("return document.querySelectorAll('#stage .ak-chunk:not([data-chunk=\"0\"]) .ak-chead .ak-t').length===0"),'the title sits above the first chunk only');
    // Ink from the sheet lands on the chunks at its own line: the solo's mark, and the second chorus's (not the first).
    for(const [p,n] of devices){
      const ink=await p.until(`const at=id=>[...new Set([...document.querySelectorAll('#stage path[data-id="'+id+'"]')].map(x=>x.closest('.ak-chunk')?.dataset.chunk))];
        const s=at('s1'),r=at('r1');if(!s.length||!r.length)return;
        const sec=document.querySelector('#stage path[data-id="r1"]').closest('.ak-chunk').querySelector('section.ak-b[data-s="Refrein"][data-o="1"]');
        return {s,r,second:!!sec,first:[...document.querySelectorAll('#stage section.ak-b[data-s="Refrein"][data-o="0"]')].every(x=>!x.closest('.ak-chunk').querySelector('path[data-id="r1"]')||x.closest('.ak-chunk').querySelector('section.ak-b[data-s="Refrein"][data-o="1"]'))}`);
      check(ink&&ink.s.length===1&&ink.r.length===1&&ink.second&&ink.first,'ink from the sheet shows once, at its own line, on the '+n,ink);
    }
    // P58 B9, the moment: the leader, guitar on, points at a bar with the pen and it shows on everyone's
    // screen. In the session Aanwijzen comes first in the pen palette (one tap); the stroke shows on the
    // phone and the tablet with his name, fades after a few seconds, turns no chunk and is never saved.
    {
      const penA=(type,x,y,o={})=>a.send('Input.dispatchMouseEvent',{type,x,y,pointerType:'pen',clickCount:1,button:o.hover?'none':'left',buttons:o.hover||type==='mouseReleased'?0:1,force:o.hover||type==='mouseReleased'?0:0.5});
      const ln=await a.until(`const e=[...document.querySelectorAll('#stage .ak-screen:not([hidden]) .ak-chunk[data-chunk="0"] .ak-ly')].find(x=>x.textContent.trim()&&x.getClientRects().length);if(!e)return;
        const r=e.getBoundingClientRect(),x=r.left+8,y=r.top+r.height/2;if(!document.elementFromPoint(x,y)?.closest('.ak-page'))return;return {x,y}`);
      await penA('mouseMoved',ln.x,ln.y,{hover:true});
      const first=await a.until(`const p=document.getElementById('penPal');if(!p||p.hidden)return;const b=p.querySelector('button');return b?.dataset.tool==='ptr'&&b.textContent.trim()`,3000);
      check(first==='Aanwijzen','B9: in a Samen session Aanwijzen comes first in the pen palette',await a.ev(`return document.getElementById('penPal')?.innerHTML.slice(0,200)`));
      const pb=await a.ev(`const r=document.querySelector('#penPal [data-tool=ptr]').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}`);
      await penA('mouseMoved',pb.x,pb.y,{hover:true});await penA('mousePressed',pb.x,pb.y);await penA('mouseReleased',pb.x,pb.y);
      check(await a.until(`return !!document.querySelector('#penPal [data-tool=ptr].on')`,2000),'B9: one tap picks Aanwijzen');
      const page0=await a.text('#stageP');
      await penA('mouseMoved',ln.x,ln.y,{hover:true});await penA('mousePressed',ln.x,ln.y);
      for(let i=1;i<=8;i++)await penA('mouseMoved',ln.x+i*15,ln.y+(i%2?6:-6));
      await penA('mouseReleased',ln.x+120,ln.y);
      for(const [p,n] of [[b,'phone'],[t,'tablet']])check(await p.until(`const g=document.querySelector('#stage svg.ak-ink [data-g]');return !!g&&g.textContent.includes('Lars')`,4000),'B9: the pointer stroke shows on the '+n+', with the name',await p.ev(`return document.querySelector('#stage svg.ak-ink')?.innerHTML.slice(0,300)`));
      check(await a.ev(`return !!document.querySelector('#stage svg.ak-ink [data-g]')`)&&await a.text('#stageP')===page0,'B9: the leader sees it too, and the chunk does not turn',[page0,await a.text('#stageP')]);
      for(const [p,n] of [[b,'phone'],[t,'tablet']])check(await p.until(`return !document.querySelector('#stage svg.ak-ink [data-g]')`,7000),'B9: it fades away on the '+n);
      const kept=await a.ev(`return (await (await fetch('/api/ink/${mid.id}')).json()).reduce((n,l)=>n+l.strokes.length,0)`);
      check(kept===2,'B9: a pointer stroke is never saved',kept);
      await a.ev(`const p=document.getElementById('penPal');if(p){p.hidden=false;p.querySelector('.sw')?.click();p.hidden=true}`);
    }
    if(shots)for(const [p,n] of devices)await p.shot(`${shots}/chunks-${n}.png`);
    for(let i=1;i<=N;i++){
      for(const [p,n] of devices){
        check(await p.until(`return stageP.textContent.startsWith('Stuk ${i}/${N}')&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur[data-chunk="${i-1}"]')`)&&await settled(p),`one turn: the ${n} shows chunk ${i} of ${N}`);
        const off=await p.ev('return '+OFF);check(!off,`nothing off-screen on the ${n} at chunk ${i}`,off);
        if(n!=='phone'&&i<N)check(await p.ev(`return !!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk[data-chunk="${i}"]')`),`the ${n} already shows chunk ${i+1}`);
      }
      if(i<N)await key(a,'ArrowRight');
    }
    check(await status(b,'Volgt Lars')&&await status(t,'Volgt Lars'),'followers keep following through the song');
    // Back to chunk 2, then the tablet rotates: the breaks stay, the tablet fits them in.
    for(let i=N;i>2;i--)await key(a,'ArrowLeft');
    check(await b.until(`return stageP.textContent.startsWith('Stuk 2/')`),'the leader turns back');
    const before=await a.ev('return '+PLAN);
    await t.size(820,1180);await sleep(900);await settled(t);
    check(await t.until(`return stageP.textContent.startsWith('Stuk 2/')&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur')`),'the rotated tablet stays on chunk 2');
    check(await t.ev('return '+PLAN)===before&&await a.ev('return '+PLAN)===before&&await b.ev('return '+PLAN)===before,'rotating mid-song moves nobody else\'s breaks',[before,await t.ev('return '+PLAN),await a.ev('return '+PLAN),await b.ev('return '+PLAN)]);
    const offT=await t.ev('return '+OFF);check(!offT,'nothing off-screen on the rotated tablet',offT);
    await t.size(1180,820);await sleep(600);
    // A finger turns too (CDP touch): the leader's swipe and tap move every device; a follower's swipe only looks ahead.
    await fingers(a,true);await fingers(t,true);
    await swipe(a,0.75,0.2);
    for(const [p,n] of devices)check(await p.until(`return stageP.textContent.startsWith('Stuk 3/')`),'the leader\'s swipe moves the '+n+' to chunk 3');
    await a.ev("window.__clicks=[];addEventListener('click',e=>window.__clicks.push([e.target.className,e.clientX|0,e.defaultPrevented]),true);for(const t of ['pointerdown','pointerup','pointercancel','touchstart','touchend','touchcancel','mousedown','mouseup'])addEventListener(t,e=>window.__clicks.push([t,e.pointerType||'',e.defaultPrevented,e.target?.className]),true)");
    await tapAt(a,0.08);
    for(const [p,n] of devices)check(await p.until(`return stageP.textContent.startsWith('Stuk 2/')`),'the leader\'s tap on the left edge moves the '+n+' back to chunk 2',
      await a.ev("const e=document.elementFromPoint(innerWidth*0.08,innerHeight*0.55);return [stageP.textContent,e?.tagName,e?.className,e?.id,e?.closest('[id]')?.id,window.__clicks]"));
    await swipe(t,0.75,0.2);
    check(await t.until('return !stageNow.hidden')&&await status(t,'Volgt Lars'),'the tablet\'s swipe looks ahead and keeps following');
    check(await a.ev("return stageP.textContent.startsWith('Stuk 2/')")&&await b.ev("return stageP.textContent.startsWith('Stuk 2/')"),'a follower\'s swipe moves nobody else');
    await t.click('#stageNow');
    check(await t.until('return stageNow.hidden'),'Naar nu after the swipe');
    await fingers(a,false);await fingers(t,false);
    // A follower looks ahead on their own screen and keeps following; the next turn brings them back.
    await key(t,'ArrowRight');
    check(await status(t,'Volgt Lars')&&await t.until('return !stageNow.hidden'),'the tablet looks ahead and keeps following');
    await key(a,'ArrowRight');
    check(await t.until(`return stageP.textContent.startsWith('Stuk 3/')&&stageNow.hidden&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur[data-chunk="2"]')`),'the leader\'s turn brings the follower back to now');
    // The overlap line: the leader switches it on; everyone gets the new breaks at once.
    await action(a,'Overlapregel aan');
    same=false;
    for(let i=0;i<40&&!same;i++){const [x,y,z]=[await a.ev('return '+PLAN),await b.ev('return '+PLAN),await t.ev('return '+PLAN)];same=x===y&&y===z&&x!==before;if(!same)await sleep(250)}
    check(same,'the overlap line reaches every device',[await b.ev('return '+PLAN),await t.ev('return '+PLAN)]);
    for(const [p,n] of devices){await settled(p);const off=await p.ev('return '+OFF);check(!off,'nothing off-screen with the overlap line on the '+n,off)}
    await action(a,'Overlapregel uit');
    // A screen joins mid-song (after the first turn): the breaks stay, it fits in with smaller text or scrolls
    // inside a chunk, and the leader may cut again (Stukken opnieuw indelen) for everyone.
    {
      const now=await a.ev("return (stageP.textContent.match(/Stuk (\\d+)/)||[])[1]");
      const before=await a.ev('return '+PLAN);
      const late=await b.newTab();
      await late.send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(Document.prototype,'hidden',{get:()=>false});HTMLElement.prototype.requestFullscreen=async()=>{}"});
      await late.size(360,560);await late.go('/liedjes');
      check(await status(late,'Lars leidt'),'the late screen sees the session',await late.ev("return [samen.textContent,navigator.onLine,document.hidden,location.pathname,await (await fetch('/api/live/sessions')).text(),JSON.stringify(sessionStorage)]"));
      await action(late,'Volgen');
      check(await late.until(`return !stage.hidden&&stageP.textContent.startsWith('Stuk ${now}/')&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur')`),'the late screen joins at the current chunk');
      await sleep(1500);
      const kept=await a.ev('return '+PLAN);
      check(kept===before&&await late.ev('return '+PLAN)===before&&await b.ev('return '+PLAN)===before,'a late join moves nobody\'s breaks',[before,await late.ev('return '+PLAN),await b.ev('return '+PLAN)]);
      await settled(late);
      const lateOff=await late.ev('return '+LATE);check(!lateOff,'the late screen reads every line (smaller text or scrolling inside the chunk)',lateOff);
      const misfit=await late.ev("return !!stage.querySelector('.ak-chunk.over')");
      if(misfit){
        await action(a,'Stukken opnieuw indelen');
        let ok=false;
        for(let i=0;i<40&&!ok;i++){const x=await a.ev('return '+PLAN);ok=x!==before&&x===await late.ev('return '+PLAN)&&x===await b.ev('return '+PLAN)&&x===await t.ev('return '+PLAN);if(!ok)await sleep(250)}
        check(ok,'Stukken opnieuw indelen cuts again for every screen, the late one included');
        for(const [p,n] of [...devices,[late,'late phone']]){await settled(p);const off=await p.ev('return '+OFF);check(!off,'after cutting again nothing is off-screen on the '+n,off)}
      } else check(true,'the late screen fits the existing breaks');
      await action(late,'Loslaten');await late.closeTab();
    }
    // The phone leads the laptop (Overnemen, one menu tap): the laptop still shows several chunks and moves on each turn.
    await t.closeTab();
    await action(b,'Overnemen');
    check(await status(a,'Pien leidt'),'the phone takes over');
    await action(a,'Volgen');
    check(await status(a,'Volgt Pien'),'the laptop follows the phone');
    await b.until("return !stage.hidden&&!!stage.querySelector('.ak-chunk')");
    await a.until("return !stage.hidden&&!!stage.querySelector('.ak-chunk')");
    same=false;
    for(let i=0;i<40&&!same;i++){const x=await a.ev('return '+PLAN),y=await b.ev('return '+PLAN);await sleep(400);same=x===y&&x!=='[]'&&x===await a.ev('return '+PLAN)}
    check(same,'the laptop takes the phone\'s breaks');
    const M=+(await b.ev("return (stageP.textContent.match(/Stuk \\d+\\/(\\d+)/)||[])[1]||0"));
    const from=+(await b.ev("return (stageP.textContent.match(/Stuk (\\d+)/)||[])[1]||0"));
    for(let i=from;i<=M;i++){
      for(const [p,n] of [[b,'leading phone'],[a,'following laptop']]){
        check(await p.until(`return stageP.textContent.startsWith('Stuk ${i}/${M}')&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur[data-chunk="${i-1}"]')`)&&await settled(p),`phone leads: the ${n} shows chunk ${i}`);
        const off=await p.ev('return '+OFF);check(!off,`phone leads: nothing off-screen on the ${n} at chunk ${i}`,off);
      }
      if(i<M)await key(b,'ArrowRight');
    }
    // Bladeren while leading (K76): the clock turns the band's chunk by itself, the follower moves with it as
    // with a turn by hand. Back to chunk 1, the song's own speed up to 300% so one chunk lasts seconds.
    for(let i=M;i>1;i--)await key(b,'ArrowLeft');
    check(await a.until(`return stageP.textContent.startsWith('Stuk 1/')`),'Bladeren: the band is back at chunk 1');
    await b.ev("for(let i=0;i<14;i++)document.getElementById('stageFast').click()");
    await key(b,'p');
    check(await b.until("return stagePlay.getAttribute('aria-pressed')==='true'&&!!stage.querySelector('.ak-b.ak-now')"),'Bladeren: the leader\'s phone marks the section that plays');
    check(await b.until("return stageP.textContent.startsWith('Stuk 2/')",45000)&&await a.until("return stageP.textContent.startsWith('Stuk 2/')&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur[data-chunk=\"1\"]')",8000),
      'Bladeren: the clock turns to chunk 2 on the leading phone and on the following laptop without a tap',[await b.text('#stageP'),await a.text('#stageP')]);
    // A pedal press while it runs is a correction by one section, not a page: the band stays together.
    const secBefore=await b.ev("return stage.querySelector('.ak-b.ak-now')?.dataset.seq");
    await key(b,'ArrowRight');
    check(await b.until(`return stage.querySelector('.ak-b.ak-now')?.dataset.seq===String(${secBefore}+1)`),'Bladeren: the pedal moves the clock to the next section',secBefore);
    // A follower reading the sheet instead of Podium (no chunks) follows the section that plays.
    await a.click('#stageX');
    check(await status(a,'Volgt Pien')&&await a.until("return stage.hidden&&src.value.includes('Bel maar')"),'Bladeren: the laptop leaves Podium and keeps following on the sheet');
    const onSheet=seq=>`const box=document.getElementById('pages'),el=box.querySelector('.pw:not([hidden]) [data-seq="${seq}"]')||box.querySelector('[data-seq="${seq}"]'),r=el?.getBoundingClientRect(),b=box.getBoundingClientRect();return !!r&&r.height>0&&!el.closest('[hidden]')&&r.bottom>b.top+4&&r.top<b.bottom-4`;
    const s1=+(await b.ev("return stage.querySelector('.ak-b.ak-now')?.dataset.seq"));
    const s2=await b.until(`const s=+stage.querySelector('.ak-b.ak-now')?.dataset.seq;return s>${s1}&&s`,30000);
    check(!!s2&&await a.until(onSheet(s2),8000),'Bladeren: when the clock moves on, the follower\'s sheet shows the new section',[s1,s2]);
    const last=+(await b.ev("return Math.max(...[...stage.querySelectorAll('[data-seq]')].map(e=>+e.dataset.seq))"));
    for(let k=+(await b.ev("return stage.querySelector('.ak-b.ak-now').dataset.seq"));k<last;k++)await key(b,'ArrowRight');
    check(await b.until(`return stage.querySelector('.ak-b.ak-now')?.dataset.seq==='${last}'`)&&await a.until(onSheet(last),8000),'Bladeren: the leader\'s clock at the last section brings the follower\'s sheet there',last);
    await key(b,'p');
    await action(b,'Stoppen');
    await b.click('#stageX');
  }
} catch(e){finish(e)}
finish();
