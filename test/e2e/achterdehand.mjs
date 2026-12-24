// Browser test of Achter de hand (W74, I15; leader 24 Dec): one reserve list
// per band, shown under every set, adjustable per evening; Akkoord suggests a
// song and never moves one by itself; no silent "liever niet" vote.
//   - set page at 1440: an empty band sees what the list is for and Akkoord's
//     suggestion (Klaar songs never or long not played); nothing is on the list
//     until a member taps; a tap puts the song there with their name and day;
//     the add field puts a song on the band list, or (Alleen deze avond) under
//     this set only; the list never counts in the set's length;
//   - the same list stands under another set of the band, without the first
//     set's evening-only song;
//   - Niet vanavond leaves a band song out of this evening only (Terug brings
//     it back); Op de set puts it at the end of the set; a set row's own
//     Achter de hand moves a song off the set onto the list; each evening
//     change is a revision of the set; the band list keeps who put a song there;
//   - a bandmate's set page shows the list live (one list for the band);
//   - phone 390: in read mode the list reads (no band edits from a stray tap),
//     Aanpassen opens the controls;
//   - the date page names the evening's reserve under the set, linking to it;
//   - Podium: the swap section lists the evening's reserve; one tap puts a
//     song in before the next one (a revision of the set that keeps the
//     evening's adjustments); at the last song the list stays, to add after it;
//   - screens at 390 and 1440, light and dark.
// usage: node test/e2e/achterdehand.mjs <base> <invite> <second invite> (screenshots: E2E_SHOTS)
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, SECOND] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}`;
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/achterdehand-${name}.png`); await dark(p, true); await sleep(300); await p.shot(`${SHOTS}/achterdehand-${name}-dark.png`); await dark(p, false) } };
const song = (title, key, tempo, dur) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\nTempo: ${tempo}\nDuur: ${dur}\n\n[Couplet]\n${key} ${key}\nla la la\n`;
const ROWX = `[...document.querySelectorAll('#lReserve .lrlist>li')].map(li=>li.querySelector('.t b').textContent)`, ROWS = 'return ' + ROWX;
const settle = p => p.until(`return /^Opgeslagen/.test(document.getElementById('lState')?.textContent||'')`, 8000);
const menuPick = (p, re) => p.until(`const b=[...document.querySelectorAll('[role=menuitem]')].find(x=>x.offsetWidth&&${re}.test(x.textContent));if(b){b.click();return true}`);

try {
  const A = await page(BASE), B = await page(BASE);
  await A.join(INV, 'Sanne');
  await B.join(SECOND, 'Noor');
  await A.size(1440, 900); await B.size(1440, 900);
  const ids = {};
  for (const [t, k, bpm, d] of [['Havenlicht', 'G', 120, '3:00'], ['Lantaarn', 'D', 104, '3:00'], ['Slotlied', 'C', 110, '3:00'], ['Zoutwater', 'G', 118, '3:30'], ['Avondrood', 'D', 100, '4:00'], ['Kerstnacht', 'A', 90, '3:10']]) {
    ids[t] = (await A.ev(req('POST', '/api/songs', { body: song(t, k, bpm, d) }))).j.id;
    await A.ev(req('PATCH', '/api/songs/' + ids[t], { status: 'klaar' }));
  }
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Kroeg zaterdag', items: [{ song: ids.Havenlicht }, { song: ids.Lantaarn }, { break: true }, { song: ids.Slotlied }] }))).j;
  const other = (await A.ev(req('POST', '/api/setlists', { name: 'Bruiloft', items: [{ song: ids.Havenlicht }] }))).j;
  const DAY = ymd(new Date(Date.now() + 5 * 864e5));
  const ev = (await A.ev(req('POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', start: '21:00', place: 'Café de Kade', state: 'bevestigd', setlist: set.id }))).j;
  check(set?.id && other?.id && ev?.id, 'seed: six Klaar songs, two sets, a gig with the first set', { set, other, ev });
  const band = p => p.ev(`return (await (await fetch('/api/setlists/reserve')).json()).songs`);
  const saved = (p, id = set.id) => p.ev(`return await (await fetch('/api/setlists/${id}')).json()`);

  // ---------- 1440: the empty list, Akkoord's suggestion, nothing moved by itself ----------
  await A.go('/setlijsten/' + set.id);
  check(await A.until(`const r=document.getElementById('lReserve');return !!r&&r.offsetHeight>0`), '1440: Achter de hand stands under the set');
  const empty = await A.ev(`const r=document.getElementById('lReserve');return {h:r.querySelector('h3').textContent.trim(),note:r.querySelector('.lrnote').textContent,rows:r.querySelectorAll('.lrlist li').length,below:r.getBoundingClientRect().top>document.getElementById('lItems').getBoundingClientRect().bottom}`);
  check(empty.h.startsWith('Achter de hand') && /tellen niet mee in de speelduur/.test(empty.note) && empty.rows === 0 && empty.below, '1440: an empty band reads what the list is for, under the set', empty);
  check(await A.until(`return document.querySelectorAll('#lReserve .lrsugg [data-r=suggest]').length>0`), '1440: Akkoord suggests songs for the list (Klaar, never or long not played)');
  const sugg = await A.ev(`return [...document.querySelectorAll('#lReserve .lrsugg [data-r=suggest]')].map(b=>b.textContent.trim())`);
  check(sugg.length <= 3 && sugg.every(s => !/Havenlicht|Lantaarn|Slotlied/.test(s)), '1440: at most three, none already on the set', sugg);
  await sleep(600);
  check((await band(A)).length === 0, '1440: Akkoord moved nothing by itself: the band list is still empty');
  const lenBefore = await A.text('#lMain .lhead>p');
  await shot(A, 'empty-1440');

  // A tap on a suggestion: on the band list, with who and when.
  const first = await A.ev(`return Number(document.querySelector('#lReserve .lrsugg [data-r=suggest]').dataset.song)`);
  await A.click(`#lReserve .lrsugg [data-r=suggest][data-song="${first}"]`);
  check(await A.until(`return document.querySelectorAll('#lReserve .lrlist li').length===1`), '1440: one tap on a suggestion puts the song on the list');
  const b1 = await band(A);
  check(b1.length === 1 && b1[0].song === first && b1[0].by === 'Sanne', 'band list: the song with the member who put it there', b1);
  check(/door Sanne op /.test(await A.text('#lReserve .lrlist li .lsub')), '1440: the row says who put it there and when (no silent vote)', await A.text('#lReserve .lrlist li .lsub'));

  // The add field: on the band list, or for this evening only.
  const addVia = async (title, only) => {
    await A.ev(`document.getElementById('lResOnly').checked=${only}`);
    await A.type('#lResAdd', title);
    await A.until(`return !!document.querySelector('#lResRes [data-r=pick]')`);
    await A.click('#lResRes [data-r=pick]');
  };
  const want = ['Avondrood', 'Zoutwater'].filter(t => ids[t] !== first)[0];
  const rev0 = (await saved(A)).rev;
  await addVia(want, false);
  check(await A.until(`return ${ROWX}.includes(${JSON.stringify(want)})`), `1440: ${want} added from the field is under the set`, await A.ev(ROWS));
  check((await band(A)).some(m => m.song === ids[want]), `band list: ${want} is on the band's list`);
  await addVia('Kerstnacht', true);
  check(await A.until(`return ${ROWX}.includes('Kerstnacht')`), '1440: Kerstnacht added for this evening only', await A.ev(ROWS));
  await settle(A);
  const s1 = await saved(A);
  check(s1.rev > rev0 && JSON.stringify(s1.reserve?.add) === JSON.stringify([ids.Kerstnacht]) && !(await band(A)).some(m => m.song === ids.Kerstnacht), 'evening only: saved with the set as a new revision, not on the band list', s1);
  check(await A.until(`return ![...document.querySelectorAll('#lReserve .lrsugg [data-r=suggest]')].some(b=>/Kerstnacht/.test(b.textContent))`), '1440: Akkoord no longer suggests a song already under the set tonight');
  check(/alleen deze avond/.test(await A.ev(`return [...document.querySelectorAll('#lReserve .lrlist li')].find(li=>/Kerstnacht/.test(li.textContent)).textContent`)), '1440: the row says it is for this evening only');
  check((await A.text('#lMain .lhead>p')).split(' · ').filter(x => !/Opgeslagen|Wordt|Nog niet/.test(x)).join() === lenBefore.split(' · ').filter(x => !/Opgeslagen|Wordt|Nog niet/.test(x)).join(), '1440: the list never counts in the set\'s length', [lenBefore, await A.text('#lMain .lhead>p')]);
  check(await A.ev(`return !/liever niet/i.test(document.body.textContent)`), 'no silent "liever niet" anywhere on the set page');
  await shot(A, 'list-1440');

  // ---------- one list for the band: under another set, and live at a bandmate's ----------
  await B.go('/setlijsten/' + other.id);
  check(await B.until(`const r=${ROWX};return r.length===2&&!r.includes('Kerstnacht')`), 'another set: the band list stands under it too, without the first set\'s evening-only song', await B.ev(ROWS));
  await B.go('/setlijsten/' + set.id);
  check(await B.until(`return ${ROWX}.length===3`), 'bandmate: the same three under the first set', await B.ev(ROWS));

  // ---------- Niet vanavond and Terug: this evening only ----------
  await A.ev(`[...document.querySelectorAll('#lReserve .lrlist li')].find(li=>li.textContent.includes(${JSON.stringify(want)})).querySelector('[data-r=more]').click()`);
  check(await menuPick(A, /Niet vanavond/), '1440: the row\'s menu offers Niet vanavond');
  check(await A.until(`return !${ROWX}.includes(${JSON.stringify(want)})&&/Niet vanavond:/.test(document.querySelector('#lReserve .lrleft')?.textContent||'')`), '1440: left out tonight, named under the list with Terug', await A.ev(`return document.getElementById('lReserve').textContent`));
  await settle(A);
  check((await saved(A)).reserve?.skip?.includes(ids[want]) && (await band(A)).some(m => m.song === ids[want]), 'Niet vanavond: saved with the set; the band list keeps the song');
  check(await B.until(`return !${ROWX}.includes(${JSON.stringify(want)})`, 8000), 'bandmate: the evening change shows live', await B.ev(ROWS));
  await A.click('#lReserve .lrleft [data-r=back]');
  check(await A.until(`return ${ROWX}.includes(${JSON.stringify(want)})&&!document.querySelector('#lReserve .lrleft')`), '1440: Terug brings it back under this set');
  await settle(A);

  // ---------- from the set to the list, and from the list onto the set ----------
  await A.ev(`const li=document.querySelector('#lItems li[data-i="3"]');if(!li.classList.contains('open'))li.querySelector('[data-a=expand]').click()`);
  await A.until(`return !document.querySelector('#lItems li[data-i="3"] .led').hidden`);
  check(await A.ev(`const b=document.querySelector('#lItems li[data-i="3"] .led [data-a=toreserve]');return !!b&&b.offsetWidth>0`), '1440: a set row offers Achter de hand');
  await A.click('#lItems li[data-i="3"] .led [data-a=toreserve]');
  check(await A.until(`return ${ROWX}.includes('Slotlied')&&![...document.querySelectorAll('#lItems li[data-i] .t b')].some(b=>b.textContent==='Slotlied')`), '1440: Slotlied is off the set and under it, Achter de hand', await A.ev(ROWS));
  check(await A.until(`return (await (await fetch('/api/setlists/reserve')).json()).songs.some(m=>m.song===${ids.Slotlied}&&m.by==='Sanne')`), 'band list: Slotlied with the member\'s name');
  await settle(A);
  await A.ev(`[...document.querySelectorAll('#lReserve .lrlist li')].find(li=>li.textContent.includes('Slotlied')).querySelector('[data-r=toset]').click()`);
  check(await A.until(`return [...document.querySelectorAll('#lItems li[data-i] .t b')].at(-1)?.textContent==='Slotlied'&&!${ROWX}.includes('Slotlied')`), '1440: Op de set puts it at the end of the set; the list no longer shows it tonight');
  await settle(A);
  check((await band(A)).some(m => m.song === ids.Slotlied), 'Op de set: the band list keeps the song for other evenings');

  // ---------- phone 390: read mode reads, Aanpassen changes ----------
  await A.size(390, 844); await A.go('/setlijsten/' + set.id);
  await A.until(`return document.querySelectorAll('#lReserve .lrlist li').length>0`);
  const phone = await A.ev(`const r=document.getElementById('lReserve');const vis=s=>[...r.querySelectorAll(s)].some(x=>x.offsetWidth>0);return {toset:vis('[data-r=toset]'),add:vis('#lResAdd'),edit:vis('[data-r=edit]'),wide:document.documentElement.scrollWidth<=390}`);
  check(!phone.toset && !phone.add && phone.edit && phone.wide, '390: in read mode the list reads; Aanpassen is there; nothing scrolls sideways', phone);
  await A.ev(`document.getElementById('lReserve').scrollIntoView({block:'center'})`);
  await shot(A, 'read-390');
  await A.click('#lReserve [data-r=edit]');
  check(await A.until(`return [...document.querySelectorAll('#lReserve [data-r=toset]')].some(x=>x.offsetWidth>0&&x.offsetHeight>=44)`), '390: Aanpassen shows Op de set, 44 px high');
  await A.ev(`document.getElementById('lReserve').scrollIntoView({block:'start'})`);
  await shot(A, 'edit-390');
  await A.size(1440, 900);

  // ---------- the date page names the evening's reserve ----------
  await A.go('/afspraak/' + ev.id);
  check(await A.until(`const l=document.querySelector('.afreserve');return !!l&&/Achter de hand:/.test(l.textContent)&&/Kerstnacht/.test(l.textContent)`, 10000), 'date page: Achter de hand under the set, with tonight\'s songs', await A.ev(`return document.querySelector('.afreserve')?.textContent`));
  check(await A.ev(`return document.querySelector('.afreserve a').getAttribute('href').startsWith('/setlijsten/${set.id}')`), 'date page: the line opens the set');
  await A.ev(`document.querySelector('.afreserve')?.scrollIntoView({block:'center'})`);
  await shot(A, 'date-1440');

  // ---------- Podium: the evening's reserve in the swap section ----------
  await A.go('/setlijsten/' + set.id);
  await A.until(`return !!document.querySelector('#lMain [data-a=playall]')&&document.querySelectorAll('#lReserve .lrlist li').length>0`);
  const before = await saved(A);
  await A.click('#lMain [data-a=playall]');
  check(await A.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/')`), 'Podium: the set runs');
  const open = async p => {
    if (await p.ev("return document.getElementById('stageMore').offsetWidth>0&&!!document.getElementById('stageTools').popover")) {
      if (!await p.ev("return document.getElementById('stageTools').matches(':popover-open')")) await p.click('#stageMore');
    } else if (!await p.ev("return document.getElementById('stageSwap')?.classList.contains('open')")) await p.click('#stageSwap .swbtn');
    return p.until("const s=document.querySelector('#stageSwap .swres');return !!s&&!s.hidden&&s.offsetHeight>0&&s.querySelectorAll('[data-sw-add]').length>0");
  };
  check(await open(A), 'Podium 1440: one tap opens the section with Achter de hand');
  const res = await A.ev(`return [...document.querySelectorAll('#stageSwap .swres [data-sw-add] b')].map(b=>b.textContent.trim())`);
  check(res.includes('Kerstnacht') && res.includes('Slotlied') === false && !res.includes('Havenlicht'), 'Podium: the evening\'s reserve (tonight\'s add included), none already on the set', res);
  check(/erbij vóór Lantaarn/.test(await A.text('#stageSwap .swres .swhint')), 'Podium: it says the song goes in before the next one', await A.text('#stageSwap .swres .swhint'));
  await shot(A, 'podium-1440');
  await A.click(`#stageSwap [data-sw-add="${ids.Kerstnacht}"]`);
  check(await A.until("return stageNextTitle.textContent==='Kerstnacht'"), 'Podium: one tap and Kerstnacht is next', await A.text('#stageNextTitle'));
  const after = await A.until(`const s=await (await fetch('/api/setlists/${set.id}')).json();return s.rev>${before.rev}&&s`);
  check(after && after.items.map(x => x.song)[1] === ids.Kerstnacht && JSON.stringify(after.reserve) === JSON.stringify(before.reserve), 'Podium: saved as a new revision of the set, the evening\'s reserve kept', after);
  // At the last song the list stays, to add after it.
  for (let i = 0; i < 6 && !await A.ev("return stageQ.textContent.split('/')[0]===stageQ.textContent.split('/')[1].split(' ')[0]"); i++) { await A.click('#stageSkip'); await sleep(300) }
  await sleep(400);
  check(await open(A), 'Podium at the last song: Achter de hand is still there');
  check(await A.ev(`return document.querySelector('#stageSwap .swnext').hidden&&/na het laatste nummer/.test(document.querySelector('#stageSwap .swres .swhint').textContent)`), 'Podium at the last song: no next song to swap; the list adds after the last one', await A.text('#stageSwap .swres .swhint'));
  await A.size(390, 844); await sleep(300);
  check(await open(A), 'Podium 390: Meer shows Achter de hand');
  await A.ev(`document.querySelector('#stageSwap .swres')?.scrollIntoView({block:'center'})`);
  await shot(A, 'podium-390');
  await A.click('#stageX');
  await A.size(1440, 900);
} catch (e) {
  check(false, 'achterdehand: ' + e.message);
}
finish();
