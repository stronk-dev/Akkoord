// Browser test of the setlist on a phone (U89, UX "Object pages on a phone"):
//   - at 390 and 360 the setlist opens in read mode: the object header (back,
//     the set's name, date · place · songs · minutes, ⋯) instead of the top
//     bar; no name, date or place fields, no drag handles, no add row, no
//     inline Meer row; each song shows its key and length;
//   - Podium (primary) and Luisteren stick to the bottom, also after scrolling;
//   - ⋯ is a bottom sheet grouped by step: Voorbereiden, Aanpassen, Delen, Samen,
//     Beheren (Verwijderen asks first);
//   - "Volgorde aanpassen" shows the handles, the add row and the row's move,
//     a move is saved for the band, Klaar returns to read mode;
//   - Podium opens the set on stage from the first song;
//   - at 1440 the top bar, the fields and the Meer row stay as they were;
//   - Het verloop (J53-1) replaces the duration strip, at 390 and 1440: the set
//     as a tempo map named in words (tempo range, the jump of 40+), a song
//     without a tempo drawn neutral (never at a guessed height), and a song in
//     it opens that song, as the row's title does.
// usage: node test/e2e/setphone.mjs <base> <newDemoband> <bin> <db>
import { mkdirSync, writeFileSync } from 'node:fs';
import { page, check, finish, sleep } from './cdp.mjs';
import { seedDemo } from './demo-band.mjs';

const [BASE, NEW, BIN, DB] = process.argv.slice(2);
const SHOTS = process.env.E2E_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const shot = async (p, name) => { if (SHOTS) { await sleep(300); await p.shot(`${SHOTS}/setphone-${name}.png`) } };

// The first screen: top bar, header, how much of the screen the running order gets, the visible
// tappable controls between the header and the phone bar, and where Podium sits.
const MEASURE = `const shown=e=>{if(!e)return false;const r=e.getBoundingClientRect();if(!r.width||!r.height)return false;const s=getComputedStyle(e);return s.visibility!=='hidden'&&s.display!=='none'&&!e.closest('[hidden]')};
  const top=document.querySelector('header.top'), bar=document.querySelector('nav.rail');
  const topH=shown(top)?Math.round(top.getBoundingClientRect().bottom):0;
  const barTop=shown(bar)?Math.round(bar.getBoundingClientRect().top):innerHeight;
  const oh=document.querySelector('.view.active .objhead');
  const play=document.querySelector('#lMain [data-a=playall]'), lp=play?.closest('.lplay');
  const pr=shown(play)?play.getBoundingClientRect():null, lpr=lp?lp.getBoundingClientRect():null;
  const list=document.getElementById('lItems').getBoundingClientRect();
  const listTop=Math.round(Math.max(list.top,topH,shown(oh)?oh.getBoundingClientRect().bottom:0));
  const stickTop=lpr&&shown(play)&&lpr.top<barTop?Math.round(lpr.top):barTop;
  const rows=[...document.querySelectorAll('#lItems li[data-i]')];
  const whole=rows.filter(r=>{const b=r.getBoundingClientRect();return b.top>=listTop-1&&b.bottom<=stickTop+1}).length;
  const taps=[...document.querySelectorAll('.view.active a[href],.view.active button,.view.active input,.view.active select')].filter(e=>shown(e)&&e.getBoundingClientRect().bottom>topH&&e.getBoundingClientRect().top<barTop).length;
  const vis=sel=>[...document.querySelectorAll(sel)].some(shown);
  return {w:innerWidth,h:innerHeight,topH,barTop,objhead:shown(oh)?Math.round(oh.getBoundingClientRect().height):0,listTop,stickTop,
    playBottom:pr?Math.round(pr.bottom):null,playH:pr?Math.round(pr.height):0,taps,rows:rows.length,wholeRows:whole,
    contentShare:Math.round(100*Math.max(0,barTop-listTop)/innerHeight),listShare:Math.round(100*Math.max(0,stickTop-listTop)/innerHeight),
    fields:vis('#lName'),handles:vis('#lItems .hd'),add:vis('#lAdd'),meer:vis('#lMain [data-a=options]'),options:vis('#lOptions button'),
    back:vis('#lBack'),klaar:vis('#lMain [data-a=arrangedone]'),listen:vis('#lMain [data-a=listen]')}`;
const measure = p => p.ev(MEASURE);
// The flags first, so a failure line shows them before the log cuts it.
const flags = m => ({ fields: m.fields, handles: m.handles, add: m.add, meer: m.meer, options: m.options, back: m.back, klaar: m.klaar, listen: m.listen, playH: m.playH, objhead: m.objhead, topH: m.topH });
const settle = async p => { await sleep(500); await p.until(`const n=document.body.innerHTML.length;await new Promise(r=>setTimeout(r,250));return document.body.innerHTML.length===n`, 5000) };
const sheet = async p => {
  await p.click('.view.active .objhead .objmore');
  return p.until(`const m=document.querySelector('.pop.sheet[role=menu]');if(!m)return false;const b=m.getBoundingClientRect();
    return {together:[...m.querySelectorAll('.ctxh')].find(x=>x.textContent==='Samen')?.nextElementSibling?.querySelector('.mi-l')?.firstChild.textContent.trim(),labels:[...m.querySelectorAll('[role=menuitem]')].map(x=>x.querySelector('.mi-l').firstChild.textContent.trim()),heads:[...m.querySelectorAll('.ctxh')].map(x=>x.textContent),bottom:Math.round(b.bottom),h:innerHeight}`);
};
const closeSheet = async p => {
  await p.ev(`document.querySelector('.pop.sheet [role=menuitem]')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await p.until(`return !document.querySelector('.pop.sheet')`);
};
const pickSheet = async (p, label) => {
  await sheet(p);
  await p.ev(`[...document.querySelectorAll('.pop.sheet [role=menuitem]')].find(x=>x.querySelector('.mi-l').firstChild.textContent.trim()===${JSON.stringify(label)}).click()`);
  await p.until(`return !document.querySelector('.pop.sheet')`);
};

try {
  const A = await page(BASE);
  await A.size(1440, 900);
  const demo = await seedDemo(A, BASE, NEW, BIN, DB);
  // Lantaarn gets a set tempo of 140 after Zomerregen's 92: a jump of 48. Scarborough and the rest have no tempo.
  const seeded = await A.ev(`return (await (await fetch('/api/setlists/${demo.set}')).json())`);
  seeded.items[1].bpm = 140;
  check((await A.ev(`return (await fetch('/api/setlists/${demo.set}',{method:'PUT',headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:JSON.stringify(${JSON.stringify(seeded)})})).ok`)), 'seed: a set tempo for the second song');
  for (const [w,h] of [[390,844],[1440,900]]) {
    await A.size(w,h);
    await A.go('/setlijsten');
    check(await A.until(`const row=document.querySelector('#lList [data-id="${demo.set}"] svg.setarc');
      return row?.getBoundingClientRect().height===24 && /92.*140/.test(row.getAttribute('aria-label'))`), 'one labelled 24 px outline per set at '+w);
    check(await A.ev(`return !performance.getEntriesByType('resource').some(r=>/\\/api\\/songs\\/\\d+$/.test(new URL(r.name).pathname))`), 'set previews use the list data at '+w);
    if(w===1440) check(await A.until(`return document.querySelectorAll('#lNext [data-pos]').length===7 &&
      /Zomerregen.*92.*140/.test(document.querySelector('#lNext p')?.textContent)`),'next set with its biggest change in tempo');
    else check(await A.ev("return !document.querySelector('#lNext')?.offsetWidth"), 'no duplicate phone preview');
    await shot(A,'list-'+w);
  }
  await A.click('#lNext [data-pos="1"]');
  check(await A.until(`return location.pathname.endsWith('/setlijsten/${demo.set}')&&document.activeElement?.matches('#lItems li[data-i="1"] a.t')`),'the preview takes focus to the exact occurrence');
  const curve = async (w) => {
    check(await A.until(`return !!document.querySelector('#lCurve .verloop svg[role=img]')`, 8000), `${w}: Het verloop is drawn`);
    const v = await A.ev(`const box=document.getElementById('lCurve'),svg=box.querySelector('svg[role=img]');box.scrollIntoView({block:'center'});
      const links=[...box.querySelectorAll('.vlb')],none=links.filter(a=>a.classList.contains('none'));
      const first=links[0].getBoundingClientRect(),hit=document.elementFromPoint(first.left+first.width/2,first.top+first.height/2);
      return {label:svg.getAttribute('aria-label'),links:links.length,none:none.map(a=>a.dataset.pos),noneBpm:none.every(a=>a.dataset.bpm===''),lines:svg.querySelectorAll('.vlnone').length,
        jump:svg.querySelectorAll('.vljump').length,brk:svg.querySelectorAll('.vlbrk').length,strip:!!document.querySelector('.setTimes'),
        width:Math.round(svg.getBoundingClientRect().width),boxW:Math.round(box.getBoundingClientRect().width),hit:hit===links[0],
        keys:[...svg.querySelectorAll('text')].map(t=>t.textContent).filter(t=>/^[A-G]/.test(t)).length,
        href:links[0].getAttribute('href'),row:document.querySelector('#lItems li[data-i="0"] a.t')?.getAttribute('href')}`);
    check(/^Het verloop van de set: 7 liedjes/.test(v.label) && /tempo van 92 tot 140 bpm/.test(v.label) && /temposprong/.test(v.label) && /pauze/.test(v.label), `${w}: the tempo map has its name in words`, v);
    check(v.links === 7 && v.jump === 1 && v.brk === 1 && !v.strip && v.keys >= 6, `${w}: one block per song, the jump marked, the break a caesura, the key on top; the strip is gone`, v);
    check(v.none.length >= 1 && v.none.includes('5') && v.noneBpm && v.lines === v.none.length, `${w}: a song without a tempo is drawn neutral`, v);
    check(v.width >= v.boxW - 2 && v.width <= v.boxW + 2 && v.hit, `${w}: it fits the page and a finger on a block lands on its link`, v);
    await shot(A, `verloop-${w}`);
    await A.click('#lCurve .vlb[data-pos="0"]');
    const went = await A.until(`return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')===${JSON.stringify(v.row)}`, 6000);
    check(went && v.href === v.row, `${w}: a song in Het verloop opens that song, as its row does`, { href: v.href, row: v.row, path: await A.ev('return location.pathname') });
    await A.go(`/setlijsten/${demo.set}`);
    await A.until(`return document.querySelectorAll('#lItems li[data-i] .dur').length>=7`, 9000);
    await settle(A);
  };
  const order = async () => (await A.ev(`return (await (await fetch('/api/setlists/${demo.set}')).json()).items.map(i=>i.song||'pauze')`));
  const results = {};
  for (const [w, h] of [[390, 844], [360, 740]]) {
    await A.size(w, h);
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    // ---- read mode: header, the running order, sticky Podium ----
    await A.go(`/setlijsten/${demo.set}`);
    check(await A.until(`return document.querySelectorAll('#lItems li[data-i] .dur').length>=7&&!document.querySelector('#lItems .dur')?.textContent.includes('–')`, 9000), `${w}: the setlist opens with its songs and their lengths`);
    await settle(A);
    const r = results[`read-${w}`] = await measure(A);
    await shot(A, `read-${w}`);
    const head = await A.ev(`const o=document.querySelector('.view.active .objhead');return {t:o.querySelector('.objtitle').textContent,s:o.querySelector('.objsub').textContent}`);
    // S52: the day and place come from the set's next appointment.
    const gig = await A.ev(`const s=await (await fetch('/api/setlists/${demo.set}')).json();const t=new Date();const d=t.getFullYear()+'-'+String(t.getMonth()+1).padStart(2,'0')+'-'+String(t.getDate()).padStart(2,'0');return (s.events||[]).find(e=>e.day>=d)?.place||''`);
    check(!r.topH && r.objhead > 0 && head.t === 'Live aan de kade' && !!gig && head.s.includes(gig) && /7 liedjes/.test(head.s) && /min/.test(head.s), `${w}: no top bar; the header names the set with its appointment's day and place, songs and minutes`, { r, head, gig });
    check(!r.fields && !r.handles && !r.add && !r.meer && !r.options && !r.back, `${w}: read mode: no fields, handles, add row, Meer row or second back button`, flags(r));
    check(await A.ev(`return [...document.querySelectorAll('#lItems li[data-i]:not(.brk)')].every(li=>li.querySelector('.key').checkVisibility()&&li.querySelector('.dur').checkVisibility())`), `${w}: every song shows its key and length`);
    if (w === 390) { await curve(w); await A.ev(`document.querySelector('#vSets .setl').scrollTop=0`) }
    check(r.playH >= 44 && r.playBottom <= r.barTop && r.playBottom >= r.barTop - 70 && r.listen, `${w}: Podium (and Luisteren) sit at the bottom, above the phone bar`, r);
    // J40 (K29): Oefenen for this gig sits in the same bottom bar, beside Podium and Luisteren, all fitting.
    check(await A.ev(`const b=[...document.querySelectorAll('#lMain .lplay>button')].filter(x=>x.checkVisibility());return b.map(x=>x.dataset.a).join()==='playall,listen,train'&&b.every(x=>x.scrollWidth<=x.clientWidth+1&&x.getBoundingClientRect().height>=44)`),
      `${w}: Oefenen sits beside Podium and Luisteren in the bottom bar, all three fitting`, await A.ev(`return [...document.querySelectorAll('#lMain .lplay>button')].map(x=>[x.dataset.a,x.checkVisibility(),x.scrollWidth,x.clientWidth])`));
    check(r.wholeRows >= 5, `${w}: at least five rows of the order fit on the first screen (${r.wholeRows})`, r);
    await A.ev(`document.querySelector('#vSets .setl').scrollTop=9999`);
    await sleep(300);
    const s = await measure(A);
    check(s.playBottom <= s.barTop && s.playBottom >= s.barTop - 70, `${w}: scrolled, Podium stays at the bottom`, s);
    check(await A.until(`return document.querySelector('.view.active .objhead').classList.contains('min')`), `${w}: scrolled, the header keeps one title row`);
    await A.ev(`document.querySelector('#vSets .setl').scrollTop=0`);
    // ---- ⋯: a grouped bottom sheet ----
    const sh = await sheet(A);
    check(sh && sh.together === 'Overleg' && ['Voorbereiden', 'Aanpassen', 'Delen', 'Samen', 'Beheren'].every(x => sh.heads.includes(x)) && ['Oefenen', 'Volgorde aanpassen', 'Liedje toevoegen', 'Pauze toevoegen', 'Afdrukken', 'Verwijderen'].every(x => sh.labels.includes(x)) && sh.bottom <= sh.h,
      `${w}: ⋯ is a bottom sheet grouped Voorbereiden, Aanpassen, Delen, Samen (Overleg), Beheren`, sh);
    await shot(A, `sheet-${w}`);
    await closeSheet(A);
    // ---- Volgorde aanpassen: handles, the add row, a move saved for the band, Klaar ----
    await pickSheet(A, 'Volgorde aanpassen');
    await sleep(200);
    const a = results[`arrange-${w}`] = await measure(A);
    await shot(A, `arrange-${w}`);
    check(a.handles && a.add && a.fields && a.klaar && !a.playH, `${w}: Volgorde aanpassen shows handles, the fields and the add row, with Klaar at the bottom`, flags(a));
    if (w === 390) {
      const before = await order();
      await A.click('#lItems li[data-i="0"] [data-a=expand]');
      check(await A.until(`return document.querySelector('#lItems li[data-i="0"] .led [data-a=mvdn]')?.checkVisibility()`), 'arrange: the open row offers move down');
      await A.click('#lItems li[data-i="0"] .led [data-a=mvdn]');
      check(await A.until(`const o=(await (await fetch('/api/setlists/${demo.set}')).json()).items.map(i=>i.song||'pauze');return o[0]===${before[1]}&&o[1]===${before[0]}`, 6000), 'arrange: the move is saved for the band');
      await A.click('#lItems li[data-i="1"] .led [data-a=mvup]');
      await A.until(`const o=(await (await fetch('/api/setlists/${demo.set}')).json()).items;return o[0].song===${before[0]}`, 6000);
    }
    await A.click('#lMain [data-a=arrangedone]');
    await sleep(200);
    const back = await measure(A);
    check(!back.handles && !back.add && !back.klaar && back.playH >= 44, `${w}: Klaar returns to read mode with Podium`, flags(back));
    // ---- Verwijderen asks first ----
    if (w === 390) {
      await pickSheet(A, 'Verwijderen');
      check(await A.until(`return !!document.querySelector('dialog[open]')&&/verwijderen/i.test(document.querySelector('dialog[open]').textContent)`), 'Verwijderen asks before it deletes');
      await A.ev(`const d=document.querySelector('dialog[open]');[...d.querySelectorAll('button')].find(b=>/Annuleren|Nee|Terug/.test(b.textContent))?.click()||d.close()`);
      await sleep(200);
      check(await A.ev(`return (await fetch('/api/setlists/${demo.set}')).ok`), 'cancelled: the setlist stays');
      // ---- Podium from the sticky bar ----
      await A.click('#lMain [data-a=playall]');
      check(await A.until(`return !document.getElementById('stage').hidden&&document.getElementById('stageQ').textContent.startsWith('1/')`, 8000), 'Podium opens the set on stage from the first song');
      await shot(A, 'podium-390');
      await A.ev(`dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))`); await sleep(300);
    }
    // ---- opened from the appointment: Gespeeld joins Podium and Luisteren in the bottom bar ----
    await A.go(`/setlijsten/${demo.gigSet}?event=${demo.gig}`);
    check(await A.until(`const b=[...document.querySelectorAll('#lMain .lplay>button')].filter(x=>x.checkVisibility());return b.length===3&&b.some(x=>x.dataset.a==='played')&&b.every(x=>x.scrollWidth<=x.clientWidth+1&&x.getBoundingClientRect().height>=44)`, 8000),
      `${w}: from the appointment, Gespeeld sits beside Podium and Luisteren, all three fitting`, await A.ev(`return [...document.querySelectorAll('#lMain .lplay>button')].map(x=>[x.dataset.a,x.checkVisibility(),x.scrollWidth,x.clientWidth])`));
    const gs = await sheet(A);
    check(gs && !gs.labels.includes('Gespeeld'), `${w}: then ⋯ does not repeat Gespeeld`, gs);
    await closeSheet(A);
    await A.send('Emulation.setTouchEmulationEnabled', { enabled: false });
  }
  // ---- 1440: unchanged ----
  await A.size(1440, 900);
  await A.go(`/setlijsten/${demo.set}`);
  check(await A.until(`return document.querySelectorAll('#lItems li[data-i]').length>=7`, 9000), '1440: the setlist opens');
  await settle(A);
  const d = results['read-1440'] = await measure(A);
  await shot(A, 'read-1440');
  check(d.topH > 0 && !d.objhead && d.fields && d.handles && d.add && d.meer && !d.klaar, '1440: top bar, fields, handles, add row and Meer stay; no object header', flags(d));
  await curve(1440);
  // Dark: the same tokens, read from the root (light-dark), so the blocks and lines keep their contrast.
  await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }, { name: 'prefers-reduced-motion', value: 'reduce' }] });
  await A.go(`/setlijsten/${demo.set}`);
  check(await A.until(`return !!document.querySelector('#lCurve .verloop')`, 8000), '1440 dark: Het verloop is drawn');
  const dark = await A.ev(`const v=document.querySelector('#lCurve .verloop'),line=v.querySelector('.vlline');const cs=getComputedStyle(line);
    return {motion:v.dataset.motion,ink:getComputedStyle(document.documentElement).getPropertyValue('--st-ink').trim(),stroke:cs.stroke,anim:cs.animationName}`);
  check(dark.motion === 'off' && dark.stroke !== 'rgb(20, 18, 16)' && dark.anim === 'none', '1440 dark, reduced motion: light ink on dark, and the line does not draw itself', dark);
  await shot(A, 'verloop-1440-dark');
  await A.send('Emulation.setEmulatedMedia', { features: [] });
  if (SHOTS) writeFileSync(`${SHOTS}/setphone-measure.json`, JSON.stringify(results, null, 1));
  console.log('measure ' + JSON.stringify(results));
  finish();
} catch (e) {
  finish(e);
}
