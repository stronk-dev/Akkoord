// One song on two nights. The band's roster, set, and one night are
// deliberately different. Only an explicit edit changes the next layer.
import { page, check, finish, sleep } from './cdp.mjs';
import { migratedVoices } from './voice-fixture.mjs';
const [base, one, two,db] = process.argv.slice(2);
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
  check(await a.ev(`const canvas=document.createElement('canvas');canvas.width=canvas.height=96;
    const g=canvas.getContext('2d');g.fillStyle='#13514a';g.fillRect(0,0,96,96);
    g.fillStyle='#f9d882';g.font='62px sans-serif';g.fillText('♫',18,68);
    const id=(await (await fetch('/api/me')).json()).id;
    return (await fetch('/api/members/'+id+'/avatar',{method:'PUT',headers:{'Content-Type':'image/png','X-Akkoord':'1'},body:await new Promise(r=>canvas.toBlob(r))})).ok`),'synthetic band portrait');
  const song=(await call(a,'POST','/api/songs',{body:'Title: Zomerregen\n\n[Refrein]\nAm\n'})).j.id;
  const roles='/api/songroles/'+song;
  const set=(await call(a,'POST','/api/setlists',{name:'Vrijdagavond',items:[{song}]})).j.id;
  const evening=async day=>(await call(a,'POST','/api/planner/events',{day,part:'avond',kind:'repetitie',setlist:set})).j;
  // One set per gig (M18): the second evening links its own copy of the set.
  const firstEv=await evening('2030-07-12'),secondEv=await evening('2030-07-13');
  const first=firstEv.id,second=secondEv.id,secondSet=secondEv.setlist;
  await call(a,'PUT','/api/planner/availability',{day:'2030-07-12',part:'avond',answer:'niet'});
  await call(b,'PUT','/api/planner/availability',{day:'2030-07-12',part:'avond',answer:'kan'});
  await a.go('/liedjes/'+song);
  check(await text(a,'#sMineParts','Jij speelt'),'sheet names my own parts');
  for(const [w,h] of [[1440,900],[390,844]]){
    await a.size(w,h);
    await sleep(180);
    check(await a.until(`return sFacts.contains(sRoles) && sRoles.offsetWidth>0 && sRoles.textContent.includes('Jij: ')`),
      'my part has a visible action in the song facts at '+w);
    check(await a.ev(`const b=sRoles.getBoundingClientRect();
      return b.left>=0 && b.right<=innerWidth && b.width>0 && sRoles.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2)) &&
        [sFacts,songButtons].every(el=>el.scrollWidth<=el.clientWidth+1)`),'role button can be tapped without scrolling sideways at '+w, await a.ev(`return [sFacts,sRoles,songButtons].map(e=>{
        const r=e.getBoundingClientRect();return [e.id,e.clientWidth,e.scrollWidth,r.left,r.right,document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)?.outerHTML.slice(0,80)]})`));
    check(await a.ev(`return pEdit.offsetWidth>0 && pEdit.innerText.includes('Bewerken')`),'editor toggle has a visible label at '+w);
    if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/song-tools-'+w+'.png');
  }
  await a.size(1440,900);
  await a.click('#sFacts #sRoles');
  await a.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`); await a.click('#ownPart[open] [data-own=lineup]'); // the chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on
  check(await text(a,path+'[data-part="0"]','Anna')&&await text(a,path+'[data-part="1"]','Pim'),'usual players visible on song without extra setup');
  check(await a.until(`return !!document.querySelector('.songRoles .srFace img.av')?.naturalWidth&&!!document.querySelector('.songRoles .srFace span.av')`),'role portrait and initials fallback');
  const before=(await call(b,'GET',roles)).j;
  check(!before.history?.length&&before.parts.length===3,'opening a song writes no exceptions');
  const add=async label=>{
    await a.click(sel('add'));
    await a.type(path+'[name=label]',label);
    check((await a.text(path+'.srExtra summary')).includes('instrument'), 'the optional fields name the instrument before opening');
    await a.click(path+'.srExtra summary');
    await a.type(path+'select[name=instrument]','zang'); // the one list (J57): a word, chosen
    const choice=path+'[name=voiceKind]';
    check(await a.ev(`return document.querySelectorAll('${choice}').length===2&&!document.querySelector('${choice}:checked')`),'a new voice needs an explicit kind');
    if(await a.ev(`return !!document.querySelector('${choice}')`))await a.click(choice+'[value=own]');
    // Inzet (M46): a picker over the song's sections that writes the cue into the text.
    check(await a.until(`return !document.querySelector('${path}select[data-entry]')?.disabled`),'Inzet lists the song\'s sections');
    await a.type(path+'select[data-entry]','0');
    await a.click(path+'[type=submit]');
    check(await text(a,path+'.srBody',label),'created '+label);
  };
  await add('Tweede stem hoog');
  await add('Tweede stem laag');
  check(await a.until(`const b=(await (await fetch('/api/songs/${song}')).json()).body;return /\\[Refrein\\]\\n(> Tweede stem (hoog|laag): valt in\\n){2}/.test(b)&&b.includes('hoog: valt in')&&b.includes('laag: valt in')`),'Inzet wrote each part\'s cue under [Refrein] in the song text');
  check(await text(a,path+'.srBody','Valt in bij Refrein'),'the Bezetting reads the Inzet back from the text');
  check((await call(a,'GET',roles)).j.parts.slice(-2).every(p=>p.own_part===true),'own voice choice is saved on the song');
  check(await text(a,'#sMineParts','2 open'),'the song updates its coverage after adding open parts');
  check(await a.ev(`return [...document.querySelectorAll('.songRoles section')].every(el=>el.querySelectorAll('button').length<=2)&&!!document.querySelector('.songRoles [data-part="0"] [data-role=practice]')`),'my worklist is visible and secondary actions are collapsed');
  check(await a.ev(`return document.querySelectorAll('.songRoles .srFace .av').length===3 &&
    document.querySelectorAll('.songRoles .srFace i svg').length===3 &&
    document.querySelectorAll('.songRoles .srEmpty svg').length===2 &&
    document.querySelector('.songRoles [data-part="0"] .srFace i').innerHTML!==document.querySelector('.songRoles [data-part="1"] .srFace i').innerHTML`),
    'player portraits, distinct instrument marks and vacancies');
  await shots(a,'song');
  await a.click(path+'[data-part="4"] [data-role=more]');
  await a.click(path+'[data-part="4"] [data-role="edit"]');
  await a.type(path+'[name=label]','Lage stem');
  check(await a.ev('return [...document.querySelectorAll(".srChoice")].every(m=>m.querySelectorAll("select").length===1 && m.querySelectorAll("option").length===3) && !document.querySelector(".srExtra").open'),'one selector per player, instrument and cue under Meer');
  await a.type('.srChoice select','yes');
  check(await a.ev("return document.querySelector('.songRoles[open] [data-empty]').hidden && document.querySelector('.srChoice select').value==='yes'"),'choose a player');
  await a.type('.srChoice select','offer');
  check(await a.ev("return document.querySelector('.srChoice select').value==='offer'"),'switch player to offer');
  await shots(a,'edit');
  await a.type('.srChoice select','');
  check(await a.ev("return !document.querySelector('.songRoles[open] [data-empty]').hidden"),'return to vacancy without committing intermediate choices');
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
  check(await b.until(`return [...document.querySelectorAll('.srSong')].some(s=>s.textContent.includes('Anna kan niet')&&s.textContent.includes('Pim')&&s.textContent.includes('aangeboden')&&s.textContent.includes('Vervanging nodig'))`),'available volunteer is separate from the confirmed absent player');
  const night=async id=>(await call(b,'GET',roles+'?set='+(id===second?secondSet:set)+'&event='+id)).j;
  check((await night(first)).parts[0].players.length===2&&(await night(second)).parts[0].players.length===1,'same set on another night is untouched');
  check((await call(a,'GET',roles)).j.parts[1].players.length===1,'song lineup unaffected by the set exception');
  await b.click(path+'[data-close]');
  // Commit one volunteer via Bezetting, not a private practice task.
  await a.go('/repetitie/'+first);
  await seen(a,'.srSummary summary');
  await a.click('.srSummary summary');
  await a.click('.srSong');
  const bassLine=path+'[data-part="0"] ';
  await seen(a,bassLine+'[data-role=more]');
  await a.click(bassLine+'[data-role=more]');
  await a.click(bassLine+'[data-role=edit]');
  const anna=(await call(a,'GET','/api/me')).j.id, pim=(await call(b,'GET','/api/me')).j.id;
  check(await a.ev(`return document.querySelector('.songRoles select[data-member="${pim}"]').value==='offer'`),'volunteer starts unconfirmed in the editor');
  await a.type(path+'select[data-member="'+anna+'"]','');
  await a.type(path+'select[data-member="'+pim+'"]','yes');
  await a.click(path+'[type=submit]');
  check(await text(a,bassLine+'.srNames','Pim')&&await a.ev(`return !document.querySelector('${bassLine}.srNames').textContent.includes('aangeboden')`),'assignment changed on this evening');
  await a.click(path+'[data-close]');
  const picked=(await night(first)).parts[0].players;
  check(picked.length===1&&picked[0].id===pim&&!picked[0].offer&&(await night(second)).parts[0].players[0].id===anna,'confirmed player on this evening only');
  await a.go('/liedjes/'+song);
  await seen(a,'#sFacts #sRoles:not([hidden])');
  await a.click('#sRoles');
  await a.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`); await a.click('#ownPart[open] [data-own=lineup]'); // the chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on
  await seen(a,'.songRoles[open] .srIntro a');
  await a.click('.songRoles[open] .srIntro a');
  check(await a.until(`return vIk.classList.contains('active')&&!!document.querySelector('#prRoles [data-prole="bas"].on')`),'jump from Bezetting to usual parts');
  for(const name of ['bas','drums']){
    const selector=`#prRoles [data-choice=sometimes][data-instrument="${name}"]`;
    await a.click(selector);
    check(await a.until(`return document.querySelector('${selector}')?.getAttribute('aria-pressed')==='true'`),name+' can be occasional');
  }
  await a.type('#prRoleNew','solo');
  await a.click('#prRoleAdd [value=usual]');
  check(await a.until(`return !!document.querySelector('[data-prole="solo"].on')`),'custom usual role');
  // J49: Andere rol… joins the band's roles: Trompettist is trompet, Drummer the drums already there.
  await a.type('#prRoleNew','Trompettist');
  await a.click('#prRoleAdd [value=sometimes]');
  check(await a.until(`return !!document.querySelector('#prRoles [data-choice=sometimes][data-instrument="trompet"].on')&&!document.querySelector('#prRoles [data-instrument="trompettist"]')&&prRoleNew.value===''`),'Andere rol: Trompettist becomes trompet');
  await a.type('#prRoleNew','Drummer');
  await a.click('#prRoleAdd [value=sometimes]');
  check(await a.until(`return !document.querySelector('#prRoles [data-instrument="drummer"]')&&!!document.querySelector('#prRoles [data-choice=sometimes][data-instrument="drums"].on')&&prRoleNew.value===''`),'Andere rol: Drummer is the band\'s drums, no second role');
  await a.go('/ik/profiel#prRoles');
  check(await a.until(`return !!document.querySelector('#prRoles [data-choice=sometimes][data-instrument=bas].on')`),'occasional role survives reload');
  for(const [w,h] of [[1440,900],[390,844]]){
    await a.size(w,h);
    await a.ev("prRoles.scrollIntoView({block:'center'})");
    await sleep(180);
    check(await a.ev(`return prRoles.scrollWidth<=prRoles.clientWidth+1&&prRoles.getBoundingClientRect().right<=innerWidth+1`),'role choices fit '+w);
    if(process.env.E2E_SHOTS)await a.shot(process.env.E2E_SHOTS+'/roles-profile-'+w+'.png');
  }
  const now=(await call(a,'GET',roles)).j;
  check(!now.parts.some(p=>['bas','drums'].includes(p.label)&&p.source==='lineup')&&now.parts.some(p=>p.label==='solo')&&now.parts.some(p=>p.label==='zang'),'only usual parts filled automatically');
  check((await night(first)).parts.some(p=>p.label==='bas'&&p.players.length===1&&p.players[0].id===pim),'changing profile preserves explicit evening choices');
  await a.go('/planner/2030-07');
  // G24: the planner's filter counts a role as covered when anyone who plays it can, so its Gedekt
  // chips offer occasional roles too (drums); Compleet still follows the usual line-up (above).
  await a.until(`return !!document.querySelector('#plHead [data-a=filter]')`);
  await a.click('#plHead [data-a=filter]');
  const chips=await a.until(`const c=[...document.querySelectorAll('#plFilter [data-frole]')].map(b=>b.dataset.frole);return c.length&&c`);
  check(chips&&chips.includes('solo')&&chips.includes('drums'),'planner filter offers usual and occasional roles',chips);
  await a.click('#plFilter [data-a=fdone]');
  migratedVoices(db,pim);
  const legacy=async title=>(await call(a,'POST','/api/songs',{body:'Title: '+title+'\n\n[Intro]\nC F'})).j.id;
  const oneSong=await legacy('Duinpad'),otherSong=await legacy('Kraanvogel');
  const partsFor=async id=>(await call(a,'GET','/api/songroles/'+id)).j.parts;
  const migrated=await partsFor(oneSong);
  check(migrated.length===2&&migrated.every(v=>v.own_part===false),'both legacy voices start as backing');
  await a.go('/liedjes/'+oneSong);
  await a.until(`return !!document.querySelector('#sFacts #sRoles')?.offsetWidth`);
  await a.click('#sFacts #sRoles');
  await a.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`); await a.click('#ownPart[open] [data-own=lineup]'); // the chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on
  check(await seen(a,path+'[data-part="0"] [data-role=more]'),'the migrated voice is available in the song line-up');
  await a.click(path+'[data-part="0"] [data-role=more]');
  await a.click(path+'[data-part="0"] [data-role=edit]');
  await a.click(path+'[name=voiceKind][value=own]');
  await shots(a,'voice');
  await a.click(path+'[type=submit]');
  check(await a.until(`return (await (await fetch('/api/songroles/${oneSong}')).json()).parts[0]?.own_part===true`) &&
    (await partsFor(otherSong)).every(v=>v.own_part===false),'required on this song only, leaving the other voices unchanged');
}catch(e){finish(e)}
finish();
