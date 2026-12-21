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
  await at(68);await te('preview');
  check(await A.until(`return document.querySelector('.te-preview [data-pass="3"].active [data-from].active')?.textContent.includes('laatste halte')`),'preview follows the repeated section and line');
  check(!(await read(A)).rev,'preview writes nothing');
  await shot('timing-preview-390');
  await te('save');
  check(await A.until(`return !document.querySelector('#timingEditor')&&dkTiming.textContent.includes('Anna')`),'save updates the selected take',await A.ev('return document.querySelector(".te-notice")?.textContent'));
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
  const B=await newPage(BASE);await B.join(INV2,'Bob');
  const shared=await read(B);
  check(shared.rev>saved.rev && shared.blocks[3]?.lines?.[0]===66,'another member receives the correction',shared);
  const unchanged=(await call(B,'GET',sheet)).j;
  check(unchanged.body===original.body&&unchanged.rev===original.rev,'plain text and revision unchanged');
  await B.go(open);
  check(await B.until(ready)&&await B.ev(`return document.querySelectorAll('.te-block').length===5`),'second member reopens this performance');
} catch(e){finish(e)}
finish();
