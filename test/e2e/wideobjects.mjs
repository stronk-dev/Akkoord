// An open object with its contextual panel, a floating recording or both.
// Read actual layout and hit targets, including the space behind the player.
// The demo server is disposable. Screenshots and numeric evidence stay local.
import { mkdirSync, writeFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';
import { sources } from './song-actions.mjs';

const [base, invite, bin, db] = process.argv.slice(2);
const dir = process.env.E2E_SHOTS;
if (dir) mkdirSync(dir, {recursive:true});
const widths = [[1366,768],[1440,900],[1536,864],[1920,1080],[390,844],[360,800],[320,740]];
const output = { frames:[], returns:[] };
const save = () => { if (dir) writeFileSync(dir+'/wideobjects.json',JSON.stringify(output)) };
const paint = async p => p.ev(`await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))))`);

async function seed(p) {
  const d = await seedDemo(p,base,invite,bin,db);
  const api = (path, body, method = body === undefined ? 'GET' : 'POST') => p.ev(`
    for(let attempt=0;;attempt++) {
    const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body))}});
    if(r.status===429&&attempt<2&&'${path}'.endsWith('/messages')){
      await new Promise(resolve=>setTimeout(resolve,Number(r.headers.get('Retry-After')||5)*1000));
      continue;
    }
    if(!r.ok)throw Error('${method} ${path} '+r.status+' '+await r.text());
    return r.json().catch(()=>null)}`);
  const takes = (await api('/api/recordings')).filter(x=>x.take);
  const songs = Object.values(d.ids);
  const example = [];
  // Build enough genuine rows that Back has a nonzero offset to restore.
  for(let i=0;i<18;i++) {
    const n=i+1, day=new Date(Date.now()+(26+i*2)*86400000).toISOString().slice(0,10);
    const song = (await api('/api/songs',{body:`Title: Avond bij de kade ${n}\nArtist: De Demoband\n\n`+
      Array.from({length:i===17?20:1},(_,j)=>`[Deel ${j+1}]\nC      G      Am\nSamen naar de kade\nF           G       C\nMorgen is de haven stil\n`).join('\n')})).id;
    const items = Array.from({length:i===17?38:1},(_,j)=>({song:j? songs[(j-1)%songs.length]:song}));
    const set = (await api('/api/setlists',{name:`Zondag in het park ${n}`,date:day,place:'Muziektuin',items})).id;
    const event = (await api('/api/planner/events',{day,part:'avond',kind:'repetitie',start:'20:00',state:'bevestigd',place:'Muziektuin',setlist:set})).id;
    example.push({song,set,event});
  }
  const scenarios = [example[0],{song:d.song,set:d.set,event:d.rehearsal},example.at(-1)];
  for(const [i,s] of scenarios.entries()){
    s.density=['sparse','typical','busy'][i];
    s.take=takes[i].id;
    if(i===0)continue;
    const n=i===1?3:16;
    await api('/api/agenda/'+s.event,{rev:0,items:Array.from({length:n},(_,j)=>({id:'line'+j,song:songs[j%songs.length],section:'Deel '+(j+1)}))},'PUT');
    const {id} = await api('/api/recordings/'+s.take+'/conv',{});
    for(let j=0;j<n;j++)await api('/api/convs/'+id+'/messages',{text:`Inzet ${j+1} · Bas en gitaar tegelijk na de rust.`,at:j+1});
  }
  return {d, scenarios, takes};
}

const objects = {
  song: { path:'liedjes', target:'#vSongs.active.has-song #pages .ak-b', body:'.song', pane:'#pages', rows:'#pages .ak-ly', panel:'#inspB #sRecs' },
  take: { path:'opnames', target:'#vRec.active #rnRec #rCanvas', body:'.recm', pane:'.recm', rows:'#rnRec .rwave,#rCms .rcms>li', panel:'#inspB .ntl' },
  event: { path:'afspraak', target:'#vAfspraak.active [data-b=overleg] [data-topic]', body:'.afwrap', pane:'#vAfspraak', rows:'#afPanel .afb:not(:empty)', panel:'#inspB .tknew' },
  set: { path:'setlijsten', target:'#vSets.active #lItems [data-i]', body:'#lMain', pane:'.setl', rows:'#lItems>li[data-i],#lItems>li.lset', panel:'#inspB [data-topic]' },
};
async function navigate(p,path,target) {
  await p.ev(`history.pushState(null,'',${JSON.stringify(path)});dispatchEvent(new PopStateEvent('popstate'))`);
  if(!await p.until(`return location.pathname.endsWith(${JSON.stringify(path.split('?')[0])})&&!!document.querySelector(${JSON.stringify(target)})?.offsetWidth`)){
    throw Error('Missing '+target+' at '+path);
  }
  await paint(p);
}
async function inspector(p,key) {
  if(key==='song') await sources(p);
  // A take has inline timed comments, no dedicated inspector. Open the
  // notification panel through the visible desktop bell before resizing it.
  else {
    if(key==='set'&&await p.ev(`return document.getElementById('lOptions').hidden`))await p.click('#lMain [data-a=options]');
    const open=({take:'#noticeBtn',event:objects.event.target,set:'#lMain [data-a=discuss]'})[key];
    if(!await p.ev(`return !!document.querySelector('${open}')?.offsetWidth`))throw Error('Missing action '+open);
    await p.click(open);
  }
  if(!await p.until(`return !!document.querySelector(${JSON.stringify(objects[key].panel)})?.offsetWidth`))
    throw Error('Missing inspector for '+key);
}

// The player floats, so subtract its intersection from the working surface
// rather than charging the complete pane for the height of a partial dock.
function measure(o) {
  const q = s=>document.querySelector(s), box=e=>e?.offsetWidth?e.getBoundingClientRect():null;
  const xy = r=>r&&[r.left,r.top,r.width,r.height].map(Math.round);
  const clip = (r,s) => {
    if(!r||!s)return null;
    const x=Math.max(r.x,s.x),y=Math.max(r.y,s.y);
    return new DOMRect(x,y,Math.max(0,Math.min(r.right,s.right)-x), Math.max(0,Math.min(r.bottom,s.bottom)-y));
  };
  const area = r=>r?r.width*r.height:0;
  const view=q('.view.active'), body=view.querySelector(o.body), pane=view.matches(o.pane)?view:view.querySelector(o.pane), panel=box(q('#insp')), mini=box(q('#recMini')), full=box(q('#recNow'));
  const player=full||mini, rail=box(q('nav.rail')), bar=box(view.querySelector('.objhead')), screen=new DOMRect(0,0,innerWidth,innerHeight);
  const surface=clip(clip(box(pane),box(view)),screen);
  surface.width = Math.min(surface.width,pane.clientWidth);
  const hidden = clip(player,surface);
  const modal = !!q('#insp[aria-modal=true]:not([hidden])');
  const complete = r=>r&&area(r)>0&&area(clip(r,surface))>=area(r)-1&&!area(clip(r,player))&&!area(clip(r,bar))&&!modal;
  const hit = el=>{
    const r=box(el);
    if(!r)return false;
    return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  };
  const rows=[...document.querySelectorAll(o.rows)].map(box).filter(Boolean);
  const controls=[...body.querySelectorAll('button:not(:disabled),a[href],select,input')].filter(e=>box(e));
  const use=controls.filter(hit);
  const bottom=Math.max(surface.top,...rows.map(r=>r.bottom));
  const start=Math.min(surface.right,...rows.map(r=>r.left)), end=Math.max(surface.left,...rows.map(r=>r.right));
  return {
    shell:xy(box(view)),rail:xy(rail),bar:xy(bar),list:xy(box(view.querySelector('.slist,#rLib'))),body:xy(box(body)),pane:xy(surface),
    scrollbar:pane.offsetWidth-pane.clientWidth,scroll:pane.scrollTop,range:pane.scrollHeight-pane.clientHeight,
    inspector:xy(panel),modal,mini:xy(mini),expanded:xy(full),covered:Math.round(area(hidden)),usableArea:modal?0:Math.round(area(surface)-area(hidden)-area(clip(bar,surface))),
    dockPanel:Math.round(area(clip(player,panel))),dockRail:Math.round(area(clip(player,rail))),
    dockVisible:player?!![...q(full?'#recNow':'#recMini').querySelectorAll('button')].some(hit):null,
    closePanel:panel?hit(q('#inspX')):null,
    dockActions:full?[...q('#recNow').querySelectorAll('.np-wave,.np-ctl button,.np-h button')].filter(e=>box(e)).every(hit):null,
    dockOverflow:full?q('#recNow').scrollWidth-q('#recNow').clientWidth:null,
    notePairs:[...body.querySelectorAll('.jlinks+.rnote')].filter(e=>Math.abs(box(e)?.y-box(e.previousElementSibling)?.y)<4).length,
    left:rows.length?Math.round(start-surface.x):null,right:rows.length?Math.round(surface.right-end):null,
    below:rows.length?Math.max(0,Math.round(surface.bottom-bottom)):null,
    first:xy(rows[0]),last:xy(rows.at(-1)),count:rows.length,visible:rows.filter(complete).length,actions:controls.length,usable:use.length,
    overflow:Math.max(0,view.scrollWidth-view.clientWidth,document.scrollingElement.scrollWidth-innerWidth),
    firstAction:xy(box(use[0])),lastAction:xy(box(use.at(-1))),
  };
}

async function frames(p,scenario,key,dock,panel) {
  const o=objects[key];
  await p.size(1440,900);
  await paint(p);
  if(panel)await inspector(p,key);
  for (const [width,height] of widths) {
    await p.size(width,height);
    await paint(p);
    if(dock==='expanded'&&await p.ev("return !recNow.offsetWidth&&!!recMini.offsetWidth")){
      await p.click('#recMini [data-m=expand]');
      await sleep(220);
    }
    const label=`${key}-${scenario.density}-${dock}-${panel?'panel':'plain'}-${width}`;
    const run=`return (${measure.toString()})(${JSON.stringify(o)})`;
    const early=await p.ev(run);
    // The set curve refits 150 ms after resize.
    if(key==='set'||key==='song')await sleep(175);
    await paint(p);
    const data=await p.ev(run);
    const frame={key,density:scenario.density,dock,panel,width,height,...data,
      settle:early.pane.map((x,i)=>data.pane[i]-x),firstShift:early.first&&data.first?.map((x,i)=>x-early.first[i])};
    output.frames.push(frame);
    const visible=dock==='none'?!data.mini&&!data.expanded:dock==='mini'?!!data.mini&&!data.expanded:!!data.expanded;
    check(!!data.count&&!!data.inspector===panel&&visible,label+' has the intended content and tools',frame);
    check(data.overflow<=1&&data.closePanel!==false&&data.dockVisible!==false,label+' fits and preserves player and inspector controls');
    if(width>=1366&&dock==='expanded'){
      check(data.dockActions&&data.dockOverflow<=1&&data.dockRail===0&&data.dockPanel===0&&data.expanded[3]<height*.4,
        label+' transport and timeline stay reachable beside the panel, leaving most of the detail in view',data);
    }
    if(width===1440&&!panel&&scenario.density==='typical'&&dock==='none'){
      if(key==='event')check(data.notePairs>=2,'practice actions and notes share a line on wide programmes',data);
      if(key==='set')check(data.visible>=7,'a wide set shows at least seven ordered entries (songs, breaks and E89 set lines)',data);
    }
    if(dir&&((width===1440||width===390)&&scenario.density==='typical'||panel&&dock==='expanded'&&scenario.density==='busy'&&[1366,1920,320].includes(width))) {
      frame.shot='wideobject-'+label+'.png';
      await p.shot(dir+'/'+frame.shot);
    }
  }
  if(panel)await p.click('#inspX');
  save();
}

async function startPlayer(p,d) {
  await p.size(1440,900);
  await navigate(p,'/liedjes/'+d.song,objects.song.target);
  await sources(p);
  const play='#sRecs [data-rp]';
  // The list draws after five requests; on a busy runner it can miss the
  // first wait, or a settling route closes the inspector: open it once more.
  if(!await p.until(`return !!document.querySelector('${play}')?.offsetWidth`,12000)){
    const seen=await p.ev(`const b=document.querySelector('#sRecs');return {open:!!b?.offsetWidth,path:location.pathname,text:(b?.innerText||'').slice(0,300)}`).catch(e=>String(e));
    console.log('startPlayer: no play button yet',JSON.stringify(seen));
    await p.ev(`document.querySelector('#inspX')?.click()`).catch(()=>{});
    await sources(p);
    if(!await p.until(`return !!document.querySelector('${play}')?.offsetWidth`,12000))
      throw Error('Missing playable recording '+JSON.stringify(await p.ev(`const b=document.querySelector('#sRecs');return {open:!!b?.offsetWidth,path:location.pathname,text:(b?.innerText||'').slice(0,300)}`).catch(e=>String(e))));
  }
  await p.send('Runtime.evaluate',{expression:`document.querySelector('${play}').click()`,userGesture:true});
  if(!await p.until('return !recAudio.paused&&!!recMini.offsetWidth'))throw Error('Recording did not start');
  await p.click('#recMini [data-m=play]');
  if(!await p.until('return recAudio.paused&&!!recMini.offsetWidth'))throw Error('Mini did not pause');
  if(await p.ev('return !insp.hidden'))await p.click('#inspX');
}

// A separate list visit through the actual row, including the browser Back
// action. Record both y and scrollTop so a short list cannot fake a deep visit.
async function backToRow(p,key,from,selector,width) {
  await navigate(p,from,selector);
  const read=`const choices=[...document.querySelectorAll('${selector}')].filter(x=>x.offsetWidth);
    const el=choices[Math.floor(choices.length*.72)];if(!el)return null;
    let box=el.parentElement;
    while(box&&!(box.scrollHeight>box.clientHeight+1&&/auto|scroll/.test(getComputedStyle(box).overflowY)))box=box.parentElement;
    const point=()=>{const r=el.getBoundingClientRect();return {x:Math.round(r.x+r.width*.5),y:Math.round(r.y+r.height*.5),top:box?.scrollTop||0,
      name:box?.id||box?.className||'',index:choices.indexOf(el),count:choices.length,hit:el.contains(document.elementFromPoint(r.x+r.width*.5,r.y+r.height*.5))}};`;
  await p.ev(read+`el.scrollIntoView({block:'center',behavior:'instant'})`);
  await paint(p);
  const before=await p.ev(read+'return point()');
  if(!before?.hit)throw Error('Row unavailable '+key+' '+width+' '+JSON.stringify(before));
  for(const type of ['mousePressed','mouseReleased'])await p.send('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,x:before.x,y:before.y});
  if(!await p.until(`return !!document.querySelector(${JSON.stringify(objects[key].target)})?.offsetWidth&&!location.pathname.endsWith('${from.split('?')[0]}')`))
    throw Error('Row did not open '+key+' at '+width+' '+await p.ev('return location.pathname'));
  const detail=await p.ev('return location.pathname');
  await p.ev('history.back()');
  if(!await p.until(`return location.pathname.endsWith('${from.split('?')[0]}')&&!!document.querySelector('${selector}')?.offsetWidth`))
    throw Error('Back did not return '+key+' at '+width);
  await sleep(225);
  const after=await p.ev(read+'return point()');
  const r={key,width,from,detail,before,after};
  output.returns.push(r);
  check(before.count===after?.count&&detail!==from,width+' '+key+' returns to the original list',r);
  check(after?.hit&&Math.abs(after.y-before.y)<=1&&after.index===before.index,width+' '+key+' returns to the selected row at the original position',r);
  save();
}

try {
  const p=await page(base);
  await p.size(1440,900);
  const {d,scenarios,takes}=await seed(p);
  await p.go('/liedjes');
  for(const dock of ['none','mini','expanded']){
    if(dock==='mini')await startPlayer(p,d);
    for(const s of scenarios)for(const [key,o] of Object.entries(objects)){
      await p.size(1440,900);
      await navigate(p,'/'+o.path+'/'+s[key],o.target);
      for(const open of [false,true])await frames(p,s,key,dock,open);
    }
  }
  await p.go('/liedjes');
  const take=takes[0];
  // The take's Sessie pill: its night page with its publisher's group (I09: a plain night link lands on the evening).
  const night=`/opnames/sessie/n${take.day}_${take.part||''}_${take.event||0}`+(take.batch?`?groep=${take.batch}`:'');
  const takeRows='#rnTakes .rl-t .rl-tn';
  for(const [w,h] of widths){
    await p.size(w,h);
    for(const [key,path,rows] of [
      ['song','/liedjes','#sList li button[data-k]'],
      ['set','/setlijsten','#lList li button[data-id]'],
      ['event','/agenda','#agList .agwhen'],
      ['take',night,takeRows],
    ]) {
      try { await backToRow(p,key,path,rows,w) }
      catch(e) { check(false,e.message) }
    }
  }
  check(output.frames.length===504&&output.returns.length===28,'all widths, object sizes, dock and inspector combinations and list returns');
} catch(e){check(false,'exception '+(e.stack||String(e)))}
finally {save();finish()}
