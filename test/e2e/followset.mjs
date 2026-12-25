// Two independent members, plus a second device. Start in an empty band.
import { stagePassage } from './stagepassage.mjs';
import { stageSwap } from './stageswap.mjs';
import { songChoice } from './songchoice.mjs';
import { sources } from './song-actions.mjs';
import {page, check, finish, sleep} from './cdp.mjs';
const [base,invite,second]=process.argv.slice(2);
const add=(p,url,body)=>p.ev(`const r=await fetch('${url}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${JSON.stringify(JSON.stringify(body))}});if(!r.ok)throw Error('fixture '+r.status);return r.json()`);
const key=(p,k)=>p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
const shots=process.env.E2E_SHOTS||process.env.SHOTS;
const nav=(p,path)=>p.ev(`history.pushState(null,'',${JSON.stringify(path)});dispatchEvent(new PopStateEvent('popstate'))`);
const at=(p,path)=>p.until(`return location.pathname.endsWith(${JSON.stringify(path)})`);
const status=(p,txt)=>p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && (samen.textContent.includes(${JSON.stringify(txt)})||(!samenResume.hidden&&samenResume.textContent.includes(${JSON.stringify(txt)})))`);
async function action(p,name,confirm=true){
  if(name==='Weer volgen'){await p.click('#samenResume');return}
  if(!await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'"))throw Error('control unavailable '+await p.text('#samen'));
  if(await p.ev("return !stage.hidden&&stageMore.offsetWidth&&!samen.offsetWidth&&stageTools.contains(samen)"))await p.click('#stageMore');
  // On Podium with nobody leading, Samen reads Samen leiden and the first tap starts leading (no menu, P54b).
  if(name==='Samen starten'&&await p.ev("return samen.dataset.mode==='start'")){
    if(!await p.ev("return !stage.hidden&&samen.textContent==='Samen leiden'"))throw Error('Samen leiden off Podium: '+await p.text('#samen'));
    await p.click('#samen');return}
  await p.click('#samen');
  const ok=await p.ev(`const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`);
  if(name==='Overnemen'&&ok){
    check(await p.until("const d=document.querySelector('dialog.dlg[open]');return !!d&&d.textContent.includes('vorige speaker')&&d.scrollWidth<=d.clientWidth+1"),'takeover checks the old speaker before changing leadership');
    await p.click(confirm?'dialog.dlg[open] .pri':'dialog.dlg[open] [value=""]');
    await p.until("return !document.querySelector('dialog.dlg[open]')");
  }
  if(name==='Stoppen'&&ok)check(await p.until("return samen.dataset.mode!=='lead'"),'the local leader has stopped before leaving');
  if(!ok)throw Error(name+' unavailable: '+JSON.stringify(await p.ev(`
    const r=samen.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);
    return {mode:samen.dataset.mode,label:samen.textContent,expanded:samen.getAttribute('aria-expanded'),hit:hit?.closest('[id]')?.id,menu:document.querySelector('.ctx')?.innerText,width:innerWidth};
  `)));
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
// The shared chunk breaks on this device (the same on every device of the session).
const PLAN=`document.getElementById('stage').dataset.chunks||''`;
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
  check(await p.ev(`const bar=document.querySelector('#stageNav'),x=document.querySelector('#stageX'),b=document.querySelector('#samen');return bar.offsetWidth<=innerWidth&&x.getBoundingClientRect().right<=innerWidth&&b.getBoundingClientRect().left>=0&&b.getBoundingClientRect().right<=x.getBoundingClientRect().left+1`),'lead control and exit fit '+w,await p.ev(`const r=s=>{const e=document.querySelector(s);if(!e)return null;const b=e.getBoundingClientRect();return [s,Math.round(b.left),Math.round(b.right),Math.round(b.top),e.parentElement?.id||e.parentElement?.className]};return {iw:innerWidth,nav:document.querySelector('#stageNav').offsetWidth,parts:['#samen','#samenGroup','#stagePad','#stageLockBtn','#stageX','#stageMore','#stageTools','#stageStrip'].map(r)}`));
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
  // W42 (one word per meaning): the Samen menu offers Samen starten and never says Sessie, at 390 and 1440, light and dark.
  {
    const scheme=(p,on)=>p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:on?'dark':'light'}]});
    for(const on of [false,true])for(const [w,h] of [[1440,900],[390,844]]){
      await scheme(a,on);await a.size(w,h);await sleep(300);
      await a.click('#samen');
      check(await a.until("const c=document.querySelector('.ctx');return !!c&&[...c.querySelectorAll('button .mi-l')].some(x=>x.firstChild?.textContent==='Samen starten')&&!/sessie/i.test(c.textContent)"),`Samen menu: Samen starten, no Sessie (${w}, ${on?'dark':'light'})`);
      if(shots)await a.shot(`${shots}/w42-samen-${w}-${on?'dark':'light'}.png`);
      await a.ev("document.querySelector('.ctx').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))");
      await a.until("return !document.querySelector('.ctx')");
    }
    await scheme(a,false);await a.size(1440,900);await sleep(200);
  }
  await action(a,'Samen starten');
  check(await status(a,'Jij leidt · Agenda'),'starts in Agenda');
  check(await status(b,'Lars leidt')&&await at(b,'/liedjes'),'invitation leaves phone alone');
  const initial=await b.ev("return history.length");
  await b.ev(`window.visits=[];const old=window.fetch;window.fetch=(u,o)=>{if(String(u).includes('seen=1'))window.visits.push(u);return old(u,o)}`);
  await action(b,'Stil volgen');
  check(await at(b,'/planner')&&await status(b,'Volgt Lars'),'follows before a set or song exists');
  check(await at(c,'/setlijsten'),'another device is not enrolled');
  await action(c,'Stil volgen');
  check(await at(c,'/planner'),'second device opts in');
  if(shots){await a.shot(shots+'/samen-1440.png');await b.shot(shots+'/samen-390.png')}
  const event=await add(a,'/api/planner/events',{day:'2026-12-17',part:'avond',kind:'repetitie',start:'20:00',place:'Haven'});
  await nav(a,'/planner/2026-12');
  check(await at(b,'/planner/2026-12'),'calendar month');
  await a.until(`return !!document.querySelector('#plGrid .pday')`); await a.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  await a.until(`return !!document.querySelector('#plGrid [data-day="2026-12-17"]')`);
  await a.click('#plGrid [data-day="2026-12-17"]');
  check(await b.until(`return !insp.hidden && location.search.includes('dag=2026-12-17')`),'opening a day shares its read view');
  check(await b.ev('return !visits.length'),'following never marks the calendar seen');
  await a.click('#inspX');
  check(await b.until("return insp.hidden && !location.search"),'closing day shares the month again');
  await nav(a,'/repetitie/'+event.id);
  // K27 (20 Dec): /repetitie/{id} is the date page; it travels as the rehearsal view.
  const rehearsal='/afspraak/'+event.id;
  check(await at(b,rehearsal)&&await b.until("return !!document.querySelector('#vAfspraak.active')"),'legacy rehearsal opens its date page');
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
  // The leader's own page reads the recording again too, after the library's
  // lists. Hold both: the page still shows the controls of the leader's private
  // visit (W56). The cue is tapped before the read even starts, while the lists
  // load (M74: in a loaded full run that tap was dropped and the band stayed at 0:00).
  await a.ev(`const old=window.fetch;window.fetch=async (u,o)=>{
    if(location.pathname.endsWith('/opnames/${rec}') && (!o?.method||o.method==='GET')){
      if(String(u).endsWith('/api/recordings/caps') && !window.releaseList)await new Promise(resolve=>window.releaseList=resolve);
      if(String(u).endsWith('/api/recordings/${rec}') && !window.releaseLead)await new Promise(resolve=>window.releaseLead=resolve);
    }
    return old(u,o);
  }`);
  await nav(a,'/opnames/'+rec);
  check(await at(b,'/opnames/'+rec)&&await b.until('return !!window.releaseRecording'),'shared recording starts loading');
  check(await a.until("return !!window.releaseList && !!document.querySelector('#rMain [data-a=f15]') && samen.textContent.includes('Opname')"),'leader can cue while a peer loads');
  check(await b.ev("return !seen.length && ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'no read receipt or playback');
  await a.click('#rMain [data-a=f15]');
  await sleep(120);
  await a.ev('window.releaseList()');
  check(await a.until('return !!window.releaseLead'),'the leader\'s page reads the recording again after the cue');
  await sleep(120);
  await a.ev('window.releaseLead()');
  const cued="return document.getElementById('rSamen')?.textContent.includes('0:15') && document.getElementById('rTime')?.textContent.includes('0:15')";
  const cueDiag=async()=>JSON.stringify({b:await b.ev("return [location.pathname,document.getElementById('rTime')?.textContent,document.getElementById('rSamen')?.textContent,samen.textContent,!!window.releaseRecording]"),
    server:await a.ev("const r=await fetch('/api/live/sessions');return (await r.json()).map(s=>({seq:s.seq,target:s.target}))"),
    a:await a.ev("return [location.pathname,document.getElementById('rTime')?.textContent,samen.textContent,document.querySelector('#rMain [data-a=f15]')?.disabled]")});
  check(await b.until(cued),'the new position can open before the stale read completes',await cueDiag());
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
  // Sessies is Agenda → Geweest (K27, 20 Dec): the old link lands there for both.
  await nav(a,'/sessies');
  check(await at(a,'/agenda/geweest')&&await at(b,'/agenda/geweest')&&await b.until("return !!document.querySelector('#vAgenda.active #gw')"),'shared session directory: /sessies follows to Geweest');
  await nav(a,'/liedjes');
  check(await at(b,'/liedjes/'+first.id)&&await b.until("return vSongs.matches('.active.has-song') && pages.offsetWidth>0 && sTitle.textContent.includes('De steiger')"),'returning to Liedjes opens the visible sheet without another selection');
  await sources(a);
  check(await b.until("return !insp.hidden && !!inspB.querySelector('#sRecs')"),'Bronnen opens on the phone');
  await a.size(1440,480);
  await b.size(390,530);
  await a.ev('inspB.scrollTop=inspB.scrollHeight');
  check(await b.until("return inspB.scrollTop>0 && inspB.scrollTop+inspB.clientHeight>=inspB.scrollHeight-2"),'read panel shares relative scroll across viewports');
  await a.click('#inspX');
  check(await b.until("return insp.hidden"),'shared panel closes');
  await a.size(1440,900);
  await b.size(1440,900);
  check(await b.until("return vSongs.querySelector('.slist').offsetWidth>0"),'library is visible on the wider screen');
  if (await a.ev(`return !pList.offsetWidth`)) await a.click('#pLay');
  await a.click('#pList');
  check(await b.until("return !vSongs.querySelector('.slist').offsetWidth && pages.offsetWidth>0"),'collapsed desktop library keeps the sheet visible');
  if (await a.ev(`return !pList.offsetWidth`)) await a.click('#pLay');
  await a.click('#pList');
  check(await b.until("return vSongs.querySelector('.slist').offsetWidth>0"),'library reopens');
  if (await a.ev(`return pLay.getAttribute('aria-expanded')==='true'`)) await a.click('#pLay');
  await b.size(390,844);
  await sources(a);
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
  for(const [w,h] of [[1440,900],[360,740],[390,844]]){
    await b.size(w,h);
    check(await b.until(`const o=document.querySelector('#vSongs.active .objsamen.resume');
      if(!o||o.checkVisibility()!==${w<700}||samenResume.checkVisibility()!==${w>700})return false;
      const btn=${w<700}?o:samenResume,r=btn.getBoundingClientRect();
      return btn.innerText.includes('Weer volgen')&&btn.scrollWidth<=btn.clientWidth+1&&r.left>=0&&r.right<=innerWidth&&
        (${w>700}||o.closest('.objhead').offsetHeight<=47&&o.getAttribute('aria-label')==='Samen · Weer volgen')&&
        btn.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`),w+': resume is visible and reachable exactly once without taking sheet space');
    if(shots)await b.shot(`${shots}/followset-resume-${w}.png`);
  }
  const pos=await b.ev(`const r=document.querySelector('#vSongs.active .objsamen').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}`);
  for(const type of ['mousePressed','mouseReleased'])await b.send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...pos});
  check(await status(b,'Volgt Lars'),'caught up after finishing local work');
  check(await b.until(`const o=document.querySelector('#vSongs.active .objsamen');return o?.checkVisibility()&&o.innerText.includes('Volgt Lars')&&!o.classList.contains('resume')`),'the phone header shows the active leader');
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
  // Leading on Podium, a turn moves the leader's screen (UX §4aq) and the phone to the same chunk.
  const was=await a.ev('return stage.dataset.cur');
  await key(a,was==='0'?'ArrowRight':'ArrowLeft');
  const now=await a.until(`return stage.dataset.cur!==${JSON.stringify(was)}&&stage.dataset.cur`);
  check(!!now&&await b.until(`return stage.dataset.cur===${JSON.stringify(now)}&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur')`),'a turn moves the phone to the leader\'s chunk',[was,now,await b.ev("return [stage.hidden,stage.dataset.cur,stageP.textContent]")]);
  await b.click('#stageX');
  await a.ev("for(let i=0;i<60;i++)document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
  check(await b.until("return stage.hidden && pages.scrollTop===0")&&await status(b,'Volgt Lars'),'local sheet preference preserves following',await b.ev("return [stage.hidden,pages.scrollTop,samen.textContent,pages.querySelector('[data-seq]')?.dataset.seq]"));
  await action(b,'Weergave weer volgen');
  check(await b.until("return !stage.hidden"),'one action follows presentation again');
  await a.click('#stageX');
  check(await a.until("return stageLeave.open&&stageLeave.textContent.includes('Samen stoppen?')&&!stage.hidden"),'the leader chooses what happens to the session');
  await a.click('#stageLeave [data-action=stay]');
  check(await a.until("return !document.querySelector('#stageLeave')&&!stage.hidden")&&await status(a,'Jij leidt'),'staying keeps the leader on stage');
  await a.click('#stageX');
  await a.click('#stageLeave [data-action=sheet]');
  check(await b.until('return stage.hidden'),'closing solo stage restores sheet');
  check(await status(a,'Jij leidt')&&await status(b,'Volgt Lars'),'closing Podium preserves session');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'explicit stop clears followers');
  await b.size(1440,900);
  await a.go('/setlijsten/'+set.id);
  await a.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
  await action(a,'Samen starten');
  check(await b.until(`return document.getElementById('samen').textContent.includes('Lars leidt')`),'the other player sees Lars');
  await action(b,'Stil volgen');
  check(await at(b,'/setlijsten/'+set.id),'follows saved set while still reading');
  await a.click('#lMain [data-a=playall]');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')"),'only leader presses Spelen');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stageQ').textContent.startsWith('2/2')`),'song turn reaches the follower');
  await b.click('#stageUp');
  const transpose=await b.text('#stageT');
  await key(a,'ArrowRight');
  check(await b.until(`return document.getElementById('stage').dataset.cur>'0'&&document.getElementById('stageP').textContent.startsWith('2/')`),'the turn reaches the next screen on the other screen');
  check(transpose===await b.text('#stageT') && transpose!==await a.text('#stageT'),'separate transpose');
  // Looking back on your own screen keeps following; Naar nu brings you back.
  await key(b,'ArrowLeft');
  check(await status(b,'Volgt Lars')&&await b.until('return !stageNow.hidden&&stageNow.offsetWidth>0&&!stagePlay.offsetWidth'),'a follower looks back and keeps following');
  await b.click('#stageNow');
  check(await b.until('return stageNow.hidden')&&await status(b,'Volgt Lars'),'Naar nu returns to the current chunk');
  const section=await a.ev(`return document.querySelector('#stage .ak-page:not([hidden]) .ak-chunk.cur [data-seq]').dataset.seq`);
  await shot(b,1440,900,section); await shot(b,1024,1366,section); await shot(b,390,844,section);
  await action(b,'Overnemen',false);
  check(await status(a,'Jij leidt')&&await status(b,'Volgt Lars'),'cancelling handover preserves both roles and the current sheet');
  await action(b,'Overnemen');
  check(await status(a,'Pien leidt'),'explicit takeover requires fresh opt-in');
  await action(a,'Stil volgen');
  check(await status(a,'Volgt Pien'),'former leader joins');
  await b.click('#stageX');
  await b.click('#stageLeave [data-action=sheet]');
  check(await a.until(`return stage.hidden&&location.pathname.endsWith('/setlijsten/${set.id}')`)&&await status(b,'Jij leidt'),'closing leader stage shares underlying set');
  await nav(b,'/planner');
  check(await at(a,'/planner'),'leave the set for another shared page');
  await action(b,'Terug naar de set');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('2/2')"),'leader resumes the saved occurrence');
  check(await a.until(`return !stage.hidden&&stageQ.textContent.startsWith('2/2')`),'other device resumes the same slot');
  await b.click('#stageX');
  await b.click('#stageLeave [data-action=sheet]');
  check(await at(a,'/planner'),'closing the resumed set returns to the Agenda');
  await action(b,'Stoppen');
  check(await status(a,'Samen'),'stopped');
  await nav(a,'/setlijsten/'+set.id);
  await a.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await b.size(1440,900);
  await b.go('/liedjes/'+song.id);
  await a.click('#lMain [data-a=playall]');
  await action(a,'Samen starten');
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
  await action(b,'Stil volgen');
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
  // Hold every read of the set from here on, not only the first: a read the reconnection
  // still makes can come first, and then the join's own read went through and Podium
  // opened before the Escape below (M74: the flake of integ-91, 95, 96 and 98).
  await b.ev(`const old=window.fetch;window.heldJoin=[];window.releaseJoin=()=>{window.fetch=old;window.heldJoin.splice(0).forEach(r=>r())};window.fetch=async (u,o)=>{
    if(String(u).endsWith('/setlists/${set.id}'))await new Promise(resolve=>window.heldJoin.push(resolve));
    return old(u,o);
  }`);
  await action(b,'Weer volgen');
  check(await b.until("return window.heldJoin.length>0&&samen.textContent==='Verbinden…'"),'loading saved set');
  await b.ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));window.releaseJoin()");
  check(await b.until(paused)&&await at(b,'/planner'),'interaction cancels pending return');
  await action(b,'Weer volgen');
  check(await b.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/2')`)&&await status(b,'Volgt Lars'),'one tap to latest slot');
  await action(b,'Loslaten');
  await b.click('#stageX');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'left the session');
  await action(a,'Samen starten');
  await b.go('/planner');
  check(await status(b,'Lars leidt')&&await at(b,'/planner'),'reload sees invitation without automatic movement');
  await a.click('#stageX');
  await a.click('#stageLeave [data-action=stop]');
  check(await b.until("return samen.textContent==='Samen'"),'stopping from Podium ends the session for followers');
  // A repeated song, then a break. No implicit player command and no
  // persistent edits to the plan during the unplanned performance.
  const plays=()=>a.ev("return JSON.stringify(await (await fetch('/api/played')).json())");
  const originalPlays=await plays();
  const plan=await add(a,'/api/setlists',{name:'Herhaling',items:[{song:first.id,bpm:92},{song:first.id,bpm:118},{break:true,note:'Water'},{song:song.id}]});
  await a.go('/setlijsten/'+plan.id);
  await a.until("return document.querySelectorAll('#lMain [data-a=play]').length>=2");
  await a.ev("document.querySelectorAll('#lMain [data-a=play]')[1].click()");
  await action(a,'Samen starten');
  check(await status(b,'Lars leidt'),'a fresh set can be followed');
  await action(b,'Stil volgen');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('2/4')"),'start from the second occurrence');
  for(const p of [a,b]) check(await p.until("return stage.textContent.includes('118 bpm')"),'both readers get the saved tempo of the second occurrence');
  const pick=async(p,title)=>{
    await action(p,'Tussendoor');
    if(!await p.until("return !!document.querySelector('#tussendoor [data-id]')"))throw Error('missing picker');
    await p.type('#tussendoor input',title);
  };
  const pickerFits=async(p,label)=>{
    const g=await p.ev(`const d=document.querySelector('#tussendoor'),r=d.getBoundingClientRect();
      const bounds=sel=>{const b=d.querySelector(sel).getBoundingClientRect();return [b.left,b.right,b.height]};
      return {inside:r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight,
        overflow:d.scrollWidth-d.clientWidth,search:bounds('input[type=search]'),list:bounds('.td-list'),actions:bounds('footer')}`);
    check(g.inside&&g.overflow<=1&&g.search[2]>=44&&[0,1].every(i=>
      Math.abs(g.search[i]-g.list[i])<=1&&Math.abs(g.search[i]-g.actions[i])<=1),label+' picker fits with search aligned to results and actions',g);
  };
  await pick(a,'haven');
  await pickerFits(a,'desktop');
  check(await a.ev("return tussendoor.querySelectorAll('[data-id]').length===1 && tussendoor.querySelector('strong').textContent==='Havenlicht'"),'search the band library locally');
  if(shots)await a.shot(shots+'/picker-1440.png');
  await a.click('#tussendoor [data-ready]');
  check(await b.ev("return stageQ.textContent.startsWith('2/4')"),'preparing keeps band at current slot');
  await b.ev(`window.followReports=0;if(!window.countsReports){window.countsReports=true;const old=window.fetch;window.fetch=async (u,o)=>{const r=await old(u,o);
    if(String(u).startsWith('/api/live/sessions')&&o?.method==='POST'&&/"action":"follow"/.test(String(o.body||'')))window.followReports++;return r}}`);
  await action(a,'Nu spelen');
  check(await b.until("return !stage.hidden&&!stageQ.textContent&&stage.textContent.includes('Havenlicht')"),'call a library song without a set edit');
  check(await b.ev("return recNow.hidden && ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'joining a request leaves PA silent');
  // The leader cues again once the phone has reported its screen for the called song. A cue that
  // arrives while the phone's own menu is open pauses the phone, by design (it never jumps under
  // someone's hands), and then it missed Terug naar de set (M74, integ-100 run 2). Wait for the
  // phone's report and for the shared position to hold after it, then open the menu.
  check(await b.until('return window.followReports>0',8000),'the phone reports its screen for the called song');
  for(let last=-1,end=Date.now()+10000;Date.now()<end;){
    const seq=await a.ev("const s=(await (await fetch('/api/live/sessions')).json())[0];return s?s.seq:0");
    if(seq===last)break;
    last=seq;await sleep(800);
  }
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
  // Wait for the shared breaks before choosing a return point. The initial
  // cue can already show the title while its pagination is still in flight.
  check(await b.until("return !stage.hidden&&stage.textContent.includes('Los zand')&&!!stage.dataset.chunks&&!!stage.querySelector('.ak-chunk')"),'explicit save and call reaches the phone with the shared breaks');
  await action(a,'Verder met 3');
  check(await a.until("return stageQ.textContent.startsWith('3/4')&&stage.textContent.includes('Water')"),'the leader resumes at the planned break');
  check(await b.until("return stageQ.textContent.startsWith('3/4')&&stage.textContent.includes('Water')"),'next planned slot preserves breaks');
  await key(a,'ArrowRight');
  check(await b.until("return stageQ.textContent.startsWith('4/4')"),'pedal continues from the break');
  check(await a.ev(`const r=await(await fetch('/api/setlists/${plan.id}')).json();return r.rev===${plan.rev}&&r.items.length===4`),'set stays unchanged');
  await action(a,'Stoppen');
  await a.click('#stageX');
  await b.click('#stageX');
  check(await plays()===originalPlays,'a detour and its return write no false plays');
  await a.ev(`const r=await fetch('/api/recordings/refs',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({song:${first.id},recording:${rec}})});if(!r.ok)throw Error('reference '+r.status)`);
  const chapter=await b.ev(`return (await(await fetch('/api/recordings/${rec}')).json()).chapters[0].id`);
  for(const [w,h] of [[1440,900],[390,844]]){
    await b.size(w,h);
    await b.go('/liedjes/'+first.id+'?meespelen='+rec+':'+chapter);
    check(await b.until("return !!document.querySelector('#dkPlay')&&plAudio.readyState>=1"),'the linked take is ready at '+w);
    await b.click('#sStage');
    check(await b.until("return !stage.hidden && !stageAudio.hidden && stageAudio.contains(dkRate)"),'the compact player opens with its rate control at '+w);
    await sleep(250);
    const controls=await b.ev(`return [...stageTransport.querySelectorAll('[data-ss],select,[data-pitch],[data-audio-click]')].filter(e=>e.offsetWidth).map(e=>{
      const r=e.getBoundingClientRect();return [r.left,r.right,r.top+r.height/2,r.height]})`);
    check(controls.length>=5&&controls.every(([l,r,y,h])=>l>=0&&r<=w+1&&h>=32&&Math.abs(y-controls[0][2])<5),
      'Meespelen keeps play, source, rate, pitch and click in a single row at '+w,controls);
    if(shots)await b.shot(shots+'/followset-player-'+w+'.png');
    await b.click('#stageX');
  }
  const listen=await add(a,'/api/setlists',{name:'Luisterlijst',items:[{song:song.id},{song:first.id},{break:true},{song:first.id}]});
  // Start with a real independent local queue. A follow invitation can
  // never pause this source until the person with the phone agrees.
  await b.go('/setlijsten/'+listen.id);
  await b.click('#lMain [data-a=listen]');
  check(await b.until("return document.querySelector('#plAudio')?.paused===false"),'independent phone playback before joining');
  await a.go('/planner');
  await action(a,'Samen starten');
  check(await status(b,'Lars leidt'),'a leader is available during local playback');
  await action(b,'Stil volgen');
  check(await b.until("return document.querySelector('dialog.dlg[open]')?.textContent.includes('Pauzeren en volgen')&&!plAudio.paused"),'silencing local sound requires explicit consent');
  await b.click('dialog.dlg[open] [value=""]');
  check(await b.until("return !document.querySelector('dialog[open]')&&!plAudio.paused&&samen.dataset.mode==='invite'"),'cancellation leaves the player and route alone');
  await action(b,'Stil volgen');
  await b.click('dialog.dlg[open] .pri');
  check(await at(b,'/planner') && await status(b,'Volgt Lars') &&
    await b.ev("return ![...document.querySelectorAll('audio,video')].some(x=>!x.paused)"),'explicit pause then silent join');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'ending a session does not resume a player');
  await b.go('/planner');
  await a.go('/setlijsten/'+listen.id);
  await action(a,'Samen starten');
  check(await status(b,'Lars leidt'),'listening session available');
  await action(b,'Stil volgen');
  check(await at(b,'/setlijsten/'+listen.id),'same listening list');
  await a.click('#lMain [data-a=listen]');
  const row=i=>`return document.querySelector('#lItems [aria-current=step]')?.dataset.i==='${i}' && stage.hidden`;
  check(await b.until(row(1))&&await a.until("return recAudio.paused && document.querySelector('#plAudio')?.paused===false"),'Luisteren skips the missing take on both screens');
  await a.click('#recMini [data-m=qnext]');
  check(await b.until(row(3))&&await a.until(row(3)),'same take after a break marks its distinct occurrence');
  check(await a.until("return document.querySelector('#plAudio')?.readyState>=1 && plAudio.paused && plAudio.currentTime<.1"),'a manual advance prepares the repeated take paused at its own start');
  check(await b.ev("return recAudio.paused && recMini.hidden && !document.getElementById('plAudio')"),'following a listening queue stays silent',
    await b.ev("return {paused:recAudio.paused,mini:recMini.hidden,offer:recMini.dataset.offer||'',text:recMini.textContent.trim().slice(0,80),pl:!!document.getElementById('plAudio')}"));
  if(shots)await b.shot(shots+'/listening-390.png');
  await a.click('#recMini [data-m=x]');
  check(await b.until("return !document.querySelector('#lItems [aria-current=step]')"),'closing the queue clears the cue');
  await action(a,'Stoppen');
  check(await status(b,'Samen'),'listening session ends');
  await b.go('/planner');
  await action(b,'Samen starten');
  check(await status(b,'Jij leidt'),'phone owns the session before preparing');
  await pick(b,'Los zand');
  for(const [w,h] of [[320,740],[360,800],[390,844]]){
    await b.size(w,h);
    await pickerFits(b,'phone '+w);
  }
  if(shots)await b.shot(shots+'/picker-390.png');
  await b.click('#tussendoor [data-call]');
  check(await b.until("return !stage.hidden&&stage.textContent.includes('Los zand')"),'call without a set');
  await pick(b,'In de wacht');
  await b.click('#tussendoor .td-import');
  await b.click('#songImport [data-tab=Text]');
  await b.type('#imRaw',extra);await b.click('#imShow');
  await b.click('#imSave');
  check(await b.until("return !!document.querySelector('dialog.dlg[open] [value=ok]')"),'a matching title and artist offer the saved chart');
  await b.click('dialog.dlg[open]:has([value=ok]) .dlga button[value=""]');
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
  // Chunks: a laptop leads, a phone and a tablet follow (UX §4aq). One set of breaks for everyone; each device lays
  // out its own screens as alone (a tablet turns as often as alone, a phone at most twice as often); nothing
  // off-screen for anyone; then the phone leads, a tablet rotates mid-song, and the overlap line.
  {
    const mid=await add(a,'/api/songs',{body:BELMAAR});
    // Ink drawn on the sheet before: a mark on the solo's sixth row and one on the second chorus only.
    const strokes=[{id:'s1',tool:'pen',w:3,s:'Solo',o:0,k:'c:5',p:[[0,0.2],[3,0.3],[6,0.2]]},{id:'r1',tool:'pen',w:3,s:'Refrein',o:1,k:'l:ik hoor je wel van ver',p:[[0,0.2],[3,0.3],[6,0.2]]}];
    await a.ev(`const r=await fetch('/api/ink/${mid.id}/0',{method:'PUT',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify({base:0,strokes:${JSON.stringify(strokes)}})});if(!r.ok)throw Error('ink '+r.status)`);
    const t=await b.newTab();
    await t.send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(Document.prototype,'hidden',{get:()=>false});HTMLElement.prototype.requestFullscreen=async()=>{}"});
    await a.size(1440,900);await b.size(390,844);await t.size(1180,820);
    const devices=[[a,'laptop'],[b,'phone'],[t,'tablet']];
    const SCREENS="return stage.querySelectorAll('.ak-page[data-page]').length";
    const FONT="return parseFloat(getComputedStyle(stage.querySelector('.ak-page:not([hidden]) .ak-ly')).fontSize)";
    // Alone first: each device's own Podium page count and text size for this song.
    const alone={};
    for(const [p,n] of devices){
      await p.go('/liedjes/'+mid.id);await p.until("return src.value.includes('Bel maar')");
      await p.ev('document.activeElement?.blur?.()');
      await p.click('#sStage');await p.until("return !stage.hidden&&!!stage.querySelector('.ak-page .ak-ly')");await sleep(300);
      check(await p.ev("return !stage.dataset.chunks"),'alone, Podium uses its own page fit on the '+n);
      alone[n]={pages:await p.ev(SCREENS),font:await p.ev(FONT)};
      await p.click('#stageX');await p.until('return stage.hidden');
    }
    for(const p of [b,t])await p.go('/liedjes');
    for(const p of [b,t])check(await status(p,'Samen'),'no session before the chunk session',await p.text('#samen'));
    // Noor opens Podium before the song, then starts Samen from it: the band joins straight into Podium.
    await a.go('/liedjes/'+mid.id);await a.until("return src.value.includes('Bel maar')");
    await a.ev('document.activeElement?.blur?.()');
    await a.click('#sStage');await a.until("return !stage.hidden");
    check(await a.until("return samen.textContent==='Samen leiden'&&samen.dataset.mode==='start'"),'on Podium with nobody leading, Samen offers to lead in one tap',await a.ev("return samen.textContent"));
    await action(a,'Samen starten');
    check(await status(a,'Jij leidt'),'the laptop leads the chunk session',await a.ev("return [samen.textContent,location.pathname]"));
    for(const p of [b,t]){check(await status(p,'Lars leidt'),'invited to the chunk session',[await p.ev("return [samen.textContent,location.pathname,await (await fetch('/api/live/sessions')).text()]"),await a.ev("return [location.pathname,await (await fetch('/api/live/sessions')).text()]")]);await action(p,'Stil volgen')}
    for(const [p,n] of devices)check(await p.until("return !stage.hidden&&!!stage.querySelector('.ak-chunk')&&!!stage.dataset.chunks&&stage.dataset.cur==='0'"),'Podium shows chunks on the '+n);
    // Before the first turn the breaks follow the screens that joined; then they are the same everywhere.
    let same=false;
    for(let i=0;i<40&&!same;i++){const [x,y,z]=[await a.ev('return '+PLAN),await b.ev('return '+PLAN),await t.ev('return '+PLAN)];same=x===y&&y===z&&!!x;if(!same)await sleep(250)}
    check(same,'every device cuts the song at the same breaks',[await a.ev('return '+PLAN),await b.ev('return '+PLAN)]);
    await sleep(400);for(const [p] of devices)await settled(p);
    const N=(await a.ev('return '+PLAN)).split(',').length;
    check(N>=2,'the phone needs several chunks for this song',N);
    check(await a.ev("return stageP.textContent.includes('maat: Pien (telefoon)')"),'the leader sees which screen sets the size',await a.text('#stageP'));
    // Each device turns about as often as alone: the tablet and laptop as alone, the phone at most twice as often.
    const samen={};
    for(const [p,n] of devices)samen[n]={pages:await p.ev(SCREENS),font:await p.ev(FONT)};
    for(const n of ['laptop','tablet']){
      check(samen[n].pages<=alone[n].pages,`the ${n} turns no more often than alone`,[alone[n],samen[n]]);
      check(samen[n].font>=alone[n].font*0.85,`the ${n} keeps about its solo text size, no cramped columns`,[alone[n],samen[n]]);
    }
    check(samen.phone.pages<=Math.max(2*alone.phone.pages,1)&&samen.phone.pages>=2,'the phone turns at most twice as often as alone',[alone.phone,samen.phone]);
    console.log('turns alone / in Samen:',JSON.stringify({alone,samen,chunks:N}));
    check(await t.ev(`const c=stage.querySelector('.ak-screen:not([hidden]) .ak-chunk');return c.dataset.chunk==='0'&&+c.dataset.last>=1`),'the tablet shows several chunks on one screen');
    check(await t.ev("return stage.querySelectorAll('.ak-screen:not([hidden]) .ak-cut').length>=1"),'the tablet marks where the next chunk starts');
    // The strip follows the screen: its diagrams are exactly the chords on it.
    const strips=await a.ev(`return [...document.querySelectorAll('#stage .ak-chunk')].map(c=>[[...new Set([...c.querySelectorAll('.ak-chead .ak-dg')].map(d=>d.dataset.sym))].sort().join(' '),[...new Set([...c.querySelectorAll('.ak-cb .ak-c')].map(x=>x.textContent.trim()))].sort().join(' ')])`);
    check(strips.some(x=>x[0])&&strips.every(([d,c])=>d===c),'each screen\'s strip holds exactly its chords',strips);
    check(await b.ev("return !!document.querySelector('#stage .ak-chunk[data-chunk=\"0\"] .ak-chead .ak-t')")&&await b.ev("return document.querySelectorAll('#stage .ak-chunk:not([data-chunk=\"0\"]) .ak-chead .ak-t').length===0"),'the title sits above the first chunk only');
    // Ink from the sheet lands at its own line: the solo's mark, and the second chorus's (not the first).
    for(const [p,n] of devices){
      const ink=await p.until(`const at=id=>[...new Set([...document.querySelectorAll('#stage path[data-id="'+id+'"]')].map(x=>x.closest('.ak-chunk')?.dataset.chunk))];
        const s=at('s1'),r=at('r1');if(!s.length||!r.length)return;
        const sec=document.querySelector('#stage path[data-id="r1"]').closest('.ak-chunk').querySelector('section.ak-b[data-s="Refrein"][data-o="1"]');
        return {s,r,second:!!sec,first:[...document.querySelectorAll('#stage section.ak-b[data-s="Refrein"][data-o="0"]')].every(x=>!x.closest('.ak-chunk').querySelector('path[data-id="r1"]')||x.closest('.ak-chunk').querySelector('section.ak-b[data-s="Refrein"][data-o="1"]'))}`);
      check(ink&&ink.s.length===1&&ink.r.length===1&&ink.second&&ink.first,'ink from the sheet shows once, at its own line, on the '+n,ink);
    }
    const penA=(type,x,y,o={})=>a.send('Input.dispatchMouseEvent',{type,x,y,pointerType:'pen',clickCount:1,button:o.hover?'none':'left',buttons:o.hover||type==='mouseReleased'?0:1,force:o.hover||type==='mouseReleased'?0:0.5});
    // P58 B9, the moment: the leader, guitar on, points at a bar with the pen and it shows on everyone's
    // screen. In the session Aanwijzen comes first in the pen palette (one tap); the stroke shows on the
    // phone and the tablet with his name, fades after a few seconds, turns no chunk and is never saved.
    {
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
      // The click ending the stroke must stay on the page. A new activation
      // is independent, even when the pen reuses its pointer ID immediately.
      const stopMenu=async keyboard=>a.ev(`
        if(${keyboard})samen.click();
        const menu=document.querySelector('.ctx');
        const stop=[...menu?.querySelectorAll('button:not(:disabled) .mi-l')??[]].some(x=>x.firstChild?.textContent==='Stoppen');
        const r=samen.getBoundingClientRect(),x=r.left+r.width/2,y=r.top+r.height/2;
        menu?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true,cancelable:true}));
        return {stop,x,y,mode:samen.dataset.mode,closed:!document.querySelector('.ctx')};
      `);
      const shortcut=await stopMenu(true);
      check(shortcut.stop&&shortcut.closed&&shortcut.mode==='lead','Samen offers Stoppen immediately after pointing',shortcut);
      await penA('mouseMoved',shortcut.x,shortcut.y,{hover:true});
      await penA('mousePressed',shortcut.x,shortcut.y);
      await penA('mouseReleased',shortcut.x,shortcut.y);
      const tapped=await stopMenu(false);
      check(tapped.stop&&tapped.closed&&tapped.mode==='lead','the same pen can open Samen on its next tap without a delay',tapped);
      for(const [p,n] of [[b,'phone'],[t,'tablet']])check(await p.until(`const g=document.querySelector('#stage svg.ak-ink [data-g]');return !!g&&g.textContent.includes('Lars')`,4000),'B9: the pointer stroke shows on the '+n+', with the name',await p.ev(`return document.querySelector('#stage svg.ak-ink')?.innerHTML.slice(0,300)`));
      check(await a.ev(`return !!document.querySelector('#stage svg.ak-ink [data-g]')`)&&await a.text('#stageP')===page0,'B9: the leader sees it too, and the chunk does not turn',[page0,await a.text('#stageP')]);
      for(const [p,n] of [[b,'phone'],[t,'tablet']])check(await p.until(`return !document.querySelector('#stage svg.ak-ink [data-g]')`,7000),'B9: it fades away on the '+n);
      const kept=await a.ev(`return (await (await fetch('/api/ink/${mid.id}')).json()).reduce((n,l)=>n+l.strokes.length,0)`);
      check(kept===2,'B9: a pointer stroke is never saved',kept);
      await a.ev(`const p=document.getElementById('penPal');if(p){p.hidden=false;p.querySelector('.sw')?.click();p.hidden=true}`);
    }
    if(shots)for(const [p,n] of devices)await p.shot(`${shots}/chunks-${n}.png`);
    for(const [p,n] of devices){const off=await p.ev('return '+OFF);check(!off,`nothing off-screen on the ${n}`,off)}
    // The phone reads on with its own turns while the laptop shows the whole song; it keeps following.
    const ahead=()=>b.ev('return [stageP.textContent,stageNow.hidden,stageNow.offsetWidth,stagePlay.offsetWidth,samen.hidden,stage.dataset.cur,stage.dataset.chunks,stage.className]');
    const turns=[];
    for(let j=2;j<=samen.phone.pages;j++){
      await key(b,'ArrowRight');
      const turned=await b.until(`return stageP.textContent.startsWith('${j}/${samen.phone.pages}')`)&&await settled(b);
      turns.push(await ahead());
      check(turned&&turns.at(-1)[0].startsWith(`${j}/`),`the phone turns to its screen ${j}`,turns);
      const off=await b.ev('return '+OFF);check(!off,`nothing off-screen on the phone at screen ${j}`,off);
    }
    check(await status(b,'Volgt Lars')&&await b.until('return !stageNow.hidden&&stageNow.offsetWidth>0&&!stagePlay.offsetWidth'),'a follower reads ahead and keeps following',
      [...turns,await ahead()]);
    await b.click('#stageNow');
    check(await b.until("return stageNow.hidden&&stageP.textContent.startsWith('1/')"),'Naar nu returns to the leader\'s place');
    // The two phones share a member, not a viewport. Compare the actual
    // rendered lines against the one contour on the leader's tablet.
    await a.size(1180,820);await t.size(390,844);
    const units = p=>p.ev(`return [...new Set([...stage.querySelectorAll('.ak-screen:not([hidden]) [data-unit]')].map(e=>+e.dataset.unit))].sort((a,b)=>a-b)`);
    const frame = async(label)=>{
      const [tablet,one,two] = await Promise.all([a,b,t].map(units));
      const common = tablet.filter(i=>one.includes(i)&&two.includes(i)), outside=tablet.filter(i=>!common.includes(i));
      const ok = await a.until(`const s=document.querySelector('#stageSight');
        if(!s||s.dataset.state==='waiting')return false;
        const expand=v=>v?v.split(',').flatMap(p=>{const [a,b]=p.split('-').map(Number);return Array.from({length:b-a},(_,i)=>a+i)}):[];
        const path=s.querySelector('.ak-shared'), r=path?.getBoundingClientRect();
        return document.querySelectorAll('#stageSight .ak-shared').length===${common.length?1:0} &&
          (!path||(r.width>0&&r.height>0&&r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&getComputedStyle(path).pointerEvents==='none')) &&
          String(expand(s.dataset.common))==='${common}' && String(expand(s.dataset.outside))==='${outside}' &&
          !!s.querySelector('.ak-outside')===${!!outside.length}`,10000);
      check(ok && tablet.length>0 && one.length>0 && two.length>0,label,{tablet,one,two,sight:await a.ev('return document.querySelector("#stageSight")?.dataset')});
      return common;
    };
    check(await a.until(`return innerWidth===1180&&+stage.querySelector('.ak-screen:not([hidden]) .ak-chunk').dataset.last>=1`) &&
      await t.until(`return innerWidth===390 && stage.querySelectorAll('.ak-screen').length>=2 && stageNow.hidden`), 'a tablet leads two portrait phones');
    for (const [p] of devices) await settled(p);
    const initial=await frame('the one frame contains only lines both phones can see, with marks beside the others');
    check(initial.length>0 && initial.length<(await units(a)).length,'the leader can read ahead of the common frame');
    for (const p of [b,t])check(await p.ev('return !document.querySelector("#stageSight")'),'a follower receives no frame');
    if(shots)await a.shot(`${shots}/shared-tablet-phones.png`);
    await key(t,'ArrowRight');
    check(await t.until('return !stageNow.hidden') && await settled(t),'one phone reads ahead while still following');
    const moved=await frame('the frame responds to a single phone moving, even with identical device sizes');
    check(moved.length<initial.length,'the leader sees the lost overlap without a tap');
    await t.click('#stageNow');
    check(await t.until('return stageNow.hidden') && await settled(t),'the phone returns with Naar nu');
    check(String(await frame('the tablet frame returns automatically'))===String(initial),'the initial intersection is restored');
    // Keep a pen on the glass. The first phone must see a real stroke
    // before lift, while the other can keep reading ahead until invited.
    {
      await key(t,'ArrowRight');
      check(await t.until('return !stageNow.hidden') && await settled(t),'the second phone reads ahead again');
      const line=await a.until(`const rows=[...stage.querySelectorAll('.ak-screen:not([hidden]) .ak-ly[data-unit]')];
        for(const row of rows){
          const unit=+row.dataset.unit;
          if(!${JSON.stringify(initial)}.includes(unit)||${JSON.stringify(moved)}.includes(unit))continue;
          const r=row.getBoundingClientRect(), x=r.left+8,y=r.top+r.height/2;
          if(document.elementFromPoint(x,y)?.closest('.ak-page'))return {x,y,unit};
        }`);
      check(!!line,'the leader can draw on a line now missing from the second phone');
      const {x,y,unit}=line;
      await penA('mouseMoved',x,y,{hover:true});
      await a.click('#penPal .sw');
      // The pen starts on Alleen ik, which stays with its author (E85): draw on Mijn laag.
      await a.click('#penPal [data-target=me]');
      await penA('mousePressed',x,y);
      for(let i=1;i<=8;i++)await penA('mouseMoved',x+i*8,y+(i%2?3:-3));
      const preview=await b.until(`const g=stage.querySelector('.ak-screen:not([hidden]) svg.ak-ink g[data-preview]');
        return g?.textContent.includes('Lars')&&g.dataset.g.split(':')[1]`,3500);
      check(!!preview,'the first phone sees a named live pen stroke before the pen lifts');
      const count=()=>a.ev(`return (await (await fetch('/api/ink/${mid.id}')).json()).reduce((n,l)=>n+l.strokes.length,0)`);
      check(await count()===2 && await t.ev('return !stageNow.hidden'),'preview is transient and never moves another reader');
      await penA('mouseReleased',x+64,y);
      await a.click('#penPal [data-a=look]');
      check(await t.until(`return stageNow.hidden && !!stage.querySelector('.ak-screen:not([hidden]) [data-unit="${unit}"][data-ink-look]')`) && await settled(t),
        'Kijk hier brings the second phone to the marked line in its own layout');
      check(await b.until(`return !!stage.querySelector('path[data-id="${preview}"]')&&!stage.querySelector('g[data-preview]')`) && await count()===3,
        'after lift exactly one saved line replaces the preview');
      await penA('mouseMoved',x,y,{hover:true});
      await a.click('#penPal [data-a=undo]');
      check(await b.until(`return !stage.querySelector('path[data-id="${preview}"]')`) && await count()===2,'undo clears the saved stroke everywhere');
      check(String(await frame('the cue restored the common frame'))===String(initial),'both phones still follow the leader');
    }
    await a.size(1440,900);await t.size(1180,820);
    check(await t.until(`return stage.querySelector('.ak-screen:not([hidden]) .ak-chunk')?.dataset.last>0`),'the second phone rotates back to the wider tablet layout');
    // The phone leads after confirming Overnemen: each turn moves one phone screen, the laptop and tablet mark the chunk it is on.
    await action(b,'Overnemen');
    check(await status(a,'Pien leidt'),'the phone takes over');
    for(const p of [a,t])await action(p,'Stil volgen');
    check(await status(a,'Volgt Pien')&&await status(t,'Volgt Pien'),'laptop and tablet follow the phone');
    same=false;
    for(let i=0;i<40&&!same;i++){const x=await a.ev('return '+PLAN),y=await b.ev('return '+PLAN),z=await t.ev('return '+PLAN);same=x===y&&y===z&&!!x;if(!same)await sleep(250)}
    check(same,'laptop and tablet take the phone\'s breaks');
    const firsts=async()=>(await b.ev(`return [...stage.querySelectorAll('.ak-chunk')].map(c=>+c.dataset.chunk)`));
    const F=await firsts(), M=F.length;
    check(M>=2,'the leading phone has several screens',M);
    if(await b.ev('return stage.dataset.cur')!=='0')for(let i=0;i<M;i++)await key(b,'ArrowLeft');
    for(let j=0;j<M;j++){
      for(const [p,n] of devices){
        check(await p.until(`return stage.dataset.cur==='${F[j]}'&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur')`)&&await settled(p),`phone leads: the ${n} is at chunk ${F[j]+1} after ${j} turns`);
        const off=await p.ev('return '+OFF);check(!off,`phone leads: nothing off-screen on the ${n} at chunk ${F[j]+1}`,off);
      }
      if(j)check(await t.ev(`return !!stage.querySelector('.ak-screen:not([hidden]) .ak-cut.now[data-cut="${F[j]+1}"]')`)||await t.ev(`return stage.querySelector('.ak-screen:not([hidden]) .ak-chunk').dataset.chunk==='${F[j]}'`),`the tablet marks the leader's chunk ${F[j]+1}`);
      if(j<M-1)await key(b,'ArrowRight');
    }
    check(await status(a,'Volgt Pien')&&await status(t,'Volgt Pien'),'followers keep following through the song');
    // A finger turns too (CDP touch): the leader's swipe and tap move everyone.
    await key(b,'ArrowLeft');
    check(await t.until(`return stage.dataset.cur==='${F[M-2]}'`),'the leader turns back');
    const before=await a.ev('return '+PLAN);
    await t.size(820,1180);await sleep(900);await settled(t);
    check(await t.until(`return stage.dataset.cur==='${F[M-2]}'&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur')`),'the rotated tablet stays at the chunk');
    check(await t.ev('return '+PLAN)===before&&await a.ev('return '+PLAN)===before&&await b.ev('return '+PLAN)===before,'rotating mid-song moves nobody else\'s breaks',[before,await t.ev('return '+PLAN),await a.ev('return '+PLAN),await b.ev('return '+PLAN)]);
    const offT=await t.ev('return '+OFF);check(!offT,'nothing off-screen on the rotated tablet',offT);
    await t.size(1180,820);await sleep(600);
    await b.send('Page.bringToFront');await fingers(b,true); // a gesture needs the tab in front
    for(let i=0;i<M;i++)await key(b,'ArrowLeft');
    check(await t.until(`return stage.dataset.cur==='0'`),'the leader turns back to the start');
    await swipe(b,0.75,0.2);
    for(const [p,n] of devices)check(await p.until(`return stage.dataset.cur==='${F[1]}'`),'the leader\'s swipe moves the '+n);
    await tapAt(b,0.08);
    for(const [p,n] of devices)check(await p.until(`return stage.dataset.cur==='0'`),'the leader\'s tap on the left edge moves the '+n+' back',await b.ev("return [stageP.textContent,stage.dataset.cur]"));
    await fingers(b,false);await t.send('Page.bringToFront');
    // The overlap line: the leader switches it on; everyone gets the new breaks at once.
    await action(b,'Overlapregel aan');
    same=false;
    for(let i=0;i<40&&!same;i++){const [x,y,z]=[await a.ev('return '+PLAN),await b.ev('return '+PLAN),await t.ev('return '+PLAN)];same=x===y&&y===z&&x!==before;if(!same)await sleep(250)}
    check(same,'the overlap line reaches every device',[before,await b.ev('return '+PLAN),await t.ev('return '+PLAN)]);
    for(const [p,n] of devices){await settled(p);const off=await p.ev('return '+OFF);check(!off,'nothing off-screen with the overlap line on the '+n,off)}
    check(await t.ev(SCREENS)<=alone.tablet.pages,'with the overlap line the tablet still turns as alone',[alone.tablet,await t.ev(SCREENS)]);
    await action(b,'Overlapregel uit');
    // A screen joins mid-song (after the first turn): the breaks stay, it fits in with smaller text or scrolls
    // inside a screen, and the leader may cut again (Stukken opnieuw indelen) for everyone.
    {
      await key(b,'ArrowRight');await a.until(`return stage.dataset.cur!=='0'`);
      const now=await b.ev('return stage.dataset.cur');
      const before=await b.ev('return '+PLAN);
      const late=await b.newTab();
      await late.send('Page.addScriptToEvaluateOnNewDocument',{source:"Object.defineProperty(Document.prototype,'hidden',{get:()=>false});HTMLElement.prototype.requestFullscreen=async()=>{}"});
      await late.size(360,560);await late.go('/liedjes');
      check(await status(late,'Pien leidt'),'the late screen sees the session',await late.ev("return [samen.textContent,navigator.onLine,document.hidden,location.pathname,await (await fetch('/api/live/sessions')).text(),JSON.stringify(sessionStorage)]"));
      await action(late,'Stil volgen');
      check(await late.until(`return !stage.hidden&&stage.dataset.cur==='${now}'&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur')`),'the late screen joins at the current chunk');
      await sleep(1500);
      const kept=await b.ev('return '+PLAN);
      check(kept===before&&await late.ev('return '+PLAN)===before&&await a.ev('return '+PLAN)===before,'a late join moves nobody\'s breaks',[before,await late.ev('return '+PLAN),await a.ev('return '+PLAN)]);
      await settled(late);
      const lateOff=await late.ev('return '+LATE);check(!lateOff,'the late screen reads every line (smaller text or scrolling inside the screen)',lateOff);
      const misfit=await late.ev("return !!stage.querySelector('.ak-chunk.over')");
      if(misfit){
        await action(b,'Stukken opnieuw indelen');
        let ok=false;
        for(let i=0;i<40&&!ok;i++){const x=await b.ev('return '+PLAN);ok=x!==before&&x===await late.ev('return '+PLAN)&&x===await a.ev('return '+PLAN)&&x===await t.ev('return '+PLAN);if(!ok)await sleep(250)}
        check(ok,'Stukken opnieuw indelen cuts again for every screen, the late one included');
        for(const [p,n] of [...devices,[late,'late phone']]){await settled(p);const off=await p.ev('return '+OFF);check(!off,'after cutting again nothing is off-screen on the '+n,off)}
      } else check(true,'the late screen fits the existing breaks');
      await action(late,'Loslaten');await late.closeTab();
    }
    await t.closeTab();
    // Bladeren while leading (K76): the clock turns the leader's own screens by itself (J45), the follower moves
    // to that chunk as with a turn by hand. Back to the start, the song's own speed up to 300% so a screen lasts seconds.
    // The breaks changed above (overlap line, cutting again): the phone's screens as they are now.
    const G=await firsts();
    for(let i=0;i<G.length;i++)await key(b,'ArrowLeft');
    check(await a.until(`return stage.dataset.cur==='0'`),'Bladeren: the band is back at the start');
    await b.ev("for(let i=0;i<14;i++)document.getElementById('stageFast').click()");
    await key(b,'p');
    check(await b.until("return stagePlay.getAttribute('aria-pressed')==='true'&&!!stage.querySelector('.ak-b.ak-now')"),'Bladeren: the leader\'s phone marks the section that plays');
    const turned=await b.until(`return stage.dataset.cur!=='0'&&[stage.dataset.cur,stageP.textContent]`,45000);
    check(!!turned&&turned[0]===String(G[1])&&turned[1].startsWith('2/')&&await a.until(`return stage.dataset.cur==='${turned?.[0]}'&&!!stage.querySelector('.ak-screen:not([hidden]) .ak-chunk.cur')`),
      'Bladeren: the clock turns the leading phone one screen on and the following laptop to that chunk, without a tap',[turned,await a.ev('return stage.dataset.cur'),G]);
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
  await setDoorSamen(a,b);
  await stagePassage({a,b,add,key,action,status,settled,shots});
  await songChoice({a,b,add,action,shots});
  await stageSwap({a,b,add,action,status,shots});
  await liveReader(a,b);
} catch(e){finish(e)}
finish();

// The jam in Samen with Bladeren and the set's audio (E34): the laptop that
// leads plays the band's recordings; when one ends the band moves to the next
// song and, after the wait, its recording starts on the leader's device with
// the count-in. The following phone reads along and plays nothing. No tap
// between songs.
async function setDoorSamen(a,b){
  const json={'Content-Type':'application/json','X-Akkoord':'1'};
  const songs=[];
  for(const t of ['Kade','Brug'])songs.push((await add(a,'/api/songs',{body:`Title: ${t}\nTempo: 240\nTime: 4/4\n\n[Intro]\n| C | G | Am | F |\n| C | G | Am | F |\n`})).id);
  const recs=[];
  for(const [i,name] of [[0,'Kade doorloop'],[1,'Brug doorloop']]){
    const id=await a.ev(`const rate=8000,n=rate*3,b=new Uint8Array(44+2*n),v=new DataView(b.buffer);
      const u32=(i,x)=>v.setUint32(i,x,true),tag=(i,t)=>[...t].forEach((c,j)=>v.setUint8(i+j,c.charCodeAt(0)));
      tag(0,'RIFF');u32(4,b.length-8);tag(8,'WAVEfmt ');u32(16,16);u32(20,65537);u32(24,rate);u32(28,rate*2);u32(32,1048578);tag(36,'data');u32(40,n*2);
      for(let i=0;i<n;i++)v.setInt16(44+2*i,9000*Math.sin(i*440*2*Math.PI/rate),true);
      const H=${JSON.stringify(json)};
      const {id}=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-10',type:'audio/wav',size:b.length})})).json();
      await fetch('/api/recordings/'+id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
      await fetch('/api/recordings/'+id+'/complete',{method:'POST',headers:H});
      return id`);
    const ff=await a.ev(`return (await (await fetch('/api/recordings/caps')).json()).ffmpeg`);
    const ready=await a.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`,30000);
    const ok=await a.ev(`const H=${JSON.stringify(json)};
      const r=await fetch('/api/recordings/${id}',{method:'PUT',headers:H,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-10',rev:${ready.rev},state:'draft',duration:3,chapters:[{start:0,end:3,song:${songs[i]}}],skips:[]})});
      const d=await r.json(),sh=await fetch('/api/recordings/${id}/share',{method:'POST',headers:H,body:JSON.stringify({band:true,rev:d.rev})});
      const f=await fetch('/api/recordings/refs',{method:'PUT',headers:H,body:JSON.stringify({song:${songs[i]},recording:${id}})});
      return r.ok&&sh.ok&&f.ok||[r.status,sh.status,f.status]`);
    check(ok===true,'set door in Samen: '+name+' is shared and the reference of its song',ok);
    recs.push(id);
  }
  const set=await add(a,'/api/setlists',{name:'Doorspelen',items:songs.map(song=>({song}))});
  await a.ev("localStorage.setItem('akkoord.play.countin','true');localStorage.removeItem('akkoord.stage.auto')");
  await b.ev("localStorage.removeItem('akkoord.stage.auto')");
  await a.size(1440,900);await b.size(390,844);
  await a.go('/setlijsten/'+set.id);await b.go('/liedjes');
  await a.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await a.click('#lMain [data-a=playall]');
  check(await a.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')&&document.querySelector('#plAudio')?.readyState>=2&&plAudio.paused",10000),'set door in Samen: Podium prepares the first recording paused');
  await action(a,'Samen starten');
  check(await status(b,'Lars leidt'),'set door in Samen: the phone is invited');
  await action(b,'Stil volgen');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')"),'set door in Samen: the phone follows onto Podium');
  await key(a,'p');
  check(await a.until("return stagePlay.getAttribute('aria-pressed')==='true'"),'set door in Samen: the leader turns Bladeren on');
  await a.click('#stageSrc [data-ss=play]');
  check(await a.until("return !plAudio.paused&&plAudio.currentTime>.1"),'set door in Samen: the leader plays the first recording');
  await a.ev(`window.__inputs=0;for(const t of ['pointerdown','keydown'])addEventListener(t,()=>window.__inputs++,true)`);
  await b.ev(`window.__inputs=0;for(const t of ['pointerdown','keydown'])addEventListener(t,()=>window.__inputs++,true)`);
  const next=await a.until("return stageQ.textContent.startsWith('2/2')&&toast.textContent",9000);
  check(!!next&&next.includes('de muziek telt af'),'set door in Samen: the recording ends, the band moves to the next song, its music counts in',next);
  check(await b.until("return stageQ.textContent.startsWith('2/2')"),'set door in Samen: the following phone is on the next song too');
  check(!!await a.until(`const x=document.querySelector('#plAudio');return x&&x.currentSrc.includes('/recordings/${recs[1]}')&&x.paused&&dkPlay.dataset.on==='true'`,12000),
    'set door in Samen: after the wait the leader\'s next recording counts in',await a.ev("const x=document.querySelector('#plAudio');return [stageQ.textContent,x?.currentSrc,x?.paused,document.getElementById('dkPlay')?.dataset.on]"));
  check(await a.until(`return !plAudio.paused&&plAudio.currentTime>.1&&plAudio.currentSrc.includes('/recordings/${recs[1]}')`,4000),'set door in Samen: and plays on the leader\'s device, without a tap');
  check(await b.ev("const x=document.querySelector('#plAudio');return !x||x.paused"),'set door in Samen: the following phone plays nothing');
  const inputs=[await a.ev('return window.__inputs'),await b.ev('return window.__inputs')];
  check(inputs[0]===0&&inputs[1]===0,'set door in Samen: zero taps between songs on both devices',inputs);
  await key(a,'p');
  await a.ev("const x=document.querySelector('#plAudio');x?.pause()");
  await action(a,'Stoppen');
  await a.click('#stageX');
}

// J11 (leader 23 Dec, "Rustige regel, wijziging pas na het nummer"): Lars
// changes a song while Pien plays it along (Meespelen) or performs it on
// Podium. Pien's sheet never reflows mid-song: a quiet line says "Lars heeft
// dit liedje aangepast · Tonen". The change arrives on Tonen, when playback
// stops, when Podium closes, or at the next song of the set. Without
// playback the song page takes it at once (Bijgewerkt door …).
async function liveReader(a,b){
  const json={'Content-Type':'application/json','X-Akkoord':'1'};
  const put=(id,line)=>a.ev(`const s=await(await fetch('/api/songs/${id}')).json();
    const body=s.body.replace(/^[^\\n\\[]*regel[^\\n]*$/m,${JSON.stringify(line)});
    const r=await fetch('/api/songs/${id}',{method:'PUT',headers:${JSON.stringify(json)},body:JSON.stringify({body,base:s.rev,kind:'text',label:''})});return r.status`);
  const body=(t,line)=>`Title: ${t}\nTempo: 90\n\n[Couplet]\nC       G\n${line}\nAm      F\nen nog een tweede zin\n`;
  const s1=(await add(a,'/api/songs',{body:body('Haven','Oude regel aan de kade')})).id;
  const s2=(await add(a,'/api/songs',{body:body('Steiger','Eerste regel van de steiger')})).id;
  const news=p=>p.ev("const n=document.getElementById('songNews');return !!n&&!n.hidden&&n.offsetWidth>0?n.textContent:''");
  const shows=(p,sel,txt)=>p.ev(`return (document.querySelector(${JSON.stringify(sel)})?.textContent||'').includes(${JSON.stringify(txt)})`);
  const dark=(p,on)=>p.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:on?'dark':'light'}]});
  const pics=async(p,name,sel)=>{if(!shots)return;for(const on of [false,true]){await dark(p,on);for(const [w,h] of [[390,844],[1440,900]]){await p.size(w,h);await sleep(300);
    check(await p.ev(`const n=document.getElementById('songNews'),r=n.getBoundingClientRect(),t=n.querySelector('[data-news=show]').getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&t.height>=32&&document.elementFromPoint(t.left+t.width/2,t.top+t.height/2)?.closest('#songNews')===n`),`live reader: the line and Tonen are on screen and tappable on ${name} at ${w}${on?' dark':''}`);
    await p.shot(`${shots}/news-${name}-${w}-${on?'dark':'light'}.png`)}}await dark(p,false);await p.size(390,844)};
  await b.size(390,844);
  await b.go('/liedjes/'+s1);
  check(await b.until("return document.getElementById('pages').textContent.includes('Oude regel')"),'live reader: Pien reads Haven');
  // Meespelen: the metronome plays along.
  await b.until(`return document.querySelector('#sLinks [data-play]')`);
  await b.click('#sLinks [data-play]');
  await b.until(`return document.querySelector('#dkSrc [data-src=metro]')`);
  await b.click('#dkSrc [data-src=metro]');
  if(!await b.until("return document.getElementById('dkPlay')?.dataset.on==='true'",2500))await b.click('#dkPlay');
  check(await b.until("return document.getElementById('dkPlay')?.dataset.on==='true'"),'live reader: Pien plays along');
  check(await put(s1,'Nieuwe regel van Lars')===200,'live reader: Lars saves a change');
  const line=await b.until(`const n=document.getElementById('songNews');return !!n&&!n.hidden&&n.textContent`,6000);
  check(!!line&&line.includes('Lars heeft dit liedje aangepast')&&line.includes('Tonen'),'live reader: Meespelen shows the quiet line',line);
  await sleep(1500);
  check(!await shows(b,'#pages','Nieuwe regel')&&await shows(b,'#pages','Oude regel'),'live reader: the sheet does not change mid-song');
  await pics(b,'meespelen');
  await b.click('#songNews [data-news=show]');
  check(await b.until("return document.getElementById('pages').textContent.includes('Nieuwe regel')")&&!await news(b),'live reader: Tonen brings the change and the line goes');
  check(await b.ev("return document.getElementById('dkPlay')?.dataset.on==='true'"),'live reader: Tonen does not stop playback');
  check(await put(s1,'Derde regel van Lars')===200,'live reader: a second change');
  check(!!await b.until(`return document.getElementById('songNews')?.hidden===false`,6000)&&!await shows(b,'#pages','Derde regel'),'live reader: waits again while playing');
  await b.click('#dkPlay');
  check(await b.until("return document.getElementById('pages').textContent.includes('Derde regel')",6000)&&!await news(b),'live reader: stopping playback brings the change');
  check(await put(s1,'Vierde regel zonder spelen')===200,'live reader: a change while nothing plays');
  check(await b.until("return document.getElementById('pages').textContent.includes('Vierde regel')",6000)&&!await news(b),'live reader: without playback the song page takes it at once');
  await b.ev("document.querySelector('#recMini [data-m=x],#recNow [data-m=x]')?.click()");
  // Podium with this one song.
  await b.click('#sStage');
  check(await b.until("return !stage.hidden&&stage.textContent.includes('Vierde regel')"),'live reader: Pien opens Podium');
  check(await put(s1,'Vijfde regel op het podium')===200,'live reader: Lars changes it while Pien performs');
  const sl=await b.until(`const n=document.getElementById('songNews');return !!n&&!n.hidden&&n.offsetWidth>0&&n.textContent`,6000);
  check(!!sl&&sl.includes('Lars heeft dit liedje aangepast'),'live reader: Podium shows the quiet line',sl);
  await sleep(1200);
  check(await shows(b,'#stage','Vierde regel')&&!await shows(b,'#stage','Vijfde regel'),'live reader: Podium does not reflow mid-song');
  await pics(b,'podium');
  await b.click('#stageX');
  if(await b.ev("return !!document.querySelector('#stageLeave[open]')"))await b.click('#stageLeave [data-action=sheet]');
  check(await b.until("return stage.hidden&&document.getElementById('pages').textContent.includes('Vijfde regel')",6000)&&!await news(b),'live reader: leaving Podium brings the change');
  // A set on Podium: the change of the song on show waits; the next song arrives changed.
  const set=await add(a,'/api/setlists',{name:'Avondset',items:[{song:s1},{song:s2}]});
  await b.go('/setlijsten/'+set.id);
  await b.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await b.click('#lMain [data-a=playall]');
  check(await b.until("return !stage.hidden&&stageQ.textContent.startsWith('1/2')&&stage.textContent.includes('Vijfde regel')"),'live reader: the set starts at Haven');
  check(await put(s1,'Zesde regel in de set')===200&&await put(s2,'Nieuwe steiger van Lars')===200,'live reader: Lars changes both songs of the set');
  check(!!await b.until(`return document.getElementById('songNews')?.hidden===false`,6000),'live reader: the song on show gets the line');
  await sleep(1200);
  check(await shows(b,'#stage','Vijfde regel')&&!await shows(b,'#stage','Zesde regel'),'live reader: the set song on show does not reflow');
  await b.click('#stageSkip');
  check(await b.until("return stageQ.textContent.startsWith('2/2')&&stage.textContent.includes('Nieuwe steiger')",6000),'live reader: the next song arrives changed');
  check(!await news(b),'live reader: the line goes at the next song');
  await b.click('#stagePrev');
  check(await b.until("return stageQ.textContent.startsWith('1/2')&&stage.textContent.includes('Zesde regel')",6000),'live reader: back at Haven it reads the change');
  await b.click('#stageX');
  if(await b.ev("return !!document.querySelector('#stageLeave[open]')"))await b.click('#stageLeave [data-action=sheet]');
}
