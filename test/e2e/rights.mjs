// Browser test of the band tools (AUDIT "Band tools: Buma setlist +
// credits/splits"): Anna enters credits for an own song with Bas (music
// split evenly, words Anna) as a proposal; Bas gets a notice, sees it under
// Wacht op jou and accepts; Anna marks the song registered with Buma; a gig
// is played via Gespeeld (yesterday); its Buma setlist downloads as CSV and
// XLSX with the right rows; the lids' reminder goes once it is filed.
// usage: node test/e2e/rights.mjs <baseURL> <invite1> <invite2> [screenshot dir]
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2, SHOTS] = process.argv.slice(2);
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=t?JSON.parse(t):null}catch{j=t}return {status:r.status,j}})()`;
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const YESTERDAY = iso(new Date(Date.now() - 864e5));
// One CSV line with ';' and "quoted" fields (no newlines inside fields here).
const cells = l => [...l.matchAll(/(?:^|;)(?:"((?:[^"]|"")*)"|([^;]*))/g)].map(m => m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]);

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1280, 900); await B.size(1280, 900);
  await A.go('/liedjes');
  const samen = (await A.ev(req('POST', '/api/songs', { body: 'Title: Samen\nDuur: 3:30\n\n[V]\nC G\n' }))).j.id;
  const oud = (await A.ev(req('POST', '/api/songs', { body: 'Title: Oud Lied\nArtist: De Ouden\n\n[V]\nAm\n' }))).j.id;
  check(samen && oud, 'an own song and a cover');

  // ----- Anna enters credits in the Credits inspector (from Credits en Buma) -----
  await A.go('/band');
  await A.until(`return document.querySelector('[data-b=rights]')`);
  await A.click('[data-b=rights]');
  await A.until(`return document.querySelector('#bRights tr[data-song="${samen}"] [data-rt=song]')`);
  check(await A.ev(`return location.pathname.endsWith('/band/rechten')&&document.querySelector('#bRights tr[data-song="${samen}"]').textContent.includes('Eigen werk')&&document.querySelector('#bRights tr[data-song="${oud}"]').textContent.includes('Cover')`), 'the page lists own work and covers');
  await A.click(`#bRights tr[data-song="${samen}"] [data-rt=song]`);
  await A.until(`return document.querySelector('#rtBox [data-a=edit]')`);
  await A.click('#rtBox [data-a=edit]');
  await A.until(`return document.querySelector('#rtEd')`);
  check(await A.ev(`return document.querySelectorAll('#rtEd .rtline').length===2&&document.querySelector('[data-sum=componist]').textContent==='100%'`), 'a first draft: music and words by me, 100% each');
  await A.click('#rtEd [data-a=addline][data-role=componist]');
  await A.until(`return document.querySelectorAll('#rtEd [data-role=componist] .rtline').length===2`);
  check(await A.ev(`const s=document.querySelectorAll('#rtEd [data-role=componist] .rtline select');return s[1].selectedOptions[0].textContent==='Bas'`), 'the next member is offered: Bas');
  await A.click('#rtEd [data-a=propose]');
  check(await A.until(`return /Muziek/.test(document.getElementById('rtErr').textContent)`), 'a share of 0% is refused before sending', await A.ev(`return document.getElementById('rtErr').textContent`));
  // Bas got 0 %: an uneven sum. Gelijk verdelen fixes it.
  await A.click('#rtEd [data-a=even][data-role=componist]');
  check(await A.until(`const i=[...document.querySelectorAll('#rtEd [data-role=componist] [data-f=share]')].map(x=>x.value);return i.join('|')==='50|50'&&document.querySelector('[data-sum=componist]').classList.contains('ok')`), 'Gelijk verdelen: 50 / 50');
  await A.click('#rtEd [data-a=propose]');
  check(await A.until(`return document.querySelector('#rtProp')&&document.querySelector('#rtProp').textContent.includes('Wacht op: Bas')`), 'proposed: it waits for Bas', await A.ev(`return document.getElementById('inspB').textContent.slice(0,400)`));
  if (SHOTS) await A.shot(SHOTS + '/rights-proposal.png');

  // ----- Bas: a notice, Wacht op jou, Akkoord -----
  const nb = await B.until(`const n=await (await fetch('/api/notices')).json();return n.find(x=>x.kind==='credits')`);
  check(nb && nb.rec_name === 'Samen' && nb.by === 'Anna', 'Bas has a credits notice', nb);
  await B.go('/band/rechten');
  check(await B.until(`return document.querySelector('#rtMine [data-song="${samen}"] [data-rt=song]')`, 10000), 'Wacht op jou lists Samen for Bas',
    await B.ev(`return [location.pathname, document.getElementById('bRights')?.hidden, document.getElementById('bRights')?.textContent.slice(0, 300)]`));
  await B.click(`#rtMine [data-song="${samen}"] [data-rt=song]`);
  await B.until(`return document.querySelector('#rtProp [data-a=accept]')`);
  await B.click('#rtProp [data-a=accept]');
  check(await B.until(`return !document.querySelector('#rtProp')&&document.querySelector('#rtBox .rtst[data-state=akkoord]')&&document.querySelector('#rtBox .rtset').textContent.includes('Bas')`), 'accepted: the credits are akkoord');
  check(await B.until(`const n=await (await fetch('/api/notices')).json();return !n.some(x=>x.kind==='credits')`), 'Bas\'s notice is gone');

  // ----- Anna marks the song registered with Buma -----
  await A.go('/band/rechten');
  await A.until(`return document.querySelector('#bRights tr[data-song="${samen}"] [data-rt=song]')`);
  await A.click(`#bRights tr[data-song="${samen}"] [data-rt=song]`);
  await A.until(`return document.querySelector('#rtBox [data-r=buma]')`);
  await A.type('#rtBox [data-r=buma_work]', 'W-123456');
  await A.until(`const r=await (await fetch('/api/songs/${samen}/credits')).json();return r.buma_work==='W-123456'`);
  await A.click('#rtBox [data-r=buma]');
  const reg = await A.until(`const r=await (await fetch('/api/songs/${samen}/credits')).json();return r.buma_at&&r`);
  check(reg && reg.buma_work === 'W-123456' && /^\d{4}-\d\d-\d\d$/.test(reg.buma_at), 'Buma registered with a date and work number', reg);
  // The cover's original writer, by API (a free name: agreed at once).
  const cov = await A.ev(req('POST', `/api/songs/${oud}/credits`, { lines: [{ role: 'componist', name: 'J. Ouden', share: 100 }, { role: 'tekst', name: 'M. Ouden', share: 100 }] }));
  check(cov.status === 201 && cov.j.state === 'akkoord', 'cover credits agreed at once', cov);

  // ----- a gig via Gespeeld (yesterday) -----
  await A.go('/band/statistiek');
  await A.until(`return document.querySelector('[data-st=mark]')`);
  await A.click('[data-st=mark]');
  await A.until(`return document.querySelector('#pfForm input[name=day]')`);
  await A.type('#pfForm input[name=day]', YESTERDAY);
  await A.type('#pfForm input[name=place]', 'Café de Zon, Utrecht');
  for (const t of ['Samen', 'Oud Lied']) {
    await A.ev(`const i=document.getElementById('pfAdd');i.focus();i.value=${JSON.stringify(t)};i.dispatchEvent(new Event('input',{bubbles:true}))`);
    await A.until(`return [...document.querySelectorAll('#pfSug [data-sug]')].some(b=>b.textContent===${JSON.stringify(t)})`);
    await A.ev(`[...document.querySelectorAll('#pfSug [data-sug]')].find(b=>b.textContent===${JSON.stringify(t)}).click()`);
  }
  await A.click('#pfForm button[type=submit]');
  const entry = await A.until(`const l=await (await fetch('/api/played')).json();return l.find(p=>p.day==='${YESTERDAY}')`);
  check(entry && entry.kind === 'optreden' && entry.items.length === 2, 'gig logged', entry);
  await A.until(`return document.querySelector('#bStats .stlog li[data-id="${entry.id}"] [data-st=edit]')`);
  await A.click(`#bStats .stlog li[data-id="${entry.id}"] [data-st=edit]`);
  check(await A.until(`return document.querySelector('#pfBuma a[data-buma=xlsx][download]')&&document.querySelector('#pfBuma a[data-buma=csv][download]')`), 'the gig offers its Buma setlist (Excel and CSV)');
  check(await A.ev(`return !document.querySelector('#pfBuma .warn')&&document.getElementById('pfBuma').textContent.includes('uiterlijk')`), 'with its deadline and no missing credits');
  if (SHOTS) await A.shot(SHOTS + '/rights-buma.png');

  // Download the files the links point at and check their rows.
  const csv = await A.ev(`const r=await fetch(document.querySelector('#pfBuma a[data-buma=csv]').getAttribute('href'));return {ct:r.headers.get('content-type'),cd:r.headers.get('content-disposition'),t:await r.text()}`);
  const rows = csv.t.replace(/^\uFEFF/, '').trim().split(/\r?\n/).map(cells);
  const nl = YESTERDAY.slice(8, 10) + '-' + YESTERDAY.slice(5, 7) + '-' + YESTERDAY.slice(0, 4);
  check(csv.ct.startsWith('text/csv') && csv.cd.includes('buma-setlijst-' + YESTERDAY + '-cafe-de-zon.csv'), 'CSV download', { ct: csv.ct, cd: csv.cd });
  check(rows.length === 3 && rows[0][5] === 'Titel' && rows[0][9] === 'Rechthebbenden', 'CSV header', rows[0]);
  check(rows[1].join('|') === `${nl}|Café de Zon|Utrecht|Buma Band|1|Samen|Anna, Bas|Anna||Muziek: Anna, Bas; Tekst: Anna|3:30|210|Eigen werk||akkoord`, 'row 1: own song with both composers and its duration', rows[1]);
  check(rows[2].join('|') === `${nl}|Café de Zon|Utrecht|Buma Band|2|Oud Lied|J. Ouden|M. Ouden||Muziek: J. Ouden; Tekst: M. Ouden|||Cover|De Ouden|akkoord`, 'row 2: the cover with its original writers', rows[2]);
  const xl = await A.ev(`const r=await fetch(document.querySelector('#pfBuma a[data-buma=xlsx]').getAttribute('href'));const b=new Uint8Array(await r.arrayBuffer());return {ct:r.headers.get('content-type'),pk:String.fromCharCode(b[0],b[1]),n:b.length}`);
  check(xl.ct === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' && xl.pk === 'PK' && xl.n > 500, 'XLSX download is a spreadsheet', xl);

  // ----- the reminder: due for lids until filed -----
  const due = await A.until(`const n=await (await fetch('/api/notices')).json();return n.find(x=>x.kind==='buma'&&x.played===${entry.id})`);
  check(due && due.left === 6, 'Anna (lid) is reminded: 6 days left', due);
  await A.click('#pfBuma [data-a=bumadone]');
  check(await A.until(`return document.querySelector('#pfBuma [data-buma-state=ingediend]')`), 'marked ingediend');
  check(await A.until(`const n=await (await fetch('/api/notices')).json();return !n.some(x=>x.kind==='buma')`), 'the reminder is gone');
  check(await B.until(`const n=await (await fetch('/api/notices')).json();return !n.some(x=>x.kind==='buma')`), 'for Bas too');
  finish();
} catch (e) { finish(e) }
