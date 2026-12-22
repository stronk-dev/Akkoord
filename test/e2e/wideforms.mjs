// Real settings jumps, administration sections and role-specific starting pages.
// Keep geometry only. Do not retain field values or the text of account rows.
import { execFileSync } from 'node:child_process';
import { mkdirSync,writeFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
const [base, invite, second, bin, db] = process.argv.slice(2);
const dir = process.env.E2E_SHOTS;
if (dir) mkdirSync(dir,{recursive:true});
const widths = [[1366,768],[1440,900],[1536,864],[1920,1080],[390,844],[360,800],[320,740]];
const frames = [];
const save = () => { if(dir)writeFileSync(dir+'/wideforms.json',JSON.stringify(frames)) };
const paint = async p => p.ev('await document.fonts.ready; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const visible = (p,selector) => p.ev(`return !!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`);
const wait = async (p,selector) => {
  if(!await p.until(`return !!document.querySelector(${JSON.stringify(selector)})?.offsetWidth`))
    throw Error('Missing '+selector+' at '+await p.ev('return location.pathname'));
};
const click = async (p,sel) => {
  await wait(p,sel);
  await p.ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'nearest',behavior:'instant'})`);
  await p.click(sel);
};

function measure(selector){
  const view=document.querySelector('.view.active'), body=document.querySelector(selector);
  const showing=e=>!!e?.offsetWidth&&getComputedStyle(e).visibility!=='hidden';
  const all=(root,sel)=>[...root.querySelectorAll(sel)].filter(showing);
  const rect=e=>showing(e)?e.getBoundingClientRect():null;
  const xy=r=>r&&[r.left,r.top,r.width,r.height].map(Math.round);
  const pane=rect(view), content=rect(body);
  const tabs=all(view,'#ikTabs,.admtabs,.admSelect')[0];
  const rows=all(body,'.srow,.admrow,.admcard,.admpanel>section,.admpanel>details,.trow,.tile,.ikrow');
  const controls=all(body,'input:not([type=hidden]),textarea,select,button,a[href],.sw').filter(e=>e.offsetWidth>2);
  const fields=controls.map(e=>({id:e.id||e.name||e.dataset.unfold||e.dataset.jump||e.dataset.tab||null,
    type:e.type||e.tagName,box:xy(rect(e)),label:xy(rect(e.closest('label')))}));
  const inside=r=>r.left>=pane.left-1&&r.right<=pane.right+1&&r.top>=pane.top-1&&r.bottom<=pane.bottom+1;
  const usable=e=>{
    const r=rect(e);
    return inside(r)&&e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
  };
  return {
    shell:xy(pane), rail:xy(rect(document.querySelector('nav.rail'))), inner:xy(rect(all(view,'#ikJump,.admsubs')[0])),
    tabs:xy(rect(tabs)), firstTab:xy(rect(tabs&&all(tabs,'a,button,select')[0])), content:xy(content),
    scrollbar:view.offsetWidth-view.clientWidth, range:view.scrollHeight-view.clientHeight,scroll:view.scrollTop,
    left:Math.round(content.left-pane.left),right:Math.round(pane.right-content.right),below:Math.max(0,Math.round(pane.bottom-content.bottom)),
    rows:rows.length,visible:rows.filter(e=>inside(rect(e))).length, fields,usable:controls.filter(usable).length,
    outside:fields.filter(({box:[x,,w]})=>x<pane.left-1||x+w>pane.right+1).map(f=>f.id),
    overflow:Math.max(0,view.scrollWidth-view.clientWidth,document.scrollingElement.scrollWidth-innerWidth),
  };
}

async function capture(p,role,name,selector,width) {
  await wait(p,selector);
  const read=`return (${measure.toString()})(${JSON.stringify(selector)})`;
  const early=await p.ev(read);
  await paint(p);
  await sleep(145);
  const data=await p.ev(read);
  const dx=(a,b)=>a&&b?b[0]-a[0]:null;
  const f={role,name,width,...data,settle:dx(early.content,data.content),tabShift:dx(early.tabs,data.tabs),
    fieldShift:early.fields.filter(e=>e.id&&early.fields.filter(x=>x.id===e.id).length===1&&data.fields.filter(x=>x.id===e.id).length===1&&
      data.fields.some(x=>x.id===e.id&&x.box[0]!==e.box[0])).map(e=>e.id)};
  frames.push(f);
  const label=`${role}-${name}-${width}`;
  check(f.content[2]>0&&f.content[3]>0,label+' has content',f.content);
  const paired=frames.find(r=>r!==f&&r.width===width&&r.role===role&&r.firstTab&&f.firstTab&&r.name!=='overview'&&name!=='overview');
  check(f.overflow<=1&&!f.outside.length&&!f.tabShift&&!f.settle&&(!paired||[0,2].every(i=>f.firstTab[i]===paired.firstTab[i])),
    label+' tabs, visible fields and content keep their horizontal positions', [f.tabs,paired?.tabs,f.outside,f.overflow]);
  if(name==='inrichten-email'&&width>=1366){
    const row=(...names)=>new Set(names.map(n=>f.fields.find(x=>x.id===n)?.box[1])).size===1;
    check(f.fields.some(x=>x.id==='host')&&row('host','mode','port')&&row('user','password','from_name','from'),
      label+' server settings, credentials and sender controls align by row');
  }
  if(dir&&([1440,390].includes(width)||[320,1920].includes(width)&&['account','weergave','inrichten-email','overview','toelaten'].includes(name))){
    f.shot='wideform-'+label+'.png';
    await p.shot(dir+'/'+f.shot);
  }
  save();
  return f;
}

async function settings(p,role) {
  for(const [w,h] of widths){
    await p.size(w,h);
    await p.go('/ik/instellingen');
    // Four tabs (P0-30): open each tab, then each of its groups.
    await wait(p,'#ikSetTabs a[data-settab=veilig]');
    const groups=await p.ev("return [...document.querySelectorAll('#ikGroups .sgroup')].map(e=>[e.dataset.settab,e.dataset.group])");
    for(const [tab,g] of groups){
      const sel=`#ikGroups [data-group="${g}"]`;
      await click(p,`#ikSetTabs a[data-settab="${tab}"]`);
      if(!await p.until(`return document.querySelector('#ikSetTabs a.on')?.dataset.settab==='${tab}'&&document.querySelector('${sel}')?.offsetWidth>0`))throw Error('Settings tab '+tab+' for '+g);
      if(await visible(p,`#ikJump a[data-jump="${g}"]`)){
        await click(p,`#ikJump a[data-jump="${g}"]`);
        if(!await p.until(`return document.getElementById('ikSet')?.dataset.at==='${g}'`))throw Error('Settings jump '+g);
      } else await p.ev(`document.querySelector('${sel}').scrollIntoView({block:'start',behavior:'instant'})`);
      await capture(p,role,g,sel,w);
      if(g==='account'){
        const button=sel+' [data-unfold=signin]';
        if(!await visible(p,'#pwUser'))await click(p,button);
        await wait(p,'#pwUser');
        await p.ev("document.getElementById('aSignin').scrollIntoView({block:'start',behavior:'instant'})");
        const signin=await capture(p,role,'signin','#aSignin',w);
        const cols=await p.ev("return ['pkBox','pwForm','pwUser','pwNew'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return [r.x,r.y,r.width,r.height]})");
        const [keys,form,user,pw]=cols;
        check(!signin.fieldShift.length&&(w>=1366?
          keys[0]+keys[2]<=form[0]&&keys[1]===form[1]&&user[1]===pw[1]&&user[3]===pw[3]:
          keys[1]+keys[3]<=form[1]&&user[1]+user[3]<=pw[1]),role+' sign-in options align and fit at '+w,cols);
        await click(p,button);
      }
      if(await visible(p,sel+' .sgback'))await click(p,sel+' .sgback');
    }
    const ids=groups.map(x=>x[1]);
    check(ids.includes('account')&&ids.includes('weergave')&&(role==='geen'||ids.includes('privacy')),role+' visits every group at '+w,ids);
  }
}

async function admin(p,role,subset) {
  await p.go('/beheer');
  await wait(p,'#admH');
  const tabs=await p.ev("return [...document.querySelectorAll('.admtabs [data-tab]')].map(e=>e.dataset.tab)");
  for(const [w,h] of widths) {
    await p.size(w,h);
    for(const tab of subset||tabs){
      await p.ev("document.getElementById('vAdmin').scrollTop=0");
      if(await visible(p,'.admSelect select'))await p.ev(`const s=document.querySelector('.admSelect select');s.value='${tab}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
      else await click(p,`#admTab-${tab}`);
      const target=`#admBody[aria-labelledby=admTab-${tab}]`;
      await wait(p,target);
      const views=await p.ev(`return [...document.querySelectorAll('${target} .admsubs [data-view]')].map(e=>e.dataset.view)`);
      if(!views.length)await capture(p,role,tab,target+' .admpanel',w);
      for(const v of views){
        const nav=target+' .admsubs [data-view="'+v+'"]';
        if(!await visible(p,nav+'[aria-current]'))await click(p,nav);
        await wait(p,nav+'[aria-current]');
        await capture(p,role,tab+'-'+v,target+' .admpanel',w);
      }
    }
  }
  check(tabs.includes('inrichten')&&tabs.includes('machines')&&tabs.includes('toelaten'),role+' visits administration groups',tabs);
}

async function empty(p,role){
  for(const [url,key,selector] of [
    ['/vandaag','today','#vToday.active .jdwrap'],
    ['/ik','overview','#vIk.active #ikOverview'],
  ]) {
    await p.go(url);
    for(const [w,h] of widths){
      await p.size(w,h);
      await capture(p,role,key,selector,w);
    }
  }
}

try{
  const owner=await page(base), p=await page(base);
  await owner.join(invite,'Loes');
  const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',db,q]);
  const call=(who,method,path,body)=>who.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${JSON.stringify(JSON.stringify(body))}});
    if(!r.ok)throw Error('${method} ${path} '+r.status); return r.json().catch(()=>null)`);
  await empty(owner,'lid');
  await settings(owner,'lid');
  await p.join(second,'Bas');
  const me=await call(p,'GET','/api/me');
  const pause=async()=>{
    await p.send('Page.navigate',{url:base+'/healthz'});
    if(!await p.until("return location.pathname==='/healthz'&&document.readyState==='complete'"))throw Error('session not ready');
  };
  await pause();
  await call(owner,'PUT','/api/members/'+me.id+'/tier',{tier:'invaller'});
  check((await call(p,'GET','/api/me')).tier==='invaller','visitor is a substitute');
  await empty(p,'invaller');
  await pause();
  await call(owner,'PUT','/api/members/'+me.id+'/tier',{tier:'aanhang'});
  await call(p,'POST','/api/band/leave');
  await p.go('/');
  check((await call(p,'GET','/api/me')).tier==='geen','visitor has no band');
  await empty(p,'geen');
  await settings(p,'geen');
  execFileSync(bin,['admin','grant','-account',String(me.account),'-data',db]);
  check((await call(p,'GET','/api/me')).admin,'server admin in no band');
  await empty(p,'admin');
  await admin(p,'admin');
  for(const n of [10,100]){
    sql(`WITH RECURSIVE seq(i) AS (SELECT ${n===10?1:11} UNION ALL SELECT i+1 FROM seq WHERE i<${n})
      INSERT INTO band_requests(status_hash,name,band_name,note,created_at,expires_at)
      SELECT randomblob(16),'Sam '||i,'De muzikanten van het plein '||i,'Wij willen graag ons repertoire samen oefenen met een nieuwe band.',unixepoch(),unixepoch()+14*86400 FROM seq;`);
    await admin(p,'admin'+n,['overzicht','toelaten']);
  }
  check(widths.every(([w])=>frames.some(f=>f.width===w&&f.role==='admin100'&&f.name==='toelaten')),'all roles, controls and admission lists measured');
}catch(e){check(false,'exception '+(e.stack||String(e)))}
finally{save();finish()}
