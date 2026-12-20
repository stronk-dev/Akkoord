// Plan a rehearsal from a gig and the user's private backlog. Check the
// resulting agenda from another membership and exercise real pointer input.
import { mkdir } from 'node:fs/promises';
import { page, check, finish, sleep } from './cdp.mjs';
const [base,one,two]=process.argv.slice(2);
const day=n=>{
  const d=new Date(Date.now()+n*86400000);
  return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
};
const call=(p,path,body,method=body?'POST':'GET')=>p.ev(`const r=await fetch("${path}",{method:"${method}",headers:{"X-Akkoord":"1","Content-Type":"application/json"},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});
  if(!r.ok)throw new Error(r.status+' '+await r.text());return await r.json()`);
const d='.rTool[open] ';
const choice=i=>d+'.rtChoice input[value="'+i+'"]';
const seen=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})`);
const images=process.env.REHEARSE_SHOTS;
async function shots(p,name) {
  for(const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h); await sleep(120);
    check(await p.ev(`const dialog=document.querySelector('.rTool[open]');
      const main=dialog||document.querySelector('#vRec.active.session-view .recm')||document.querySelector('#vAfspraak.active'); // the rehearsal opens on its appointment page (K47, K27)
      if(!main||!main.clientHeight)return false;
      if(!dialog){
        const top=main.scrollTop;
        main.scrollTop=main.scrollHeight;
        const end=main.querySelector('#vReh.active .rwrap')?.getBoundingClientRect().bottom;
        main.scrollTop=top;
        if(!end||end>main.getBoundingClientRect().bottom+1)return false;
      }
      const r=main.getBoundingClientRect();
      return r.top>=-1&&r.bottom<=innerHeight+1&&r.left>=-1&&r.right<=innerWidth+1&&[main,...main.querySelectorAll('.rtBody,.rtChoice,.rtOrder li,#vReh,.ritem')].every(e=>e.scrollWidth<=e.clientWidth+1)`),name+' fits '+w);
    if(images)await p.shot(images+'/'+name+'-'+w+'.png');
  }
}
async function drag(p,target,touch) {
  const x=await p.ev(`return [...document.querySelectorAll('.rtOrder .rtGrab')].map(e=>{const r=e.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})`);
  if(touch){
    await p.send('Emulation.setTouchEmulationEnabled',{enabled:true});
    for(const [type,touchPoints] of [['touchStart',[x[0]]],['touchMove',[x[target]]],['touchEnd',[]]]){
      await p.send('Input.dispatchTouchEvent',{type,touchPoints});
      await sleep(70);
    }
    await p.send('Emulation.setTouchEmulationEnabled',{enabled:false});
  }else{
    for(const [type,i] of [['mousePressed',0],['mouseMoved',target],['mouseReleased',target]]){
      await p.send('Input.dispatchMouseEvent',{type,...x[i],button:'left',buttons:type==='mouseReleased'?0:1,clickCount:1});
      await sleep(70);
    }
  }
}

try {
  if(images)await mkdir(images,{recursive:true});
  const a=await page(base),b=await page(base);
  await a.join(one,'Anna');await b.join(two,'Bas');
  const song=async title=>(await call(a,'/api/songs',{body:'Title: '+title+'\n[Refrein]\nG     D\nla la\n'})).id;
  const intro=await song('Eerste licht'),last=await song('Laatste trein naar zee'),skip=await song('Overslaan');
  const event=(n,kind='repetitie',setlist)=>call(a,'/api/planner/events',{day:day(n),part:'avond',kind,setlist});
  const first=(await event(1)).id,next=(await event(5)).id;
  const path='/api/agenda/'+first;
  await call(a,'/api/practice/work',{song:last,section:'Refrein',note:'mijn geheime notitie',part:'role:bas',part_label:'Geheime bas'});
  await a.go('/repetitie/'+first);
  await a.click('[data-a=suggest]');
  check(await seen(a,choice(0))&&await a.ev(`return document.querySelectorAll('.rtChoice').length===1&&document.querySelector('.rtBody').textContent.includes('Geen komend optreden')`),'no set: private work remains available');
  await a.click(d+'header button');
  check((await call(b,path)).items.length===0,'cancel leaves no agenda');
  const set=(await call(a,'/api/setlists',{name:'Op de kade',items:[{song:intro},{song:skip},{break:true},{song:intro},{song:last}]})).id;
  await event(9,'optreden',set);
  await a.click('[data-a=suggest]');
  check(await seen(a,choice(4))&&await a.ev(`return document.querySelector('.rTool footer button').disabled&&!document.querySelector('.rtChoice input:checked')`),'both occurrences previewed and nothing preselected');
  for(const i of [0,2,4])await a.click(choice(i));
  await shots(a,'suggestions');
  await a.click(d+'footer button');
  const three=await a.until(`const j=await(await fetch('${path}')).json();return j.items.length===3&&j`);
  check(three&&three.items.map(i=>i.song).join()===[intro,intro,last].join()&&three.items[2].section==='Refrein','only selected occurrences and section added',three);
  const [x,y,z]=three.items.map(it=>it.id);
  const shared=(await call(b,path)).items;
  check(x!==y&&shared.every(i=>Object.keys(i).every(k=>['id','song','section'].includes(k))),'only fresh ids, song and section shared with the second member',shared);
  check(!(await call(b,'/api/practice')).work.length,'other member has no practice goals');
  await a.click('[data-a=suggest]');
  check(await seen(a,choice(4)+':disabled')&&await a.ev(`return document.querySelectorAll('.rtChoice input:disabled').length===3`),'reopening recognises the exact repeat count');
  await a.click(d+'header button');
  await a.click('.ritem[data-id="'+x+'"] [data-a=now]');
  await a.until(`return (await(await fetch('${path}')).json()).current==='${x}'`);
  await shots(a,'agenda');
  const currentRow='.ritem[data-id="'+x+'"]';
  check(await a.ev(`return !document.querySelector('${currentRow} [data-a=now]') && document.querySelector('${currentRow} .rctl').hidden`),'active row leaves Stop to the sticky player and hides editing tools');
  await a.click(currentRow+' [data-a=configure]');
  await shots(a,'agenda-edit');
  await a.click(currentRow+' [data-a=configure]');
  await a.click('[data-a=order]');
  await shots(a,'order');
  const ordered=ids=>a.until(`const j=await(await fetch('${path}')).json();return j.current==='${x}'&&j.items.map(i=>i.id).join()==='${ids.join()}'`);
  await drag(a,2,true);
  check(await ordered([y,z,x]),'touch reorder keeps the current occurrence');
  await a.size(1440,900);
  await drag(a,1,false);
  check(await ordered([z,y,x]),'mouse reorders identical songs by occurrence');
  await a.ev(`document.querySelector('.rtGrab').focus()`);
  // The next PUT races an insertion from B. Real 409 and retry.
  await a.ev(`window.originalFetch=window.fetch;window.fetch=async (url,opt)=>{
    if(opt?.method==='PUT'&&String(url).endsWith('${path}')){
      window.fetch=window.originalFetch;
      await new Promise(resolve=>window.release=resolve);
      const result=await window.originalFetch(url,opt);window.putStatus=result.status;return result;
    }
    return window.originalFetch(url,opt);
  }`);
  await a.send('Input.dispatchKeyEvent',{type:'rawKeyDown',key:'End',code:'End',windowsVirtualKeyCode:35});
  await a.send('Input.dispatchKeyEvent',{type:'keyUp',key:'End',code:'End',windowsVirtualKeyCode:35});
  check(await a.until(`return !!window.release`),'keyboard End submits a move');
  const prev=await call(b,path);
  await call(b,path,{rev:prev.rev,current:prev.current,started:prev.started,items:[{id:'peer',topic:'Inspelen'},...prev.items]},'PUT');
  await a.ev('window.release()');
  check(await ordered(['peer',y,x,z])&&await a.ev('return window.putStatus===409'),'conflicting insertion preserved and moved relative to the intended anchor');
  check(await a.until(`return document.activeElement.closest('li')?.dataset.id==='${z}'&&document.querySelectorAll('.rtOrder li').length===4`),'focus remains on the moved occurrence');
  const updated=await call(b,path);
  await call(b,path,{rev:updated.rev,current:x,started:updated.started,items:updated.items.map(i=>i.id===z?{...i,minutes:12}:i)},'PUT');
  check(await a.until(`return document.activeElement.closest('li')?.dataset.id==='${z}'&&document.activeElement.closest('li').textContent.includes('12 min')`),'live update retains keyboard focus');
  await a.click(d+'header button');
  await a.click('.ritem[data-id="peer"] [data-a=configure]');
  check(await a.ev(`return !!document.querySelector('.ritem[data-id="peer"] [data-a=down]')?.offsetWidth`),'individual move buttons available under edit');
  await a.click('.ritem[data-id="peer"] [data-a=down]');
  check(await ordered([y,'peer',x,z]),'fallback arrow preserves current id');
  await a.ev(`document.getElementById('rSum').open=true`);
  await a.click('#rSum [data-a=carry]');
  check(await a.until(`const j=await(await fetch('/api/agenda/${next}')).json();return j.items.length===4&&j.items.every(i=>i.from===${first}&&!['${x}','${y}','${z}','peer'].includes(i.id))&&j.items[0].song===${intro}&&j.items[2].song===${intro}`),'carry preserves both repeats in the new order with fresh ids');
  check(await a.until(`const j=await(await fetch('${path}')).json();return j.items.every(i=>i.moved===${next})&&!j.current`),'source marked only after carrying the items');
  const linked=(await event(12,'repetitie',set)).id;
  await a.go('/repetitie/'+linked);
  check(await seen(a,'[data-a=from-set]')&&!(await call(b,'/api/agenda/'+linked)).items.length,'linked agenda starts empty');
  await shots(a,'linked');
  await a.click('[data-a=from-set]');
  check(await a.until(`const j=await(await fetch('/api/agenda/${linked}')).json();return j.items.map(i=>i.song).join()==='${[intro,skip,intro,last].join()}' && new Set(j.items.map(i=>i.id)).size===4&&!document.querySelector('[data-a=from-set]')`),'one action keeps repeated songs, skips breaks and cannot add twice');
  finish();
} catch(e){finish(e)}
