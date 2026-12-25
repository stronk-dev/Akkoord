// Browser test of Podium's request and the reader's own Volgende line (M43,
// A2 BC-13, BC-20). Sanne plays keys and leads the set on Podium.
//   - Volgende shows her own line under the next song: her part in its
//     Bezetting (Jij: Toetsen), the band's first keys sound with her own
//     patch (Klank: orgel (A12)) and the set's tempo; for a song whose
//     Bezetting has no part for her: Je zit uit, with the bpm.
//   - Someone in the room calls a song that is neither on the set nor on
//     Achter de hand: the search offers Erbij (before the next song) and In
//     plaats van (the next song); each is a revision of the set.
//   - At the last song the search is still there and Erbij adds after it.
// Screens at 390 and 1440, light and dark.
// usage: node test/e2e/podiumverzoek.mjs <base> <invite Sanne> <invite Bram>
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, ONE, TWO] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},body:${body === undefined ? 'undefined' : JSON.stringify(JSON.stringify(body))}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}`);
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/podiumverzoek-${name}.png`) } };
const song = (t, key, bpm, extra = '') => `Title: ${t}\nArtist: Voorbeeld\nKey: ${key}\nTempo: ${bpm}\nDuur: 3:00\n\n[Intro]\n${extra}${key} ${key}\n`;

try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(ONE, 'Sanne'); await B.join(TWO, 'Bram');
  const me = async p => (await api(p, 'GET', '/api/me')).j.id;
  const sanne = await me(A), bram = await me(B);
  const ids = {};
  for (const [t, k, bpm, extra] of [['Kade', 'G', 120], ['Lantaarn', 'D', 104, '> Toetsen: orgel\n'], ['Slotlied', 'C', 110], ['Brabant', 'A', 128], ['Toegift', 'E', 92], ['Zandweg', 'F', 100]]) {
    ids[t] = (await api(A, 'POST', '/api/songs', { body: song(t, k, bpm, extra) })).j.id;
  }
  // The Bezetting: Sanne on keys in Lantaarn; in Slotlied only Bram has a part.
  const assign = async (id, label, instrument, who) => {
    const r = (await api(A, 'GET', '/api/songroles/' + id)).j;
    return (await api(A, 'PUT', '/api/songroles/' + id, { base: r.base, key: '', part: { key: '', label, instrument, state: 'assigned', players: [{ id: who }] } })).status;
  };
  check(await assign(ids.Lantaarn, 'Toetsen', 'toetsen', sanne) === 200 && await assign(ids.Slotlied, 'Bas', 'bas', bram) === 200, 'seed: the Bezetting of two songs');
  check((await api(A, 'PUT', `/api/songs/${ids.Lantaarn}/mysound`, { cue: 'orgel', patch: 'A12' })).status === 200, 'seed: Sanne\'s own patch for the band\'s orgel');
  const set = (await api(A, 'POST', '/api/setlists', { name: 'Kroeg vrijdag', items: [{ song: ids.Kade }, { song: ids.Lantaarn, bpm: 100 }, { song: ids.Slotlied }] })).j;
  const order = async () => (await api(A, 'GET', '/api/setlists/' + set.id)).j.items.filter(x => x.song).map(x => Object.keys(ids).find(k => ids[k] === x.song)).join(',');

  await A.size(1440, 900);
  await A.ev("localStorage.removeItem('akkoord.stage.auto')");
  // Her own sounds arrive after the Bezetting here (M74: in a loaded full run they sometimes did, and the card kept
  // the line without her patch): hold /api/mysounds until the card shows, then the card must take the patch in.
  // In the page itself, before the app loads: the app's band API goes through /api/b/{band}/ and its service worker.
  const holdSounds = await A.send('Page.addScriptToEvaluateOnNewDocument', { source: `(()=>{const real=window.fetch;window.__soundsWait=[];
    window.fetch=async function(u,o){const p=new URL(String(u&&u.url||u),location.href).pathname;
      if(/\\/mysounds$/.test(p)&&!window.__soundsGo)await new Promise(r=>window.__soundsWait.push(r));
      return real.apply(this,arguments)}})()` });
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`, 10000);
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/')`), 'Podium: the set runs');
  const card = () => A.ev(`const c=document.getElementById('stageNext');return c&&!c.hidden?c.textContent.replace(/\\s+/g,' ').trim():''`);
  const own = () => A.ev(`return document.querySelector('#stageNext .sn-own')?.textContent.replace(/\\s+/g,' ').trim()||''`);

  // ---------- Volgende: Sanne's own line ----------
  check(await A.until(`return /Lantaarn/.test(document.getElementById('stageNext')?.textContent||'')&&!!document.querySelector('#stageNext .sn-own')`, 8000), 'Volgende: Lantaarn with a line of her own', await card());
  check(await A.ev('return window.__soundsWait.length>0'), 'seed: her own sounds are held until the card shows');
  await A.ev('window.__soundsGo=true;window.__soundsWait.splice(0).forEach(r=>r())');
  await A.send('Page.removeScriptToEvaluateOnNewDocument', { identifier: holdSounds.identifier });
  check(await A.until(`return document.querySelector('#stageNext .sn-own')?.textContent.replace(/\\s+/g,' ').trim()==='Jij: Toetsen · Klank: orgel (A12) · 100 bpm'`, 8000), 'Volgende: her part, the band\'s first sound with her patch, the set\'s tempo', await own());
  // One line (integ-97): a second line made the status row taller, which re-laid the stage out mid-song.
  check(await A.ev(`const c=document.getElementById('stageNext'),o=c.querySelector('.sn-own'),t=c.querySelector('.sn-t').getBoundingClientRect(),r=o.getBoundingClientRect();return r.left>=t.right-1&&Math.abs(r.top-t.top)<8`), 'Volgende: her line follows the title on the card\'s one line');
  for (const [w, h] of [[1440, 900], [390, 844]]) for (const d of [false, true]) {
    await A.size(w, h); await dark(A, d); await sleep(350);
    check(await A.ev(`const c=document.getElementById('stageNext');const r=c.getBoundingClientRect();return !c.hidden&&r.right<=innerWidth+1&&r.left>=-1`), `Volgende ${w}${d ? ' dark' : ''}: the card fits`);
    await shot(A, `next-${w}-${d ? 'dark' : 'light'}`);
  }
  await dark(A, false); await A.size(1440, 900); await sleep(300);

  // ---------- a request from the room: Erbij ----------
  const panel = async () => {
    if (await A.ev("return document.getElementById('stageMore').offsetWidth>0&&!!document.getElementById('stageTools').popover")) {
      if (!await A.ev("return document.getElementById('stageTools').matches(':popover-open')")) await A.click('#stageMore');
    } else if (!await A.ev("return document.getElementById('stageSwap')?.classList.contains('open')")) await A.click('#stageSwap .swbtn');
    return A.until("const i=document.getElementById('swFind');return !!i&&i.offsetWidth>0");
  };
  const search = async q => {
    await A.ev(`const i=document.getElementById('swFind');i.value=${JSON.stringify(q)};i.dispatchEvent(new Event('input',{bubbles:true}))`);
    return A.until(`const f=document.querySelector('#stageSwap .swfound');return !!f&&!f.hidden&&f.querySelectorAll('.swrow').length>0`);
  };
  check(await panel(), 'request: one tap opens the search');
  check(await search('brab'), 'request: Brabant is found, though neither on the set nor on Achter de hand');
  check(await A.ev(`const r=document.querySelector('#stageSwap .swfound .swrow');return /Brabant/.test(r.textContent)&&/Erbij/.test(r.querySelector('[data-sw-add]').textContent)&&/In plaats van/.test(r.querySelector('[data-sw-song]').textContent)`), 'request: the row offers Erbij and In plaats van');
  check(/Erbij komt vóór Lantaarn; In plaats van vervangt Lantaarn\./.test(await A.text('#stageSwap .swfound .swhint')), 'request: it says where each goes', await A.text('#stageSwap .swfound .swhint'));
  await shot(A, 'search-1440');
  await A.click(`#stageSwap .swfound [data-sw-add="${ids.Brabant}"]`);
  check(await A.until(`return stageNextTitle.textContent==='Brabant'`, 8000), 'Erbij: Brabant is next', await A.text('#stageNextTitle'));
  check(await A.until(`const s=await (await fetch('/api/setlists/${set.id}')).json();return s.items.length===4`, 8000) && await order() === 'Kade,Brabant,Lantaarn,Slotlied', 'Erbij: saved before Lantaarn, nothing dropped', await order());

  // ---------- In plaats van ----------
  await panel();
  await search('toeg');
  await A.click(`#stageSwap .swfound [data-sw-song="${ids.Toegift}"]`);
  check(await A.until(`return stageNextTitle.textContent==='Toegift'`, 8000), 'In plaats van: Toegift replaces the next song', await A.text('#stageNextTitle'));
  check(await order() === 'Kade,Toegift,Lantaarn,Slotlied', 'In plaats van: saved in Brabant\'s place', await order());

  // ---------- Je zit uit ----------
  for (let i = 0; i < 6 && await A.ev("return stageNextTitle.textContent!=='Slotlied'"); i++) { await A.click('#stageSkip'); await sleep(400) }
  check(await A.until(`return /Slotlied/.test(document.getElementById('stageNext')?.textContent||'')&&!!document.querySelector('#stageNext .sn-own')`, 8000), 'Volgende: Slotlied', await card());
  check(await own() === 'Je zit uit · 110 bpm', 'Volgende: a song without a part for her says she sits out, with the bpm', await own());
  await A.size(390, 844); await sleep(350);
  await shot(A, 'sitout-390');
  await A.size(1440, 900); await sleep(300);

  // ---------- at the last song ----------
  await A.click('#stageSkip'); await sleep(400);
  check(await A.until(`return stageQ.textContent.startsWith('4/4')`, 6000), 'the last song plays', await A.text('#stageQ'));
  check(await panel(), 'last song: the search is still there');
  check(await A.ev(`return document.querySelector('#stageSwap .swnext').hidden`), 'last song: nothing to swap');
  await search('zand');
  check(await A.ev(`const r=document.querySelector('#stageSwap .swfound .swrow');return /Zandweg/.test(r.textContent)&&!!r.querySelector('[data-sw-add]')&&!r.querySelector('[data-sw-song]')`), 'last song: only Erbij');
  check(/Erbij komt na het laatste nummer\./.test(await A.text('#stageSwap .swfound .swhint')), 'last song: it says Erbij goes after the last song');
  for (const d of [false, true]) { await dark(A, d); await sleep(250); await shot(A, `last-1440-${d ? 'dark' : 'light'}`) }
  await dark(A, false);
  await A.click(`#stageSwap .swfound [data-sw-add="${ids.Zandweg}"]`);
  check(await A.until(`return stageQ.textContent.startsWith('4/5')`, 8000), 'last song: one more song after it', await A.text('#stageQ'));
  check(await order() === 'Kade,Toegift,Lantaarn,Slotlied,Zandweg', 'last song: saved at the end', await order());

  // ---------- 390: the search in Meer ----------
  await A.size(390, 844); await sleep(400);
  check(await panel(), '390: Meer opens with the search');
  await search('brab');
  check(await A.ev(`const r=document.querySelector('#stageSwap .swfound .swrow');const b=[...r.querySelectorAll('button')];return b.every(x=>x.getBoundingClientRect().height>=44&&x.getBoundingClientRect().right<=innerWidth+1)`), '390: the request buttons are 44 px and fit');
  for (const d of [false, true]) { await dark(A, d); await sleep(250); await A.ev(`document.querySelector('#stageSwap .swfound')?.scrollIntoView({block:'center'})`); await shot(A, `search-390-${d ? 'dark' : 'light'}`) }
  await dark(A, false);
} catch (e) {
  check(false, 'podiumverzoek: ' + (e?.stack || e));
}
finish();
