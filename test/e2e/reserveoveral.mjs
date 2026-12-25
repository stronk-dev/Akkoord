// Browser test of Achter de hand beyond the set panel (M44, A2 BC-9; leader
// 25 Dec, A2 R2-11 "Langst niet gespeeld"):
//   - Setlijsten without a set: the band's list stands under the (empty) list
//     of sets and says what it is for; a song goes on it from the add field;
//   - Liedjes: the row says Achter de hand, the filter chip lists those songs,
//     the row menu toggles the mark (band data, at once);
//   - Vul aan tot fills from the songs not played for the longest time and
//     leaves the evening's reserve alone;
//   - Gespeeld offers the evening's reserve songs as one tap each;
//   - Podium with Samen: a follower reads the evening's reserve (no controls);
//     on a sub night the leader's reserve row names the invaller who does not
//     have the song on their werklijst;
//   - screens at 390 and 1440, light and dark.
// usage: node test/e2e/reserveoveral.mjs <base> <invite> <second invite> <third invite> (screenshots: E2E_SHOTS)
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, SECOND, THIRD] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {ok:r.ok,status:r.status,j}`);
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/reserveoveral-${name}.png`); await dark(p, true); await sleep(300); await p.shot(`${SHOTS}/reserveoveral-${name}-dark.png`); await dark(p, false) } };
const song = (title, key, tempo, dur) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\nTempo: ${tempo}\nDuur: ${dur}\n\n[Couplet]\n${key} ${key}\nla la la\n`;
const status = (p, txt) => p.until(`return samenGroup.textContent.includes(${JSON.stringify(txt)}) && !samen.hidden && (samen.textContent.includes(${JSON.stringify(txt)})||(!samenResume.hidden&&samenResume.textContent.includes(${JSON.stringify(txt)})))`, 10000);
async function action(p, name) {
  if (!await p.until("return !samen.hidden && samen.textContent!=='Offline' && samen.textContent!=='Verbinden…'")) throw Error('control unavailable ' + await p.text('#samen'));
  if (await p.ev("return !stage.hidden&&stageMore.offsetWidth&&!samen.offsetWidth&&stageTools.contains(samen)")) await p.click('#stageMore');
  if (name === 'Samen starten' && await p.ev("return samen.dataset.mode==='start'")) { await p.click('#samen'); return }
  // The menu offers starting or following only while the live link is up; right after a page change it may still be
  // connecting, so open the menu again for a few seconds before giving up.
  const pick = `const b=[...document.querySelectorAll('.ctx button')].find(x=>x.querySelector('.mi-l')?.firstChild?.textContent===${JSON.stringify(name)});b?.click();return !!b`;
  let ok = false;
  for (let i = 0; i < 8 && !ok; i++) {
    if (i) await sleep(700); // a click on the trigger of an open menu closes it; the next one opens it afresh
    await p.click('#samen');
    ok = await p.until(pick, 1000);
  }
  if (!ok) throw Error(name + ' unavailable: ' + await p.text('#samen'));
}

try {
  const A = await page(BASE), B = await page(BASE), V = await page(BASE);
  await A.join(INV, 'Sanne'); await B.join(SECOND, 'Noor'); await V.join(THIRD, 'Vera Voorbeeld');
  await A.size(1440, 900); await B.size(390, 844); await V.size(390, 844);
  const vera = (await api(V, 'GET', '/api/me')).j.id;
  check((await api(A, 'PUT', `/api/members/${vera}/tier`, { tier: 'invaller' })).status < 300, 'seed: Vera is an invaller of the band');
  const ids = {};
  for (const [t, k, bpm, d] of [['Havenlicht', 'G', 120, '3:00'], ['Lantaarn', 'D', 104, '3:00'], ['Slotlied', 'C', 110, '3:00'], ['Zoutwater', 'G', 118, '3:30'], ['Avondrood', 'D', 100, '4:00'], ['Kerstnacht', 'A', 90, '3:10']]) {
    ids[t] = (await api(A, 'POST', '/api/songs', { body: song(t, k, bpm, d) })).j.id;
    await api(A, 'PATCH', '/api/songs/' + ids[t], { status: 'klaar' });
  }
  const band = p => p.ev(`return (await (await fetch('/api/setlists/reserve')).json()).songs.map(m=>m.song)`);

  // ---------- Setlijsten without a set: the band's list ----------
  await A.go('/setlijsten');
  check(await A.until(`const r=document.getElementById('lBandRes');return !!r&&r.offsetHeight>0&&r.querySelector('details').open`), '1440: without a set, Setlijsten shows Achter de hand, open while empty');
  check(/tellen niet mee in de speelduur/.test(await A.text('#lBandRes .lrnote')), '1440: it says what the list is for', await A.text('#lBandRes .lrnote'));
  await A.type('#lBandAdd', 'Zoutw');
  check(await A.until(`return !!document.querySelector('#lBandHits [data-br=pick]')`), '1440: the add field finds Zoutwater');
  await A.click('#lBandHits [data-br=pick]');
  check(await A.until(`return [...document.querySelectorAll('#lBandRes .lrlist li b')].some(b=>b.textContent==='Zoutwater')`), '1440: Zoutwater is on the band list under Setlijsten');
  check(await A.until(`return (await (await fetch('/api/setlists/reserve')).json()).songs.some(m=>m.song===${ids.Zoutwater})`, 8000), 'band list: Zoutwater, without any set', await band(A));
  check(/door Sanne op /.test(await A.text('#lBandRes .lrlist li .lsub')), '1440: the row says who put it there', await A.text('#lBandRes .lrlist li .lsub'));
  await shot(A, 'setlijsten-1440');
  await B.go('/setlijsten');
  check(await B.until(`return [...document.querySelectorAll('#lBandRes .lrlist li b')].some(b=>b.textContent==='Zoutwater')`), '390: a bandmate sees the same list on Setlijsten');
  check(await B.ev(`return document.documentElement.scrollWidth<=390`), '390: nothing scrolls sideways');
  await B.ev(`document.getElementById('lBandRes').scrollIntoView({block:'center'})`);
  await shot(B, 'setlijsten-390');

  // ---------- Liedjes: the mark, the filter, the menu toggle ----------
  await A.go('/liedjes');
  check(await A.until(`const b=document.querySelector('#sList button[data-k="b${ids.Zoutwater}"] .sl-reserve');return !!b&&/Achter de hand/.test(b.textContent)`), 'Liedjes 1440: the Zoutwater row says Achter de hand');
  check(await A.ev(`return !document.querySelector('#sList button[data-k="b${ids.Havenlicht}"] .sl-reserve')`), 'Liedjes 1440: a song not on the list has no mark');
  check(await A.until(`return !!document.querySelector('#sFilter [data-f=reserve]')`), 'Liedjes 1440: a filter chip Achter de hand');
  await A.click('#sFilter [data-f=reserve]');
  check(await A.until(`const r=[...document.querySelectorAll('#sList button[data-k^="b"] b')].map(b=>b.firstChild.textContent);return r.length===1&&r[0]==='Zoutwater'`), 'Liedjes: the filter lists only the songs on the list');
  await shot(A, 'liedjes-1440');
  await A.click('#sFilter [data-f=""]');
  await A.until(`return document.querySelectorAll('#sList button[data-k^="b"]').length>=6`);
  await A.click(`#sList [data-song-menu="${ids.Avondrood}"]`);
  check(await A.until(`const b=[...document.querySelectorAll('[role=menuitem]')].find(x=>x.offsetWidth&&/Achter de hand/.test(x.textContent));if(b){b.click();return true}`), 'Liedjes: the row menu offers Achter de hand');
  check(await A.until(`return !!document.querySelector('#sList button[data-k="b${ids.Avondrood}"] .sl-reserve')`), 'Liedjes: one tap and Avondrood carries the mark');
  check(await A.until(`return (await (await fetch('/api/setlists/reserve')).json()).songs.some(m=>m.song===${ids.Avondrood}&&m.by==='Sanne')`), 'band list: Avondrood with the member\'s name');
  await B.go('/liedjes');
  check(await B.until(`return !!document.querySelector('#sList button[data-k="b${ids.Avondrood}"] .sl-reserve')`), 'Liedjes 390: the bandmate sees the mark');
  await B.ev(`document.querySelector('#sList button[data-k="b${ids.Avondrood}"]').scrollIntoView({block:'center'})`);
  await shot(B, 'liedjes-390');

  // ---------- Vul aan leaves the reserve alone ----------
  const DAY = ymd(new Date(Date.now() + 5 * 864e5));
  const set = (await api(A, 'POST', '/api/setlists', { name: 'Kroeg zaterdag', items: [{ song: ids.Havenlicht }, { song: ids.Lantaarn }] })).j;
  const ev = (await api(A, 'POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', start: '21:00', place: 'Café de Kade', state: 'bevestigd', setlist: set.id })).j;
  check(set?.id && ev?.id, 'seed: a gig with its set', { set, ev });
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.getElementById('lFillMin')`);
  check(await A.until(`const r=document.getElementById('lBandRes');return !r||r.hidden`), 'an open set shows its own Achter de hand, not the band box beside it');
  await A.type('#lFillMin', '60');
  await A.click('#lMain [data-a=fill]');
  check(await A.until(`return document.querySelectorAll('#lMain .lsugg [data-add]').length>0`), 'Vul aan: suggestions');
  const fill = await A.ev(`return [...document.querySelectorAll('#lMain .lsugg [data-add]')].map(b=>+b.dataset.add)`);
  check(!fill.includes(ids.Zoutwater) && !fill.includes(ids.Avondrood) && fill.includes(ids.Slotlied) && fill.includes(ids.Kerstnacht), 'Vul aan: the songs not played longest, never the evening\'s reserve (R2-11)', fill);
  await A.click('#lMain [data-a=fillx]');

  // ---------- Gespeeld: the reserve one tap each ----------
  await A.ev(`(document.querySelector('#lMain [data-a=played]')||(document.querySelector('#lMain [data-a=options]').click(),document.querySelector('#lMain [data-a=played]'))).click()`);
  check(await A.until(`return [...document.querySelectorAll('.pfres [data-a=addres]')].length===2`), 'Gespeeld: the evening\'s two reserve songs, one tap each', await A.ev(`return document.querySelector('.pfres')?.textContent`));
  await A.ev(`document.querySelector('.pfres')?.scrollIntoView({block:'center'})`);
  await shot(A, 'gespeeld-1440');
  await A.click(`.pfres [data-a=addres][data-song="${ids.Zoutwater}"]`);
  check(await A.until(`return [...document.querySelectorAll('#pfItems .pft')].some(x=>/Zoutwater/.test(x.textContent))&&!document.querySelector('.pfres [data-song="${ids.Zoutwater}"]')`), 'Gespeeld: one tap logs Zoutwater, and it leaves the reserve row');
  await A.ev(`document.querySelector('#pfForm [data-a=cancel]')?.click()`);

  // ---------- Podium: a follower reads the reserve; a sub night marks what Vera did not work on ----------
  const lu = await api(A, 'PUT', `/api/planner/events/${ev.id}/lineup`, { slots: [{ role: 'bas', member: vera }] });
  check(lu.ok, 'seed: Vera plays bas on the gig', lu);
  check((await api(A, 'POST', '/api/leerlijsten', { member: vera, song: ids.Avondrood })).ok, 'seed: Avondrood is on Vera\'s werklijst');
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')`);
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/')`), 'Podium: the set runs');
  await B.go('/liedjes');
  await action(A, 'Samen starten');
  check(await status(B, 'Sanne leidt'), 'Podium: the phone is invited');
  await action(B, 'Stil volgen');
  check(await B.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/')`, 10000), 'Podium: the phone follows the set');
  const open = async p => {
    if (await p.ev("return document.getElementById('stageMore').offsetWidth>0&&!!document.getElementById('stageTools').popover")) {
      if (!await p.ev("return document.getElementById('stageTools').matches(':popover-open')")) await p.click('#stageMore');
    } else if (!await p.ev("return document.getElementById('stageSwap')?.classList.contains('open')")) await p.click('#stageSwap .swbtn');
    return p.until("const s=document.querySelector('#stageSwap .swres');return !!s&&!s.hidden&&s.offsetHeight>0&&s.querySelectorAll('.swlist>*').length>0", 8000);
  };
  check(await open(A), 'Podium 1440: the leader opens Achter de hand');
  const lead = await A.ev(`return [...document.querySelectorAll('#stageSwap .swres [data-sw-add]')].map(b=>({id:+b.dataset.swAdd,t:b.textContent}))`);
  const zw = lead.find(x => x.id === ids.Zoutwater), ar = lead.find(x => x.id === ids.Avondrood);
  check(zw && /niet op werklijst van Vera/.test(zw.t) && ar && !/werklijst/.test(ar.t), 'Podium: on a sub night Zoutwater says it is not on Vera\'s werklijst; Avondrood (on it) says nothing', lead);
  await shot(A, 'podium-lead-1440');
  check(await open(B), 'Podium 390: the follower opens Meer and reads Achter de hand');
  const ro = await B.ev(`const s=document.getElementById('stageSwap');return {rows:[...s.querySelectorAll('.swres .swro b')].map(b=>b.textContent),buttons:s.querySelectorAll('[data-sw-add],[data-sw-song],[data-sw]').length&&[...s.querySelectorAll('[data-sw-add],[data-sw-song],[data-sw]')].some(b=>b.offsetWidth>0),hint:s.querySelector('.swres .swhint').textContent,search:s.querySelector('.swsearch').offsetHeight}`);
  check(ro.rows.includes('Zoutwater') && ro.rows.includes('Avondrood') && !ro.buttons && !ro.search && /leider/.test(ro.hint), 'Podium 390: the follower reads the reserve, without any control', ro);
  await B.ev(`document.querySelector('#stageSwap .swres')?.scrollIntoView({block:'center'})`);
  await shot(B, 'podium-follow-390');
  await B.size(1440, 900); await sleep(400);
  await B.ev("const t=document.getElementById('stageTools');if(t.matches&&t.matches(':popover-open'))t.hidePopover()");
  check(await open(B), 'Podium 1440: the follower\'s strip button opens Achter de hand');
  check(/Achter de hand/.test(await B.text('#stageSwap .swbtn')), 'Podium 1440: the follower\'s button is named Achter de hand, not Wissel', await B.text('#stageSwap .swbtn'));
  await shot(B, 'podium-follow-1440');
  await A.size(390, 844); await sleep(400);
  check(await open(A), 'Podium 390: the leader\'s Meer shows the reserve with the werklijst line');
  await A.ev(`document.querySelector('#stageSwap .swres')?.scrollIntoView({block:'center'})`);
  await shot(A, 'podium-lead-390');
} catch (e) {
  check(false, 'reserveoveral: ' + e.message);
}
finish();
