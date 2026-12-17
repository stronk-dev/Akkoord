// One song on two nights. The band's roster, set, and one night are
// deliberately different. Only an explicit edit changes the next layer.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const path = '.songRoles[open] ';
const sel = action => path+'[data-role="'+action+'"]';
const seen = (p,selector) => p.until(`return !!document.querySelector(${JSON.stringify(selector)})`);
const text = (p,selector,msg) => p.until(`return document.querySelector(${JSON.stringify(selector)})?.textContent.includes(${JSON.stringify(msg)})`);
const shots=async (p,name)=>{
  for (const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h);
    await sleep(160);
    check(await p.ev(`const d=document.querySelector('.songRoles[open]')||document.querySelector('.srSummary');
      if(!d)return false;
      const r=d.getBoundingClientRect(),close=d.querySelector('[data-close]')?.getBoundingClientRect();
      return r.left>=-1&&r.right<=innerWidth+1&&d.scrollWidth<=d.clientWidth+1&&(!close||close.top>=0&&close.bottom<innerHeight)`),name+' fits '+w);
    const dir=process.env.ROLE_SHOTS||process.env.E2E_SHOTS;
    if(dir)await p.shot(dir+'/roles-'+name+'-'+w+'.png');
  }
};
try{
  const a=await page(base),b=await page(base);
  await a.join(one,'Anna');await b.join(two,'Pim');
  await call(a,'PUT','/api/planner/roles',{roles:['bas','zang']});
  await call(b,'PUT','/api/planner/roles',{roles:['gitaar']});
  const song=(await call(a,'POST','/api/songs',{body:'Title: Zomerregen\n\n[Refrein]\nAm\n'})).j.id;
  const roles='/api/songroles/'+song;
  const set=(await call(a,'POST','/api/setlists',{name:'Vrijdagavond',items:[{song}]})).j.id;
  const evening=async day=>(await call(a,'POST','/api/planner/events',{day,part:'avond',kind:'repetitie',setlist:set})).j.id;
  const first=await evening('2030-07-12'),second=await evening('2030-07-13');
  await call(a,'PUT','/api/planner/availability',{day:'2030-07-12',part:'avond',answer:'niet'});
  await call(b,'PUT','/api/planner/availability',{day:'2030-07-12',part:'avond',answer:'kan'});
  await a.go('/liedjes/'+song);
  check(await text(a,'#sMineParts','Jij speelt'),'sheet names my own parts');
  for(const [w,h] of [[1440,900],[390,844]]){
    await a.size(w,h);
    await sleep(180);
    if(w===390)await a.click('#sActions');
    check(await a.ev(`const bar=document.querySelector('.sbar'), sub=document.querySelector('.ssub');
      return bar.scrollWidth<=bar.clientWidth+1&&sRoles.offsetWidth&&sTogether.contains(sPractice)&&sPrepare.contains(sRecBtn)&&sPrepare.contains(pEdit)
        && (innerWidth>700||sub.scrollWidth<=sub.clientWidth+1)`),'song toolbar fits and groups shortcuts at '+w);
    check(await a.ev(`const b=sRoles.getBoundingClientRect(), hint=sMineParts.getBoundingClientRect(), status=sState.getBoundingClientRect(),panes=document.querySelector('.sbar .panes').getBoundingClientRect();
      return hint.height>0&&hint.top>=b.bottom-1&&b.width<155&&(innerWidth<701||Math.abs(panes.left-status.right)<20)`),'compact Bezetting, role below, status by view controls at '+w);
    if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/song-tools-'+w+'.png');
    if(w===390)await a.click('#sActions');
  }
  await a.size(1440,900);
  await a.click('#sTogether #sRoles');
  check(await text(a,path+'[data-part="0"]','Anna')&&await text(a,path+'[data-part="1"]','Pim'),'usual players visible on song without extra setup');
  const before=(await call(b,'GET',roles)).j;
  check(!before.history?.length&&before.parts.length===3,'opening a song writes no exceptions');
  const add=async label=>{
    await a.click(sel('add'));
    await a.type(path+'[name=label]',label);
    await a.type(path+'[name=instrument]','Zang');
    await a.type(path+'[name=cue]','Tweede refrein');
    await a.click(path+'[type=submit]');
    check(await text(a,path+'.srBody',label),'created '+label);
  };
  await add('Tweede stem hoog');
  await add('Tweede stem laag');
  check(await text(a,'#sMineParts','2 open'),'the song updates its coverage after adding open parts');
  check(await a.ev(`return [...document.querySelectorAll('.songRoles section')].every(el=>el.querySelectorAll('button').length<=2)&&!!document.querySelector('.songRoles [data-part="0"] [data-role=practice]')`),'my worklist is visible and secondary actions are collapsed');
  await shots(a,'song');
  await a.click(path+'[data-part="4"] [data-role=more]');
  await a.click(path+'[data-part="4"] [data-role="edit"]');
  await a.type(path+'[name=label]','Lage stem');
  await shots(a,'edit');
  await a.click(path+'[type=submit]');
  check(await text(a,path+'[data-part="4"]','Lage stem'),'rename one part');
  await a.click(path+'[data-part="4"] [data-role=more]');
  await a.click(path+'[data-part="4"] [data-role="edit"]');
  await a.click(sel('reset'));
  check(await a.until(`return document.querySelectorAll('.songRoles section').length===4&&document.querySelector('.songRoles [data-part="3"]')?.textContent.includes('Tweede stem hoog')`),'reset removes only that part');
  // An offline save keeps its original base until an explicit retry. A change
  // by another player must never be overwritten on reconnection.
  await a.ev(`window.roleFetch=window.fetch;window.fetch=(url,o)=>String(url).includes('songroles')&&o?.method==='PUT'?Promise.reject(new Error('offline')):window.roleFetch(url,o)`);
  await a.click(path+'[data-part="3"] [data-role=take]');
  check(await text(a,path+'.srDraft','Anna'),'offline choice remains as a private draft');
  await a.ev(`window.fetch=window.roleFetch;delete window.roleFetch`);
  const current=(await call(b,'GET',roles)).j;
  const part=current.parts[3];
  const edit={key:part.key,part:{...part,players:[{id:current.members[1].id}],state:'assigned'},base:current.base};
  check((await call(b,'PUT',roles,edit)).code===200,'second player fills the vacancy');
  await a.click(sel('retry'));
  check(await text(a,path+'.srDraft','Pim')&&await text(a,path+'.srDraft','Anna'),'stale decision shows both choices');
  await a.click(sel('discard'));
  await a.click(path+'[data-close]');
  await a.go('/setlijsten/'+set);
  check(await seen(a,'.srSummary'),'set shows coverage');
  await a.click('.srSummary summary');
  await a.click('.srSong');
  check(await text(a,path+'.srHead','Alleen deze set'),'set action names its scope');
  await a.click(path+'[data-part="1"] [data-role=more]');
  await shots(a,'more');
  await a.click(path+'[data-part="1"] [data-role="offer"]');
  check(await text(a,path+'[data-part="1"]','aangeboden'),'set-only fallback');
  await a.click(path+'[data-close]');
  await b.go('/repetitie/'+first);
  check(await text(b,'.srSummary','Vervanging nodig'),'rehearsal identifies uncovered parts');
  check(await text(b,'.srSummary','1 afwezig'),'summary includes absent players');
  await b.click('.srSummary summary');
  check(await text(b,'.srSong','Anna kan niet'),'actual missing player is shown');
  await shots(b,'rehearsal');
  await b.click('.srSong');
  check(await text(b,path+'.srHead','Alleen deze avond'),'evening action names its scope');
  await b.click(path+'[data-part="0"] [data-role=more]');
  await b.click(path+'[data-part="0"] [data-role=offer]');
  check(await text(b,path+'[data-part="0"]','aangeboden'),'offer to fill a gap on one evening');
  const night=async id=>(await call(b,'GET',roles+'?set='+set+'&event='+id)).j;
  check((await night(first)).parts[0].players.length===2&&(await night(second)).parts[0].players.length===1,'same set on another night is untouched');
  check((await call(a,'GET',roles)).j.parts[1].players.length===1,'song lineup unaffected by the set exception');
}catch(e){finish(e)}
finish();
