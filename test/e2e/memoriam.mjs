// Browser test of In memoriam, deletion for next of kin and the farewell
// inside Account verwijderen (docs/DESIGN.md §10.2b, §10.2c):
//   - Anna asks In memoriam for Sanne from her row in Leden; Bas confirms it
//     under Leden; Sanne gets the quiet mark and becomes oud-lid.
//   - Sanne's own device shows the alert and undoes it: she is lid again.
//   - Anna (admin) deletes Sanne's account for next of kin in Beheer, with a
//     note; the Logboek shows it.
//   - Nina deletes her own account: per band she chooses "Oud-lid" for her
//     name and Meenemen for her ink; the band's history then says Oud-lid and
//     her ink is gone from the song.
// Phone (390) and desktop (1440) layouts of the dialogs, Leden and the alert.
// usage: node test/e2e/memoriam.mjs <baseURL> <invite> <direct1> <direct2> <direct3> <akkoord binary> <db>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, D1, D2, D3, BIN, DB] = process.argv.slice(2);
const page = () => newPage(BASE);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const tierOf = async p => (await call(p, 'GET', '/api/me')).j?.tier;
const stroke = id => ({ id, tool: 'pen', w: 0.12, s: 'Couplet', o: 0, k: '', p: [[1, 0.5], [3, 0.6]] });
const armClick = async (p, sel) => { await p.click(sel); await sleep(120); await p.click(sel) };
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/memoriam-${name}.png`) };
const fits = (p, w) => p.ev(`return document.documentElement.scrollWidth<=${w}`);
async function tab(p, name) {
  await p.until(`return !!document.querySelector('#admWrap [data-tab=${name}]')`, 15000);
  await p.ev(`document.querySelector('#admWrap [data-tab=${name}]').click()`);
  await sleep(300);
}
async function rowMenu(p, mid, label) {
  await p.go('/band/leden');
  await p.until(`return !!document.querySelector('#bLeden [data-mid="${mid}"]')`);
  await p.ev(`const e=document.querySelector('#bLeden [data-mid="${mid}"]');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))`);
  return p.until(`return [...document.querySelectorAll('.pop.ctx button')].find(b=>b.textContent.includes(${JSON.stringify(label)}))?.textContent`);
}

try {
  const A = await page(), B = await page(), S = await page(), N = await page();
  await A.join(INV, 'Anna');
  await B.join(D1, 'Bas');
  await S.join(D2, 'Sanne');
  await N.join(D3, 'Nina');
  const sid = (await call(S, 'GET', '/api/me')).j.id, nid = (await call(N, 'GET', '/api/me')).j.id;
  const song = (await call(S, 'POST', '/api/songs', { body: 'Title: Havenlicht\nKey: C\n\n[Couplet]\nC        G\nla la la la\n' })).j.id;
  check((await call(S, 'PUT', `/api/ink/${song}/${sid}`, { base: 0, strokes: [stroke('s1')] })).status === 200, 'Sanne inks a song');

  // ---- In memoriam: Anna asks from Sanne's row ----
  for (const w of [1440, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    check(!!await rowMenu(A, sid, 'In memoriam'), `${w}: a lid has "In memoriam…" on Sanne's row`);
    await A.ev(`[...document.querySelectorAll('.pop.ctx button')].find(b=>b.textContent.includes('In memoriam')).click()`);
    check(await A.until(`return !!document.querySelector('#memDlg[open]')`), `${w}: the dialog explains In memoriam`);
    check(await A.ev(`const t=document.getElementById('memDlg').textContent;return t.includes('30 dagen')&&t.includes('tweede lid')&&t.includes('nabestaanden')`), `${w}: it names the second lid, the 30-day undo and next of kin`);
    check(await A.ev(`return document.querySelector('#memDlg').getBoundingClientRect().width<=${w}`), `${w}: the dialog fits`);
    await shot(A, `dialog-${w}`);
    if (w === 1440) await A.ev(`document.querySelector('#memDlg [type=button]').click()`); // cancel once
  }
  await A.click('#memGo');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('tweede lid')`), 'asked: a second lid has to confirm');
  check(await tierOf(S) === 'lid', 'one lid alone changes nothing');

  // ---- Bas confirms under Leden ----
  await B.size(1440, 900);
  await B.go('/band/leden');
  check(await B.until(`return document.querySelector('#memList [data-mem="${sid}"]')?.textContent.includes('Anna vraagt het')`), 'Bas sees the ask in Leden');
  await armClick(B, `#memList [data-mem-ok="${sid}"]`);
  check(await B.until(`return document.getElementById('toast')?.textContent.includes('In memoriam')`), 'Bas confirms');
  await B.go('/band/leden');
  check(await B.until(`return !!document.querySelector('#bLeden [data-mid="${sid}"] [data-memoriam]')`, 8000), 'Leden: the quiet mark by her name');
  check(await tierOf(S) === 'oud-lid', 'Sanne is oud-lid');
  await shot(B, 'leden-1440');
  await B.size(390, 844);
  await B.go('/band/leden');
  await B.until(`return !!document.querySelector('#bLeden [data-mid="${sid}"] [data-memoriam]')`);
  check(await fits(B, 390), 'phone: Leden with the mark fits');
  await shot(B, 'leden-390');

  // ---- Sanne's own device: the alert and the undo ----
  for (const w of [1440, 390]) {
    await S.size(w, w === 390 ? 844 : 900);
    await S.go('/ik');
    check(await S.until(`return document.querySelector('#secAlerts [data-kind=memoriam]')?.textContent.includes('Wolven')`, 8000), `${w}: Sanne's device shows the alert`);
    check(await S.ev(`return document.querySelector('#secAlerts').getBoundingClientRect().right<=${w}`), `${w}: the alert fits`);
    await shot(S, `alert-${w}`);
  }
  check((await call(B, 'POST', `/api/account/memoriam/1/undo`)).status === 404, 'Bas cannot undo it for her');
  await S.ev(`document.querySelector('#secAlerts [data-undo-memoriam]').click()`);
  check(await S.until(`return document.getElementById('toast')?.textContent.includes('Teruggedraaid')`), 'undone from her own device');
  await sleep(1200);
  check(await S.until(`return (await fetch('/api/me').then(r=>r.json())).tier==='lid'`), 'Sanne is lid again');

  // ---- Beheer: deletion at the request of next of kin ----
  const aid = /^(\d+)\s/m.exec(cli('list', '-q', 'Anna').split('\n').slice(1).find(l => l.includes('Anna')) ?? '')?.[1];
  cli('grant', '-account', aid);
  for (const w of [1440, 390]) {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/beheer');
    await tab(A, 'mensen');
    const card = await A.until(`return [...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Sanne'))?.querySelector('[data-kin]')?.textContent`, 10000);
    check(!!card, `${w}: Beheer → Accounts has "Verwijderen voor nabestaanden…"`, card);
    await A.ev(`[...document.querySelectorAll('#admAccts [data-acct]')].find(c=>c.textContent.includes('Sanne')).querySelector('[data-kin]').click()`);
    check(await A.until(`return !!document.querySelector('#admKinDlg[open]')`), `${w}: the dialog opens`);
    check(await A.ev(`return document.querySelector('#admKinDlg').getBoundingClientRect().width<=${w}&&document.getElementById('admKinGo').disabled`), `${w}: it fits and waits for a note and the word`);
    await shot(A, `kin-${w}`);
    if (w === 1440) await A.ev(`document.querySelector('#admKinDlg [type=button]').click()`);
  }
  await A.type('#admKinNote', 'Haar broer vroeg het; Bas bevestigde het');
  await A.type('#admKinWord', 'verwijderen');
  check(await A.ev(`return !document.getElementById('admKinGo').disabled`), 'note and word enable it');
  await A.click('#admKinGo');
  check(await A.until(`return document.getElementById('toast')?.textContent.includes('logboek')`), 'deleted for next of kin');
  check(await S.ev(`return (await fetch('/api/me')).status`) === 401, 'Sanne is signed out everywhere');
  await A.size(1440, 900);
  await tab(A, 'logboek');
  check(await A.until(`return document.getElementById('admLog')?.textContent.includes('voor nabestaanden')`, 8000), 'Logboek: the deletion for next of kin');
  const kept = await call(B, 'GET', `/api/songs/${song}/revisions`);
  check(kept.j?.[0]?.author === 'Sanne', 'her song keeps her name', kept.j);

  // ---- Nina deletes her account: the farewell per band ----
  const nsong = (await call(N, 'POST', '/api/songs', { body: 'Title: Nachtbus\nKey: C\n\n[Couplet]\nC        G\nna na na na\n' })).j.id;
  check((await call(N, 'PUT', `/api/ink/${nsong}/${nid}`, { base: 0, strokes: [stroke('n1')] })).status === 200, 'Nina inks her song');
  for (const w of [390, 1440]) {
    await N.size(w, w === 390 ? 844 : 900);
    await N.go('/ik/account');
    await N.until(`return !!document.getElementById('aDelete')`);
    await N.click('#aDelete');
    check(await N.until(`return !!document.querySelector('#delDlg[open] .delBand')`), `${w}: Account verwijderen lists her band`);
    check(await N.ev(`const f=document.querySelector('#delDlg .delBand');return f.textContent.includes('Wolven')&&f.textContent.includes('Blijft “Nina”')&&f.textContent.includes('Oud-lid')&&!!f.querySelector('[data-song="${nsong}"] [data-ink=take]')`), `${w}: the name choice and her song with ink`);
    check(await N.ev(`return document.querySelector('#delDlg').getBoundingClientRect().width<=${w}`), `${w}: the dialog fits`);
    await shot(N, `delete-${w}`);
    if (w === 390) await N.ev(`document.querySelector('#delDlg [type=button]').click()`);
  }
  await N.ev(`document.querySelector('#delDlg input[value="oud-lid"]').click()`);
  await N.ev(`document.querySelector('#delDlg [data-song="${nsong}"] [data-ink=take]').click()`);
  check(await N.ev(`return document.querySelector('#delDlg [data-song="${nsong}"] [data-ink=take]').getAttribute('aria-checked')==='true'`), 'Meenemen chosen');
  await N.type('#delWord', 'verwijderen');
  await N.click('#delGo');
  check(await N.until(`return location.pathname==='/liedjes'&&document.body.dataset.ready==='1'`, 9000), 'deleted: signed out');
  const revs = await call(B, 'GET', `/api/songs/${nsong}/revisions`);
  check(revs.j?.[0]?.author === 'Oud-lid', 'her song now says Oud-lid', revs.j);
  const ink = await call(B, 'GET', `/api/ink/${nsong}`);
  check(Array.isArray(ink.j) && ink.j.length === 0, 'her ink went with her', ink.j);
  const ms = await call(B, 'GET', '/api/members');
  check(ms.j?.map(m => m.name).sort().join(',') === 'Anna,Bas', 'the band: Anna and Bas', ms.j);
} catch (e) {
  finish(e);
  process.exit(1);
}
finish();
