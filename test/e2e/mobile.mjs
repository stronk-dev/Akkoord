// Optional screenshot audit for run-mobile.sh. Generated songs and audio only.
import { page, sleep, finish, check } from './cdp.mjs';
import fs from 'node:fs';
import { join } from 'node:path';
const [base,inv,dir] = process.argv.slice(2), A = await page(base);
const DAY = '2026-12-12';
const states = [];
const probe = async (name, w, h) => {
  await sleep(250);
  const assessment = await A.ev(`
    const visible = [...document.querySelectorAll('button,a[href],input,select,textarea,summary')]
      .filter(el => el.offsetWidth && el.offsetHeight && !el.disabled && !el.closest('[inert]'));
    const issues = [];
    for (const el of visible) {
      const r=el.getBoundingClientRect(), x=r.x+r.width/2, y=r.y+r.height/2;
      if (x<0 || y<0 || x>=innerWidth || y>=innerHeight) continue;
      const label=el.id || el.getAttribute('aria-label') || el.textContent.trim().slice(0,32) ||
        el.labels?.[0]?.textContent.trim().slice(0,32) || el.type || el.localName;
      if (el.scrollWidth>el.clientWidth+3 && el.matches('button,summary')) issues.push('Overflow · '+label);
      const largerLabel=[...(el.labels||[])].some(l=>l.offsetWidth>=24&&l.offsetHeight>=24);
      if ((r.width<24 || r.height<24) && !largerLabel) issues.push('Small · '+label);
    }
    return {issues,wide:document.documentElement.scrollWidth>innerWidth+1};
  `);
  const ax=(await A.send('Accessibility.getFullAXTree')).nodes.filter(n=>!n.ignored &&
    ['button','textbox','searchbox','combobox','link','slider','radio','checkbox','spinbutton','tab'].includes(n.role?.value)&&!n.name?.value?.trim());
  const shot=await A.send('Page.captureScreenshot',{format:'jpeg',quality:82,clip:{x:0,y:0,width:w,height:h,scale:1}});
  fs.writeFileSync(join(dir, name+'-'+w+'.jpg'),Buffer.from(shot.data,'base64'));
  states.push({name,w,h,...assessment,unnamed:ax.length});
  fs.writeFileSync(join(dir,'results.json'),JSON.stringify(states,null,2));
  check(!assessment.wide && ax.length===0,`${name} ${w} × ${h} (${ax.length} unnamed, ${assessment.issues.length} size flags)`);
};
try{
await A.join(inv,'Lotte');
let post=(p,o)=>A.ev(`return (await fetch('${p}',{method:'POST',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:JSON.stringify(${JSON.stringify(o)})})).json()`);
let songs=[];
for(let title of ['Nachtlijn','In de regen met de allerlaatste tram naar huis','Koele wind','Route 77','Plein','Balans'])songs.push((await post('/api/songs',{body:'Title: '+title+'\nArtist: Station Zuid\nTempo: 98\nKey: G\nOrder: Intro, Couplet, Refrein, Couplet, Refrein, Brug, Refrein\n\n[Intro]\nG  D  Em  C\n\n[Couplet]\nG          D           Em      C\nLangs het water draait de nachtlijn\nG       D      Am     C\nOp de brug is alles stil\n\n[Refrein]\nC        D       G          Em\nEn de stad rolt door de ramen\nC      D       G\nTot ik thuis ben\n\n[Brug]\nBm       Em       C       D\nZie de lampen op het plein\n'})).id);
const sl=await post('/api/setlists',{name:'Winterfestival',items:songs.map(song=>({song}))});
let ev=await post('/api/planner/events',{day:DAY,part:'avond',kind:'repetitie',start:'20:00',place:'Studio',setlist:sl.id});
let song='/liedjes/'+songs[0];
let src=fs.readFileSync('test/e2e/recordings.mjs','utf8');
await A.go('/opnames?dag='+DAY);
await A.ev(src.split('const MAKE_WAV = `')[1].split('`;')[0].replace('${DAY}',DAY));
await A.ev("const dt=new DataTransfer();dt.items.add(window.__wav);const i=document.querySelector('#rFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))");
await A.click('#rForm [type=submit]');
let rec=await A.until("return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').includes('bewerken')&&location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'').split('/')[2]",20000);
let routes={songs:'/liedjes',song,editor:[song,'#pEdit'],paper:[song,'#pTabPaper'],stage:[song,'#sStage'],import:['/liedjes','#sImport'],grips:'/grepen',sets:'/setlijsten',set:'/setlijsten/'+sl.id,planner:'/planner/2026-12',day:['/planner/2026-12','.pday[data-day="2026-12-12"] .dn'],agenda:'/repetitie/'+ev.id,practice:'/oefenen',trainer:'/oefenen?bron=song:'+songs[0],talk:'/overleg',recs:'/opnames',upload:'/opnames?dag='+DAY,listen:'/opnames/'+rec,studio:'/opnames/'+rec+'/bewerken',band:'/band',members:'/band/leden',settings:'/band/instellingen',stats:'/band/statistiek',me:'/ik',prefs:'/ik/instellingen',account:'/ik/account'};

const listen=routes.listen, studio=routes.studio, set=routes.set;
Object.assign(routes,{
  profileMenu:['/ik','#whoBtn'], navigation:['/liedjes','#railMore'],
  settingsGroups:['/ik/instellingen','@#ikJump'],
  settingsOffline:['/ik/instellingen#dit-apparaat','[data-unfold=offline]','@[data-ik=offline]'],
  accountDevices:['/ik/instellingen#apparaten','[data-unfold=devices]','@#devices'],
  setOptions:[set,'.lhead [data-a=options]'], played:[set,'.lhead [data-a=options]','.lhead [data-a=played]'],
  setSearch:[set,'@#lAdd','!#lAdd'],
  practiceSong:[song,'#sPractice'], drill:[routes.trainer,'#prChanges [data-drill="0"]'],
  recOptions:[listen,'#rMain [data-a=more]'],
  fullSource:[listen,'#rMain [data-a=more]','#rMain [data-a=share]'],
  helpers:[listen,'#rMain [data-a=more]','#rMain [data-a=helpers]','@.rmore'],
  exportAudio:[listen,'#rMain [data-a=more]','#rMain [data-a=export]','@#rExport'],
  publish:[studio,'#rePub'], library:['/opnames','@#rList'], libraryFilters:['/agenda/geweest','#snToggle'],
  chapters:[studio,'@#reSide .re-segs'], comments:[listen,'@#rCms','#rCms [data-a=cmnew]','@#rCms'],
  studioMore:[studio,'.re-more'], studioHelp:[studio,'[data-e=help]'],
  studioTimeline:[studio,'@#reMain'], studioSide:[studio,'@#reSide'],
  studioLevel:[studio,'@#reLevel'],studioMeta:[studio,'#reMeta summary','@#reMeta']
});
for (const [w,h] of [[320,640],[390,844],[844,390]]) {
  if(process.env.WIDTH && w!==+process.env.WIDTH) continue;
  await A.size(w,h);
  await A.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  const landscape=w>h;
  const {identifier}=await A.send('Page.addScriptToEvaluateOnNewDocument',{source:`
    document.addEventListener('DOMContentLoaded',()=>{
      for(const [key,n] of Object.entries(${JSON.stringify(landscape?{t:0,l:44,r:44,b:21}:{t:44,l:0,r:0,b:28})}))
        document.documentElement.style.setProperty('--safe-'+key,n+'px');
    });
  `});
  for (const [name,r] of Object.entries(routes)) {
    if (process.env.STATES && !process.env.STATES.split(',').includes(name)) continue;
    if (landscape && ['navigation'].includes(name)) continue;
    try {
      const [path,...steps]=Array.isArray(r)?r:[r];
      await A.go(path);
      if (['song','editor','paper','stage'].includes(name)) await A.ev(`
        if(document.getElementById('vSongs').dataset.edit==='1')document.querySelector('#pEdit').click();
        if(document.getElementById('pLay').getAttribute('aria-expanded')==='true')document.querySelector('#pLay').click()`);
      if(name==='practiceSong')await A.ev("if(document.querySelector('#sActions')?.offsetWidth)document.querySelector('#sActions').click()");
      if(name==='paper')await A.click('#pLay');
      for (const step of steps) {
        const op=step[0], sel='@!'.includes(op)?step.slice(1).trim():step;
        if(!await A.until(`return !!document.querySelector(${JSON.stringify(sel)})`,1800))
          throw new Error('Missing '+sel);
        if(op==='@') await A.ev(`document.querySelector(${JSON.stringify(sel)}).scrollIntoView({block:'center'})`);
        else if(op==='!') await A.ev(`document.querySelector(${JSON.stringify(sel)}).focus()`);
        else await A.click(sel);
        await sleep(100);
      }
      if(name==='paper')check(await A.until(`return document.getElementById('pLpPaper').checkVisibility() && !document.getElementById('pages').classList.contains('screen') &&
        document.querySelector('#paperDefaults [data-v=columns]').checkVisibility()`),`Opmaak → Papier renders a print preview at ${w}`);
      await probe(name,w,h);
    } catch(e) { check(false,`${name} ${w} · ${e.message.slice(0,125)}`) }
  }
  await A.send('Page.removeScriptToEvaluateOnNewDocument',{identifier});
}
finish();
} catch(e) { finish(e) }
