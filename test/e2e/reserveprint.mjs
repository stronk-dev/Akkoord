// Browser test of Achter de hand on paper and on the personal brief (W84,
// I15 R4 "de reserve moet op het geprinte setvel staan, onderaan, anders
// bestaat hij niet"; R5 the invaller: "wat kan er nog bij komen?"):
//   - the set print dialog has a row Achter de hand (Uit, Lijst, Met bladen)
//     only when the evening has reserve songs; Lijst is the default;
//   - Lijst: the running order ends with the evening's reserve by title, with
//     key, tempo and length, not numbered and not counted; no extra sheets;
//   - Met bladen: the reserve songs' sheets print after the set's songs and
//     the cover says so; the choice is the account's own print setting;
//   - Uit: the cover shows no reserve;
//   - a set without reserve songs: no row in the dialog, no block;
//   - the personal brief, signed out: the set, then Achter de hand with a
//     jump line under the set, each song as a scat sheet (no lyrics);
//   - screens at 390 and 1440, light and dark.
// usage: node test/e2e/reserveprint.mjs <base> <invite> (screenshots: E2E_SHOTS)
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {ok:r.ok,status:r.status,j}`);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/reserveprint-${name}.png`); await dark(p, true); await sleep(300); await p.shot(`${SHOTS}/reserveprint-${name}-dark.png`); await dark(p, false) } };
const song = (title, key, tempo, dur, words) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\nTempo: ${tempo}\nDuur: ${dur}\n\n[Couplet]\n${key} ${key}\n${words}\n`;
// What the print tree holds: the cover's set rows, its reserve block and the song of every sheet.
const printed = `const box=document.getElementById('print');
  const c=box.querySelector('.ak-cover'), r=c?.querySelector('.res');
  const sheets=[];for(const pg of box.querySelectorAll('.ak-page:not(.ak-cover):not(.ak-blank)')){const t=pg.querySelector('.ak-t')?.textContent;if(t&&sheets.at(-1)!==t)sheets.push(t)}
  return {set:c?[...c.querySelectorAll(':scope>ol>li>b')].map(b=>b.textContent):null, head:r?.querySelector('h2')?.textContent??null,
    rows:r?[...r.querySelectorAll('li')].map(li=>li.textContent):[], note:r?.querySelector('.resnote')?.textContent??'', sheets}`;
async function print(A, choice, shotName) {
  await A.ev(`window.__printed=0;window.print=()=>{window.__printed++}`);
  await A.click('#lMain [data-a=options]');
  await A.click('#lMain [data-a=print]');
  await A.until(`return !!document.querySelector('dialog.dlg[open] .pri')`);
  const row = await A.ev(`return [...document.querySelectorAll('dialog.dlg[open] [data-ps=setReserve]')].map(b=>b.textContent+(b.classList.contains('on')?'*':''))`);
  if (shotName && row.length) { await A.ev(`document.querySelector('dialog.dlg[open] [data-ps=setReserve]').scrollIntoView({block:'center'})`); await shot(A, shotName) }
  if (choice) await A.click(`dialog.dlg[open] [data-ps=setReserve][data-v=${choice}]`);
  await A.click('dialog.dlg[open] .pri');
  const ok = await A.until(`return window.__printed===1`, 10000);
  return { row, ok, out: await A.ev(printed) };
}

try {
  const A = await page(BASE);
  await A.join(INV, 'Sanne');
  await A.size(1440, 900);
  const ids = {};
  for (const [t, k, bpm, d, w] of [['Havenlicht', 'G', 120, '3:00', 'vlinderkoorts in de straat'], ['Lantaarn', 'D', 104, '3:20', 'maanzaad en kaneel'],
    ['Zoutwater', 'E', 118, '3:30', 'zilvermeeuw boven het dok'], ['Avondrood', 'A', 96, '4:00', 'sneeuwklokje in de wei'], ['Kerstnacht', 'C', 90, '3:10', 'kerstbal aan de tak']]) {
    ids[t] = (await api(A, 'POST', '/api/songs', { body: song(t, k, bpm, d, w) })).j.id;
    await api(A, 'PATCH', '/api/songs/' + ids[t], { status: 'klaar' });
  }
  // The band keeps Zoutwater and Avondrood back; tonight Kerstnacht is added for this evening only.
  for (const t of ['Zoutwater', 'Avondrood']) await api(A, 'PUT', '/api/setlists/reserve/' + ids[t]);
  const set = (await api(A, 'POST', '/api/setlists', { name: 'Zaterdag', items: [{ song: ids.Havenlicht }, { song: ids.Lantaarn }], reserve: { add: [ids.Kerstnacht] } })).j;
  const bare = (await api(A, 'POST', '/api/setlists', { name: 'Zonder reserve', items: [{ song: ids.Zoutwater }, { song: ids.Avondrood }], reserve: { add: [] } })).j;
  const day = ymd(new Date(Date.now() + 9 * 864e5));
  const ev = (await api(A, 'POST', '/api/planner/events', { day, part: 'avond', kind: 'optreden', start: '20:30', place: 'Café De Haven', setlist: set.id })).j;
  check(set?.id && ev?.id, 'seed: a set with an evening reserve and its gig', [set, ev]);

  // ---------- Lijst (the default): the reserve under the running order ----------
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.getElementById('lReserve')`);
  let p = await print(A, undefined, 'dialog-1440');
  check(p.ok, '1440: the set prints');
  check(JSON.stringify(p.row) === JSON.stringify(['Uit', 'Lijst*', 'Met bladen']), 'the print dialog offers Achter de hand: Uit, Lijst (on), Met bladen', p.row);
  check(JSON.stringify(p.out.set) === JSON.stringify(['1. Havenlicht', '2. Lantaarn']), 'the running order keeps its own numbering', p.out.set);
  check(/^Achter de hand/.test(p.out.head || '') && /telt niet mee/.test(p.out.head || ''), 'the cover ends with Achter de hand, not counted in the length', p.out.head);
  check(p.out.rows.length === 3 && /^Avondrood/.test(p.out.rows[0]) && /^Kerstnacht/.test(p.out.rows[1]) && /^Zoutwater/.test(p.out.rows[2]), 'the evening\'s reserve by title: the band\'s list and tonight\'s add', p.out.rows);
  check(/A · 96 bpm · 4:00/.test(p.out.rows[0]), 'each reserve row carries key, tempo and length', p.out.rows[0]);
  check(JSON.stringify(p.out.sheets) === JSON.stringify(['Havenlicht', 'Lantaarn']) && !p.out.note, 'Lijst prints no reserve sheets', p.out);
  if (SHOTS) {
    await A.ev(`const b=document.getElementById('print');b.dataset.keep=b.style.cssText;b.style.cssText='display:block;position:fixed;inset:0;z-index:9999;overflow:auto;background:#fff'`);
    await shot(A, 'cover-1440');
    await A.ev(`const b=document.getElementById('print');b.style.cssText=b.dataset.keep||''`);
  }

  // ---------- Met bladen: the reserve's sheets after the set, kept as my print setting ----------
  p = await print(A, 'sheets');
  check(p.ok && JSON.stringify(p.out.sheets) === JSON.stringify(['Havenlicht', 'Lantaarn', 'Avondrood', 'Kerstnacht', 'Zoutwater']), 'Met bladen: the reserve songs\' sheets follow the set, by title', p.out.sheets);
  check(/achterin/.test(p.out.note), 'the cover says the sheets are at the back', p.out.note);
  check(await A.until(`const r=await (await fetch('/api/me/settings')).json();return r.settings?.setReserve==='sheets'`), 'the choice is my own print setting');
  p = await print(A);
  check(JSON.stringify(p.row) === JSON.stringify(['Uit', 'Lijst', 'Met bladen*']), 'the next print starts from Met bladen', p.row);

  // ---------- Uit: no reserve on paper ----------
  p = await print(A, 'off');
  check(p.ok && p.out.head === null && JSON.stringify(p.out.sheets) === JSON.stringify(['Havenlicht', 'Lantaarn']), 'Uit: the cover shows no reserve and no reserve sheets', p.out);
  await A.size(390, 844); await sleep(200);
  p = await print(A, 'list', 'dialog-390');
  check(p.ok && p.out.rows.length === 3, '390: the print dialog offers the row too, back to Lijst', p.out.rows);
  check(await A.ev(`return document.documentElement.scrollWidth<=390`), '390: nothing scrolls sideways');
  await A.size(1440, 900); await sleep(200);

  // ---------- a set whose evening has no reserve: no row, no block ----------
  await A.go('/setlijsten/' + bare.id);
  await A.until(`return !!document.getElementById('lReserve')`);
  p = await print(A);
  check(p.ok && p.row.length === 0 && p.out.head === null, 'an evening without reserve songs: no row in the dialog and no block on the cover', p);

  // ---------- the personal brief, signed out ----------
  const link = (await api(A, 'POST', `/api/planner/events/${ev.id}/briefs`, { person: { name: 'Ruben', role: 'gitaar' } })).j;
  check(!!link?.path, 'a personal link for the invaller', link);
  const O = await page(BASE); // a fresh context: signed out
  await O.size(390, 844);
  await O.send('Page.navigate', { url: BASE + link.path }); await sleep(800);
  const brief = await O.ev(`const h=document.getElementById('reserve');return {head:h?.textContent??null, jump:document.querySelector('.resjump a')?.textContent??'',
    list:[...document.querySelectorAll('ul.over.res li a')].map(a=>a.textContent), sheets:[...document.querySelectorAll('section.song.res h3')].map(h=>h.textContent),
    set:[...document.querySelectorAll('section.song:not(.res) h3')].map(h=>h.textContent), text:document.body.innerText, wide:document.documentElement.scrollWidth}`);
  check(brief.head === 'Achter de hand', '390: the brief has Achter de hand after the set', brief.head);
  check(/Achter de hand: 3 nummers, onderaan/.test(brief.jump), '390: a line under the set says what may come up, and links there', brief.jump);
  check(JSON.stringify(brief.list) === JSON.stringify(['Avondrood', 'Kerstnacht', 'Zoutwater']) && JSON.stringify(brief.sheets) === JSON.stringify(brief.list), '390: the reserve by title, each with its sheet', brief);
  check(JSON.stringify(brief.set) === JSON.stringify(['1. Havenlicht', '2. Lantaarn']), '390: the set keeps its numbering', brief.set);
  check(!/vlinderkoorts|maanzaad|zilvermeeuw|sneeuwklokje|kerstbal/.test(brief.text), '390: no lyrics of the set or the reserve (scat only)');
  check(brief.wide <= 390, '390: nothing scrolls sideways', brief.wide);
  await O.ev(`document.querySelector('.resjump').scrollIntoView({block:'start'})`);
  await shot(O, 'brief-390');
  await O.ev(`document.querySelector('.resjump a').click()`); await sleep(300);
  check(await O.ev(`const r=document.getElementById('reserve').getBoundingClientRect();return r.top>=-2&&r.top<200`), '390: the jump line opens the reserve');
  await shot(O, 'brief-reserve-390');
  await O.size(1440, 900); await sleep(200);
  await O.ev(`document.getElementById('reserve').scrollIntoView({block:'start'})`);
  await shot(O, 'brief-reserve-1440');
} catch (e) {
  check(false, 'script error: ' + (e?.stack || e));
}
finish();
