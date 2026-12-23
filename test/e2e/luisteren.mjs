// Authenticated Scene music at both shell widths. Use a private band release,
// an audience-wide release, and a real personal upload from the no-band start.
import { existsSync, readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { page, check, finish, sleep } from './cdp.mjs';
import { MAKE_WAV } from './listenshots.mjs';

const [BASE, INV_A, INV_F, INV_J, INV_X, BIN, DB] = process.argv.slice(2);
const DAY = '2026-12-05';
const H = `{'Content-Type':'application/json','X-Akkoord':'1'}`;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:${H}${body === undefined ? '' : `,body:JSON.stringify(${JSON.stringify(body)})`}});let j=null;try{j=await r.json()}catch{};return {status:r.status,j}`;

const find = (p, selector) => p.until(`return !!document.querySelector(${JSON.stringify(selector)})`, 10000);
async function target(p, selector, name, fold = false) {
  for (const w of [1440,390]) {
    await p.size(w, w === 390 ? 844 : 1000);
    if (!fold) await p.ev(`document.querySelector(${JSON.stringify(selector)})?.scrollIntoView({block:'center'})`);
    await sleep(220);
    check(await p.ev(`const e=document.querySelector(${JSON.stringify(selector)});if(!e)return false;
      const r=e.getBoundingClientRect();
      return document.documentElement.scrollWidth<=innerWidth+1&&r.width>=44&&r.height>=44&&r.left>=0&&r.right<=innerWidth+1&&
        e.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2))`), `${name} fits and receives taps at ${w}`,
      await p.ev(`const e=document.querySelector(${JSON.stringify(selector)}),r=e?.getBoundingClientRect();return [r,document.documentElement.scrollWidth,r&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2)?.className]`));
    if (name === 'owner') check(await p.ev(`const actions=[...document.querySelectorAll('#scListenOwn :is(a,button)')];
      return actions.length===2 && !document.querySelector('#scListenOwn button') && actions.every(el=>{
        const r=el.getBoundingClientRect();
        return r.height>=44 && r.width>=44 && r.left>=0 && r.right<=innerWidth+1 &&
          el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }) && !document.querySelector('[data-listen=nieuw] .lsmanage')`), 'both release libraries fit and respond, while discovery stays compact at '+w);
    const dir = process.env.E2E_SHOTS || process.env.SHOTS;
    if (dir) await p.shot(`${dir}/luisteren-${name}-${w}.png`);
  }
}
try {
  const A = await page(BASE), F = await page(BASE), J = await page(BASE), X = await page(BASE);
  await A.join(INV_A,'Roos'); await F.join(INV_F,'Lotte'); await J.join(INV_J,'Femke'); await X.join(INV_X,'Koen');
  const band = (await A.ev(req('GET','/api/me'))).j.workspace.id;
  for (const p of [F,J]) {
    const me = (await p.ev(req('GET','/api/me'))).j;
    check((await A.ev(req('PUT',`/api/members/${me.id}/tier`,{tier:'aanhang'}))).status===200,'joins the audience');
  }
  // The first day (P0-44): nothing released yet. A lid gets Breng iets uit for the
  // band; an aanhang, who cannot release, reads the line without an action.
  await A.send('Page.bringToFront');
  await A.go('/scene/luisteren');
  check(await find(A,'#lsFirst [data-first=release]')&&await A.ev(`return /Breng iets uit/.test(document.getElementById('lsFirst').textContent)&&!!document.querySelector('[data-listen=nieuw] #lsFirst')`),'first day: Luisteren offers a lid Breng iets uit', await A.ev(`return document.querySelector('[data-listen=nieuw]')?.innerText`));
  await target(A,'#lsFirst [data-first=release]','first-release');
  await A.click('#lsFirst [data-first=release]');
  check(await find(A,'#releaseStart[open]'),'Breng iets uit starts the same release as the Scene header');
  await A.click('#releaseStart [data-close]');
  check(await A.until(`return !document.getElementById('releaseStart')`),'the release dialog closes again');
  await F.send('Page.bringToFront');
  await F.go('/scene/luisteren');
  check(await find(F,'[data-listen=nieuw] #lsFirst')&&await F.ev(`return !document.querySelector('#lsFirst button')`),'first day: an aanhang sees the empty line without a release action');
  await F.go('/agenda');
  const account=(await F.ev(req('GET','/api/me'))).j.account;
  const sql=q=>execFileSync('sqlite3',['-cmd','.timeout 5000',DB,q],{encoding:'utf8'}).trim();
  // Replay the migration's backfill on the browser runner's isolated database.
  // This account had no follow row before the upgrade.
  const migration=new URL('../../internal/db/migrations/0196_aanhang_follow.sql',import.meta.url);
  if(existsSync(migration)){
    const backfill=readFileSync(migration,'utf8').split('-- Existing supporters')[1];
    if(!backfill)throw Error('missing supporter backfill');
    sql(`BEGIN IMMEDIATE;
      DELETE FROM band_follows WHERE account_id=${account} AND workspace_id=${band};
      DELETE FROM scene_notices WHERE account_id=${account} AND kind='aanhang';
      ${backfill}
      COMMIT;`);
  }
  check(sql(`SELECT count(*) FROM band_follows WHERE account_id=${account} AND workspace_id=${band}`)==='1','existing supporter follows after migration');
  check(await F.ev(`const list=await (await fetch('/api/notices')).json();return list.filter(n=>n.kind==='scene-aanhang'&&n.follow_band===${band}).length===1&&!list.some(n=>n.kind==='scene-release')`),'one notice and no previous releases');
  await J.go('/agenda');
  check((await J.ev(req('POST','/api/band/leave'))).status<300,'musician leaves only band');
  await J.go('/vandaag');
  check(await find(J, '#tDemo [data-demo]'), 'the no-band home offers a personal file');
  await target(J,'#tDemo [data-demo]', 'demo');
  await J.click('#tDemo [data-demo]');
  await find(J,'#releaseStart input[type=file]');
  await J.ev(`${MAKE_WAV}
    const dt=new DataTransfer();dt.items.add(new File([b],'Maanlicht.wav',{type:'audio/wav'}));
    const input=document.querySelector('#releaseStart input[type=file]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await J.until(`const f=document.querySelector('#relDlg[open] form');return f&&f.elements.namedItem('title').value==='Maanlicht'&&f.kind.value==='demo'&&f.aud.value==='scene'`,30000),'title, Demo and server audience are ready');
  check(await find(J,'#relDlg [name=own][value=own]:checked')&&await find(J,'#relSave:enabled'),'a personal demo starts as own work');
  await J.click('#relSave');
  check(await find(J,'#relDone[open] [data-done-page]'), 'the signed-in link is ready');
  await J.click('#relDone [data-done-page]');
  check(await find(J, '#relPage #relTitle')&&await J.text('#relTitle')==='Maanlicht', 'confirmed personal release opens after upload');
  check(await find(J, '#relPage svg.relwave path[d]'), 'personal upload has its own waveform when processing finishes');
  const card = (await J.ev(req('GET','/api/me/muzikantkaart'))).j.card;
  check(card.on && card.id, 'the artist agreed to appear on a card');
  await A.go('/opnames');
  const src = await A.ev(`${MAKE_WAV}
    let r=await (await fetch('/api/recordings',{method:'POST',headers:${H},body:JSON.stringify({name:'Repetitie',day:'${DAY}',part:'avond',size:b.length,type:'audio/wav'})})).json();
    await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
    r=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}})).json();
    return r`);
  const done = await A.until(`const r=await (await fetch('/api/recordings/${src.id}')).json();return r.duration>11&&!(r.jobs||[]).some(j=>j.state==='queued'||j.state==='running')&&r`, 30000);
  const saved = await A.ev(req('PUT', `/api/recordings/${src.id}`, { name: 'Repetitie', day: DAY, part: 'avond', state: 'draft', duration: done?.duration ?? 12, rev: done?.rev ?? 0,
    chapters: [{ start: 1, end: 5, title: 'Nachtbus' }, { start: 6, end: 10, title: 'Avondrood' }], skips: [] }));
  check((await A.ev(req('POST', `/api/recordings/${src.id}/publish`, { rev: saved.j?.rev ?? 0 }))).status === 200, 'two takes are published');
  const takes = await A.until(`const l=(await (await fetch('/api/recordings')).json()).filter(r=>r.take&&r.state!=='uploading');return l.length===2&&l`, 30000);
  check(takes?.length === 2, 'two takes', takes);

  const later=Date.now()+3*86400000;
  const future=(await A.ev(req('POST','/api/band/releases',{recording:takes[0].id,title:'Morgenlicht',audience:'aanhang',release_at:later}))).j;
  const secret=(await A.ev(req('POST','/api/band/releases',{recording:takes[1].id,title:'Geheime brug',audience:'scene',release_at:later,announce:false}))).j;
  await F.send('Page.bringToFront');
  await F.go('/scene/luisteren');
  const upcoming='[data-upcoming="'+future.id+'"]';
  check(await find(F,upcoming)&&await F.ev(`return document.querySelector('#lsUpcoming').innerText.includes('Binnenkort')&&!document.querySelector('#scListening').innerText.includes('Geheime brug')&&(await fetch('/api/releases/${future.id}/audio')).status===404`),'announced and secret releases three days before publication');
  await target(F,upcoming+' [data-remind]','upcoming',true);
  await F.click(upcoming+' [data-remind]');
  check(await find(F,upcoming+' [data-remind][aria-pressed=true]'),'a supporter can request a reminder without hearing the recording');
  await X.go(secret.page);
  check(await find(X,'#relGone'),'the private schedule has no teaser even for its future audience');
  for(const x of [future,secret])check((await A.ev(req('PUT','/api/band/releases/'+x.id,{state:'withdrawn'}))).status===200,'remove the unused reservation');
  const hidden = (await A.ev(req('POST','/api/band/releases',{recording:takes[0].id,title:'Alleen hier',audience:'aanhang'}))).j;
  const open = (await A.ev(req('POST','/api/band/releases',{recording:takes[1].id,title:'De brug',audience:'scene',kind:'studio',own_work:true}))).j;
  check(hidden.id && open.id && open.kind==='studio','band releases made for two different audiences');

  await F.go('/agenda');
  const heard=await F.ev(`const rows=await(await fetch('/api/notices')).json();return rows.some(n=>n.kind==='scene-release'&&n.follow_band===${band}&&n.count===2)`);
  check(heard,'the next two releases reach the migrated supporter without a manual follow');
  if(!heard)await F.ev(req('PUT',`/api/scene/follow/${band}`,{on:true}));
  check((await F.ev(req('PUT',`/api/muzikanten/${card.id}/follow`,{on:true}))).status===200,'a fan can also follow another publisher');
  await F.size(390,844);
  await F.click('nav.rail [data-nav=scene]');
  check(await find(F,'[data-play-all]:not([hidden])')&&await F.ev(`return [...document.querySelectorAll('#scTabs a:not([hidden])')].map(a=>a.dataset.tab).join()==='luisteren,agenda'&&!document.querySelector('#scListenOwn')`),'first tap opens Luisteren, Spelen is next');
  await target(F,'[data-play-all]','fan',true);
  const stop='#scListening [data-stop-auto]';
  check(await F.ev(`return !!document.querySelector('${stop}')?.offsetWidth&&document.querySelector('#scListening').innerText.includes('Je volgt')`),'the one-time notice lets a supporter opt out');
  if(await F.ev(`return !!document.querySelector('${stop}')`)){
    await target(F,stop,'notice',true);
    await F.click(stop);
    check(await F.until(`return !!document.querySelector('#scListening [data-auto-again]')?.offsetWidth&&!document.querySelector('[data-listen=volg] [data-release="${hidden.id}"]')`),'opt-out removes the band from the queue');
    check((await F.ev(req('GET',`/api/releases/${hidden.id}`))).status===200,'opting out does not remove access');
    await target(F,'[data-auto-again]','optout',true);
    await F.click('[data-auto-again]');
    check(await F.until(`return !!document.querySelector('[data-listen=volg] [data-release="${hidden.id}"]')?.offsetWidth&&!document.querySelector('${stop}')`),'Toch volgen restores the queue without another notice');
  }
  await F.click('[data-play-all]');
  const starts = id => F.until(`const a=document.querySelector('#recAudio');return a&&!a.paused&&a.currentTime>0&&a.src.includes('/releases/${id}/audio')`);
  check(await starts(open.id),'second tap starts the most recent track');
  check(await F.ev(`return !navigator.mediaSession||navigator.mediaSession.metadata?.title==='De brug'`),'the system media controls have the current release');
  await F.ev(`const a=document.querySelector('#recAudio');a.currentTime=a.duration-.3`);
  await A.send('Page.bringToFront');
  check(await starts(hidden.id),'the native ended event advances the queue in a background tab');
  await F.send('Page.bringToFront');
  await F.click('#recNow [data-n=close]');
  // E83: starting a track and dragging it to the end is no listen.
  const people = id => Number(sql(`SELECT coalesce(sum(people),0) FROM release_listens WHERE release_id=${id}`));
  check(people(open.id) === 0, 'a supporter who skips to the end of a track counts no listen', people(open.id));
  await F.click(`[data-listen=volg] [data-release="${hidden.id}"] [data-ls-options]`);
  await F.click(`[data-listen=volg] [data-save-release="${hidden.id}"]`);
  check(await find(F,`[data-listen=lijst] [data-release="${hidden.id}"]`),'a saved track appears on the private list');

  await X.go('/scene/luisteren');
  const row=`[data-listen=nieuw] [data-release="${open.id}"]`;
  check(await find(X,row)&&await X.ev(`return !document.querySelector('[data-release="${hidden.id}"]')&&!document.querySelector('[data-listen=lijst] li')`),'an outsider sees neither the restricted title nor the private save');
  check((await X.ev(req('GET',`/api/releases/${hidden.id}`))).status===404,'the restricted release is inaccessible by id');
  await target(X,row+' [data-play-release]','discovery');
  await X.ev(`const el=document.querySelector('${row} b');el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))`);
  check(await X.until(`const m=document.querySelector('.ctx[aria-label="Release"]');return m&&['Afspelen','Release openen','Bewaren'].every(t=>m.textContent.includes(t))`),'right-click offers the row actions');
  await X.ev(`document.querySelector('.ctx [role=menuitem]').click()`);
  check(await find(X,'#recNow [data-volg=band][aria-pressed=false]'),'Nu speelt offers Volgen');
  await X.click('#recNow [data-volg=band]');
  check(await find(X,'#recNow [data-volg=band][aria-pressed=true]'),'follow without leaving playback');
  // E83: the outsider hears the whole (short) track from Luisteren: one person.
  check(await X.until(`const a=document.getElementById('recAudio');return a.src.includes('/releases/${open.id}/audio')&&a.currentTime>0`, 8000), 'the outsider plays the track from Luisteren');
  // (the queue may move on to the next track once it ends: wait for the count)
  check(await (async () => { for (let i = 0; i < 80 && people(open.id) !== 1; i++) await sleep(250); return people(open.id) === 1 })(),
    'played through in Luisteren, the band counts one person', people(open.id));
  await X.go('/scene');
  check(await find(X,'#scMusic [data-play-release]')&&await X.ev(`return document.querySelectorAll('#scMusic li').length===1`),'Voor jou highlights only the accessible release');
  await target(X,'#scMusic [data-play-release]','member');
  await X.click('#scMusic a[href="/scene/luisteren"]');
  check(await find(X,row),'all music is one link away');
  await X.ev(`const s=document.querySelector('#scListenFilters [name=kind]');s.value='studio';s.dispatchEvent(new Event('change'))`);
  check(await X.until(`return document.querySelectorAll('[data-listen=nieuw] li').length===1&&!!document.querySelector('${row}')`),'kind filters discovery');
  await A.go('/scene/luisteren');
  check(await find(A,`[data-listen=eigen] [data-release="${hidden.id}"]`),'band owner manages their releases');
  // E17: Van jou shows since when and how many were told, never a play count.
  check(await A.ev(`const e=document.querySelector('[data-listen=eigen]');return !!e.querySelector('[data-release-status]')&&!/afgespeeld|gedownload|beluisterd|luisterbeurt|deze week/i.test(e.innerText)`), 'Van jou has a release status without a play count', await A.ev(`return [...document.querySelectorAll('[data-listen=eigen] [data-release-status]')].map(x=>x.textContent)`));
  await target(A,'#scListenOwn a[href$="/band/bandpagina#uitgaven"]','owner');
  check(await find(A, '#scListenOwn a[href$="/ik/opnames#releases"]'), 'my releases opens personal recordings');
  // E83: the musician's own release on Ik → Mijn opnames says who counts, and how many.
  await J.send('Page.bringToFront');
  await J.go('/ik/opnames#releases');
  const mine = (await J.ev(req('GET', '/api/me/releases'))).j?.releases?.[0];
  for (const w of [1440, 390]) {
    await J.size(w, w === 390 ? 844 : 1000);
    check(await J.until(`const s=document.querySelector('[data-owner-list] [data-release="${mine?.id}"] small[data-listened]');const why=document.getElementById('ownListensWhy');
      const n=Number(s?.dataset.listened);
      return s&&s.textContent===(n?(n===1?'1 persoon luisterde 30 s of langer':n+' mensen luisterden 30 s of langer'):'Nog niemand luisterde 30 s of langer')&&/Alleen jij ziet/.test(why?.textContent)&&/jijzelf tellen niet/.test(why.textContent)&&document.documentElement.scrollWidth<=innerWidth+1`, 8000),
      'Ik → Mijn opnames: the own release says how many people listened, and what counts, at '+w, await J.ev(`return document.querySelector('[data-owner-list]')?.innerText`));
  }
  await A.click(`[data-listen=eigen] [data-release="${hidden.id}"] [data-manage-release]`);
  check(await A.until(`return location.hash==='#release-${hidden.id}' && document.activeElement?.id==='bRelease-${hidden.id}'`), 'Van jou goes directly to management of the chosen band release');
  // A new band cannot recommend a release yet, even without a link.
  const owner=(await X.ev(req('GET','/api/me'))).j;
  const path=`/api/releases/${open.id}/recommend`;
  check((await X.ev(req('PUT',path,{band:owner.workspace.id}))).status===403,'no recommendation in probation');
  execFileSync(BIN,['admin','trust','-account',String(owner.account),'-lift-probation','-data',DB]);
  check((await F.ev(req('PUT',`/api/scene/follow/${owner.workspace.id}`,{on:true}))).status===200,'listener follows the recommending band');
  await X.go('/scene/luisteren');
  check(await find(X,row+' [data-recommend]'),'established band can recommend someone else');
  await X.click(row+' [data-ls-options]');
  await X.click(row+' [data-recommend]');
  check(await find(X,'#recDlg[open]')&&await X.ev(`return document.querySelector('#recDlg [data-rec-reach]').textContent.includes('Anders')`),'the band signs by name before it shares anything');
  await target(X,'#recDlg button[type=submit]','recommend');
  await X.ev(`document.querySelector('#recDlg input').value='Let op de pauze voor het refrein.'`);
  await X.click('#recDlg button[type=submit]');
  check(await X.until(`return !document.querySelector('#recDlg')&&document.querySelector('${row} [data-recommend]').textContent.includes('Aangeraden')`),'confirmed as the band');
  await F.go('/scene/luisteren');
  const recommended=`[data-listen=volg] [data-release="${open.id}"]`;
  check(await find(F,recommended+' [data-recommendation]') && await F.ev(`const note=document.querySelector('${recommended} [data-recommendation]').textContent;
    return document.querySelectorAll('${recommended}').length===1&&note.includes('Anders')&&note.includes('Let op de pauze')`),'the follower hears it once, with the name and note');
  await A.go(open.page);
  check(await find(A,'#relPage [data-recommendation] [data-report=rec]'),'artist sees who recommended the release and can report the tip');
  await X.go(open.page);
  check(await find(X,'#relPage [data-recommend]'),'the recommender can manage the tip from the release');
  await X.click('#relPage [data-recommend]');
  check(await X.until(`return document.querySelector('#recDlg button[type=submit]')?.textContent.includes('intrekken')`),'the original sender can withdraw');
  await X.click('#recDlg button[type=submit]');
  check(await X.until(`return !!document.querySelector('#relPage [data-recommend]')&&!document.querySelector('[data-recommendation]')`),'withdrawal removes the recommendation');
  await F.go('/scene/luisteren');
  check(await find(F,recommended)&&await F.ev(`return !document.querySelector('${recommended} [data-recommendation]')`),'the directly followed release remains available on its own');

  // The public listening page and the agenda link to each other (P0-45), with the place's name.
  sql(`INSERT INTO server_settings(key,value) VALUES('public_discover','on'),('public_name','Muziekhuis Noord') ON CONFLICT(key) DO UPDATE SET value=excluded.value`);
  const V=await page(BASE);
  await V.send('Page.navigate',{url:BASE+'/luisteren'});
  check(await V.until(`return document.getElementById('house')?.textContent==='Muziekhuis Noord'`,8000)&&await V.ev(`return document.title==='Luisteren · Muziekhuis Noord'&&!!document.querySelector('a#toAgenda[href="/uitagenda"]')&&!!document.querySelector('footer a#doorAgenda[href="/uitagenda"]')&&!document.getElementById('doorListen')`),'/luisteren: the place\'s name, and the Uitagenda one tap away');
  await V.ev(`document.getElementById('toAgenda').click()`);
  check(await V.until(`return location.pathname==='/uitagenda'&&!!document.querySelector('a#toListen[href="/luisteren"]')&&document.querySelector('h1').textContent.startsWith('Uitagenda van Muziekhuis Noord')`,8000),'/luisteren → Uitagenda, which leads back');
  sql(`DELETE FROM server_settings WHERE key IN ('public_discover','public_name')`);
  finish();
} catch (e) { finish(e) }
