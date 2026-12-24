// Follow an actual performance rather than editing the arrangement on the page.
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE,INV,INV2]=process.argv.slice(2);
const SHOTS=process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const UPLOAD = (name, hz) => `
  const rate=8000, sec=92, n=rate*sec, data=new Int16Array(n);
  for(let i=0;i<n;i++)data[i]=Math.round((i%rate<rate/3?12000:1500)*Math.sin(2*Math.PI*${hz}*i/rate));
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const rec=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-12-16',size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+rec.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+rec.id+'/complete',{method:'POST',headers:H});
  return rec.id;`;

const SONG=`Title: Nachtbus
Tempo: 120

[Vers @0:02]
C
Vijf stippen in het raam

[Refrein @0:13]
F
De laatste halte komt voorbij
G
Mijn blauwe jas rijdt zonder mij

[Brug]
Em
Iemand fluit mijn naam

[Eind]
C
En de bus rijdt door
`;

try {
  const A=await newPage(BASE);
  await A.join(INV,'Anna');
  await A.size(1440,900);
  const song=(await call(A,'POST','/api/songs',{body:SONG})).j.id;
  const rec=await A.ev(UPLOAD('Repetitie',330)), path='/api/recordings/'+rec;
  const ff=(await call(A,'GET','/api/recordings/caps')).j?.ffmpeg;
  const r=await A.until(`const r=await (await fetch('${path}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`,30000);
  const draft=(await call(A,'PUT',path,{name:'Repetitie',day:'2026-12-16',rev:r.rev,state:'draft',duration:92,
    chapters:[{start:0,end:92,song}],skips:[]})).j;
  await call(A,'POST',path+'/share',{band:true,rev:draft.rev});
  const chapter=draft.chapters[0].id;
  await call(A,'PUT','/api/recordings/refs',{song,recording:rec,chapter});
  const sheet='/api/songs/'+song, timing=sheet+'/alignments';
  const original=(await call(A,'GET',sheet)).j;
  const read=async p=>(await call(p,'GET',timing)).j.items.find(x=>x.source==='take:'+rec+':'+chapter);
  if(ff){
    const proposal=await A.until(`const r=await (await fetch('${timing}')).json();
      return r.items.find(x=>x.source==='take:${rec}:${chapter}')?.proposal`,20000);
    check(proposal?.blocks.length===4 && proposal.blocks[1].lines?.length===2 && !proposal.vocal,
      'linked chapter receives a mix proposal without any confirmation',proposal);
  }
  const before=await read(A);
  check(before?.writable && !before.rev && !before.blocks.length,'no borrowed timing on a fresh chapter',before);
  const open='/liedjes/'+song+'?uitlijnen='+rec+':'+chapter;
  await A.go(open);
  const ready=`return !!document.querySelector('#timingEditor[open]')&&plAudio.duration>91`;
  check(await A.until(ready),'song deep link selects the linked chapter and opens Timing',await A.ev('return [location.pathname,location.search,document.getElementById("dkTiming")?.textContent,document.getElementById("toast")?.textContent]'));
  for (const [w,h] of [[390,844],[1440,900]]) {
    await A.size(w,h);
    check(await A.until(`const e=document.getElementById('tePurpose');if(!e)return false;
      const r=e.getBoundingClientRect();return e.textContent.includes('Wanneer begint elke regel')&&e.textContent.includes('Gereedschap → Uitlijnen')
        &&e.scrollWidth<=e.clientWidth+1&&e.contains(document.elementFromPoint(r.left+8,r.top+8))`),
      'Timing explains the active performance and points back to chord placement at '+w);
  }
  const te=name=>A.click('[data-te='+name+']');
  const select=i=>A.click('[data-pass="'+i+'"] [data-te=select]');
  const change=(selector,value)=>A.ev(`const f=document.querySelector('${selector}');f.value='${value}';f.dispatchEvent(new Event('change',{bubbles:true}))`);
  const start=n=>change('#timingEditor [data-start]',n);
  const at=t=>A.ev(`plAudio.pause();plAudio.currentTime=${t}`);
  const shot=async n=>{if(SHOTS){await sleep(250);await A.shot(SHOTS+'/'+n+'.png')}};
  if(ff){
    await te('proposal');
    check(await A.ev(`return !document.querySelector('[data-te=undo]').disabled`),'proposal enters the draft only');
    await te('undo');
  }
  await at(8);await te('tap');
  check(await A.ev(`return document.querySelector('.te-block.selected').dataset.pass==='1'`),'tap advances to the next entrance');
  await start(24);
  await select(3);await start(80);
  await select(2);await te('remove');
  await select(1);await te('repeat');await start(64);
  await select(1);await te('gap');await start(40);
  await select(3);await A.click('.te-details summary');
  await change('[data-line="0"] [data-line-time]',65);
  await change('[data-line="1"] [data-line-time]',74);
  check(await A.ev(`return document.querySelectorAll('.te-block').length===5&&document.querySelector('.te-block.selected [data-start]').value==='64'`),'skipped bridge, instrumental and second chorus',await A.text('#timingEditor footer'));
  for(const [w,h] of [[1440,900],[1024,768],[390,844]]){
    await A.size(w,h);
    await A.ev(`document.querySelector('.te-block.selected').scrollIntoView({block:'center'})`);
    await shot('timing-'+w);
    check(await A.ev(`const d=document.querySelector('#timingEditor'), m=d.querySelector('main');
      return m.scrollWidth<=m.clientWidth+1&&['exit','tap','save'].every(k=>{
        const el=d.querySelector('[data-te='+k+']'),b=el.getBoundingClientRect();
        return b.top>=0&&b.right<=innerWidth&&b.left>=0&&b.bottom<=innerHeight&&el.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))})`),'reachable controls and no horizontal overflow at '+w);
  }
  // Bob plays along with the same take while Anna corrects it (S35): his
  // Meespelen takes the new clock without a reload.
  const B=await newPage(BASE);await B.join(INV2,'Bob');
  await B.size(1440,900);
  await B.go('/liedjes/'+song+'?meespelen='+rec+':'+chapter);
  check(await B.until(`return plAudio.duration>91&&!!dkTiming.textContent&&!dkTiming.textContent.includes('Anna')`,15000),'a second member plays along with the take before it is aligned',await B.ev('return dkTiming.textContent'));
  await at(68);await te('preview');
  check(await A.until(`return document.querySelector('.te-preview [data-pass="3"].active [data-from].active')?.textContent.includes('laatste halte')`),'preview follows the repeated section and line');
  check(!(await read(A)).rev,'preview writes nothing');
  await shot('timing-preview-390');
  await te('save');
  check(await A.until(`return !document.querySelector('#timingEditor')&&dkTiming.textContent.includes('Anna')`),'save updates the selected take',await A.ev('return document.querySelector(".te-notice")?.textContent'));
  check(await B.until(`return dkTiming.textContent.includes('Anna')`,4000),'the second member\'s Meespelen takes the saved timing without reloading',await B.ev('return dkTiming.textContent'));
  const saved=await read(A);
  check(JSON.stringify(saved.blocks.map(x=>[x.seq,x.start]))==='[[0,8],[1,24],[-1,40],[1,64],[3,80]]'&&saved.blocks[3].lines.join(',')==='65,74','exact arrangement and independent lines saved',saved);
  await at(47);
  check(await A.until(`return !document.querySelector('#pages .ak-now')&&dkSec.textContent.includes('Niet in het blad')`),'silent sheet during jam');
  await A.click('#dkSing');
  check(await A.until(`return !!document.querySelector('#sing .sg-l.nx')&&!document.querySelector('#sing .sg-l.on')`),'no sung line during jam');
  await at(68);
  check(await A.until(`return document.querySelector('.sg-l.on')?.dataset.i==='3'`),'singing follows second chorus');
  await A.click('[data-sg=close]');
  await A.click('#dkSec');
  check(await A.until(`return dkSec.textContent.includes('1:04')&&dkSec.textContent.includes('1:20')`),'loop targets the second occurrence',await A.text('#dkSec'));
  await A.click('#dkSec');
  await A.size(1440,900);
  await at(66);await A.click('#dkSing');await A.click('[data-sg=align]');await A.click('#sing [data-i="3"]');
  await A.click('[data-sg=save]');
  check(await A.until(ready),'session correction opens a review before saving',await A.ev('return document.getElementById("toast")?.textContent'));
  await te('save');
  check(await A.until(`return !document.querySelector('#timingEditor')`),'correction confirmed');
  await A.click('#dkAlign');
  await A.click('.te-history summary');
  check(await A.until(`return !!document.querySelector('[data-te=restore]')`),'earlier confirmed version can be reviewed');
  await te('restore');await select(3);
  check(await A.ev(`return document.querySelector('[data-line-time]').value==='65'`),'restoring the earlier timing changes only the draft');
  await te('cancel');await te('discard');
  const shared=await read(B);
  check(shared.rev>saved.rev && shared.blocks[3]?.lines?.[0]===66,'another member receives the correction',shared);
  const unchanged=(await call(B,'GET',sheet)).j;
  check(unchanged.body===original.body&&unchanged.rev===original.rev,'plain text and revision unchanged');
  await B.go(open);
  check(await B.until(ready)&&await B.ev(`return document.querySelectorAll('.te-block').length===5`),'second member reopens this performance');
  // A second chapter has its own clock. Open it through Opnames rather
  // than the Timing editor, audition the real proposal and undo one save.
  const second=await A.ev(UPLOAD('Tweede ronde',440)), other='/api/recordings/'+second;
  const raw=await A.until(`const r=await (await fetch('${other}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`,30000);
  const two=(await call(A,'PUT',other,{name:'Tweede ronde',day:'2026-12-17',rev:raw.rev,state:'draft',duration:92,
    chapters:[{start:0,end:92,song}],skips:[]})).j;
  await call(A,'POST',other+'/share',{band:true,rev:two.rev});
  const source='take:'+second+':'+two.chapters[0].id;
  const secondMap=async()=> (await call(A,'GET',timing)).j.items.find(x=>x.source===source);
  const firstKey='take:'+rec+':'+chapter;
  const action=name=>A.click('#dkReview [data-trial='+name+']');
  const cue=`document.querySelector('#dkReview .tr-line b')?.textContent`;
  const fits=`const el=document.querySelector('#dkReview [data-trial=save]');
    if(!el)return false;
    const r=el.getBoundingClientRect();
    return r.left>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.height>=44&&dkReview.scrollWidth<=dkReview.clientWidth+1&&el.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))`;
  if(ff){
    const proposal=await A.until(`const r=await (await fetch('${timing}')).json();return r.items.find(x=>x.source==='${source}')?.proposal`,20000);
    check(!!proposal,'second take is eligible for a local preview');
    await A.size(390,844);
    await A.go('/opnames/liedje/'+song);
    check(await A.until(`return document.querySelector('#rSongPane [data-newest-along]')?.dataset.gmee===${JSON.stringify(source.slice(5))}`),'newest take has a direct play-along action');
    await A.click('#rSongPane [data-newest-along]');
    check(await A.until(`return document.querySelector('#dkReview [data-trial=save]')&&plAudio.duration>91&&plAudio.paused&&!document.querySelector('#timingEditor')`),'preview prepares one chapter paused without editing the song');
    await at(proposal.blocks[0].lines[0]+.1);
    check(await A.until(`return ${cue}?.includes('stippen')`),'proposed verse is visible before saving');
    await at(proposal.blocks[1].lines[0]+.1);
    await A.click('#dkPlay');
    check(await A.until(`return !plAudio.paused && ${cue}?.includes('laatste halte') && document.querySelector('#pages .ak-singing')?.textContent.includes('laatste halte')`),'line follows the take into the chorus during playback');
    check(!(await secondMap()).rev,'listening has not changed the server clock');
    check(await A.until(fits),'proposal action visible without More at 390');
    await shot('take-trial-390');
    await action('save');
    check(await A.until(`return !!document.querySelector('#dkReview [data-trial=undo]')`),'one action saves the take');
    const heard=await secondMap();
    check(heard.rev===1&&JSON.stringify(heard.blocks)===JSON.stringify(proposal.blocks),'only the exact auditioned timing was saved');
    await action('undo');
    check(await A.until(`const a=(await (await fetch('${timing}')).json()).items.find(x=>x.source==='${source}');return a.rev===2&&!a.blocks.length`),'undo appends a guarded reset');
    check(!await A.ev(`return !!document.querySelector('#dkReview [data-trial=save]')`),'a reset is not automatically previewed again');
  }
  const install=async(p,a,blocks)=>call(p,'PUT',timing,{source:a.source,signature:a.signature,song_rev:a.song_rev,rev:a.rev,blocks});
  const alt=[{seq:0,start:4},{seq:1,start:18,lines:[20,24]},{seq:2,start:40},{seq:1,start:75,lines:[81,86]}];
  check((await install(A,await secondMap(),alt)).status===200,'longer second take has a later repeat');
  await A.size(1440,900);
  await A.go('/liedjes/'+song+'?meespelen='+rec+':'+chapter);
  check(await A.until(`return document.querySelector('#dkReview .tr-line')&&plAudio.duration>91`),'confirmed take opens from its own link');
  await at(67);
  check(await A.until(`return ${cue}?.includes('laatste halte')`),'first take is in its repeated chorus');
  const chooseTake=async key=>{
    await A.click('#dkSources');
    await A.ev(`document.querySelector('#dkTake [data-src="'+${JSON.stringify(key)}+'"]').click()`);
  };
  await chooseTake(source);
  check(await A.until(`return !plAudio.seeking&&plAudio.paused&&Math.abs(plAudio.currentTime-81)<.1&&${cue}?.includes('laatste halte')`),'switch lands at the later, second chorus and stays paused');
  await action('edit');
  await action('earlier');
  check(await A.ev(`return document.querySelector('#dkReview input').valueAsNumber===80.9`),'keyboard-accessible tenth-second adjustment');
  await change('#dkReview input',80.5);
  await A.ev(`document.querySelector('#dkReview input').dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await A.until(fits),'desktop can commit the corrected entrance');
  await shot('take-line-1440');
  await action('save');
  check(await A.until(`return !!document.querySelector('#dkReview [data-trial=undo]')`),'line change can be undone');
  const modified=await secondMap();
  check(modified.blocks[3].lines[0]===80.5&&modified.blocks[1].lines[0]===20&&(await read(A)).rev===shared.rev,'correction touches one occurrence of the chosen take');
  await chooseTake(firstKey);
  // A paused element can already expose its requested time while still
  // loading. Wait for the settled entrance before any subsequent seek.
  const snapshot=()=>A.ev(`return {time:plAudio.currentTime,state:plAudio.readyState,review:dkReview.innerText,section:dkSec.textContent}`);
  check(await A.until(`return plAudio.readyState>0&&!plAudio.seeking&&plAudio.paused&&Math.abs(plAudio.currentTime-66)<.1&&${cue}?.includes('laatste halte')`),'return resolves the first take again',await snapshot());
  check(await A.until(`return !plAudio.seeking && ${cue}?.includes('laatste halte') && !!document.querySelector('#dkReview [data-trial=edit]:enabled')`),'the returned chorus is ready to edit after the seek settles',await snapshot());
  await action('edit');await action('later');
  const concurrent=await install(B,shared,shared.blocks);
  check(concurrent.status===200,'another member saves before the local edit');
  await A.ev(`document.querySelector('#dkReview [data-trial=save]')?.click()`);
  check(await A.until(`return !!document.querySelector('#dkReview [data-trial=reload]')`)&&
    (await read(A)).rev===concurrent.j.rev,'live or stale response prevents overwrite');
  await action('reload');
  check(await A.until(`return ${cue}?.includes('laatste halte')&&!document.querySelector('#dkReview [data-trial=reload]')`),'reload latest timing explicitly');
  await B.go('/liedjes/'+song+'?meespelen='+source.slice(5));
  check(await B.until(`return !!document.querySelector('#dkReview .tr-line')&&plAudio.duration>91`),'a second listener opens the shared clock');
  await B.ev('plAudio.currentTime=83');
  check(await B.until(`return ${cue}?.includes('laatste halte')`),'the saved correction is audible to the band');
  check((await call(A,'POST',other+'/share',{band:false})).status===200,'uploader withdraws the second recording');
  check(await B.until(`return !document.querySelector('#dkReview .tr-line')&&!document.querySelector('#pages .ak-singing')`),'withdrawal clears the live cue and controls');
  check(!(await call(B,'GET',timing)).j.items.some(a=>a.source===source),'withdrawn timing no longer reaches another account');

  // The status save finishes after the musician has already taken the stage.
  await A.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({edit:false,prev:true}))");
  const member=(await call(A,'GET','/api/me')).j;
  for(const [w,h] of [[390,844],[1440,900]]){
    await A.size(w,h);
    const chart=(await call(A,'POST','/api/songs',{body:'Title: Avondbrug\n\n[Intro]\nBas:\nG|-----|\nD|-----|\nA|-3---|\nE|-----|\n\n[Vers]\nC      G\nDe brug gaat open\n'})).j;
    const roles='/api/songroles/'+chart.id,lineup=(await call(A,'GET',roles)).j;
    await call(A,'PUT',roles,{key:'',base:lineup.base,part:{label:'Gitaar',instrument:'gitaar',cue:'',players:[{id:member.id}],state:'assigned'}});
    await A.go('/liedjes/'+chart.id);
    check(await A.until("return document.querySelector('#pages [data-showparts]')?.textContent.includes('Bas')"),'the guitarist hides the bass-only intro at '+w);
    await A.ev(`const submit=window.fetch;window.fetch=async (u,o)=>{
      if(o?.method==='PATCH'&&String(u).endsWith('/api/songs/${chart.id}'))await new Promise(r=>window.finishStatus=r);
      return submit(u,o)}`);
    await A.click(w===390?'#vSongs .objhead [data-objchip]':'#sState');
    await A.click('.smenu [data-status=klaar]');
    await A.click('#sStage');
    check(await A.until("return !stage.hidden && stage.innerText.includes('De brug') && !!window.finishStatus"),'the next verse is on stage before the save finishes at '+w);
    await A.ev('finishStatus()');
    check(await A.until("return sState.dataset.v==='klaar'"),'the save finishes on stage at '+w);
    await shot('stage-hidden-'+w);
    check(await A.ev(`return [...stage.querySelectorAll('[data-sec="Intro"]')].every(e=>!e.offsetWidth||e.innerText.includes('Bas verborgen'))`),
      'no bare heading remains for the hidden part at '+w);
    check(await A.ev("return !document.getElementById('toast').offsetWidth"),'the status notice stays off the stage at '+w);
    await A.click('#stageX');
    check(await A.until("return !!document.querySelector('#toast .undo')?.offsetWidth"),'the held undo action is available on returning to the sheet at '+w);
  }
  // W88: the guitarist's phone hides the drum lane of a verse; its chip stays inside the section head,
  // so the first line below stays readable. 360, 390 and 1440, light and dark.
  {
    const chart=(await call(A,'POST','/api/songs',{body:'Title: Kade\n\n[Couplet 1] zacht\nDrums: groove\nHH|x-x-x-x-|\nBD|o---o---|\nC      G\nDe kade is leeg\nAm     F\nhet water staat stil\n\n[Refrein] luid\nF      G\nwe wachten op de boot\n'})).j;
    const roles='/api/songroles/'+chart.id,lineup=(await call(A,'GET',roles)).j;
    await call(A,'PUT',roles,{key:'',base:lineup.base,part:{label:'Gitaar',instrument:'gitaar',cue:'',players:[{id:member.id}],state:'assigned'}});
    const scheme=on=>A.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:on?'dark':'light'}]});
    // The chip's invisible 44 px hit area (::after) overflows the head without taking layout space: the growth is measured without it.
    const CHIP=`const c=document.querySelector('#pages [data-showparts]'),h=c?.closest('.ak-sh'),n=h?.nextElementSibling;if(!c||!n)return null;
      const off=document.createElement('style');off.textContent='.ak-showparts::after{display:none!important}';document.head.append(off);
      try{
      const cr=c.getBoundingClientRect(),hr=h.getBoundingClientRect(),nr=n.getBoundingClientRect(),t=document.createRange();t.selectNodeContents(h.firstChild);const tr=t.getBoundingClientRect();
      const plain=[...document.querySelectorAll('#pages .ak-sh')].find(x=>!x.querySelector('[data-showparts]'));
      return {text:c.textContent,chip:[cr.top,cr.bottom],head:[hr.top,hr.bottom],name:[tr.top,tr.bottom],next:nr.top,grow:h.scrollHeight-h.clientHeight,plain:plain?plain.scrollHeight-plain.clientHeight:0}
      }finally{off.remove()}`;
    // The full target: a 44×44 square around the chip's centre (sampled every 4 px) takes the chip's taps, except where a
    // neighbour's own control (a chord, a grip, a cue's button, a kanttekening) lies: those stay on top of the hit area.
    const TAP=`const c=document.querySelector('#pages [data-showparts]');if(!c)return null;c.scrollIntoView({block:'center'});const r=c.getBoundingClientRect(),x0=r.left+r.width/2-22,y0=r.top+r.height/2-22;let miss=[],kept=0;
      for(let y=0;y<=44;y+=4)for(let x=0;x<=44;x+=4){const px=x0+Math.min(x,43),py=y0+Math.min(y,43),e=document.elementFromPoint(px,py);if(e&&c.contains(e))continue;
        if(e?.closest('.ak-c[data-c],[data-sym],.ak-patchadd,.ak-kd,.ak-kc')){kept++;continue}miss.push([Math.round(px-x0),Math.round(py-y0),e?.className||e?.tagName])}
      return {w:Math.round(r.width),h:Math.round(r.height),miss:miss.slice(0,6),n:miss.length,kept}`;
    for(const [w,h] of [[360,780],[390,844],[1440,900]]){
      await A.size(w,h);
      await A.go('/liedjes/'+chart.id);
      check(await A.until("return /Drums/.test(document.querySelector('#pages [data-showparts]')?.textContent||'')"),'the guitarist sees Drums verborgen on the verse at '+w);
      await sleep(200);
      const r=await A.ev(CHIP);
      check(!!r&&r.chip[0]>=r.head[0]-1&&r.chip[1]<=r.head[1]+1&&r.grow<=r.plain+1,'the hidden-lane chip fits inside its section head (the head grows no more than one with a remark and no chip) at '+w,r);
      check(!!r&&r.name[1]<=r.next+1&&r.chip[1]<=r.next+1,'the section name and the chip stay above the first line at '+w,r);
      const tap=await A.ev(TAP);
      check(!!tap&&tap.n===0,'the chip takes a 44×44 tap around its centre (neighbouring controls stay on top) though it shows at the size of the name at '+w,tap);
      for(const on of [false,true]){await scheme(on);await sleep(250);await shot(`w88-chip-${w}${on?'-dark':''}`)}
      await scheme(false);
    }
  }
} catch(e){finish(e)}
finish();
