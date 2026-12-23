// Browser test of a read-only band (S38; DESIGN §6.4, UX §4ab "Refusals say why"):
//   - Anna (lid) sees the band's create and edit controls while the band is
//     active: + Liedje, Bewerken and Tekenen on a song, Nieuwe setlijst,
//     adding to a set, adding to her work list.
//   - The admin pauses the band (reason admin, with a note): the bar says why
//     on every page, and none of those controls is offered. The song still
//     opens, reads and goes on Podium; its text takes no typing; the song's ⋯
//     has no change in it; a set still opens; writing in Algemeen stays and a
//     message and a reaction land (leader, 23 Dec: a read-only band keeps talking).
//   - The planner (G24, G18): Delen in the head, a round card's actions, the
//     answer buttons in the list beside the month and filling in for a
//     bandmate from a face are not offered; Anna's own answer stays as a
//     display that takes no tap; the Filter stays (a way of looking); a month
//     cell still opens the day.
//   - S47, the menus: the grip menus (a chord's menu on the sheet, a line's menu, the Grepen collectie's
//     buttons, its card and library menus), a bandmate's menu in Leden and the song's status chip from
//     the keyboard offer no change; the collectie still opens and its name reads.
//   - Reason plan: the same, with the plan's words in the bar.
//   (Reason move, V10, is covered in verhuizen: the fenced band offers no + Liedje.)
//   - Active again: the controls are back.
// Phone (390) and desktop (1440), light and dark.
// usage: node test/e2e/alleenlezen.mjs <baseURL> <invite> <bin> <db> <invite2>   (see runner.mjs)
import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, INV, BIN, DB, INV2] = process.argv.slice(2);
const cli = (...args) => execFileSync(BIN, ['admin', ...args, '-data', DB], { encoding: 'utf8' }).trim();
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) await p.shot(`${SHOTS}/alleenlezen-${name}.png`) };
// Offered: in the layout (not display:none anywhere up the tree).
const shown = (p, sel) => p.ev(`const e=document.querySelector(${JSON.stringify(sel)});return !!e&&e.getClientRects().length>0`);
const bar = p => p.ev(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden&&b.dataset.state==='readonly'?b.textContent:''`);
// The labels of the menu a right click (or long press) on the first match opens; null when none opened.
const ctxLabels = async (p, sel) => {
  await p.ev(`const e=document.querySelector(${JSON.stringify(sel)});if(e){e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+Math.min(8,r.width/2),clientY:r.top+Math.min(8,r.height/2)}))}`);
  const l = await p.until(`const m=[...document.querySelectorAll('.pop.ctx button[role=menuitem]')].filter(b=>b.getClientRects().length);return m.length?m.map(b=>b.querySelector('.mi-l')?.firstChild?.textContent?.trim()||b.textContent.trim()):null`, 3000);
  await p.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(250);
  return l;
};
const has = (l, word) => !!l && l.some(x => x.startsWith(word));
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  const band = (await call(A, 'GET', '/api/me')).j.workspace.id;
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Havenlicht\nKey: C\n\n[Couplet]\nC        G\nla la la la\n' })).j;
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Zaterdag', items: [{ song: song.id }] })).j;
  const alg = (await call(A, 'GET', '/api/convs')).j.find(c => c.title === 'Algemeen')?.id;
  const grip = n => ({ n, b: 1, f: [-1, 3, 2, 0, 1, 0], g: [0, 3, 2, 0, 1, 0] });
  const coll = (await call(A, 'POST', '/api/sheets', { name: 'Basis', chords: [grip('C'), grip('C')], personal: false })).j;
  check(song?.id && set?.id && alg && coll?.id, 'setup: a song, a set, Algemeen and a band collectie', { song, set, alg, coll });
  // A bandmate (so a face in the list offers filling in for someone) and a date round on next week.
  const B = await newPage(BASE);
  await B.join(INV2, 'Bram');
  const pad = n => String(n).padStart(2, '0'), iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const mon = new Date(); mon.setDate(mon.getDate() + ((8 - mon.getDay()) % 7 || 7));
  const day = n => { const d = new Date(mon); d.setDate(d.getDate() + n); return iso(d) };
  const round = await call(A, 'POST', '/api/planner/rounds', { kind: 'repetitie', title: 'Repetitie', deadline: day(0), options: [{ day: day(1), part: 'avond' }, { day: day(3), part: 'avond' }] });
  check(round.status === 201, 'setup: a bandmate and a date round', round);
  await call(A, 'PUT', '/api/planner/availability', { day: day(2), part: 'avond', answer: 'kan' });
  // Bram answered day 4: a row in the list that still waits for Anna's answer.
  await call(B, 'PUT', '/api/planner/availability', { day: day(4), part: 'avond', answer: 'kan' });

  // One pass over the band's pages: which create and edit controls are offered.
  const offered = async (w, ro, tag) => {
    const say = ro ? 'not offered' : 'offered';
    const want = v => ro ? !v : !!v;
    await A.go('/liedjes');
    await A.until(`return !!document.getElementById('sAdd')`);
    check(want(await shown(A, '#sAdd')), `${tag} ${w}: + Liedje ${say}`);
    if (ro) await shot(A, `${tag}-liedjes-${w}`);
    await A.go(`/liedjes/${song.id}`);
    await A.until(`return document.getElementById('sTitle')?.textContent.includes('Havenlicht')`, 9000);
    check(await A.ev(`return document.getElementById('sTitle').textContent.includes('Havenlicht')`), `${tag} ${w}: the song opens`);
    check(want(await shown(A, '#pEdit')), `${tag} ${w}: Bewerken ${say}`);
    check(await shown(A, '#sStage'), `${tag} ${w}: Podium stays`);
    check(await A.ev(`return document.getElementById('src').readOnly`) === ro, `${tag} ${w}: the song's text ${ro ? 'takes no typing' : 'is editable'}`);
    if (ro) { await sleep(300); await shot(A, `${tag}-liedje-${w}`) }
    if (ro) check(!(await A.ev(`const b=document.querySelector('body>.top #samen');return !!b&&b.checkVisibility({visibilityProperty:true})`)), `${tag} ${w}: Samen (a band session) not offered`);
    if (ro && w > 700) check(await A.ev(`const r=document.getElementById('who').getBoundingClientRect();return r.right>innerWidth-40`), `${tag} ${w}: the header keeps search, bell and the account on the right`);
    await A.click('#sInfo');
    const acts = await A.until(`const m=[...document.querySelectorAll('.pop.ctx [data-a]')];return m.length?m.map(b=>b.dataset.a):null`);
    check(acts && acts.includes('link'), `${tag} ${w}: the song's ⋯ still shares a link`, acts);
    check(acts && ro === !acts.some(a => ['del', 'tags', 'setlist', 'lyrics'].includes(a)), `${tag} ${w}: the song's ⋯ ${ro ? 'has no change in it' : 'offers changes'}`, acts);
    if (ro) await shot(A, `${tag}-menu-${w}`);
    await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
    // S47: the grip menus on the song's sheet. A chord: the grip shows, nothing is chosen; a line: no note, no grips to set.
    if (ro) { await A.ev(`const e=document.querySelector('#pages .ak-c[data-c]');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+4,clientY:r.top+4}))`); await sleep(400); await shot(A, `${tag}-akkoordmenu-${w}`); await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(250) }
    const chordMenu = await ctxLabels(A, '#pages .ak-c[data-c]');
    check(chordMenu && (ro ? !has(chordMenu, 'Greep kiezen') && !has(chordMenu, 'Meer') : has(chordMenu, 'Greep kiezen') || has(chordMenu, 'Meer')), `${tag} ${w}: a chord's menu ${ro ? 'chooses no grip' : 'chooses a grip'}`, chordMenu);
    const lineMenu = await ctxLabels(A, '#pages .ak-ly');
    check(lineMenu && (ro ? !has(lineMenu, 'Kanttekening') && !has(lineMenu, 'Grepen in de tabel') && !has(lineMenu, 'Meer') : has(lineMenu, 'Kanttekening')), `${tag} ${w}: a line's menu ${ro ? 'adds no note and sets no grips' : 'adds a note and sets grips'}`, lineMenu);
    if (ro) {
      await A.ev(`document.getElementById('sState').focus()`);
      await A.ev(`document.activeElement?.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));document.activeElement?.click()`); await sleep(300);
      const statusOpen = await A.ev(`return [...document.querySelectorAll('.pop.ctx')].filter(m=>m.getClientRects().length).map(m=>m.getAttribute('aria-label'))`);
      check(!statusOpen.includes('Status'), `${tag} ${w}: the status chip takes no change from the keyboard either`, statusOpen);
      await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(200);
    }
    // S47: Grepen, the band's collectie: it opens; new, delete, moving and removing a grip are offered only while the band takes changes.
    await A.go('/grepen');
    await A.until(`return !!document.querySelector('[data-gtab=coll]')`);
    await A.click('[data-gtab=coll]');
    const picked = await A.until(`const o=[...document.querySelectorAll('#gSets option')].find(o=>o.textContent.startsWith('Basis'));if(!o)return false;const s=document.getElementById('gSets');if(s.value!==o.value){s.value=o.value;s.dispatchEvent(new Event('change'))}return document.querySelectorAll('#gCards .cd').length===2`, 9000);
    check(picked, `${tag} ${w}: the band's collectie opens with its grips`);
    check(want(await shown(A, '#gNew')) && want(await shown(A, '#gDel')) && want(await shown(A, '#gCards .cd .row')), `${tag} ${w}: Nieuw, Verwijderen and moving a grip ${say}`);
    check(want(await shown(A, '#gName')) && await A.ev(`return document.getElementById('gSets').selectedOptions[0]?.textContent.startsWith('Basis')`), `${tag} ${w}: the collectie's name field ${ro ? 'is not offered (the picker names it)' : 'is offered'}`);
    const cardMenu = await ctxLabels(A, '#gCards .cd .cdb');
    check(cardMenu && has(cardMenu, 'Openen') && ro === !has(cardMenu, 'Dupliceren'), `${tag} ${w}: a grip's menu ${ro ? 'only opens it' : 'duplicates and moves'}`, cardMenu);
    if (ro) await shot(A, `${tag}-grepen-${w}`);
    await A.click('[data-gtab=lib]');
    await A.until(`return !!document.querySelector('#gGrid [data-i]')`, 6000);
    const libMenu = await ctxLabels(A, '#gGrid [data-i]');
    check(libMenu && ro === !has(libMenu, 'Toevoegen aan'), `${tag} ${w}: a library grip's menu ${ro ? 'adds it nowhere' : 'adds it to the collectie'}`, libMenu);
    // S47: a bandmate in Leden: the profile opens; tier, removal and departure are offered only while the band takes changes.
    await A.go('/band/leden');
    const mate = await A.until(`const e=[...document.querySelectorAll('#bBand [data-mid]')].find(e=>e.textContent.includes('Bram'));if(!e)return null;e.id='e2eBram';return true`, 9000);
    if (mate) {
      if (ro) { await A.ev(`const e=document.getElementById('e2eBram');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+8,clientY:r.top+8}))`); await sleep(400); await shot(A, `${tag}-ledenmenu-${w}`); await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`); await sleep(250) }
      const mm = await ctxLabels(A, '#e2eBram');
      check(mm && ro === !(has(mm, 'Maak') || has(mm, 'Uit de band halen')), `${tag} ${w}: a bandmate's menu ${ro ? 'changes nothing' : 'changes tier or removes'}`, mm);
    } else check(false, `${tag} ${w}: Bram in Leden`);
    await A.go('/setlijsten');
    await A.until(`return !!document.getElementById('lNew')`);
    check(want(await shown(A, '#lNew')), `${tag} ${w}: Nieuwe setlijst ${say}`);
    await A.go('/setlijsten/' + set.id);
    await A.until(`return document.getElementById('lName')?.value==='Zaterdag'||document.body.textContent.includes('Zaterdag')`, 9000);
    check(await A.ev(`return document.body.textContent.includes('Havenlicht')`), `${tag} ${w}: the set opens with its song`);
    if (w > 700) check(want(await shown(A, '#lAdd')), `${tag} ${w}: adding to the set ${say}`); // the phone adds in Aanpassen (⋯)
    const tw = await A.ev(`const t=document.querySelector('#lItems li[data-i] .t');return t?Math.round(t.getBoundingClientRect().width):0`);
    check(tw > 60, `${tag} ${w}: the set row keeps its song title whole (${tw}px)`);
    if (ro) check(!(await shown(A, '#lDate')) && !(await shown(A, '#lPlace')), `${tag} ${w}: no empty date or place field to type in`);
    if (ro) check(!(await shown(A, '#vSets [data-a=linkgig]')), `${tag} ${w}: no Aan afspraak koppelen`);
    if (ro) await shot(A, `${tag}-set-${w}`);
    await A.go('/oefenen');
    await A.until(`return !!document.getElementById('prAdd')||document.getElementById('vPrac')?.classList.contains('active')`);
    check(want(await shown(A, '#prAdd')), `${tag} ${w}: adding to the work list ${say}`);
    await A.go(`/overleg/${alg}`);
    const composer = await A.until(`const f=document.querySelector('#tConv .cvf textarea');return !!f&&f.getClientRects().length>0`, 9000);
    check(composer, `${tag} ${w}: writing in Algemeen stays`);
    if (ro) { // S47 (leader, 23 Dec): a read-only band keeps talking; the message lands, a reaction too.
      const said = await call(A, 'POST', `/api/convs/${alg}/messages`, { text: `even pauze ${w}` });
      check(said.status === 201, `${tag} ${w}: a message is sent on a read-only band`, said);
      const reacted = said.j?.id && await call(A, 'POST', `/api/messages/${said.j.id}/reactions`, { key: '👍', on: true });
      check(reacted?.status === 200, `${tag} ${w}: a reaction is taken too`, reacted);
      check(await A.until(`return [...document.querySelectorAll('#tConv [data-c]')].some(li=>li.textContent.includes('even pauze ${w}'))`, 6000), `${tag} ${w}: the message shows in Algemeen`);
    }
    if (ro) await shot(A, `${tag}-overleg-${w}`);
    if (ro) check(!(await shown(A, '#tConv .cvf [data-a=attpic]')) && !(await shown(A, '#tConv .cvf [data-a=voice]')), `${tag} ${w}: no attachments or voice notes`);
    if (ro) check(!(await shown(A, '#tNewSpace')), `${tag} ${w}: no new space with another band`);
    // The planner (G24): Maand with the list of answered day parts, the round card in the head.
    const row = n => `#plList .plrow[data-day="${day(n)}"][data-part=avond]`;
    await A.go(`/planner/${day(2).slice(0, 7)}`);
    await A.until(`return !!document.querySelector(${JSON.stringify(row(2))})&&!!document.querySelector('#plPrik .prikcard')`, 9000);
    check(await shown(A, '#plPrik .prikcard'), `${tag} ${w}: the date round still shows its count`);
    check(want(await shown(A, '#plPrik [data-prik=grid]')), `${tag} ${w}: the round's Invullen ${say}`);
    check(want(await shown(A, '#plPrik [data-prik=more]')), `${tag} ${w}: the round's ⋯ ${say}`);
    if (ro || w > 700) check(want(await shown(A, '#plHead [data-a=prik]')), `${tag} ${w}: Delen (a new round) ${say}`);
    check(await shown(A, '#plHead [data-a=filter]'), `${tag} ${w}: Filter stays (a way of looking)`);
    const own = `${row(2)} .plans [data-ans=kan]`;
    check(await A.ev(`return document.querySelector(${JSON.stringify(own)})?.getAttribute('aria-pressed')==='true'`), `${tag} ${w}: my own answer shows in the list`);
    check(await A.ev(`return getComputedStyle(document.querySelector(${JSON.stringify(own)})).pointerEvents`) === (ro ? 'none' : 'auto'), `${tag} ${w}: my own answer ${ro ? 'is a display (no tap)' : 'takes a tap'}`);
    const face = `${row(2)} [data-face]`;
    check(await A.ev(`const f=document.querySelector(${JSON.stringify(face)});return !!f&&f.textContent.includes('Bram')&&getComputedStyle(f).pointerEvents`) === (ro ? 'none' : 'auto'), `${tag} ${w}: Bram's face ${ro ? 'shows, but fills in nothing' : 'fills in for him'}`);
    if (day(4).slice(0, 7) !== day(2).slice(0, 7)) { await A.go(`/planner/${day(4).slice(0, 7)}`); await A.until(`return !!document.querySelector(${JSON.stringify(row(4))})`, 9000) }
    check(want(await shown(A, `${row(4)} .plans [data-ans]`)), `${tag} ${w}: answer buttons on a part I left open ${say}`);
    check(want(await shown(A, `${row(4)} .plask2`)), `${tag} ${w}: "Jouw antwoord ontbreekt nog" ${say}`);
    if (day(4).slice(0, 7) !== day(2).slice(0, 7)) { await A.go(`/planner/${day(2).slice(0, 7)}`); await A.until(`return !!document.querySelector(${JSON.stringify(row(2))})`, 9000) }
    if (ro) check(await shown(A, own) && !(await shown(A, own.replace('[data-ans=kan]', '[data-ans=niet]'))), `${tag} ${w}: the list shows my answer, not the other choices`);
    if (ro) await A.ev(`document.querySelector(${JSON.stringify(row(2))}).scrollIntoView({block:'center'})`);
    if (ro) await shot(A, `${tag}-planner-${w}`);
    if (ro) {
      await A.go(`/planner/${day(0).slice(0, 7)}`);
      const cell = `#plGrid .pday[data-day="${day(2)}"] .pp[data-part=avond]`;
      await A.until(`return !!document.querySelector(${JSON.stringify(cell)})`, 9000);
      await A.click(cell); // on a phone the tap lands on the day around the cell
      const opened = await A.until(`return !!document.querySelector('.pday.sel[data-day="${day(2)}"]')&&!!document.querySelector('#inspB .plday')`, 5000);
      check(opened, `${tag} ${w}: a month cell still opens the day`);
      check(!(await shown(A, '#inspB .plallday')) && !(await shown(A, '#inspB .plweekly')) && !(await shown(A, '#plRecs .rday.add')), `${tag} ${w}: the day offers no Hele dag, weekly answer or adding a recording`);
      check(await shown(A, '#inspB .plpart[data-part=avond] .plmine [data-ans=kan].on') && !(await shown(A, '#inspB .plpart[data-part=avond] .plmine [data-ans=niet]')), `${tag} ${w}: the day shows my answer, not the other choices`);
      if (opened) await shot(A, `${tag}-dag-${w}`);
    }
  };

  for (const w of [390, 1440]) {
    await A.size(w, w < 700 ? 844 : 900);
    await dark(A, false);
    await offered(w, false, 'active');
  }

  cli('band', '-id', String(band), '-status', 'readonly', '-reason', 'admin', '-note', 'Even pauze tot januari');
  for (const w of [390, 1440]) for (const d of [false, true]) {
    await A.size(w, w < 700 ? 844 : 900);
    await dark(A, d);
    await A.go('/liedjes');
    const b = await A.until(`const b=document.getElementById('bandPausedBar');return b&&!b.hidden&&b.dataset.state==='readonly'&&b.textContent`);
    check(b && b.includes('Even pauze tot januari'), `paused ${w}${d ? ' dark' : ''}: the bar says why`, b);
    if (d) { await shot(A, `paused-liedjes-${w}-dark`); await A.go(`/liedjes/${song.id}`); await sleep(900); await shot(A, `paused-liedje-${w}-dark`); await A.go('/setlijsten/' + set.id); await sleep(600); await shot(A, `paused-set-${w}-dark`); await A.go(`/planner/${day(2).slice(0, 7)}`); await sleep(900); await shot(A, `paused-planner-${w}-dark`); await A.go('/grepen'); await sleep(600); await A.click('[data-gtab=coll]'); await sleep(500); await shot(A, `paused-grepen-${w}-dark`); await A.go('/band/leden'); await sleep(900); await shot(A, `paused-leden-${w}-dark`); continue }
    await offered(w, true, 'paused');
  }
  // The server refuses anyway: the gate offers nothing it would take back.
  const save = await call(A, 'PUT', `/api/songs/${song.id}`, { body: 'Title: Havenlicht\n\n[Couplet]\nG\nla la', base: song.rev });
  check(save.status === 403 && save.j?.readonly, 'paused: a song save is refused (403)', save);

  cli('band', '-id', String(band), '-status', 'readonly', '-reason', 'plan');
  await A.size(390, 844); await dark(A, false);
  await A.go('/liedjes');
  check((await A.until(`return document.getElementById('bandPausedBar')?.textContent.includes('plan van deze band')`)) && !(await shown(A, '#sAdd')), 'plan expired: the bar names the plan and + Liedje is not offered', await bar(A));

  cli('band', '-id', String(band), '-status', 'active');
  for (const w of [390, 1440]) {
    await A.size(w, w < 700 ? 844 : 900);
    await A.go('/liedjes');
    check(await A.until(`return document.getElementById('bandPausedBar')?.hidden!==false`), `active again ${w}: the bar is gone`);
    await offered(w, false, 'again');
  }
  finish();
} catch (e) { finish(e) }
