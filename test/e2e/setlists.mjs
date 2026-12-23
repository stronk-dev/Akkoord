// Browser test of a medley as one slot in a set (E88, segment C20: coverbands).
// The regelaar makes three consecutive songs one medley at the desk (1440) and
// on a phone (390): a row's controls offer "Medley met vorige"; the medley
// gets one numbered line above its songs with how many songs and the sum of
// their lengths, each song keeps its own key and capo, an optional name, the
// medley moves whole and its songs move within it; taking out the first song
// passes the medley on. The print shows one numbered slot with its songs
// under it. On Podium the counter counts slots and says where in the medley
// it is; with Bladeren the next song of a medley starts at once (no wait, no
// "begint over 8 s"), the song after the medley waits as before. The gig
// brief and the personal brief (signed out, 390) show one numbered slot.
// Set lengths (E89): the breaks split the evening into sets; each set has a
// line above its first song with its length against its own target (45 by
// default, changed from the line at 390 and kept with the set), a song without
// Duur: counts as an estimate that says so, the header has the evening (sets,
// music, the evening with its breaks), a move or a medley changes the sums at
// once, and Vul aan tot works on the last set's target.
// The set and its appointment (S52, core persona audit proposals 6 and 17):
// the set shows the appointment it belongs to as one link at 1440 and 390
// (no own date or place fields, no Naam, datum en plaats); a set without one
// shows its old date and place and offers Aan afspraak koppelen (at the desk,
// in ⋯ on a phone); a set changed by someone else says once what changed
// since this device last showed it, never for your own edits.
// usage: node test/e2e/setlists.mjs <base> <invite> (screenshots: E2E_SHOTS)
import { page, check, finish, sleep } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2), SHOTS = process.env.E2E_SHOTS;
const req = (method, path, body) => `const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j}`;
const ymd = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shot = async (p, name) => { if (SHOTS) { await sleep(250); await p.shot(`${SHOTS}/setlists-${name}.png`) } };
const song = (title, key, tempo, dur) => `Title: ${title}\nArtist: Voorbeeld\nKey: ${key}\nTempo: ${tempo}\nDuur: ${dur}\n\n[Couplet]\n${key} ${key}\nla la la\n`;
// The running order as read: per row [number, title, medley line?]. A medley line reads "M<n>:<text>".
const ORDER = `return [...document.querySelectorAll('#lItems>li')].filter(li=>li.matches('[data-i],.lmed')).map(li=>li.classList.contains('lmed')?'M'+li.querySelector('.n').textContent+':'+li.querySelector('.mt b').textContent+' '+li.querySelector('.mt .mcount').textContent+' '+li.querySelector('.dur').textContent:(li.querySelector('.n').textContent||'-')+' '+(li.classList.contains('brk')?'Pauze':li.querySelector('.t b').textContent))`;
const saved = (p, id) => p.ev(`const s=await (await fetch('/api/setlists/${id}')).json();return s.items.map(x=>(x.break?'P':String(x.song))+(x.join?'+':'')+(x.medley?'='+x.medley:''))`);
const settle = p => p.until(`return document.getElementById('lState')?.textContent==='Opgeslagen voor de band.'||/^Opgeslagen/.test(document.getElementById('lState')?.textContent||'')`, 8000);
const openRow = async (p, i) => {
  await p.ev(`const li=document.querySelector('#lItems li[data-i="${i}"]');if(!li.classList.contains('open'))li.querySelector('.lsub,.n').click()`);
  return p.until(`return !document.querySelector('#lItems li[data-i="${i}"] .led').hidden`);
};

try {
  const A = await page(BASE);
  await A.join(INV, 'Sanne');
  await A.size(1440, 900);
  const ids = {};
  for (const [t, k, bpm, d] of [['Kade', 'G', 120, '3:00'], ['Zomerregen', 'A', 100, '3:20'], ['Lantaarn', 'D', 104, '2:40'], ['Nachtbus', 'E', 96, '4:00'], ['Slotlied', 'C', 110, '3:00']]) {
    ids[t] = (await A.ev(req('POST', '/api/songs', { body: song(t, k, bpm, d) }))).j.id;
  }
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Café vrijdag', items: [{ song: ids.Kade }, { song: ids.Zomerregen, transpose: 2 }, { song: ids.Lantaarn, capo: 3 }, { song: ids.Nachtbus }, { break: true }, { song: ids.Slotlied }] }))).j;
  check(set?.id, 'seed: a set of five songs and a break', set);

  // ---------- 1440: make the medley from the row's controls ----------
  await A.go('/setlijsten/' + set.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===6`);
  check(await A.ev(`return !document.querySelector('#lItems li[data-i="0"] [data-a=join]')&&!document.querySelector('#lItems li[data-i="5"] [data-a=join]')`), '1440: the first song and a song after a break cannot run on');
  await openRow(A, 2);
  check(await A.ev(`const b=document.querySelector('#lItems li[data-i="2"] .led [data-a=join]');return !!b&&b.offsetWidth>0&&b.getAttribute('aria-pressed')==='false'&&/Medley met vorige/.test(b.textContent)`), '1440: a row offers Medley met vorige in its controls');
  await A.click('#lItems li[data-i="2"] [data-a=join]');
  await openRow(A, 3);
  await A.click('#lItems li[data-i="3"] [data-a=join]');
  await settle(A);
  let order = await A.ev(ORDER);
  check(JSON.stringify(order) === JSON.stringify(['1 Kade', 'M2:Medley 3 liedjes 10:00', '- Zomerregen', '- Lantaarn', '- Nachtbus', '- Pauze', '3 Slotlied']), '1440: one numbered medley line with the count and the summed length; its songs carry no number of their own', order);
  check(JSON.stringify(await saved(A, set.id)) === JSON.stringify([String(ids.Kade), String(ids.Zomerregen), ids.Lantaarn + '+', ids.Nachtbus + '+', 'P', String(ids.Slotlied)]), '1440: saved for the band as run-on marks', await saved(A, set.id));
  check(await A.ev(`const k=i=>document.querySelector('#lItems li[data-i="'+i+'"] .key').textContent.replace(/\\s+/g,' ').trim();return k(1)==='A → B'&&k(2)==='D capo 3'&&k(3)==='E'`), '1440: each song in the medley keeps its own key and capo', await A.ev(`return [...document.querySelectorAll('#lItems li[data-i] .key')].map(x=>x.textContent)`));
  check(await A.ev(`return document.querySelector('#lItems li[data-i="3"] [data-a=join]').getAttribute('aria-pressed')==='true'`), '1440: the toggle says it is on');
  check(/^5 liedjes · 2 sets · 16 min muziek · avond 31 min met pauzes/.test(await A.text('#lMain .lhead>p')), '1440: the set still counts songs and minutes, per evening now (E89)', await A.text('#lMain .lhead>p'));
  await shot(A, 'medley-1440');

  // A name, from the medley's line.
  await A.click('#lItems li.lmed [data-a=medname]');
  await A.until(`return !!document.querySelector('dialog.dlg[open] input')`);
  await A.type('dialog.dlg[open] input', 'Hollandse medley');
  await A.click('dialog.dlg[open] .pri');
  await settle(A);
  check(await A.until(`return document.querySelector('#lItems li.lmed .mt b').textContent==='Medley · Hollandse medley'`), '1440: the medley carries its name');
  check((await saved(A, set.id))[1] === ids.Zomerregen + '=Hollandse medley', '1440: the name is saved on its first song', await saved(A, set.id));

  // The medley moves whole; inside it its songs move.
  await A.click('#lItems li.lmed [data-a=meddn]');
  await settle(A);
  order = await A.ev(ORDER);
  check(order[1] === '- Pauze' && order[2].startsWith('M2:') && order[5] === '- Nachtbus', '1440: one place down moves the whole medley past the break', order);
  await A.click('#lItems li.lmed [data-a=medup]');
  await settle(A);
  await openRow(A, 2);
  await A.click('#lItems li[data-i="2"] .led [data-a=mvdn]');
  await settle(A);
  order = await A.ev(ORDER);
  check(JSON.stringify(order.slice(1, 5)) === JSON.stringify(['M2:Medley · Hollandse medley 3 liedjes 10:00', '- Zomerregen', '- Nachtbus', '- Lantaarn']), '1440: inside the medley a song moves within it', order);
  check(await A.ev(`return document.querySelector('#lItems li[data-i="3"] .led [data-a=mvdn]').disabled&&document.querySelector('#lItems li[data-i="1"] .led [data-a=mvup]')?.disabled!==false`), '1440: a song cannot leave the medley by its arrows');
  check(JSON.stringify(await saved(A, set.id)) === JSON.stringify([String(ids.Kade), ids.Zomerregen + '=Hollandse medley', ids.Nachtbus + '+', ids.Lantaarn + '+', 'P', String(ids.Slotlied)]), '1440: the medley keeps its shape and name when its songs move', await saved(A, set.id));
  await A.click('#lItems li[data-i="3"] .led [data-a=mvup]');
  await settle(A);

  // ---------- print: one numbered slot with its songs under it ----------
  await A.ev(`window.__printed=0;window.print=()=>{window.__printed++}`);
  await A.click('#lMain [data-a=options]');
  await A.click('#lMain [data-a=print]');
  await A.until(`return !!document.querySelector('dialog.dlg[open] .pri')`);
  await A.click('dialog.dlg[open] .pri');
  check(await A.until(`return window.__printed===1`, 10000), 'print: the set prints');
  const cover = await A.ev(`const c=document.querySelector('#print .ak-cover>ol');return c?[...c.children].map(li=>li.classList.contains('med')?li.querySelector('b').textContent+' ['+[...li.querySelectorAll(':scope>ol>li>b')].map(b=>b.textContent).join(', ')+']':li.querySelector('b')?.textContent??'Pauze'):null`);
  check(JSON.stringify(cover) === JSON.stringify(['1. Kade', '2. Medley · Hollandse medley [Zomerregen, Lantaarn, Nachtbus]', 'Pauze', '3. Slotlied']), 'print: the running order shows the medley as one numbered slot', cover);

  // ---------- Podium: slots on the counter; Bladeren runs on inside the medley ----------
  await A.go('/setlijsten/' + set.id);
  await A.click('#lMain [data-a=playall]');
  await A.until(`return !document.getElementById('stage').hidden`);
  check(await A.until(`return document.getElementById('stageQ').textContent==='1/4'`), 'Podium: the counter counts slots (a medley once, the break as before)', await A.text('#stageQ'));
  await A.click('#stageSkip');
  check(await A.until(`return document.getElementById('stageQ').textContent==='2/4 · medley 1/3'`), 'Podium: the medley says where in it we are', await A.text('#stageQ'));
  await A.click('#stageSkip');
  check(await A.until(`return document.getElementById('stageQ').textContent==='2/4 · medley 2/3'`), 'Podium: the next song of the medley is the same slot', await A.text('#stageQ'));
  await A.ev(`document.getElementById('stageX').click()`);

  // Short songs to let Bladeren reach the end: A runs into B (a medley), then C after the usual wait.
  const short = {};
  for (const t of ['Kort een', 'Kort twee', 'Kort drie']) short[t] = (await A.ev(req('POST', '/api/songs', { body: `Title: ${t}\nKey: G\nTempo: 120\nDuur: 0:04\n\n[Couplet]\nG D\nla la\n` }))).j.id;
  const kort = (await A.ev(req('POST', '/api/setlists', { name: 'Kort', items: [{ song: short['Kort een'] }, { song: short['Kort twee'], join: true }, { song: short['Kort drie'] }] }))).j;
  await A.go('/setlijsten/' + kort.id);
  await A.ev(`window.__toasts=[];new MutationObserver(()=>{const t=document.getElementById('toast');if(!t.hidden&&t.textContent)window.__toasts.push([document.getElementById('stageQ').textContent,t.textContent])}).observe(document.getElementById('toast'),{childList:true,characterData:true,subtree:true,attributes:true})`);
  await A.click('#lMain [data-a=playall]');
  await A.until(`return !document.getElementById('stage').hidden`);
  await A.click('#stagePlay');
  check(await A.until(`return document.getElementById('stageQ').textContent==='1/2 · medley 2/2'`, 12000), 'Bladeren: the medley runs on to its next song', await A.text('#stageQ'));
  const inMedley = await A.ev(`return window.__toasts.filter(t=>/begint over/.test(t[1]))`);
  check(!inMedley.length, 'Bladeren: no wait and no "begint over" inside the medley', inMedley);
  check(await A.until(`return window.__toasts.some(t=>/begint over/.test(t[1]))`, 12000), 'Bladeren: after the medley the next song waits as before', await A.ev(`return window.__toasts`));
  check(await A.until(`return document.getElementById('stageQ').textContent==='2/2'`, 15000), 'Bladeren: then the slot after the medley', await A.text('#stageQ'));
  await A.ev(`document.getElementById('stagePlay').click();document.getElementById('stageX').click()`);

  // ---------- 390: read mode, tap a row, Medley met vorige ----------
  const two = (await A.ev(req('POST', '/api/setlists', { name: 'Zaterdag', items: [{ song: ids.Slotlied }, { song: ids.Kade }, { song: ids.Lantaarn }] }))).j;
  await A.size(390, 844);
  await A.go('/setlijsten/' + two.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===3`);
  check(await A.ev(`return !document.querySelector('.setl').classList.contains('arrange')`), '390: the set opens in read mode');
  await openRow(A, 1);
  check(await A.ev(`const b=document.querySelector('#lItems li[data-i="1"] [data-a=join]').getBoundingClientRect();return b.width>0&&b.height>=28&&b.right<=390`), '390: Medley met vorige is in the row\'s controls in read mode');
  await A.click('#lItems li[data-i="1"] [data-a=join]');
  await settle(A);
  order = await A.ev(ORDER);
  check(JSON.stringify(order) === JSON.stringify(['M1:Medley 2 liedjes 6:00', '- Slotlied', '- Kade', '2 Lantaarn']), '390: the medley line and its songs', order);
  check(await A.ev(`const m=document.querySelector('#lItems li.lmed');return m.querySelector('.medact').offsetWidth===0&&document.querySelector('.setl').scrollWidth<=document.querySelector('.setl').clientWidth+1&&document.documentElement.scrollWidth<=390`), '390: read mode keeps the medley line to reading; nothing scrolls sideways');
  await shot(A, 'medley-390');
  // Taking out the first song passes the medley on: Kade then stands alone (a medley of one is a song).
  await A.ev(`document.querySelector('.view.active .objhead .objmore').click()`);
  await A.until(`return !!document.querySelector('.pop.sheet [role=menuitem]')`);
  await A.ev(`[...document.querySelectorAll('.pop.sheet [role=menuitem]')].find(x=>/Volgorde aanpassen/.test(x.textContent)).click()`);
  check(await A.until(`return document.querySelector('#lItems li.lmed .medact').offsetWidth>0`), '390: Volgorde aanpassen shows the medley\'s own name, move and undo');
  await A.ev(`const li=document.querySelector('#lItems li[data-i="0"]');if(!li.classList.contains('open'))li.querySelector('.n').click()`);
  await A.click('#lItems li[data-i="0"] [data-a=rm]');
  await settle(A);
  order = await A.ev(ORDER);
  check(JSON.stringify(order) === JSON.stringify(['1 Kade', '2 Lantaarn']), '390: removing the first song of a two-song medley leaves single songs', order);
  await A.size(1440, 900);

  // ---------- E89: set lengths for an evening of sets split by breaks ----------
  // Set 1: 3:00 + 3:20 + 2:40 = 9 min; set 2: 4:00 + a song without Duur: (≈ 4 min); set 3: 3:00.
  ids.Zonder = (await A.ev(req('POST', '/api/songs', { body: 'Title: Zonder duur\nKey: C\nTempo: 90\n\n[Couplet]\nC G\nla la\n' }))).j.id;
  const eve = (await A.ev(req('POST', '/api/setlists', { name: 'Drie sets', items: [{ song: ids.Kade }, { song: ids.Zomerregen }, { song: ids.Lantaarn }, { break: true, note: '15 min' }, { song: ids.Nachtbus }, { song: ids.Zonder }, { break: true, note: 'pauze 20 min' }, { song: ids.Slotlied }] }))).j;
  const SETS = `return [...document.querySelectorAll('#lItems>li.lset')].map(li=>[li.querySelector('b').textContent,li.querySelector('.sdur').textContent,[...li.querySelectorAll('[data-a=target],.stargt')].find(x=>x.offsetWidth)?.textContent.trim(),li.querySelector('.sv').textContent.trim(),li.querySelector('.sg')?.textContent.trim()||''].join('|'))`;
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go('/setlijsten/' + eve.id);
    await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===8`);
    const sets = await A.until(`const s=(()=>{${SETS}})();return s.length===3&&s`);
    check(JSON.stringify(sets) === JSON.stringify(['Set 1|9 min|van 45 min|36 min te kort|', 'Set 2|≈ 8 min|van 45 min|37 min te kort|1 geschat', 'Set 3|3 min|van 45 min|42 min te kort|']), `${w}: each set between the breaks has its own length against its target; an unknown length is an estimate, said as such`, sets);
    check(await A.ev(`const l=[...document.querySelectorAll('#lItems>li')];return l.indexOf(document.querySelector('#lItems>li.lset[data-set="2"]'))===l.indexOf(document.querySelector('#lItems li[data-i="4"]'))-1`), `${w}: the set line stands right above the set's first song`);
    const headP = await A.text('#lMain .lhead>p');
    check(/^6 liedjes · 3 sets · ≈ 20 min muziek · avond ≈ 55 min met pauzes · 1 geschat/.test(headP), `${w}: the evening: sets, music, the evening with its breaks, how many estimated`, headP);
    if (w < 700) check(await A.ev(`const l=document.querySelector('#lItems li.lset[data-set="3"]'),b=l.querySelector('[data-a=target]'),t=l.querySelector('.stargt');return b.offsetWidth===0&&t.offsetWidth>0&&t.textContent.trim()==='van 45 min'&&document.documentElement.scrollWidth<=innerWidth`), `${w}: in the read view the target is plain text, no button a stray tap could hit (S43)`);
    else check(await A.ev(`const b=document.querySelector('#lItems li.lset[data-set="3"] [data-a=target]').getBoundingClientRect();return b.width>0&&b.height>=28&&b.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth`), `${w}: the target button can be tapped and nothing scrolls sideways`);
    await shot(A, `sets-${w}`);
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await shot(A, `sets-${w}-dark`);
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  }
  // 390: the target changes only in Volgorde aanpassen (the edit mode); set 1 to 10 (the café's short first set): a band edit with undo.
  await A.ev(`document.querySelector('.view.active .objhead .objmore').click()`);
  await A.until(`return !!document.querySelector('.pop.sheet [role=menuitem]')`);
  await A.ev(`[...document.querySelectorAll('.pop.sheet [role=menuitem]')].find(x=>/Volgorde aanpassen/.test(x.textContent)).click()`);
  check(await A.until(`const b=document.querySelector('#lItems li.lset[data-set="1"] [data-a=target]').getBoundingClientRect();return b.width>0&&b.height>=40&&b.right<=innerWidth`), '390: in Volgorde aanpassen the target is a button again (at least 40 px)');
  await A.click('#lItems li.lset[data-set="1"] [data-a=target]');
  await A.until(`return !!document.querySelector('dialog.dlg[open] input')`);
  check(await A.ev(`return document.querySelector('dialog.dlg[open] input').value==='45'`), '390: the target field starts at the current target');
  await A.ev(`document.querySelector('dialog.dlg[open] input').value=''`);
  await A.type('dialog.dlg[open] input', '10');
  await A.click('dialog.dlg[open] .pri');
  await settle(A);
  check(await A.until(`return document.querySelector('#lItems li.lset[data-set="1"] .sv').textContent.trim()==='op schema'&&document.querySelector('#lItems li.lset[data-set="1"] [data-a=target]').textContent.trim()==='van 10 min'`), '390: within three minutes of the new target the set is on schema', await A.ev(SETS));
  check(JSON.stringify((await A.ev(`return (await (await fetch('/api/setlists/${eve.id}')).json()).targets`))) === '[10]', '390: the target is saved with the set for the band', await A.ev(`return (await (await fetch('/api/setlists/${eve.id}')).json()).targets`));
  // The last item of the page can be reached: the last set's line and its last song.
  check(await A.ev(`const li=document.querySelector('#lItems li[data-i="7"]');li.scrollIntoView({block:'center'});const r=li.getBoundingClientRect(),hit=document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return li.contains(hit)`), '390: the last song of the last set can be scrolled to and tapped');
  // 1440: a song moved into set 2 changes both sets at once; a medley counts once and as its sum.
  await A.size(1440, 900);
  await A.go('/setlijsten/' + eve.id);
  await A.until(`return document.querySelectorAll('#lItems li.lset').length===3`);
  await openRow(A, 2);
  await A.click('#lItems li[data-i="2"] .led [data-a=mvdn]');
  await settle(A);
  const moved = await A.ev(SETS);
  check(moved[0].startsWith('Set 1|6 min|van 10 min|') && moved[1].startsWith('Set 2|≈ 11 min|'), '1440: moving a song past the break changes both sets at once', moved);
  await openRow(A, 5);
  await A.click('#lItems li[data-i="5"] [data-a=join]');
  await settle(A);
  check((await A.ev(SETS))[1].startsWith('Set 2|≈ 11 min|') && await A.ev(`return document.querySelectorAll('#lItems li.lmed').length===1`), '1440: a medley inside a set counts as the sum of its songs', await A.ev(SETS));
  // The fill row works on the last set and its target.
  check(await A.ev(`return document.getElementById('lFillMin').value==='45'`), '1440: Vul aan tot shows the last set\'s target');
  await A.ev(`const f=document.getElementById('lFillMin');f.value='50';f.dispatchEvent(new Event('change',{bubbles:true}))`);
  await settle(A);
  check(await A.until(`return document.querySelector('#lItems li.lset[data-set="3"] [data-a=target]').textContent.trim()==='van 50 min'`), '1440: changing Vul aan tot changes the last set\'s target');

  // ---------- Proberen for Vul aan tot (J11 §3 row 36), undo for adding (row 35), offline (J11 Q2) ----------
  // Noor fills the pub set from the Klaar songs: Alles toevoegen opens a trial above the rows; nothing reaches the
  // band until Toepassen voor de band, which has one undo. A bandmate's save meanwhile is never overwritten.
  // Offline the trial waits on the device, also after a reload, and is asked again once online.
  {
    const S = `#lTry`, T = `#lTry .tryt`;
    for (const [t, k] of [['Veerpont', 'F'], ['Duinpad', 'Bb']]) {
      ids[t] = (await A.ev(req('POST', '/api/songs', { body: song(t, k, 100, '3:00') }))).j.id;
      await A.ev(req('PATCH', `/api/songs/${ids[t]}`, { status: 'klaar' }));
    }
    const pub = (await A.ev(req('POST', '/api/setlists', { name: 'Kroeg', items: [{ song: ids.Kade }], targets: [12] }))).j;
    const reset = async () => { const now = (await A.ev(req('GET', `/api/setlists/${pub.id}`))).j; await A.ev(req('PUT', `/api/setlists/${pub.id}`, { name: 'Kroeg', date: '', place: '', items: [{ song: ids.Kade }], targets: [12], rev: now.rev })) };
    const items = () => saved(A, pub.id);
    const toastText = () => A.ev(`const t=document.getElementById('toast');return t.hidden?'':t.textContent`);
    const fill = async () => {
      await A.click('#lMain [data-a=fill]');
      check(await A.until(`return !!document.querySelector('#lMain [data-a=fillall]')`), 'fill: two Klaar songs suggested');
      await A.click('#lMain [data-a=fillall]');
    };
    const shots = async name => {
      await shot(A, name);
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
      await shot(A, name + '-dark');
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
    };
    await A.size(1440, 900);
    await A.go('/setlijsten/' + pub.id);
    await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===1`);
    await fill();
    check(await A.until(`const b=document.querySelector('${S}');return !!b&&!b.hidden&&/^Proberen: Set aanvullen · 2 wijzigingen/.test(document.querySelector('${T}').textContent.trim())`), '1440: Alles toevoegen opens Proberen: Set aanvullen · 2 wijzigingen', await A.ev(`return document.querySelector('${T}')?.textContent`));
    check(await A.ev(`return document.querySelectorAll('#lItems li[data-i]').length===3&&document.querySelectorAll('#lItems li.tryadd').length===2`), '1440: the two added rows show, marked');
    await sleep(900);
    check(JSON.stringify(await items()) === JSON.stringify([String(ids.Kade)]), '1440: nothing is saved for the band while trying', await items());
    await shots('try-1440');
    await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    check(await A.until(`return !document.querySelector('${S}')&&document.querySelectorAll('#lItems li[data-i]').length===1`), '1440: Esc = Terug: the set as it was, no bar');
    await fill();
    await A.until(`return !!document.querySelector('${S}')`);
    await A.click('#lTryApply');
    check(await A.until(`return (await (await fetch('/api/setlists/${pub.id}')).json()).items.length===3`), '1440: Toepassen voor de band saves the filled set');
    check(await A.until(`return /Set aangevuld voor de band\\./.test(document.getElementById('toast').textContent)&&!!document.querySelector('#toast .undo')`), '1440: undo toast Set aangevuld voor de band. · Ongedaan maken', await toastText());
    await shots('try-applied-1440');
    await A.click('#toast .undo');
    check(await A.until(`return (await (await fetch('/api/setlists/${pub.id}')).json()).items.length===1`), '1440: Ongedaan maken takes the filled songs off again (a new revision)', await items());
    // A bandmate saves while Noor tries: Toepassen does not overwrite, it says so and offers to try again on theirs.
    await settle(A);
    await fill();
    await A.until(`return !!document.querySelector('${S}')`);
    const now = (await A.ev(req('GET', `/api/setlists/${pub.id}`))).j;
    await A.ev(req('PUT', `/api/setlists/${pub.id}`, { name: 'Kroeg', date: '', place: '', items: [{ song: ids.Kade }, { song: ids.Slotlied }], targets: [12], rev: now.rev }));
    await A.click('#lTryApply');
    check(await A.until(`return /Intussen heeft .* de set veranderd/.test(document.querySelector('${T}')?.textContent||'')&&!!document.querySelector('#lTry [data-a=tryretry]')`), '1440: a stale Toepassen says the set changed meanwhile and offers to try again', await A.ev(`return document.querySelector('${T}')?.textContent`));
    check(JSON.stringify(await items()) === JSON.stringify([String(ids.Kade), String(ids.Slotlied)]), '1440: the bandmate\'s set is not overwritten', await items());
    await shots('try-stale-1440');
    await A.click('#lTry [data-a=tryretry]');
    check(await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===4&&document.querySelectorAll('#lItems li.tryadd').length===2&&/^Proberen/.test(document.querySelector('${T}').textContent.trim())`), '1440: Opnieuw proberen fills their version', await A.ev(ORDER));
    await A.click('#lTryApply');
    check(await A.until(`return (await (await fetch('/api/setlists/${pub.id}')).json()).items.length===4`), '1440: then Toepassen saves on top of theirs', await items());
    // Row 35: adding a break or a song is a band change with one undo.
    await A.until(`return !document.querySelector('${S}')`);
    await A.click('#lMain [data-a=brk]');
    check(await A.until(`return /Pauze toegevoegd voor de band\\./.test(document.getElementById('toast').textContent)&&!!document.querySelector('#toast .undo')`), '1440: adding a break says … voor de band. with Ongedaan maken', await toastText());
    await A.click('#toast .undo');
    await settle(A);
    check(await A.until(`return (await (await fetch('/api/setlists/${pub.id}')).json()).items.length===4`), '1440: undo takes the break off again', await items());
    await A.ev(`const a=document.getElementById('lAdd');a.focus();a.value='Lantaarn';a.dispatchEvent(new Event('input',{bubbles:true}))`);
    await A.until(`return !!document.querySelector('#lAddRes [data-add="${ids.Lantaarn}"]')`);
    await A.click(`#lAddRes [data-add="${ids.Lantaarn}"]`);
    check(await A.until(`return /Lantaarn op de setlijst voor de band\\./.test(document.getElementById('toast').textContent)&&!!document.querySelector('#toast .undo')`), '1440: adding a song says … voor de band. with Ongedaan maken', await toastText());
    await shots('add-undo-1440');
    await A.click('#toast .undo');
    await settle(A);
    check(await A.until(`return (await (await fetch('/api/setlists/${pub.id}')).json()).items.length===4`), '1440: undo takes the song off again', await items());
    // Offline (Q2): the button says it waits, the trial survives a reload, and online it is asked, never applied by itself.
    await reset();
    await A.go('/setlijsten/' + pub.id);
    await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===1`);
    await A.click('#lMain [data-a=fill]');
    await A.until(`return !!document.querySelector('#lMain [data-a=fillall]')`);
    await A.send('Network.enable');
    await A.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await A.until(`return !navigator.onLine`);
    await A.click('#lMain [data-a=fillall]');
    check(await A.until(`return document.getElementById('lTryApply')?.textContent.trim()==='Toepassen zodra je online bent'`), 'offline: the button reads Toepassen zodra je online bent', await A.ev(`return document.getElementById('lTryApply')?.textContent`));
    await shots('try-offline-1440');
    await A.click('#lTryApply');
    check(await A.until(`return Object.keys(localStorage).some(k=>k.startsWith('akkoord.set.trial.')&&k.endsWith('.${pub.id}'))&&!!document.querySelector('${S}')`), 'offline: the trial is kept on this device, the bar stays');
    await A.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    check(await A.until(`return navigator.onLine&&/Nu toepassen voor de band\\?/.test(document.querySelector('${T}')?.textContent||'')`), 'online again: the bar asks Nu toepassen voor de band?', await A.ev(`return document.querySelector('${T}')?.textContent`));
    await sleep(1200);
    check(JSON.stringify(await items()) === JSON.stringify([String(ids.Kade)]), 'online again: nothing applied by itself', await items());
    await A.go('/setlijsten/' + pub.id);
    check(await A.until(`return /Nu toepassen voor de band\\?/.test(document.querySelector('${T}')?.textContent||'')&&document.querySelectorAll('#lItems li.tryadd').length===2`), 'reload: the kept trial is back, still asked');
    await shots('try-ask-1440');
    await A.click('#lTryApply');
    check(await A.until(`return (await (await fetch('/api/setlists/${pub.id}')).json()).items.length===3&&!Object.keys(localStorage).some(k=>k.startsWith('akkoord.set.trial.'))`), 'asked: Toepassen saves it and the kept trial is gone', await items());
    // 390: the bar shortens its label; Terug and Toepassen are 44 px on one row at the bottom of the bar.
    await reset();
    await A.size(390, 844);
    await A.go('/setlijsten/' + pub.id);
    await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===1`);
    await A.ev(`document.querySelector('.view.active .objhead .objmore').click()`);
    await A.until(`return !!document.querySelector('.pop.sheet [role=menuitem]')`);
    await A.ev(`[...document.querySelectorAll('.pop.sheet [role=menuitem]')].find(x=>/Volgorde aanpassen/.test(x.textContent)).click()`);
    await A.until(`return document.querySelector('#lMain [data-a=fill]')?.offsetWidth>0`);
    await fill();
    check(await A.until(`const t=document.querySelector('${T}');return !!t&&t.innerText.trim()==='Proberen · 2 wijzigingen'`), '390: the label shortens to Proberen · 2 wijzigingen', await A.ev(`return document.querySelector('${T}')?.innerText`));
    check(await A.ev(`const a=document.getElementById('lTryBack').getBoundingClientRect(),b=document.getElementById('lTryApply').getBoundingClientRect(),t=document.querySelector('${T}').getBoundingClientRect();return a.height>=44&&b.height>=44&&Math.abs(a.top-b.top)<2&&a.top>=t.bottom-1&&b.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth`), '390: Terug and Toepassen are 44 px on one row under the label');
    await shots('try-390');
    const top = await A.ev(`return document.getElementById('lTry').getBoundingClientRect().top`);
    await A.ev(`window.scrollBy(0,200);document.querySelector('.setl')?.scrollBy?.(0,200)`);
    await sleep(200);
    check(await A.ev(`const r=document.getElementById('lTry').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight`), '390: the bar stays on screen when the rows scroll', top);
    await A.click('#lTryApply');
    await A.until(`return /Set aangevuld voor de band\\./.test(document.getElementById('toast').textContent)`);
    await shots('try-applied-390');
    const now2 = (await A.ev(req('GET', `/api/setlists/${pub.id}`))).j;
    await A.ev(req('PUT', `/api/setlists/${pub.id}`, { name: 'Kroeg', date: '', place: '', items: [{ song: ids.Kade }], targets: [12], rev: now2.rev }));
    await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===1`, 8000);
    await A.until(`return document.querySelector('#lMain [data-a=fill]')?.offsetWidth>0`);
    await fill();
    await A.until(`return !!document.querySelector('${S}')`);
    const now3 = (await A.ev(req('GET', `/api/setlists/${pub.id}`))).j;
    await A.ev(req('PUT', `/api/setlists/${pub.id}`, { name: 'Kroeg', date: '', place: '', items: [{ song: ids.Kade }, { song: ids.Slotlied }], targets: [12], rev: now3.rev }));
    await A.click('#lTryApply');
    await A.until(`return !!document.querySelector('#lTry [data-a=tryretry]')`);
    check(await A.ev(`const b=document.querySelector('#lTry [data-a=tryretry]'),r=b.getBoundingClientRect();return r.height>=44&&r.right<=innerWidth&&document.documentElement.scrollWidth<=innerWidth&&b.innerText.replace(/\\s+/g,' ').trim()==='Opnieuw proberen op de nieuwe versie'&&b.scrollWidth<=b.clientWidth+1`), '390: Opnieuw proberen op de nieuwe versie, whole, fits and can be tapped');
    await shots('try-stale-390');
    await A.click('#lTryBack');
    await A.until(`return !document.querySelector('${S}')&&document.querySelector('#lMain [data-a=fill]')?.offsetWidth>0`);
    await A.click('#lMain [data-a=fill]');
    await A.until(`return !!document.querySelector('#lMain [data-a=fillall]')`);
    await A.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await A.until(`return !navigator.onLine`);
    await A.click('#lMain [data-a=fillall]');
    check(await A.until(`return document.getElementById('lTryApply')?.textContent.trim()==='Toepassen zodra je online bent'`), '390 offline: the button reads Toepassen zodra je online bent');
    await shots('try-offline-390');
    await A.click('#lTryBack');
    await A.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
    await A.size(1440, 900);
  }

  // ---------- the gig brief and the personal brief, signed out at 390 ----------
  const DAY = ymd(new Date(Date.now() + 12 * 864e5));
  const ev = (await A.ev(req('POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', start: '20:30', place: 'Café de Kade', setlist: set.id }))).j;
  const crew = (await A.ev(req('POST', `/api/planner/events/${ev.id}/briefs`, { setlist: true }))).j;
  const dep = (await A.ev(req('POST', `/api/planner/events/${ev.id}/briefs`, { person: { name: 'Vera', role: 'drums' } }))).j;
  const O = await page(BASE);
  await O.size(390, 844);
  await O.send('Page.navigate', { url: BASE + crew.path }); await sleep(800);
  await O.until(`return document.readyState==='complete'&&!!document.querySelector('ol.set')`);
  const crewSet = await O.ev(`return [...document.querySelectorAll('ol.set>li')].map(x=>x.textContent)`);
  check(JSON.stringify(crewSet) === JSON.stringify(['Kade', 'Medley · Hollandse medley: Zomerregen → Lantaarn → Nachtbus', 'Slotlied']), 'brief: the gig brief shows the medley as one numbered slot', crewSet);
  await O.send('Page.navigate', { url: BASE + dep.path }); await sleep(800);
  await O.until(`return document.readyState==='complete'&&!!document.querySelector('ol.over')`);
  const over = await O.ev(`return [...document.querySelectorAll('ol.over>li')].map(x=>x.textContent.replace(/\\s+/g,' ').trim())`);
  check(over.length === 3 && /^Medley · Hollandse medley: Zomerregen · B · 100 bpm → Lantaarn · D · 104 bpm → Nachtbus · E · 96 bpm$/.test(over[1]), 'brief: the personal brief lists the medley in one line with each song\'s key', over);
  check(await O.ev(`return [...document.querySelectorAll('section.song h3')].map(h=>h.textContent.split('.')[0]).join()==='1,2,2,2,3'&&document.querySelectorAll('section.song .medley').length===3&&!/la la la/.test(document.body.textContent)&&document.documentElement.scrollWidth<=390`), 'brief: its songs share the slot number, say Medley n van 3, and carry no lyrics', await O.ev(`return [...document.querySelectorAll('section.song h3')].map(h=>h.textContent)`));
  if (SHOTS) await O.shot(`${SHOTS}/setlists-brief-390.png`);

  // ---------- S52: the set and its appointment; what changed since your last look ----------
  const ymdIn = n => ymd(new Date(Date.now() + n * 864e5));
  const zat = (await A.ev(req('POST', '/api/setlists', { name: 'Zaterdag', date: ymdIn(30), place: 'Oud Café', items: [{ song: ids.Kade }, { song: ids.Zomerregen }] }))).j;
  const kelder = (await A.ev(req('POST', '/api/planner/events', { day: ymdIn(9), part: 'avond', kind: 'optreden', start: '21:00', place: 'De Kelder' }))).j;
  check(zat?.id && kelder?.id, 'S52 seed: a set with an old date and place, a gig without a set', { zat, kelder });
  const both = async (p, name) => {
    await shot(p, name);
    await p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    await shot(p, name + '-dark');
    await p.send('Emulation.setEmulatedMedia', { features: [] });
  };
  // Before anything is linked: the set at 390 as the reader sees it.
  await A.size(390, 844);
  await A.go('/setlijsten/' + zat.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===2`);
  await both(A, 'gig-start-390');
  const sheetLabels = async p => {
    await p.click('.view.active .objhead .objmore');
    const l = await p.until(`const m=document.querySelector('.pop.sheet[role=menu]');return !!m&&[...m.querySelectorAll('[role=menuitem]')].map(x=>x.querySelector('.mi-l').firstChild.textContent.trim())`);
    await p.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
    await p.until(`return !document.querySelector('.pop.sheet')`);
    return l;
  };
  await A.size(1440, 900);
  await A.go('/setlijsten/' + zat.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===2`);
  const none = await A.ev(`const g=document.getElementById('lGig'),b=g?.querySelector('[data-a=linkgig]');return {date:!!document.getElementById('lDate'),place:!!document.getElementById('lPlace'),old:g?.textContent.includes('Oud Café'),btn:!!b&&b.offsetWidth>0&&/Aan afspraak koppelen/.test(b.textContent)}`);
  check(!none.date && !none.place && none.old && none.btn, '1440: no date or place fields; the old place stays readable with Aan afspraak koppelen', none);
  await both(A, 'gig-none-1440');
  await A.click('#lGig [data-a=linkgig]');
  const rows = await A.until(`const d=document.querySelector('dialog.choose[open]');return !!d&&[...d.querySelectorAll('[data-choice]')].map(b=>b.textContent.replace(/\\s+/g,' ').trim())`);
  check(Array.isArray(rows) && rows.some(r => /^Optreden .*21:00 · De Kelder/.test(r)), '1440: the picker lists the coming appointments in words', rows);
  await shot(A, 'gig-pick-1440');
  await A.click(`dialog.choose [data-choice="${kelder.id}"]`);
  check(await A.until(`const a=document.querySelector('a#lGig');return !!a&&/^Optreden .* · 21:00 · De Kelder$/.test(a.textContent.trim())&&a.getAttribute('href')==='/afspraak/${kelder.id}'`), '1440: the set now links to "Optreden … · 21:00 · De Kelder"', await A.ev(`return document.getElementById('lGig')?.outerHTML`));
  check((await A.ev(req('GET', `/api/planner/events/${kelder.id}`))).j.setlist === zat.id, 'the appointment holds the set (one home: the planner)');
  check((await A.ev(req('GET', `/api/setlists/${zat.id}`))).j.place === 'Oud Café', "the set's old place is kept as data");
  await both(A, 'gig-linked-1440');
  // 390: the link on top of the read view, a finger wide; ⋯ renames, no Naam, datum en plaats.
  await A.size(390, 844);
  await A.go('/setlijsten/' + zat.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===2`);
  const ph = await A.ev(`const a=document.querySelector('a#lGig');a?.scrollIntoView({block:'center'});const r=a?.getBoundingClientRect(),l=document.querySelector('#lItems li[data-i="1"]').getBoundingClientRect(),hit=r&&document.elementFromPoint(r.left+r.width/2,r.top+r.height/2);return {shown:!!a&&r.width>0,h:Math.round(r?.height??0),below:!!r&&r.top>=l.bottom-1,hit:!!hit&&a.contains(hit),text:a?.textContent.trim(),sideways:document.documentElement.scrollWidth-innerWidth,sub:document.querySelector('.view.active .objhead .objsub')?.textContent}`);
  check(ph.shown && ph.h >= 44 && ph.below && ph.hit && ph.sideways <= 0 && /De Kelder/.test(ph.text), '390: the appointment as a link under the order, 44 px high, reachable', ph);
  // S69: the link shows whole: it wraps, if at all, only between its parts (day, time, place), never inside one, and clips nothing.
  const lines = await A.ev(`const a=document.querySelector('a#lGig'),s=a?.querySelector('span');if(!s)return {none:true};
    const nodes=[],w=document.createTreeWalker(s,NodeFilter.SHOW_TEXT);for(let n;(n=w.nextNode());)nodes.push(n);
    const text=nodes.map(n=>n.data).join(''),at=i=>{let k=i;for(const n of nodes){if(k<=n.data.length)return [n,k];k-=n.data.length}return [nodes.at(-1),nodes.at(-1).data.length]};
    const parts=[];let from=0;for(const p of text.split(' · ')){const r=document.createRange();r.setStart(...at(from));r.setEnd(...at(from+p.length));
      parts.push({p,lines:new Set([...r.getClientRects()].filter(x=>x.width>0).map(x=>Math.round(x.top))).size});from+=p.length+3}
    const ar=a.getBoundingClientRect(),sr=s.getBoundingClientRect(),ics=[...a.querySelectorAll(':scope>.ic')].map(i=>i.getBoundingClientRect());
    return {text,parts,clip:a.scrollWidth>a.clientWidth+1||sr.right>ar.right+1||sr.bottom>ar.bottom+1,ics:ics.map(i=>Math.round(i.right-i.left)),centred:ics.every(i=>i.width>0&&i.top>=ar.top&&i.bottom<=ar.bottom)}`);
  check(!lines.none && lines.parts.length === 3 && lines.parts.every(x => x.lines === 1) && !lines.clip && lines.centred, '390: the appointment link wraps only between day, time and place, never inside one, and clips nothing', lines);
  check(/21:00 · De Kelder · 2 liedjes/.test(ph.sub) && !/Oud Café/.test(ph.sub), "390: the header line names the appointment's day, time and place", ph.sub);
  await A.ev(`document.querySelector('#vSets .setl').scrollTop=0;scrollTo(0,0)`);
  await both(A, 'gig-390');
  let labels = await sheetLabels(A);
  check(labels.includes('Naam wijzigen') && !labels.some(l => /datum en plaats/.test(l)) && !labels.includes('Aan afspraak koppelen'), '390 ⋯: Naam wijzigen, no Naam, datum en plaats; nothing to link (already linked)', labels);
  await A.click('a#lGig');
  check(await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/afspraak/${kelder.id}'`, 8000), '390: one tap opens the appointment');
  // Changed since your last look: this device saw the set (above); a bandmate adds a song and moves a key.
  const cur2 = (await A.ev(req('GET', `/api/setlists/${zat.id}`))).j;
  check((await A.ev(req('PUT', `/api/setlists/${zat.id}`, { name: cur2.name, date: cur2.date, place: cur2.place, items: [{ song: ids.Kade, transpose: 2 }, { song: ids.Zomerregen }, { song: ids.Lantaarn }], rev: cur2.rev }))).status === 200, 'a bandmate changes the set (another key, a new song)');
  await A.go('/setlijsten/' + zat.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===3`);
  const ch = await A.until(`const p=document.querySelector('#lMain .lchanged');if(!p)return false;const r=p.getBoundingClientRect(),f=document.querySelector('#lItems li[data-i="0"]').getBoundingClientRect();return {text:p.textContent.replace(/\\s+/g,' ').trim(),above:r.bottom<=f.top+1,w:r.width}`);
  check(ch && /^Sinds je vorige keer: nr 3 nieuw: Lantaarn · nr 1 Kade in een andere toonsoort$/.test(ch.text) && ch.above, '390: "Sinds je vorige keer: nr 3 nieuw: Lantaarn · nr 1 Kade in een andere toonsoort" above the order', ch);
  await both(A, 'changed-390');
  await A.go('/setlijsten/' + zat.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===3`);
  await sleep(400);
  check(await A.ev(`return !document.querySelector('#lMain .lchanged')`), 'the next look: the line is gone (seen once)');
  // Own edits never show as changed.
  await A.size(1440, 900);
  await A.go('/setlijsten/' + zat.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===3`);
  await openRow(A, 0);
  await A.click('#lItems li[data-i="0"] [data-a=mvdn]');
  await settle(A);
  await A.go('/setlijsten/' + zat.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===3`);
  await sleep(400);
  check(await A.ev(`return !document.querySelector('#lMain .lchanged')&&document.querySelector('#lItems li[data-i="0"] .t b').textContent==='Zomerregen'`), 'my own move does not show as changed');
  // A set without an appointment on a phone: reading never edits, so the offer is in ⋯.
  const leeg = (await A.ev(req('POST', '/api/setlists', { name: 'Repetitielijst', items: [{ song: ids.Slotlied }] }))).j;
  await A.size(390, 844);
  await A.go('/setlijsten/' + leeg.id);
  await A.until(`return document.querySelectorAll('#lItems li[data-i]').length===1`);
  check(await A.ev(`const b=document.querySelector('[data-a=linkgig]');return !b||!b.offsetWidth`), '390 read view: no link button in the way');
  labels = await sheetLabels(A);
  check(labels.includes('Aan afspraak koppelen'), '390 ⋯: Aan afspraak koppelen for a set without one', labels);
  await both(A, 'gig-none-390');
} catch (e) {
  check(false, 'setlists: ' + (e?.stack || e));
}
finish();
