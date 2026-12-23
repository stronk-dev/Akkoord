// Browser test of a read-only band (S38; DESIGN §6.4, UX §4ab "Refusals say why"):
//   - Anna (lid) sees the band's create and edit controls while the band is
//     active: + Liedje, Bewerken and Tekenen on a song, Nieuwe setlijst,
//     adding to a set, adding to her work list.
//   - The admin pauses the band (reason admin, with a note): the bar says why
//     on every page, and none of those controls is offered. The song still
//     opens, reads and goes on Podium; its text takes no typing; the song's ⋯
//     has no change in it; a set still opens; writing in Algemeen stays (the
//     server takes messages on a read-only band).
//   - The planner (G24, G18): Delen in the head, a round card's actions, the
//     answer buttons in the list beside the month and filling in for a
//     bandmate from a face are not offered; Anna's own answer stays as a
//     display that takes no tap; the Filter stays (a way of looking); a month
//     cell still opens the day.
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
const dark = (p, on) => p.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Anna');
  const band = (await call(A, 'GET', '/api/me')).j.workspace.id;
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Havenlicht\nKey: C\n\n[Couplet]\nC        G\nla la la la\n' })).j;
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Zaterdag', items: [{ song: song.id }] })).j;
  const alg = (await call(A, 'GET', '/api/convs')).j.find(c => c.title === 'Algemeen')?.id;
  check(song?.id && set?.id && alg, 'setup: a song, a set and Algemeen', { song, set, alg });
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
    if (ro) await shot(A, `${tag}-set-${w}`);
    await A.go('/oefenen');
    await A.until(`return !!document.getElementById('prAdd')||document.getElementById('vPrac')?.classList.contains('active')`);
    check(want(await shown(A, '#prAdd')), `${tag} ${w}: adding to the work list ${say}`);
    await A.go(`/overleg/${alg}`);
    const composer = await A.until(`const f=document.querySelector('#tConv .cvf textarea');return !!f&&f.getClientRects().length>0`, 9000);
    check(composer, `${tag} ${w}: writing in Algemeen stays`);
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
    if (d) { await shot(A, `paused-liedjes-${w}-dark`); await A.go(`/liedjes/${song.id}`); await sleep(900); await shot(A, `paused-liedje-${w}-dark`); await A.go('/setlijsten/' + set.id); await sleep(600); await shot(A, `paused-set-${w}-dark`); await A.go(`/planner/${day(2).slice(0, 7)}`); await sleep(900); await shot(A, `paused-planner-${w}-dark`); continue }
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
