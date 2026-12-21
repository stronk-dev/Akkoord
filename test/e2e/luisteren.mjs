// Authenticated Scene music at both shell widths. Use a private band release,
// an audience-wide release, and a real personal upload from the no-band start.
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
      return actions.length===4 && actions.every(el=>{
        const r=el.getBoundingClientRect();
        return r.height>=44 && r.width>=44 && r.left>=0 && r.right<=innerWidth+1 &&
          el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
      }) && !document.querySelector('[data-listen=nieuw] .lsmanage')`), 'all four owner actions fit and respond, while discovery stays compact at '+w);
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
  await J.go('/agenda');
  check((await J.ev(req('POST','/api/band/leave'))).status<300,'musician leaves only band');
  await J.go('/vandaag');
  check(await find(J, '#tDemo [data-demo-file]'), 'the no-band home offers a personal file');
  await target(J,'#tDemo [data-demo]', 'demo');
  await J.ev(`${MAKE_WAV}
    const dt=new DataTransfer();dt.items.add(new File([b],'Maanlicht.wav',{type:'audio/wav'}));
    const input=document.querySelector('#tDemo [data-demo-file]');input.files=dt.files;input.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await J.until(`const f=document.querySelector('#relDlg[open] form');return f&&f.elements.namedItem('title').value==='Maanlicht'&&f.kind.value==='demo'&&f.aud.value==='scene'`,30000),'title, Demo and server audience are ready');
  await J.ev(`const own=document.querySelector('#relDlg [name=own]');if(!own.checked)own.click()`);
  await J.click('#relSave');
  check(await find(J,'#relShare[open] .dlga button'), 'the signed-in link is ready');
  await J.click('#relShare .dlga button');
  check(await find(J, '#relPage'), 'confirmed personal release opens after upload');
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

  const hidden = (await A.ev(req('POST','/api/band/releases',{recording:takes[0].id,title:'Alleen hier',audience:'aanhang'}))).j;
  const open = (await A.ev(req('POST','/api/band/releases',{recording:takes[1].id,title:'De brug',audience:'scene',kind:'studio',own_work:true}))).j;
  check(hidden.id && open.id && open.kind==='studio','band releases made for two different audiences');

  await F.go('/agenda');
  for (const path of [`/api/scene/follow/${band}`,`/api/muzikanten/${card.id}/follow`])
    check((await F.ev(req('PUT',path,{on:true}))).status===200,'a fan can follow both publishers');
  await F.size(390,844);
  await F.click('nav.rail [data-nav=scene]');
  check(await find(F,'[data-play-all]:not([hidden])')&&await F.ev(`return [...document.querySelectorAll('#scTabs a:not([hidden])')].map(a=>a.dataset.tab).join()==='luisteren,agenda'&&!document.querySelector('#scListenOwn')`),'first tap opens Luisteren, Spelen is next');
  await target(F,'[data-play-all]','fan',true);
  await F.click('[data-play-all]');
  const starts = id => F.until(`const a=document.querySelector('#recAudio');return a&&!a.paused&&a.currentTime>0&&a.src.includes('/releases/${id}/audio')`);
  check(await starts(open.id),'second tap starts the most recent track');
  check(await F.ev(`return !navigator.mediaSession||navigator.mediaSession.metadata?.title==='De brug'`),'the system media controls have the current release');
  await F.ev(`const a=document.querySelector('#recAudio');a.currentTime=a.duration-.3`);
  await A.send('Page.bringToFront');
  check(await starts(hidden.id),'the native ended event advances the queue in a background tab');
  await F.send('Page.bringToFront');
  await F.click('#recNow [data-n=close]');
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
  await X.go('/scene');
  check(await find(X,'#scMusic [data-play-release]')&&await X.ev(`return document.querySelectorAll('#scMusic li').length===1`),'Voor jou highlights only the accessible release');
  await target(X,'#scMusic [data-play-release]','member');
  await X.click('#scMusic a[href="/scene/luisteren"]');
  check(await find(X,row),'all music is one link away');
  await X.ev(`const s=document.querySelector('#scListenFilters [name=kind]');s.value='studio';s.dispatchEvent(new Event('change'))`);
  check(await X.until(`return document.querySelectorAll('[data-listen=nieuw] li').length===1&&!!document.querySelector('${row}')`),'kind filters discovery');
  await A.go('/scene/luisteren');
  check(await find(A,`[data-listen=eigen] [data-release="${hidden.id}"]`),'band owner manages their releases');
  await target(A,'#scListenOwn [data-demo]','owner');
  check(await find(A, '#scListenOwn a[href$="/ik/opnames#releases"]'), 'my releases opens personal recordings');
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
  finish();
} catch (e) { finish(e) }
