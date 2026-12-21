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
  await sleep(50);
} catch (e) {
  check(false, 'exception: ' + (e?.stack || e));
}
await finish();
