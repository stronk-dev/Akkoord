// A missed rehearsal. Opening Vandaag, following a link, reloading or a
// concurrent release must not silently acknowledge another band update.
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
const [base,one,two,db]=process.argv.slice(2);
const sql=q=>execFileSync('sqlite3',[db,'.timeout 3000',q],{encoding:'utf8'}).trim();
const call=(p,method,path,body)=>p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body?JSON.stringify(JSON.stringify(body)):'undefined'}});if(!r.ok)throw Error(r.status+' '+await r.text());return r.json().catch(()=>null)`);
const date=n=>new Date(Date.now()+n*86400000).toISOString().slice(0,10);
const shown=(p,sel)=>p.until(`return !!document.querySelector(${JSON.stringify(sel)})`);
const shots=async(p,name,sel)=>{
  for (const [w,h] of [[1440,900],[390,844]]){
    await p.size(w,h);
    await sleep(200);
    check(await p.ev(`const el=document.querySelector(${JSON.stringify(sel)});
      if(!el)return false;
      const r=el.getBoundingClientRect();
      return r.left>=-1&&r.right<=innerWidth+1&&el.scrollWidth<=el.clientWidth+1`),name+' fits '+w);
    if(process.env.CATCHUP_SHOTS)await p.shot(process.env.CATCHUP_SHOTS+'/'+name+'-'+w+'.png');
  }
};
try{
  const a=await page(base),b=await page(base);
  await a.join(one,'Anna');await b.join(two,'Pim');
  await call(b,'PUT','/api/planner/roles',{roles:['gitaar']});
  const song=(await call(a,'POST','/api/songs',{body:'Title: Zomerregen\n\n[Refrein]\nAm\n'})).id;
  const setlist=(await call(a,'POST','/api/setlists',{name:'Vrijdagavond',items:[{song}]})).id;
  const event=async(n,kind,state)=>(await call(a,'POST','/api/planner/events',{day:date(n),part:'avond',kind,state,setlist})).id;
  const night=await event(2,'repetitie','bevestigd');
  await event(6,'optreden','bevestigd');
  await event(5,'optreden','voorstel');
  const role=async label=>{
    const path='/api/songroles/'+song;
    const {base}=await call(a,'GET',path);
    await call(a,'PUT',path,{base,part:{label,state:'open'}});
  };
  await role('Tweede stem');
  check(!(await call(a,'GET','/api/catchup')).items.some(i=>i.kind==='role'), 'no personal role edits in missed changes');
  sql(`UPDATE events SET updated_at=unixepoch()-172800;
    UPDATE setlists SET updated_at=unixepoch()-172800;
    UPDATE song_role_revisions SET created_at=unixepoch()-172800;
    INSERT INTO conversations(workspace_id,kind,title,scope,created_at,last_at)
    SELECT workspace_id,'add','Maanlicht','internal',1,1 FROM songs WHERE id=${song};
    UPDATE conversations SET outcome='applied',closed_at=unixepoch()*1000 WHERE title='Maanlicht';
    INSERT INTO recordings(workspace_id,day,size,state,visibility,shared_at,chapters_json)
    SELECT workspace_id,'${date(-2)}',1,'published','band',unixepoch(),'[{"start":13.6,"end":77,"song":${song},"id":"take"}]' FROM songs WHERE id=${song};
    INSERT INTO song_refs(workspace_id,song_id,recording_id,chapter,set_at)
    SELECT workspace_id,${song},id,'take',unixepoch()*1000 FROM recordings WHERE id=last_insert_rowid()`);
  await b.go('/vandaag');
  check(await shown(b,'#jdCatchup a[href*="?t=13.6"]'),'reference lead-in links directly to the right chapter');
  check(await shown(b,'#jdCatchup a[href^="/overleg/"]'),'applied proposal opens its thread');
  await shots(b,'today','#jdCatchup');
  await b.click('#jdCatchup [data-change]');
  check(await b.until("return document.querySelector('.songRoles[open]')?.textContent.includes('Tweede stem')"),'exact roster opens inside Vandaag');
  await b.go('/vandaag');
  check(await shown(b,'#jdCatchup [data-catchup=read]'),'reload preserved updates');
  await role('Intro');
  await b.click('#jdCatchup [data-catchup=read]');
  check(await shown(b,'#jdCatchup [data-catchup=more]'),'a late arrival prevents accidental acknowledgement');
  await b.click('#jdCatchup [data-catchup=more]');
  await b.click('#jdCatchup [data-catchup=read]');
  check(await b.until("return document.querySelector('#jdCatchup')?.textContent.includes('Geen nieuwe')"),'acknowledged on purpose');
  check(!(await call(b,'GET','/api/catchup')).items.length&&(await call(a,'GET','/api/catchup')).items.length>0,'only this member moved on');
  // A topic about my song needs no mention. A mention remains personal.
  const thread=await call(a,'POST','/api/convs',{kind:'topic',song,title:'Einde na de brug?',text:'Gaan we meteen naar het slot?'});
  const news=`#jdCatchup a[data-news=topic][href="/overleg/onderwerpen?onderwerp=${thread.id}"]`;
  for (const [w,h] of [[1440,900],[390,844]]) {
    await b.size(w,h);
    await b.go('/vandaag');
    check(await shown(b,news),'new topic about my part at '+w);
    check(await b.ev(`const links=document.querySelectorAll('${news}'),el=links[0];
      return links.length===1&&el.textContent.includes('Zomerregen')&&el.textContent.includes('Einde na de brug?')&&
        !el.textContent.includes('Gaan we meteen')&&el.scrollWidth<=el.clientWidth+1&&el.getBoundingClientRect().right<=innerWidth+1`),'song, topic and no private message preview at '+w);
    await b.click(news);
    check(await b.until(`return location.pathname.endsWith('/overleg/onderwerpen')&&new URLSearchParams(location.search).get('onderwerp')==='${thread.id}'&&
      document.querySelector('#inspB .tkh')?.textContent.includes('Einde na de brug?')&&
      document.querySelector('#inspB .cvl')?.textContent.includes('Gaan we meteen naar het slot?')&&
      document.querySelector('#inspB .cvl').getBoundingClientRect().width>0`),'opens the actual discussion at '+w,await b.ev(`return [location.pathname,location.search,document.querySelector('#inspB')?.innerText.slice(0,200),document.querySelector('#vTalk')?.innerText.slice(-130)]`));
  }
  await b.go('/vandaag');
  const personal=await call(a,'POST','/api/convs/'+thread.id+'/messages',{text:'@Pim kun jij beginnen?'});
  check(await b.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='mention'&&n.message===${personal.id})`),'a personal mention still reaches the bell');
  check((await call(b,'GET','/api/catchup')).items.filter(it=>it.thread===thread.id).length===1,'opening the discussion or replying cannot multiply a topic');
  await b.go('/liedjes');
  check(await shown(b,'#sMoment [data-kind=prep]'),'a delayed preparation check in Liedjes');
  await shots(b,'tip','#sMoment .momc');
  await b.click('#sMoment [data-mc=act]');
  check(await b.until("return document.querySelector('.songRoles[open]')?.textContent.includes('Alleen deze avond')"),'tip addresses only this rehearsal');
  await b.go('/repetitie/'+night);
  check(await shown(b,'.prepChecks summary'),'checks at the rehearsal');
  await b.click('.prepChecks summary');
  await shots(b,'prep','.prepChecks');
  await b.click('.prepCheck[data-check=date] [data-hide]');
  check(await b.until('return !document.querySelector(".prepCheck[data-check=date]")'),'personal dismissal');
  check(!(await call(b,'GET','/api/momenten/checks/'+night)).some(c=>c.check==='date'),'dismissal persisted');
  // W31 · Sinds je laatste keer (A1 3D): Pim back from a week away. The song he practised changed, a remark is
  // for his part, a date waits for his answer, and new takes sit with the band's news; one union on Vandaag.
  const me=await call(b,'GET','/api/me');
  const zout=await call(a,'POST','/api/songs',{body:'Title: Zout\n\n[Vers]\nC        G\nzout op je huid\n\n[Refrein]\nAm\nlaat maar\n'});
  sql(`UPDATE revisions SET created_at=unixepoch()-20*86400 WHERE song_id=${zout.id};
    INSERT INTO practice_log(workspace_id,member_id,song_id,at) SELECT workspace_id,${me.id},${zout.id},unixepoch()-8*86400 FROM songs WHERE id=${zout.id}`);
  await call(a,'PUT','/api/songs/'+zout.id,{body:'Title: Zout\n\n[Vers]\nC        F\nzout op je huid\n\n[Refrein]\nAm\nlaat maar\n',base:zout.rev});
  const remark=await call(a,'POST',`/api/songs/${zout.id}/comments`,{text:'Stop na het refrein',role:'gitaar'});
  const songRow=`#jdCatchup [data-since-song="${zout.id}"]`;
  for (const [w,h] of [[1440,900],[390,844]]) {
    await b.size(w,h);
    await b.go('/vandaag');
    check(await shown(b,`${songRow} a.jdrow[href="/liedjes/${zout.id}"]`),'W31: the song changed since I practised it, at '+w);
    check(await b.ev(`const t=document.querySelector('${songRow}').textContent;return t.includes('Zout')&&t.includes('Anna')&&t.includes('oefende')`),'W31: who changed it and when I last played it, at '+w,await b.ev(`return document.querySelector('${songRow}')?.textContent`));
    await b.click(`${songRow} [data-diff]`);
    check(await shown(b,`${songRow} .jddiff:not([hidden]) .hdiff .d-chg`),'W31: the changed line is marked, at '+w);
    check(await b.ev(`const d=document.querySelector('${songRow} .hdiff');const r=d.getBoundingClientRect();return d.querySelectorAll('.d-chg').length===1&&r.right<=innerWidth+1&&!d.textContent.includes('laat maar')`),'W31: only the changed line and its neighbour, inside the screen, at '+w);
    check(await shown(b,`#jdCatchup a[data-since=remark][href="/overleg/${remark.conv}#m${remark.id}"]`),'W31: the open remark for my part, at '+w);
    check(await b.ev(`return document.querySelectorAll('#jdCatchup a[href^="/overleg/${remark.conv}"]').length`)===1,'W31: the topic the remark opened is one row, at '+w);
    check(await shown(b,'#jdCatchup a[data-since=date][href*="antwoord=avond"]'),'W31: the date that waits for my answer, at '+w);
    check(await b.ev(`const h=[...document.querySelectorAll('#jdCatchup .jdsub')].map(x=>x.textContent);return h[0]==='Wacht op je antwoord'&&h.includes('Opmerkingen voor jouw partij')&&document.querySelector('#jdCatchup h3').textContent==='Sinds je laatste keer'`),'W31: one card, dates first, at '+w);
  }
  // The lines stay open while the band works on: a change elsewhere redraws Vandaag (live), and
  // the song Pim is reading keeps its open Wat is er anders.
  await b.ev(`document.querySelector('#jdCatchup .jhead').dataset.before='1'`);
  // Pim reads the open lines in the middle of the screen; every moment of the redraw is watched: they never
  // leave (an empty card while Vandaag asks again, lines loading anew) and never jump away from where he reads.
  await b.ev(`document.querySelector('${songRow} .jddiff').scrollIntoView({block:'center'})`); await sleep(300);
  await b.ev(`const at=()=>{const d=document.querySelector('${songRow} .jddiff:not([hidden]) .hdiff .d-chg');return d?Math.round(d.getBoundingClientRect().top):null};
    window.__rd={top0:at(),gone:0,maxMove:0};window.__mo=new MutationObserver(()=>{const t=at();if(t==null)window.__rd.gone++;else window.__rd.maxMove=Math.max(window.__rd.maxMove,Math.abs(t-window.__rd.top0))});
    window.__mo.observe(document.getElementById('vToday'),{childList:true,subtree:true,attributes:true})`);
  await call(a,'POST',`/api/songs/${song}/comments`,{text:'Iets later beginnen'});
  check(await b.until(`return !document.querySelector('#jdCatchup .jhead[data-before]')&&!!document.querySelector('#jdCatchup .jhead')`,15000),'W31: a bandmate\'s change redraws Vandaag');
  check(await b.until(`return !!document.querySelector('${songRow} .jddiff:not([hidden]) .hdiff .d-chg')&&document.querySelector('${songRow} [data-diff]').getAttribute('aria-expanded')==='true'`,5000),'W31: the open lines stay open through that redraw');
  await sleep(500);
  const rd=await b.ev(`window.__mo.disconnect();return window.__rd`);
  check(rd.top0!=null&&rd.gone===0&&rd.maxMove<=40,'W31: through the redraw the open lines never leave the screen or jump away from where Pim reads',rd);
  await shots(b,'since','#jdCatchup');
  // Visual review: the card at 390 and 1440, light and dark, the song's lines open.
  if (process.env.CATCHUP_SHOTS) for (const dark of [false,true]) for (const [w,h] of [[1440,900],[390,844]]) {
    await b.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
    await b.size(w,h);
    await b.go('/vandaag');
    await shown(b,`${songRow} [data-diff]`);
    await b.click(`${songRow} [data-diff]`);
    await shown(b,`${songRow} .hdiff`);
    await b.ev(`document.querySelector('#jdCatchup').scrollIntoView({block:'start'})`);
    await sleep(300);
    await b.shot(`${process.env.CATCHUP_SHOTS}/w31-since-${w}-${dark?'dark':'light'}.png`);
  }
  await b.send('Emulation.setEmulatedMedia',{features:[]});
  await b.ev(`document.querySelector('#jdCatchup a[data-since=remark]').scrollIntoView({block:'center'})`);
  await b.click(`#jdCatchup a[data-since=remark]`);
  check(await b.until(`return (location.pathname==='/overleg/${remark.conv}'||new URLSearchParams(location.search).get('onderwerp')==='${remark.conv}')&&
    document.body.innerText.includes('Stop na het refrein')`),'W31: the remark opens where it was said',await b.ev(`return [location.pathname,location.search]`));
  // Alles als gelezen: the song and the remark are read, the date still waits for the answer.
  await b.go('/vandaag');
  check(await shown(b,'#jdCatchup [data-catchup]'),'W31: read button');
  while (await b.ev(`return document.querySelector('#jdCatchup [data-catchup]')?.dataset.catchup==='more'`)) await b.click('#jdCatchup [data-catchup=more]');
  await b.click('#jdCatchup [data-catchup=read]');
  check(await b.until(`return !document.querySelector('${songRow}')&&!document.querySelector('#jdCatchup [data-since=remark]')&&!!document.querySelector('#jdCatchup [data-since=date]')`),'W31: read: song and remark gone, the date still waits');
  // M40 · Gemist shows the planning (A2 BC-24): Anna cancels a rehearsal ahead, and Pim missed yesterday's
  // rehearsal where Anna typed two band notes in the kladblok. One quiet line each, pull only, no notice.
  const ahead=(await call(a,'POST','/api/planner/events',{day:date(4),part:'avond',kind:'repetitie',state:'bevestigd',start:'19:30'}));
  await call(a,'PUT',`/api/planner/events/${ahead.id}/state`,{state:'geschrapt',rev:ahead.rev});
  const missed=(await call(a,'POST','/api/planner/events',{day:date(-1),part:'avond',kind:'repetitie',state:'bevestigd',start:'20:00'}));
  sql(`INSERT INTO availability(workspace_id,member_id,day,part,answer,updated_at,confirmed_at,set_ms) VALUES((SELECT workspace_id FROM members WHERE id=${me.id}),${me.id},'${date(-1)}','avond','niet',1,1,1)`);
  const nightKey=`n${date(-1)}_avond_${missed.id}`;
  for (const [i,body] of ['intro twee keer','brug langzamer'].entries()) await call(a,'POST',`/api/pad/night/${nightKey}`,{scope:'band',body,client:'m40-'+i});
  await call(a,'POST',`/api/pad/night/${nightKey}`,{scope:'me',body:'alleen voor Anna',client:'m40-me'});
  const noticesBefore=sql(`SELECT count(*) FROM notices WHERE member_id=${me.id}`);
  for (const [w,h] of [[1440,900],[390,844]]) {
    await b.size(w,h);
    await b.go('/vandaag');
    check(await shown(b,`#jdCatchup a[data-news=date][href*="event=${ahead.id}"]`),'M40: the cancelled rehearsal is one quiet line, at '+w);
    check(await b.ev(`const t=document.querySelector('#jdCatchup a[data-news=date][href*="event=${ahead.id}"]').textContent;return t.includes('Repetitie')&&t.includes('Geschrapt')&&t.includes('Anna')`),'M40: what happened to which date and by whom, at '+w,await b.ev(`return document.querySelector('#jdCatchup a[data-news=date]')?.textContent`));
    check(await shown(b,`#jdCatchup a[data-news=notes][href="/afspraak/${missed.id}#kladblok"]`),'M40: the missed evening\'s band notes, linked to its kladblok, at '+w);
    check(await b.ev(`const t=document.querySelector('#jdCatchup a[data-news=notes]').textContent;return t.includes('2 bandnotities')&&!t.includes('intro')&&!t.includes('Anna')`),'M40: counted, never the text, at '+w);
    check(await b.ev(`return [...document.querySelectorAll('#jdCatchup .jdsub')].some(x=>x.textContent==='In de agenda')`),'M40: under their own heading, at '+w);
  }
  check(sql(`SELECT count(*) FROM notices WHERE member_id=${me.id}`)===noticesBefore,'M40: band notes make no notice');
  if (process.env.CATCHUP_SHOTS) for (const dark of [false,true]) for (const [w,h] of [[1440,900],[390,844]]) {
    await b.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
    await b.size(w,h); await b.go('/vandaag'); await shown(b,'#jdCatchup a[data-news=notes]');
    await b.ev(`document.querySelector('#jdCatchup a[data-news=notes]').scrollIntoView({block:'center'})`); await sleep(300);
    await b.shot(`${process.env.CATCHUP_SHOTS}/m40-since-${w}-${dark?'dark':'light'}.png`);
  }
  await b.send('Emulation.setEmulatedMedia',{features:[]});
  await b.size(1440,900); await b.go('/vandaag');
  await b.click(`#jdCatchup a[data-news=notes]`);
  check(await b.until(`return location.pathname.endsWith('/afspraak/${missed.id}')&&document.querySelector('#kladblok')?.textContent.includes('brug langzamer')`, 9000),'M40: the line opens the evening\'s kladblok with the notes');
}catch(e){finish(e)}
finish();
