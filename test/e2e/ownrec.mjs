// Browser test of recordings without a band (ownership step 5; DESIGN §9
// *Without a band*, UX §8 *Mijn opnames*):
//   - Anna's private round loses its band context (simulated here while
//     she is still a member, exercised on departure below and in lineup.mjs). Ik → Overzicht shows the
//     tile *Mijn opnames*; it opens /ik/opnames with the recording,
//     a player that plays, and Naam / Downloaden / Verwijderen.
//   - The band never sees it: not in Bas's list, not in Anna's own band list,
//     and its band routes answer 404 for both; the own routes 404 for Bas.
//   - Renaming and deleting in the page; the entry point remains when empty.
//   - Someone in no band at all keeps the page: Femke, aanhang who stopped
//     following her only band, still opens /ik/opnames and plays hers, and
//     adds one with Mijn opnames → Opname toevoegen (J36).
// Phone (390) and desktop (1440).
// usage: node test/e2e/ownrec.mjs <baseURL> <invite> <direct1> <direct2> <bin> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, D1, D2, , DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const sql = q => execFileSync('sqlite3', ['-cmd', '.timeout 5000', DB, q], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/ownrec-${name}.png`) };
const fits = (p, w) => p.ev(`return document.documentElement.scrollWidth<=${w}`);

// upload: a private round of p (an ID3-headed file, as the Go tests use), completed.
const upload = (p, name) => p.ev(`
  const n=20000,b=new Uint8Array(n);for(let i=0;i<n;i++)b[i]=(i*7919)%251;b.set([73,68,51,4,0,0,0,0,0,0]);
  const h={'Content-Type':'application/json','X-Akkoord':'1'};
  const c=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:${JSON.stringify(name)},day:'2026-11-01',part:'avond',size:n,type:'audio/mpeg'})})).json();
  const u=await fetch('/api/recordings/'+c.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  const d=await fetch('/api/recordings/'+c.id+'/complete',{method:'POST',headers:h});
  return {id:c.id,chunk:u.status,done:d.status}`);

try {
  const A = await page(), B = await page(), F = await page();
  await A.join(INV, 'Anna');
  await B.join(D1, 'Bas');
  await F.join(D2, 'Femke');

  const up = await upload(A, 'Thuis ingespeeld');
  check(up.id > 0 && up.chunk === 200 && up.done === 200, 'setup: Anna uploads a private round', up);
  sql(`UPDATE recordings SET workspace_id = NULL WHERE id = ${up.id}`);
  check(sql(`SELECT count(*) FROM recordings WHERE id = ${up.id} AND workspace_id IS NULL AND owner_account IS NOT NULL`) === '1', 'setup: it has no band any more, only its owner');

  // ---- the band never sees it ----
  for (const [p, who] of [[A, 'Anna'], [B, 'Bas']]) {
    const list = await call(p, 'GET', '/api/recordings');
    check(list.status === 200 && !(list.j ?? []).some(r => r.id === up.id), `${who}: not in the band's recordings`);
    for (const path of [`/api/recordings/${up.id}`, `/api/recordings/${up.id}/audio`, `/api/recordings/${up.id}/peaks`]) {
      check((await call(p, 'GET', path)).status === 404, `${who}: ${path} is 404`);
    }
  }
  check((await call(B, 'GET', `/api/me/recordings/${up.id}/audio`)).status === 404, 'Bas: the own route is 404 for him');
  check(((await call(B, 'GET', '/api/me/recordings')).j?.recordings ?? []).length === 0, 'Bas lists nothing of Anna');

  // ---- Anna: Ik → Overzicht → Mijn opnames ----
  for (const w of [1440, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/ik');
    // At a desk the Overzicht tile; on a phone the row of Ik's section list (U92), the tile steps aside.
    const open = w === 390 ? '#ikSecs [data-tab="opnames"]' : '#ovOwn .tmain';
    check(await A.until(`const e=document.querySelector('${open}');return !!e&&e.offsetParent!==null`), `${w}: Ik shows Mijn opnames (${w === 390 ? 'section list' : 'tile'})`);
    check(await A.ev(`return document.querySelector('${open}').textContent.includes('Mijn opnames')`), `${w}: it says what it is`);
    if (w === 390) check(await A.ev(`const t=document.getElementById('ovOwn');return !t||t.offsetParent===null`), '390: the tile steps aside for the list row');
    await A.click(open);
    check(await A.until(`return location.pathname.endsWith('/ik/opnames')&&!!document.querySelector('#ownRecs [data-rec="${up.id}"]')`), `${w}: one tap opens /ik/opnames with the recording`);
    check(await A.ev(`const li=document.querySelector('#ownRecs [data-rec="${up.id}"]');return li.textContent.includes('Thuis ingespeeld')&&!!li.querySelector('audio')&&!!li.querySelector('[data-rename]')&&!!li.querySelector('[data-drop-rec]')&&!!li.querySelector('a[download]')`), `${w}: name, player, Naam, Downloaden and Verwijderen`);
    check(await A.ev(`const a=document.querySelector('#ownRecs audio');const r=await fetch(a.getAttribute('src'));return r.status===200&&(await r.arrayBuffer()).byteLength===20000`), `${w}: the player's source plays`);
    check(await fits(A, w), `${w}: the page fits`);
    await shot(A, `page-${w}`);
  }

  // A retained personal recording can be the card sample without reuploading it.
  await A.go('/ik/muzikantkaart');
  check(await A.until(`return !!document.querySelector('#mkSample option[value="d:${up.id}"]')`), 'a detached recording is offered under Mijn opnames');
  await A.ev(`const s=document.getElementById('mkSample');s.value='d:${up.id}';s.dispatchEvent(new Event('change',{bubbles:true}));document.querySelector('#mkForm .pri').click()`);
  check(await A.until(`return !!document.querySelector('#mkListen audio')&&(await (await fetch('/api/me/muzikantkaart')).json()).card.sample_own===${up.id}`), 'the card keeps the chosen round');
  await A.go('/ik/opnames');
  check(await A.until(`return !!document.querySelector('#ownRecs [data-rec="${up.id}"]')`), 'back in the same library');

  // ---- rename and delete in the page ----
  // Naam and Verwijderen ask in the app's own dialog (K14), never the browser's prompt or confirm.
  await A.ev(`window.prompt=window.confirm=()=>{throw new Error('native dialog')}`);
  await A.click(`[data-rename="${up.id}"]`);
  check(await A.until(`const i=document.querySelector('dialog.dlg[open] input[name=v]');return !!i&&i.value.includes('Thuis ingespeeld')`), 'Naam: the app dialog opens with the current name');
  await A.ev(`const i=document.querySelector('dialog.dlg[open] input[name=v]');i.value='Thuis, eerste versie';document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await A.until(`return document.querySelector('#ownRecs [data-rec="${up.id}"]')?.textContent.includes('Thuis, eerste versie')`), 'Naam: the new name shows');
  check(sql(`SELECT name FROM recordings WHERE id = ${up.id}`) === 'Thuis, eerste versie', 'Naam: saved');
  await A.click(`[data-drop-rec="${up.id}"]`);
  check(await A.until(`const t=document.querySelector('dialog.dlg[open]')?.textContent||'';return t.includes('Thuis, eerste versie verwijderen?')&&t.includes('niet ongedaan')&&!!document.querySelector('dialog.dlg[open] a[download]')`), 'Verwijderen: the app dialog names the recording and offers a download first');
  await A.ev(`document.querySelector('dialog.dlg[open] .pri').click()`);
  check(await A.until(`return !!document.getElementById('ownNone')`), 'Verwijderen: the page says nothing is left');
  check(sql(`SELECT count(*) FROM recordings WHERE id = ${up.id}`) === '0', 'Verwijderen: the row is gone');
  await A.go('/ik');
  await A.until(`return !!document.querySelector('#ikOverview .tgrid')`);
  check(await A.until(`return !!document.querySelector('#ikSecs [data-tab="opnames"]')`), 'Ik → Overzicht: the entry point remains for the next upload');

  // ---- in no band at all ----
  const fr = await upload(F, 'Solo van Femke');
  check(fr.done === 200, 'setup: Femke completes her own private round');
  const fid = (await call(F, 'GET', '/api/me')).j.id;
  check((await call(A, 'PUT', `/api/members/${fid}/tier`, { tier: 'aanhang' })).status < 300, 'setup: Femke is aanhang');
  // A tier change reloads this browser. Never send a leave request from the old page.
  check(await F.until(`return document.body?.dataset.tier==='aanhang' && document.body.dataset.ready==='1'`,15000),
    'the follower session is ready before leaving');
  const left = await call(F, 'POST', '/api/band/leave');
  check(left.status === 200 && left.j?.bandless === true, 'Femke stops following her only band: in no band', left);
  for (const w of [390, 1440]) {
    await F.size(w, w === 390 ? 844 : 900);
    await F.go('/ik');
    const open = w === 390 ? '#ikSecs [data-tab="opnames"]' : '#ovOwn .tmain';
    check(await F.until(`const e=document.querySelector('${open}');return !!e&&e.offsetParent!==null`), `${w}: in no band, Ik shows Mijn opnames`);
    await F.click(open);
    check(await F.until(`return location.pathname.endsWith('/ik/opnames')&&document.getElementById('ownRecs')?.textContent.includes('Solo van Femke')`), `${w}: in no band, the page lists hers`);
    check(await F.ev(`const r=await fetch(document.querySelector('#ownRecs audio').getAttribute('src'));return r.status===200`), `${w}: in no band, it plays`);
    check(await fits(F, w), `${w}: fits`);
    await shot(F, `bandless-${w}`);
  }
  // In no band the way to add one is on the page: Mijn opnames → Opname toevoegen (the account's own, J36).
  check(await F.ev(`return !!document.querySelector('#ownAdd input[type=file]')`), 'in no band: Mijn opnames with Opname toevoegen');
  await F.ev(`const n=20000,b=new Uint8Array(n);for(let i=0;i<n;i++)b[i]=(i*7919)%251;b.set([73,68,51,4,0,0,0,0,0,0]);
    const dt=new DataTransfer();dt.items.add(new File([b],'Zelf ingespeeld.mp3',{type:'audio/mpeg'}));const i=document.getElementById('ownFile');i.files=dt.files;i.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await F.until(`return document.getElementById('ownRecs')?.textContent.includes('Zelf ingespeeld')`, 15000), 'in no band: the added recording is listed', await F.ev(`return document.getElementById('ikOpnames')?.textContent.slice(0,300)`));
  check(await F.ev(`const list=document.querySelector('#ownRecs');return document.querySelectorAll('#ikOpnames ul.orecs').length===1 && list.querySelectorAll('li').length===2 && list.textContent.includes('Solo van Femke') && [...list.children].every(row=>row.querySelector('audio') && row.querySelector('[data-rename]') && row.querySelector('a[download]') && row.querySelector('[data-drop-rec]'))`), 'retained rounds and new uploads share one list with the same actions');
  check(await F.ev(`const pane=document.querySelector('#vIk').getBoundingClientRect(),row=document.querySelector('#ownRecs li').getBoundingClientRect();return Math.abs(row.left-pane.left)<55&&Math.abs(row.right-pane.right)<55&&row.width>880`), 'desktop recording rows occupy the usable library width');
  await shot(F, 'bandless-added');
  check((await call(A, 'GET', `/api/me/recordings/${fr.id}/audio`)).status === 404, 'Anna, who uploaded the file, does not reach Femke\'s recording');
  // Private index fixture, with Femke's real retained file oldest, and two
  // namespaces interleaved by day. Only the original files above have bytes.
  const owner = Number(sql(`SELECT owner_account FROM recordings WHERE id=${fr.id}`));
  const series = 'WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM n WHERE i<101)';
  sql(`BEGIN;
    UPDATE recordings SET day='2020-03-01' WHERE id=${fr.id};
    ${series} INSERT INTO recordings(owner_account,name,day,state,visibility,ext,mime,size,received,duration)
      SELECT ${owner},printf('Solo · repetitie %03d',i),date('2025-01-01','+'||i||' days'),'draft','private','mp3','audio/mpeg',20000,20000,218 FROM n;
    ${series} INSERT INTO card_recordings(account_id,name,size,received,state,duration,ext,mime,derived,created_at,updated_at)
      SELECT ${owner},printf('Solo · thuis %03d',i)||CASE WHEN i=101 THEN ' ${'A'.repeat(60)}' ELSE '' END,
        20000,20000,'ready',112,'mp3','audio/mpeg',1,unixepoch('2025-01-01 12:00','+'||i||' days')*1000,1 FROM n;
    ${series} INSERT INTO media(owner_account,kind,name,day,state,size,received,taken_at,created_at,updated_at)
      SELECT ${owner},kind,printf('%s %03d',kind,i),'2025-06-02','ready',20000,20000,i,1,1
      FROM n CROSS JOIN (SELECT 'photo' AS kind UNION ALL SELECT 'video');
    COMMIT;`);
  const own = (await call(F, 'GET', '/api/me/recordings?library=1')).j;
  const lastMedia = own.media.at(-1), lastUpload = own.recordings.filter(x => x.upload).at(-1);
  check(own.recordings.length === 204 && own.media.length === 202, 'the owner sees the complete private index');
  const other = (await call(A, 'GET', '/api/me/recordings?library=1')).j;
  check(!other.recordings.length && !other.media.length, 'the same search index is empty for another member');
  check((await call(A, 'PUT', '/api/me/opnames/' + lastUpload.id, {name:'Anders'})).status === 404 &&
    (await call(A, 'GET', lastMedia.file)).status === 404, 'private uploads and media reject another account');

  const find = value => F.ev(`const i=document.querySelector('#ownFind');i.value=${JSON.stringify(value)};i.dispatchEvent(new Event('input',{bubbles:true}))`);
  const lastPage = () => F.ev(`const s=document.querySelector('#ownResults select');s.selectedIndex=s.options.length-1;s.dispatchEvent(new Event('change',{bubbles:true}))`);
  const lastRow = `#ownRecs li:last-child[data-upload="false"][data-rec="${fr.id}"]`;
  for (const w of [390, 1440]) {
    await F.size(w, w === 390 ? 844 : 900);
    await F.go('/ik/opnames');
    check(await F.until(`return !!document.querySelector('#ownFind') && document.querySelectorAll('#ownRecs audio').length===12`), `${w}: first twelve players out of 204`);
    check(await F.ev(`const p=document.querySelector('#vIk'),pane=p.getBoundingClientRect(),rows=[...document.querySelectorAll('#ownRecs li')];
      return p.scrollWidth<=p.clientWidth+1&&p.scrollHeight<${w===390?4500:2400}&&rows.some(r=>r.dataset.upload==='true')&&rows.some(r=>r.dataset.upload==='false')&&rows.every(r=>{
        const [box,h,a,b]=[r,r.querySelector('header'),r.querySelector('audio'),r.querySelector('.oacts')].map(e=>e.getBoundingClientRect());
        const fits=box.left>=pane.left&&box.left-pane.left<55&&box.right<=pane.right&&pane.right-box.right<55&&r.scrollWidth<=r.clientWidth+1;
        return fits&&[...r.querySelectorAll('button,a')].every(e=>e.getBoundingClientRect().height>=44)&&
          (${w===390}?h.bottom<=a.top&&a.bottom<=b.top:box.width>880&&h.right<=a.left&&a.right<=b.left&&b.height<60)
      })`), `${w}: every mixed row fits the actual pane, with reachable actions and bounded page height`);
    await shot(F, 'mixed-' + w);
    await F.click('#ownResults [data-step="1"]');
    check(await F.ev(`return document.querySelector('#ownResults select').value==='2'`), `${w}: next page`);
    await F.click('#ownResults [data-step="-1"]');
    await lastPage();
    check(await F.ev(`const row=document.querySelector('${lastRow}');if(!row)return false;
      row.scrollIntoView({block:'end'});const box=row.getBoundingClientRect(),pane=document.querySelector('#vIk').getBoundingClientRect();
      return box.bottom<=pane.bottom+1&&box.top>=pane.top-1&&(await fetch(row.querySelector('audio').src)).ok`), `${w}: reach and play the very last retained file`);
    await find('1 maart 2020');
    check(await F.ev(`return document.querySelectorAll('#ownRecs li').length===1 && !!document.querySelector('${lastRow}')`), `${w}: local date finds the oldest file`);
    await find('<geen resultaat>');
    check(await F.ev(`return !document.querySelector('#ownResults li')&&document.querySelector('#ownResults [role=status]')?.textContent.includes('<geen resultaat>')`), `${w}: no results, query rendered as text`);
    await F.click('#ownClear');
    await F.click('#ownResults [data-kind=media]');
    check(await F.ev(`const p=document.querySelector('#vIk'),grid=document.querySelector('#ownMedia'),g=grid.getBoundingClientRect(),pane=p.getBoundingClientRect();
      return grid.children.length===12&&!document.querySelector('#ownResults audio')&&p.scrollWidth<=p.clientWidth+1&&
        g.left-pane.left<55&&pane.right-g.right<55&&grid.scrollWidth<=grid.clientWidth+1&&
        [...grid.children].filter(e=>e.offsetTop===grid.firstElementChild.offsetTop).length>=${w===390?2:5}`), `${w}: twelve private media tiles fill the pane`);
    await shot(F, 'private-media-' + w);
    await lastPage();
    check(await F.ev(`const tile=document.querySelector('#ownMedia li:last-child[data-item="${lastMedia.id}"]');
      if(!tile)return false;tile.scrollIntoView({block:'end'});return tile.querySelector('a').getAttribute('href')==='${lastMedia.play??lastMedia.display??lastMedia.file}'&&tile.getBoundingClientRect().bottom<=document.querySelector('#vIk').getBoundingClientRect().bottom+1`), `${w}: the last private tile opens the owner's item`);
    await find('video 001');
    check(await F.ev(`return document.querySelectorAll('#ownMedia li').length===1 && document.querySelector('#ownMedia b').textContent==='video 001'`), `${w}: search also reaches private videos`);
    await find('Solo');
    await lastPage();
    const before = await F.ev(`document.querySelector('${lastRow}').scrollIntoView({block:'end'});await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));window.beforeInfo={help:[...document.querySelectorAll('.helpbox')].map(h=>h.dataset.mode+':'+h.getBoundingClientRect().height+':'+h.parentElement.className),rowTop:document.querySelector('${lastRow}').offsetTop,kids:[...document.querySelector('#vIk .pagewrap')?.children??[]].map(e=>e.id||e.className)};return document.querySelector('#vIk').scrollTop`);
    await F.click(lastRow + ' [data-rename]');
    const renamed = 'Solo van Femke ' + w;
    await F.ev(`document.querySelector('dialog.dlg[open] input[name=v]').value='${renamed}';document.querySelector('dialog.dlg[open] .pri').click()`);
    const kept = `document.querySelector('#ownFind')?.value==='Solo'&&document.querySelector('#ownResults select')?.value==='17'&&document.querySelector('${lastRow} b')?.textContent==='${renamed}'&&Math.abs(document.querySelector('#vIk').scrollTop-${before})<3`;
    check(before > 0 && await F.until('return '+kept), `${w}: renaming a retained row keeps the query, page and scroll`);
    await F.ev(`window.oldList=document.querySelector('#ownRecs')`);
    await F.ev(`window.sl=[];const v=document.querySelector('#vIk');v.addEventListener('scroll',()=>window.sl.push(location.pathname.slice(-5)+':'+v.scrollTop+'/'+v.scrollHeight+(document.getElementById('ikOpnames')?.hidden?'h':'')))`);
    await F.click('#ikOpnames .otop a');
    check(await F.until(`return location.pathname.endsWith('/ik/muzikantkaart')&&!!document.querySelector('#mkLibrary')`), `${w}: visit the card selector`);
    await F.click('#mkLibrary');
    check(await F.until(`return location.pathname.endsWith('/ik/opnames')&&!window.oldList.isConnected&&${kept}`), `${w}: reopening from the card restores the same private results`,
      await F.ev(`const b=window.beforeInfo;return [window.sl.join(','),document.querySelector('#vIk').scrollHeight,document.querySelector('#vIk').scrollTop,${before},document.querySelector('${lastRow}')?.offsetTop,b.rowTop,[...document.querySelectorAll('.helpbox')].length,b.help.join(),b.kids.join('|'),[...document.querySelector('#vIk .pagewrap')?.children??[]].map(e=>e.id||e.className).join('|')].join(' ~ ')`));
  }
  await sleep(50);
} catch (e) {
  check(false, 'exception: ' + (e?.stack || e));
}
await finish();
