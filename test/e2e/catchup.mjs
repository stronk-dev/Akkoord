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
}catch(e){finish(e)}
finish();
