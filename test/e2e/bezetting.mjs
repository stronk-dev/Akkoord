// Four players, multiple parts and one stand-in. The same people should
// appear in Band and on the date, without duplicate rows or searches.
import { page, check, finish } from './cdp.mjs';
import { migratedVoices } from './voice-fixture.mjs';
import { execFileSync } from 'node:child_process';
const [base, one, two, three, four, five, db] = process.argv.slice(2);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = n => iso(new Date(Date.now() + n * 86400000));
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {ok:r.ok,status:r.status,j:t?JSON.parse(t):null}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/bezetting-${name}.png`) };
const slot = (p, role) => p.ev(`const s=document.querySelector('#vAfspraak [data-b=kom] .plslot[data-role="${role}"]');return s&&{state:s.dataset.state,open:s.classList.contains('open'),text:s.textContent.replace(/\\s+/g,' ').trim(),find:!!s.querySelector('[data-a=findsub]')}`);
const plan = p => api(p, 'GET', `/api/planner?from=${day(0)}&to=${day(10)}`).then(r => r.j);

try {
  const N = await page(base), B = await page(base), V = await page(base), L=await page(base), J=await page(base);
  await N.join(one, 'Noor'); await B.join(two, 'Bram'); await V.join(three, 'Vera');
  await api(N, 'PUT', '/api/planner/roles', { roles: ['zang'] });
  await api(B, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  await api(V, 'PUT', '/api/planner/roles', { roles: ['basgitaar'] });
  const vera = (await api(V, 'GET', '/api/me')).j.id;
  check((await api(N, 'PUT', `/api/members/${vera}/tier`, { tier: 'invaller' })).status < 300, 'setup: Vera is an invaller of the band');
  await L.join(four,'Lies'); await J.join(five,'Jules');
  await api(N,'PUT','/api/planner/roles',{roles:['gitaar','zang']});
  await api(L,'PUT','/api/planner/roles',{roles:['altsaxofoon','toetsen']});
  await api(J,'PUT','/api/planner/roles',{roles:['drums','tweede stem']});
  const noor=(await api(N,'GET','/api/me')).j.id, bram=(await api(B,'GET','/api/me')).j.id;
  const gig = (await api(N, 'POST', '/api/planner/events', { day: day(5), part: 'avond', kind: 'optreden', state: 'bevestigd', start: '21:00', place: 'Café De Brug' })).j;
  check(gig?.id, 'setup: a gig on Saturday', gig);

  const bandRow=`#bLineup [data-ln-member="${bram}"]`;
  const bramRow=`dialog.lued [data-person="${bram}"]`;
  const dateRow=`#vAfspraak [data-b=kom] .plslot[data-member="${bram}"]`;
  await N.go('/band/leden#bezetting');
  await N.until(`return !!document.querySelector('#bLineup [data-lineup-band]')`);
  const point=await N.ev(`const b=document.querySelector('#bLeden [data-person="${bram}"]');b.scrollIntoView({block:'center',behavior:'instant'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}`);
  for (const type of ['mousePressed','mouseReleased']) await N.send('Input.dispatchMouseEvent',{ type,...point,button:'right',buttons:2,clickCount:1 });
  check(await N.until(`return [...document.querySelectorAll('.ctx button')].some(b=>b.textContent.trim()==='Rollen'&&!b.disabled)`),'a bandmate’s context menu offers Rollen');
  await N.ev(`[...document.querySelectorAll('.ctx button')].find(b=>b.textContent.trim()==='Rollen').click()`);
  check(await N.until(`return document.querySelector('${bramRow} [data-add]')?.checkVisibility()`, 15000),'Rollen opens the real lineup editor');
  await N.click(bramRow+' [data-add]');
  check(await N.ev(`const picks=[...document.querySelectorAll('.lupick [data-pick]')];return picks[0]&&picks.filter(x=>['zang','tweede stem'].includes(x.dataset.pick)&&x.getAttribute('aria-pressed')==='false').length===2`),'both voice names available, neither selected for a bass player');
  await N.click('.lupick [data-pick="tweede stem"]');
  check(await N.ev(`return document.querySelectorAll('.lupick [name=voiceKind]').length===2&&!document.querySelector('.lupick [name=voiceKind]:checked')`),'voice kind is independent of the selected word, with no default');
  if(await N.ev(`return !!document.querySelector('.lupick [name=voiceKind]')`))await N.click('.lupick [name=voiceKind][value=backing]');
  await N.click('.lupick [data-close]');
  await N.click('dialog.lued [data-save]');
  check(await N.until(`return !document.querySelector('dialog.lued')&&document.querySelector('${bandRow}')?.textContent.includes('backing')`),'a member adds a backing voice for another member');
  check(await B.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='roles'&&n.by==='Noor')`),'Bram receives the role change in his own bell');
  check((await api(B,'GET','/api/me')).j.usual.includes('tweede stem'),'his profile shows the change');
  const before=await plan(N);
  check(before.lineup.length===8 && before.lineup.filter(s=>s.member===bram).length===2,'four players with eight roles',before.lineup);
  for(const [w,h] of [[1440,900],[390,844]]){
    await N.size(w,h);
    await N.go('/band/leden#bezetting');
    check(await N.until(`const b=document.querySelector('#bLineup');return b?.querySelectorAll('[data-ln-member]').length===4&&b.querySelectorAll('${bandRow} small').length===2&&!b.querySelector('.lnstaff')&&b.querySelector('.lnbar')?.textContent.includes('Wacht op 4')&&b.scrollWidth<=b.clientWidth+1`),`one row per person and one verdict per date, no false gaps (${w})`);
    await shot(N,`rollen-${w}`);
    await N.click(bandRow);
    check(await N.until(`return !!document.querySelector('#inspB [data-card="${bram}"]')`),`a player's row opens their card (${w})`);
    await N.click('#inspX');
    await N.click('#bLineup .lnbar');
    check(await N.until(`return location.pathname.endsWith('/afspraak/${gig.id}')&&document.querySelectorAll('#vAfspraak [data-b=kom] .plslot').length===4`),`one tap opens the appointment, four people (${w})`);
  }
  await V.go('/band/leden#bezetting');
  check(await V.until(`return document.querySelector('#bLineup')?.textContent.includes('drums')&&!document.querySelector('#bLineup [data-lineup-band]')`),'a stand-in sees the standing plan without edit rights');
  const answer=(p,answer)=>api(p,'PUT','/api/planner/availability',{day:gig.day,part:'avond',answer});
  for(const p of [N,L,J])await answer(p,'kan');
  await answer(B,'niet');
  check(await N.until(`const r=document.querySelector('${dateRow}');return r?.dataset.state==='open'&&r.textContent.includes('kan niet')&&r.querySelectorAll('[data-a=findsub]').length===1`,8000),'one absent bassist gets one search',await slot(N,'bas'));
  for(const [w,h] of [[1440,900],[390,844]]){
    await N.size(w,h);
    await N.go(`/afspraak/${gig.id}`);
    check(await N.until(`const rows=document.querySelectorAll('#vAfspraak [data-b=kom] .plslot'),r=document.querySelector('${dateRow}');return rows.length===4&&rows[0].dataset.member==='${noor}'&&r?.querySelector('[data-a=findsub]')?.dataset.roles===JSON.stringify(['bas'])&&r.textContent.includes('optioneel')`),`own row first, only bass missing (${w})`);
    await N.click('#vAfspraak [data-b=kom] [data-a=lineup]');
    await N.click(bramRow+' [data-play]');
    check(await N.until(`const d=document.querySelector('dialog.lued'),r=d.querySelector('${bramRow}'),btn=d.querySelector('[data-save]').getBoundingClientRect();return d.querySelectorAll('[data-person]').length===4&&r.querySelectorAll('[data-for]').length===2&&r.querySelector('[data-propose]')?.textContent.includes('Vera')&&btn.bottom<=innerHeight&&btn.top>0&&d.scrollWidth<=d.clientWidth+1&&d.scrollHeight<=d.clientHeight+1`),`one screen with both roles, proposal and Save visible (${w})`);
    await N.click(bramRow+' [data-propose]');
    check(await N.ev(`const choices=[...document.querySelectorAll('${bramRow} [data-for]')].map(e=>e.value);return choices.includes('${vera}')&&choices.includes('-1')`),'Vera takes bass and the optional backing stays out');
    await shot(N,`dialoog-datum-${w}`);
    if(w===1440)await N.click('dialog.lued [data-cancel]');
  }
  await N.click('dialog.lued [data-save]');
  check(await N.until(`return !document.querySelector('dialog.lued')&&document.querySelector('#vAfspraak .plown')&&document.querySelector('#vAfspraak .plslot[data-role=bas]')?.textContent.includes('Vera')`),'the replacement applies only to this date');
  for(const w of [390,1440]){
    await N.size(w,w===390?844:900);
    check(await N.until(`return document.querySelector('${dateRow}')?.textContent.includes('kan niet')`,8000),'after substitution the absent member stays visible at '+w);
    await N.go('/band/leden#bezetting');
    check(await N.until(`return document.querySelector('#bLineup .lnbar')?.innerText.includes('Bram kan niet')`,8000),'the date tile explains the changed line-up at '+w);
    await shot(N,`reason-${w}`);
    await N.go(`/afspraak/${gig.id}`);
  }
  await answer(V,'kan');
  // I09: the gig page's Klaar voor carries the line-up; Kom je? itself is answered on the day sheet.
  await N.go(`/afspraak/${gig.id}`);
  check(await N.until(`return /compleet/i.test(document.querySelector('#vAfspraak [data-b=klaar] .brlineup')?.textContent||'')`,8000),'the date is complete after Vera answers');
  await N.go('/band/leden#bezetting');
  check(await N.until(`return document.querySelector('${bandRow}')?.textContent.includes('bas')&&document.querySelector('#bLineup .lnbar')?.textContent.includes('Compleet')`),'Band still shows Bram and a complete date');
  await N.go(`/planner/${gig.day.slice(0,7)}`);
  await N.click(`.pday[data-day="${gig.day}"] .dn`);
  check(await N.until(`return document.querySelector('#inspB .plpart[data-part=avond] .plok')?.textContent.includes('Compleet: elke partij wordt gespeeld')`),'Planner agrees');
  await N.go(`/afspraak/${gig.id}`);
  check(await N.until(`return document.querySelector('#vAfspraak [data-b=klaar] .brlineup')?.textContent.includes('compleet')`),'Klaar voor agrees');
  await answer(V,'niet');
  await N.go(`/afspraak/${gig.id}`);
  await N.until(`return !!document.querySelector('#vAfspraak [data-a=lineup]')`);
  await N.click('#vAfspraak [data-b=kom] [data-a=lineup]');
  await N.click('dialog.lued [data-reset]');
  check(await N.until(`return !document.querySelector('dialog.lued')&&document.querySelector('${dateRow}')?.textContent.includes('backing')&&!document.querySelector('#vAfspraak .plown')`),'reset restores Bram and both roles');
  await api(B,'PUT','/api/planner/roles',{roles:['bas','trompet'],usual:['bas','trompet']});
  const after=await plan(N);
  check(after.lineup.some(s=>s.member===bram&&s.role==='trompet')&&!after.lineup.some(s=>s.member===bram&&s.role==='tweede stem'),'profile edits continue to update the standing plan');
  migratedVoices(db,bram);
  check((await plan(N)).lineup.filter(s=>s.member===bram&&s.own_part===false).length===2,'legacy backing voices migrate as optional');
  await N.go('/agenda');
  check(await N.until(`const r=document.querySelector('#agList [data-gig="${gig.id}"] .agline');return r?.querySelector('.agmark')&&!r.innerText.includes('Mist:')`),'an absent backing singer leaves no gap');
  // M37 · Own regular sub first (A2 BC-4): Bram cannot play the next gig. The open bass offers
  // Vraag Vera (the band's own invaller who plays it) before Invaller zoeken; one tap puts her on
  // this date and asks her once; a later save of the line-up asks nobody again.
  const sql=q=>execFileSync('sqlite3',[db,'.timeout 3000',q],{encoding:'utf8'}).trim();
  const gig2=(await api(N,'POST','/api/planner/events',{day:day(8),part:'avond',kind:'optreden',state:'bevestigd',start:'20:30',place:'Zaal Noord'})).j;
  await api(V,'PUT','/api/planner/roles',{roles:['basgitaar']}); // the voice fixture above rewrote the roles table
  check((await api(N,'PUT',`/api/planner/events/${gig2.id}/lineup`,{slots:[{role:'zang',member:noor,own_part:true},{role:'bas',member:bram,own_part:true}]})).ok,'setup M37: Bram on bass for this gig');
  await api(B,'PUT','/api/planner/availability',{day:gig2.day,part:'avond',answer:'niet'});
  const row2=`#vAfspraak [data-b=kom] .plslot[data-member="${bram}"]`;
  for (const dark of [false,true]) for (const [w,h] of [[1440,900],[390,844]]) {
    await N.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:dark?'dark':'light'}]});
    await N.size(w,h);
    await N.go(`/afspraak/${gig2.id}`);
    check(await N.until(`const r=document.querySelector('${row2}');const b=[...(r?.querySelectorAll('.plsacts button')||[])];const i=b.findIndex(x=>x.dataset.a==='asksub'),j=b.findIndex(x=>x.dataset.a==='findsub');
      const q=b[i]?.getBoundingClientRect();return i>=0&&j>i&&b[i].textContent.trim()==='Vraag Vera'&&q.height>=32&&q.right<=innerWidth+1&&document.documentElement.scrollWidth<=innerWidth+1`,9000),`M37: the open bass offers Vraag Vera before Invaller zoeken (${w}${dark?' dark':''})`,await slot(N,'bas'));
    if (process.env.E2E_SHOTS) { await N.ev(`document.querySelector('${row2}').scrollIntoView({block:'center'})`); await new Promise(r=>setTimeout(r,250)); await shot(N,`m37-vraag-${w}-${dark?'dark':'light'}`) }
  }
  await N.send('Emulation.setEmulatedMedia',{features:[]});
  await N.click(`${row2} [data-a=asksub]`);
  check(await N.until(`return document.querySelector('#vAfspraak .plslot[data-role=bas]')?.textContent.includes('Vera')&&/Vera staat op bas/.test(document.getElementById('toast')?.textContent||'')`,9000),'M37: one tap puts Vera on the bass for this date',[await slot(N,'bas'),await N.ev(`return document.getElementById('toast')?.textContent`)]);
  const asked=()=>+sql(`SELECT count(*) FROM notices WHERE member_id=${vera} AND kind='reminder' AND event_id=${gig2.id}`);
  check(asked()===1,'M37: Vera is asked once',asked());
  const lineup2=(await plan(N)).events.find(e=>e.id===gig2.id).lineup;
  check(lineup2.some(s=>s.role==='bas'&&s.member===vera),'M37: the date\'s own line-up has Vera on bass',lineup2);
  await api(N,'PUT',`/api/planner/events/${gig2.id}/lineup`,{slots:lineup2});
  check(asked()===1,'M37: saving the line-up again asks nobody twice',asked());
  check(await V.until(`return (await (await fetch('/api/notices')).json()).some(n=>n.kind==='reminder'&&n.event===${gig2.id})`,8000),'M37: Vera finds the question in her bell',[await V.ev(`return JSON.stringify(await (await fetch('/api/notices')).json()).slice(0,600)`),sql(`SELECT id,kind,event_id,day,what,by_member FROM notices WHERE member_id=${vera} ORDER BY id DESC LIMIT 3`)]);
} catch (e) { console.error(e); check(false, 'threw: ' + e.message) }
finish();
