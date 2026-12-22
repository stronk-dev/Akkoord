// E33. Voor iemand anders printen. The band leader, at home the evening before the
// gig, prints the set and one song for a quiet member who reads from paper and
// never opens the app. The print dialogs have Voor wie with the band's members;
// that member's part (their usual part's staff, not the leader's), their key and
// capo (their own view; in a set the gig's key with their capo) and their paper
// (Letter, four holes) apply. The band's ink prints with the member's own layer
// (Mijn laag: theirs, the band reads it), never the leader's own layer or any
// private note. The set's cover carries the gig's times (arrival, soundcheck,
// each set and break from the draaiboek), in the reader's locale, for whoever
// it is printed for. The cover and the sheet's labels speak the language of
// whoever it is printed for (Henk reads English; Lena's own screen stays
// Dutch); the rest of the sheet is music. A change in the rows holds for this print only:
// neither person's account changes. No bandmates yet: no Voor wie. A failed load
// says so and prints for the leader.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two] = process.argv.slice(2);
const api = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:'${method}',headers:{'X-Akkoord':'1','Content-Type':'application/json'},
  body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});const t=await r.text();return {ok:r.ok,status:r.status,j:t?JSON.parse(t):null}`);
const shot = async (p, name) => { if (process.env.E2E_SHOTS) await p.shot(`${process.env.E2E_SHOTS}/printfor-${name}.png`) };
const staves = `
Bas:
G|-----|
D|-----|
A|-3---|
E|---3-|

Gitaar:
e|-0-1-|
B|-1---|
G|-0---|
D|-2---|
A|-3---|
E|-----|
`;
const wals = `Title: Wals\nKey: C\n\n[Couplet]\nC          G\nEen streep van krijt\nF          C\nop het bord van de zaal\n${staves}`;
const ronde = `Title: Ronde\nKey: C\n\n[Refrein]\nC          F\nRond en rond de tafel\nG          C\nde stoelen blijven staan\n${staves}`;
// What the print tree holds: page widths, the cover, chords per song, the staves per song, ink layers.
const printed = `const box=document.getElementById('print'), old=box.style.cssText;
  box.style.cssText='display:block;position:absolute;left:0;top:0';
  const out={pages:[], cover:box.querySelector('.ak-cover')?.textContent||'', songs:{}, ink:[], own:[]};
  let song='';
  for(const pg of box.querySelectorAll('.ak-page')){
    if(pg.classList.contains('ak-cover')||pg.classList.contains('ak-blank'))continue;
    out.pages.push(pg.style.width);
    song=pg.querySelector('.ak-t')?.textContent||song;
    const s=out.songs[song]??={chords:[], text:''};
    s.chords.push(...[...pg.querySelectorAll('.ak-c')].map(c=>c.dataset.c||c.textContent));
    s.text+=pg.textContent;
    for(const x of pg.querySelectorAll('svg.ak-ink path[data-id]'))out.ink.push({id:x.dataset.id,l:x.dataset.l,song});
    for(const x of pg.querySelectorAll('.ak-own'))out.own.push({text:x.textContent,song,w:x.querySelector('.ak-ko')?.offsetWidth||0});
  }
  box.style.cssText=old;return out`;
const bas = t => /Bas/.test(t), gitaar = t => /Gitaar/.test(t);

try {
  const L = await page(base), H = await page(base);
  await L.join(one, 'Lena');
  await L.size(1440, 900); await sleep(200);
  const lena = (await api(L, 'GET', '/api/me')).j.id;
  await api(L, 'PUT', '/api/planner/roles', { roles: ['gitaar'], usual: ['gitaar'] });
  const walsId = (await api(L, 'POST', '/api/songs', { body: wals })).j.id;
  const rondeId = (await api(L, 'POST', '/api/songs', { body: ronde })).j.id;
  await L.ev("localStorage.setItem('akkoord.songs.view',JSON.stringify({sheet:'screen',edit:false,prev:true}))");

  // Alone in the band: nobody else to print for, so no Voor wie.
  const openPaper = async () => {
    await L.go('/liedjes/' + walsId);
    await L.until("return !!document.getElementById('pLay')", 8000);
    if (await L.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await L.click('#pLay');
    await L.click('#pLayBar [data-lt=paper]');
    // The paper preview, not the screen sheet still on its way out (pt-sized pages).
    return L.until("return !!document.querySelector('#pLpPaper [data-ps=punch]')?.offsetWidth&&/pt$/.test(document.querySelector('#pages .ak-page')?.style.width||'')", 6000);
  };
  check(await openPaper(), 'Papier opens with the paper preview');
  await sleep(600);
  check(await L.ev("return document.querySelector('#pLpPaper [data-pwhorow]')?.hidden===true"), 'alone in the band: no Voor wie row');

  // Henk joins: he plays bass, reads Wals a whole tone up and Ronde with capo 3, and
  // once set up Letter with four holes and English. He never opens the app again.
  await H.join(two, 'Henk');
  const henk = (await api(H, 'GET', '/api/me')).j.id;
  await api(H, 'PUT', '/api/planner/roles', { roles: ['bas'], usual: ['bas'] });
  check((await api(H, 'PUT', `/api/songs/${walsId}/myview`, { semis: 2, capo: null })).ok, 'setup: Henk reads Wals a whole tone up');
  check((await api(H, 'PUT', `/api/songs/${rondeId}/myview`, { semis: 0, capo: 3 })).ok, 'setup: Henk plays Ronde with capo 3');
  const hs = (await api(H, 'GET', '/api/me/settings')).j;
  check((await api(H, 'PUT', '/api/me/settings', { rev: hs.rev, settings: { paper: 'letter', punch: '4', textSize: 'large', theme: 'dark', lang: 'en' } })).ok, 'setup: Henk prints on Letter with four holes, and reads English');
  // Ink: the band's cue, Lena's own mark, Henk's own mark.
  const putInk = (p, song, layer, sid, sec) => api(p, 'PUT', `/api/ink/${song}/${layer}`, { base: 0, strokes: [{ id: sid, tool: 'pen', color: '#c0392b', w: 0.12, s: sec, o: 0, k: '', p: [[1, 0.6], [8, 0.7]] }] });
  for (const [song, sec] of [[walsId, 'Couplet'], [rondeId, 'Refrein']]) {
    check((await putInk(L, song, 0, 'band' + song, sec)).ok && (await putInk(L, song, lena, 'lena' + song, sec)).ok && (await putInk(H, song, henk, 'henk' + song, sec)).ok,
      `setup: band, Lena's and Henk's own ink on song ${song}`);
    // Their private pen and own kanttekening (E85): theirs alone, on paper only for themselves.
    const rev = (await api(L, 'GET', `/api/songs/${song}`)).j.rev;
    for (const [p, who] of [[L, 'lena'], [H, 'henk']]) {
      check((await api(p, 'PUT', `/api/ink/${song}/private`, { base: 0, strokes: [{ id: who + 'priv' + song, tool: 'pen', color: '#2c7a7b', w: 0.12, s: sec, o: 0, k: '', p: [[2, 0.4], [6, 0.5]] }] })).ok
        && (await api(p, 'POST', `/api/margin/${song}`, { rev_id: rev, from: 3, to: 3, whole: true, text: who + '-eigen' })).ok, `setup: ${who}'s private pen and own note on song ${song}`);
    }
  }

  // 1. One song from Opmaak → Papier, for Henk.
  await L.ev("location.reload()"); await sleep(400);
  check(await openPaper(), 'Papier opens again after Henk joined');
  await L.click('#pLpPaper [data-pink][data-v=true]');
  const opts = await L.until("const s=document.querySelector('#pLpPaper select[data-pwho]');return s&&!s.closest('[data-pwhorow]').hidden&&s.options.length===2&&[...s.options].map(o=>o.textContent)", 6000);
  check(opts && opts[0] === 'Mij' && opts[1] === 'Henk', 'Voor wie lists me and Henk', opts);
  const mine = await L.ev("const pg=document.querySelector('#pages .ak-page');return {w:pg.style.width, chord:pg.querySelector('.ak-c')?.dataset.c, text:pg.textContent}");
  check(parseFloat(mine.w) !== 612 && mine.chord === 'C' && gitaar(mine.text) && !bas(mine.text), 'for me: my A4, the song key, my guitar staff', mine);
  await L.type('#pLpPaper select[data-pwho]', String(henk));
  const prev = await L.until(`const h=document.querySelector('#pLpPaper [data-pwhohint]');const pg=document.querySelector('#pages .ak-page');
    if(!h||h.hidden||!pg||parseFloat(pg.style.width)!==612)return;
    return {hint:h.textContent, w:pg.style.width, chord:pg.querySelector('.ak-c')?.dataset.c, text:pg.textContent, holes:pg.querySelectorAll('.ak-holes i').length,
      punch:document.querySelector('#pLpPaper [data-ps=punch].on')?.dataset.v, paper:document.querySelector('#pLpPaper [data-ps=paper].on')?.dataset.v, size:document.querySelector('#pLpPaper [data-pv=textSize]')?.textContent,
      info:pInfo.textContent, ink:[...document.querySelectorAll('#pages svg.ak-ink path[data-id]')].map(x=>x.dataset.l), own:document.querySelectorAll('#pages .ak-own').length, pen:document.querySelector('#pLpPaper [id$=inkPrint] small')?.textContent}`, 8000);
  check(prev && /Henk/.test(prev.hint) && /laag van Henk/.test(prev.hint) && /jouw laag/.test(prev.hint), 'the line under Voor wie says whose part, key and paper, and that the band\'s pen and Henk\'s own layer print, not mine', prev);
  check(prev && prev.paper === 'letter' && prev.punch === '4' && prev.size === 'Groot' && prev.holes === 4, 'the rows and the preview show Henk\'s paper: Letter, four holes, large', prev);
  check(prev && prev.chord === 'D' && bas(prev.text) && !gitaar(prev.text), 'the preview is Henk\'s: a whole tone up, his bass staff, not the guitar', prev);
  check(prev && /Voor Henk/.test(prev.info), 'the preview says it is for Henk (in my own Dutch)', prev && prev.info);
  check(prev && /Key [A-G]/.test(prev.text) && !/Toonsoort|getransponeerd/.test(prev.text) && /transposed/.test(prev.text), 'the preview\'s labels are in Henk\'s English: Key and transposed, not Toonsoort and getransponeerd', prev && prev.text);
  const theirs = ls => ls.includes('0') && ls.includes(String(henk)) && ls.every(l => l === '0' || l === String(henk));
  check(prev && theirs(prev.ink), 'the preview shows the band\'s ink and Henk\'s own layer, not mine', prev && prev.ink);
  check(prev && /band/.test(prev.pen) && /Henk/.test(prev.pen), 'Pen says the band\'s layer and Henk\'s print', prev && prev.pen);
  check(prev && prev.own === 0, 'E85: the preview for Henk has no own kanttekening, mine or his', prev && prev.own);
  await shot(L, 'papier-1440');
  // A change for this print only: Henk's account and mine stay as they were.
  const myAcct = await L.ev("return JSON.parse(localStorage.getItem('akkoord.settings')||'{}')");
  await L.click('#pLpPaper [data-ps=punch][data-v=none]');
  check(await L.until("return document.querySelector('#pLpPaper [data-ps=punch].on')?.dataset.v==='none'&&!document.querySelector('#pages .ak-holes i')"), 'a change in the rows shows at once for this print');
  await L.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#pLayBar [data-ly=print]').click()");
  const one1 = await L.until(`if(!window.__printed)return;${printed}`, 6000);
  const w1 = one1 && one1.songs.Wals;
  check(one1 && one1.pages.every(w => parseFloat(w) === 612) && w1 && w1.chords[0] === 'D' && bas(w1.text) && !gitaar(w1.text), 'Afdrukken prints Wals for Henk: Letter, his key, his bass staff', one1);
  check(w1 && /Key [A-G]/.test(w1.text) && !/Toonsoort|getransponeerd/.test(w1.text) && /transposed/.test(w1.text), 'the printed sheet\'s labels are in Henk\'s English', w1 && w1.text);
  check(await L.ev("return document.documentElement.lang") === 'nl' && /Afdrukken|Papier/.test(await L.ev("return document.getElementById('pLayBar').textContent")), 'my own screen stays Dutch');
  check(one1 && one1.ink.some(x => x.id === 'band' + walsId) && one1.ink.some(x => x.id === 'henk' + walsId) && !one1.ink.some(x => x.id === 'lena' + walsId), 'the band\'s ink and Henk\'s own layer print, never Lena\'s', one1 && one1.ink);
  check(one1 && one1.own.length === 0, 'E85: no own kanttekening on the print for Henk, mine or his', one1 && one1.own);
  check(await L.ev("return document.getElementById('pageRule')?.textContent") === '@page{size:letter portrait;margin:0}', '@page follows Henk\'s Letter');
  const henkAfter = (await api(H, 'GET', '/api/me/settings')).j.settings;
  check(henkAfter.punch === '4' && henkAfter.paper === 'letter', 'Henk\'s own settings are unchanged', henkAfter);
  check(JSON.stringify(await L.ev("return JSON.parse(localStorage.getItem('akkoord.settings')||'{}')")) === JSON.stringify(myAcct), 'my settings are unchanged', myAcct);
  // Back to me: my sheet, my ink layers.
  await L.type('#pLpPaper select[data-pwho]', '');
  const back = await L.until("const pg=document.querySelector('#pages .ak-page');if(!pg||parseFloat(pg.style.width)===612||!document.querySelector('#pLpPaper [data-pwhohint]').hidden)return;return {chord:pg.querySelector('.ak-c')?.dataset.c, ink:[...document.querySelectorAll('#pages svg.ak-ink path[data-id]')].map(x=>x.dataset.id)}", 6000);
  check(back && back.chord === 'C' && back.ink.includes('lena' + walsId), 'Mij again: my key and my own ink back', back);
  check(/Toonsoort [A-G]/.test(await L.ev("return document.querySelector('#pages .ak-page').textContent")), 'Mij again: the labels in my own Dutch');
  // On my own paper, with Pen on: my private strokes and my own kanttekening print, written out (E85).
  await L.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#pLayBar [data-ly=print]').click()");
  const me1 = await L.until(`if(!window.__printed)return;${printed}`, 6000);
  check(me1 && me1.ink.some(x => x.id === 'lenapriv' + walsId && x.l === '-1') && !me1.ink.some(x => x.id.startsWith('henkpriv')), 'E85: my own paper carries my private pen, never Henk\'s', me1 && me1.ink);
  check(me1 && me1.own.length === 1 && /lena-eigen/.test(me1.own[0].text) && me1.own[0].w > 40, 'E85: my own kanttekening prints on my own paper, written out', me1 && me1.own);
  check(me1 && !me1.own.some(x => /henk-eigen/.test(x.text)), 'E85: Henk\'s own kanttekening never prints on mine', me1 && me1.own);

  // A failed load says so and stays with me.
  await L.ev(`window.__f=window.fetch;window.fetch=(u,o)=>String(u).includes('/print')?Promise.resolve(new Response('{}',{status:500})):window.__f(u,o)`);
  await L.type('#pLpPaper select[data-pwho]', String(henk));
  const fail = await L.until("const t=document.getElementById('toast');return /lukte niet/.test(t.textContent)&&{toast:t.textContent, sel:document.querySelector('#pLpPaper select[data-pwho]').value}", 6000);
  check(fail && /Henk/.test(fail.toast) && fail.sel === '', 'a failed load says so and prints for me', fail);
  await L.ev("window.fetch=window.__f");

  // 2. The set for the binder, for Henk, at 1440 and 390. The set plays a gig in
  // ten days with a draaiboek: arrival, soundcheck, two sets around a break.
  const gigDay = await L.ev("const d=new Date(Date.now()+10*864e5);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')");
  const set = (await api(L, 'POST', '/api/setlists', { name: 'Zaal Noord', date: gigDay, place: 'Zaal Noord', items: [{ song: walsId }, { break: true, note: '15 min' }, { song: rondeId }] })).j.id;
  check((await api(L, 'POST', '/api/planner/events', { day: gigDay, part: 'avond', kind: 'optreden', state: 'bevestigd', start: '20:30', place: 'Zaal Noord', setlist: set,
    details: { load_in: '18:00', soundcheck: '18:45', set_start: '20:30', curfew: '23:00' } })).ok, 'setup: the gig with its draaiboek, linked to the set');
  // The cover's times: 18:00 Laden, 18:45 Soundcheck, Set 1 20:30, Pauze 20:34, Set 2 20:49 (songs without Duur count four minutes), Uiterlijk klaar 23:00.
  const timesEn = c => /18:00\s*Load-in/.test(c) && /18:45\s*Soundcheck/.test(c) && /20:30\s*Set 1/.test(c) && /20:34\s*Pause/.test(c) && /20:49\s*Set 2/.test(c) && /23:00\s*Curfew/.test(c) && !/Laden|Pauze|Uiterlijk/.test(c);
  const times = c => /18:00\s*Laden/.test(c) && /18:45\s*Soundcheck/.test(c) && /20:30\s*Set 1/.test(c) && /20:34\s*Pauze/.test(c) && /20:49\s*Set 2/.test(c) && /23:00\s*Uiterlijk klaar/.test(c);
  for (const [vw, vh] of [[1440, 900], [390, 844]]) {
    await L.size(vw, vh); await sleep(300);
    await L.go('/setlijsten/' + set);
    await L.until("return !!document.querySelector('#lMain [data-a=print]')", 8000);
    await L.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#lMain [data-a=print]').click()");
    const sel = await L.until("const s=document.querySelector('dialog[open] #setPaper select[data-pwho]');return s&&!s.closest('[data-pwhorow]').hidden&&s.options.length===2&&s.value===''", 6000);
    check(sel, `set ${vw}: the set print dialog has Voor wie, starting at me`);
    await L.type('dialog[open] #setPaper select[data-pwho]', String(henk));
    const dlg = await L.until("const h=document.querySelector('dialog[open] #setPaper [data-pwhohint]');if(!h||h.hidden)return;return {hint:h.textContent, paper:document.querySelector('dialog[open] #setPaper [data-ps=paper].on')?.dataset.v, punch:document.querySelector('dialog[open] #setPaper [data-ps=punch].on')?.dataset.v, mineNote:document.querySelector('dialog[open] #setPaper').parentElement.querySelector(':scope > .small')?.hidden}", 6000);
    check(dlg && /Henk/.test(dlg.hint) && dlg.paper === 'letter' && dlg.punch === '4', `set ${vw}: the dialog shows Henk's paper`, dlg);
    check(dlg && dlg.mineNote === true, `set ${vw}: the line about my own paper gives way to the line about Henk's`, dlg);
    await L.ev("document.querySelector('dialog[open] [data-pwhohint]').scrollIntoView({block:'center'})");
    await shot(L, `set-dialog-${vw}`);
    await L.click('dialog[open] .pri');
    const s = await L.until(`if(!window.__printed)return;${printed}`, 8000);
    check(s && /For Henk/.test(s.cover) && /capo 3/i.test(s.cover), `set ${vw}: the running order says, in Henk's English, it is for Henk, with his capo`, s && s.cover);
    check(s && s.pages.length && s.pages.every(w => parseFloat(w) === 612), `set ${vw}: every page on Henk's Letter`, s && s.pages);
    check(s && s.songs.Wals?.chords[0] === 'C' && s.songs.Ronde?.chords[0] === 'A', `set ${vw}: the gig's key for every song, with Henk's capo 3 shapes on Ronde`, s && s.songs);
    check(s && Object.values(s.songs).every(x => bas(x.text) && !gitaar(x.text)), `set ${vw}: Henk's bass staff on every song, not the guitar`, s && Object.keys(s.songs));
    check(s && theirs(s.ink.map(x => x.l)) && s.ink.some(x => x.id === 'henk' + rondeId), `set ${vw}: the band's ink and Henk's own layer, never Lena's`, s && s.ink);
    check(s && timesEn(s.cover), `set ${vw}: the cover gives the gig's times from the draaiboek, labelled in Henk's English`, s && s.cover);
    check(s && Object.values(s.songs).every(x => /Key /.test(x.text) && !/Toonsoort/.test(x.text)), `set ${vw}: the songs' labels in Henk's English`, s && Object.keys(s.songs));
    check(s && s.own.length === 0, `set ${vw}: E85: no own kanttekening on Henk's set, mine or his`, s && s.own);
  }
  // The next set print starts at me again: my paper, my staves, my own ink.
  await L.size(1440, 900); await sleep(300);
  await L.go('/setlijsten/' + set);
  await L.until("return !!document.querySelector('#lMain [data-a=print]')", 8000);
  await L.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#lMain [data-a=print]').click()");
  check(await L.until("const s=document.querySelector('dialog[open] #setPaper select[data-pwho]');return s&&s.value===''", 6000), 'the next set print starts at me');
  await L.click('dialog[open] .pri');
  const m = await L.until(`if(!window.__printed)return;${printed}`, 8000);
  check(m && !/Voor/.test(m.cover) && m.pages.every(w => parseFloat(w) !== 612) && m.songs.Ronde?.chords[0] === 'C' && Object.values(m.songs).every(x => gitaar(x.text) && !bas(x.text)) && m.ink.some(x => x.l === String(lena)),
    'for me: my paper, the band\'s key and capo, my guitar staff and my own ink', m);
  check(m && ['Wals', 'Ronde'].every(t => m.own.some(x => x.song === t && /lena-eigen/.test(x.text))) && !m.own.some(x => /henk-eigen/.test(x.text)) && m.ink.some(x => x.l === '-1'),
    'E85: my set print carries my own kanttekeningen and private pen on each song', m && { own: m.own, ink: m.ink });
  check(m && times(m.cover) && /Toonsoort/.test(m.songs.Wals?.text || ''), 'for me too: the cover gives the gig\'s times, in my own Dutch', m && m.cover);
  // A set without a gig has no times on its cover.
  const loose = (await api(L, 'POST', '/api/setlists', { name: 'Losse set', items: [{ song: walsId }] })).j.id;
  await L.go('/setlijsten/' + loose);
  await L.until("return !!document.querySelector('#lMain [data-a=print]')", 8000);
  await L.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#lMain [data-a=print]').click()");
  await L.until("return !!document.querySelector('dialog[open] #setPaper')", 6000);
  await L.click('dialog[open] .pri');
  const lz = await L.until(`if(!window.__printed)return;${printed}`, 8000);
  check(lz && /Losse set/.test(lz.cover) && !/Laden|Soundcheck|\d\d:\d\d/.test(lz.cover), 'a set without a gig: no times on the cover', lz && lz.cover);
  // Pen off: neither ink nor my own notes go on paper.
  await L.go('/setlijsten/' + set);
  await L.until("return !!document.querySelector('#lMain [data-a=print]')", 8000);
  await L.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#lMain [data-a=print]').click()");
  await L.until("return !!document.querySelector('dialog[open] #setPaper [data-pink][data-v=false]')", 6000);
  await L.click('dialog[open] #setPaper [data-pink][data-v=false]');
  await L.click('dialog[open] .pri');
  const off = await L.until(`if(!window.__printed)return;${printed}`, 8000);
  check(off && off.ink.length === 0 && off.own.length === 0, 'E85: with Pen off my set prints without ink or own notes', off && { own: off.own, ink: off.ink });

  // An own note on a line that runs to the edge, with no free margin beside it: on my
  // paper it is written below the line (or in the nearest free margin), never on top of
  // the line's chords or words, fully readable and on the page.
  const wide = 'C' + ' '.repeat(30) + 'G' + ' '.repeat(30) + 'Am' + ' '.repeat(30) + 'F' + ' '.repeat(30) + 'C';
  const lang = `Title: Lang\nKey: C\n\n[Couplet]\n${wide}\n${'la '.repeat(45).trim()}\nG\nkort\n\n[Slot]\nF          C\nen dan is het stil\n`;
  const langId = (await api(L, 'POST', '/api/songs', { body: lang })).j.id;
  const langRev = (await api(L, 'GET', `/api/songs/${langId}`)).j.rev;
  check((await api(L, 'POST', `/api/margin/${langId}`, { rev_id: langRev, from: 4, to: 4, whole: false, text: 'lena-lang: pas na de tweede keer rustig inzetten' })).ok, 'setup: my own note on the long line');
  await L.go('/liedjes/' + langId);
  await L.until("return !!document.getElementById('pLay')", 8000);
  if (await L.ev("return pLay.getAttribute('aria-expanded')!=='true'")) await L.click('#pLay');
  await L.click('#pLayBar [data-lt=paper]');
  await L.until("return !!document.querySelector('#pLpPaper [data-pink]')?.offsetWidth&&!!document.querySelector('#pages .ak-page')", 6000);
  await L.click('#pLpPaper [data-pink][data-v=true]');
  await L.ev("window.__printed=0;window.print=()=>{window.__printed++};document.getElementById('print').innerHTML='';document.querySelector('#pLayBar [data-ly=print]').click()");
  const full = await L.until(`if(!window.__printed)return;const box=document.getElementById('print'), old=box.style.cssText;
    box.style.cssText='display:block;position:absolute;left:0;top:0';
    const o=box.querySelector('.ak-own .ak-ko');if(!o){box.style.cssText=old;return {none:true}}
    const r=o.getBoundingClientRect(), pg=o.closest('.ak-page').getBoundingClientRect();
    const hit=[];
    for(const pa of box.querySelectorAll('.ak-page')){
      const w=document.createTreeWalker(pa,NodeFilter.SHOW_TEXT);
      for(let n=w.nextNode();n;n=w.nextNode()){
        if(n.parentElement.closest('.ak-own')||!n.textContent.trim())continue;
        const t=n.textContent,a=t.search(/\\S/),b=t.length-t.trimEnd().length;
        const rg=document.createRange();rg.setStart(n,a);rg.setEnd(n,t.length-b);
        for(const q of rg.getClientRects())if(q.right>r.left+1&&q.left<r.right-1&&q.bottom>r.top+1&&q.top<r.bottom-1)hit.push(t.trim().slice(0,12));
      }
    }
    const ly=[...box.querySelectorAll('.ak-ly')].find(x=>x.textContent.startsWith('la la'));
    const lb=ly?.getBoundingClientRect();
    const out={hit, onPage:r.left>=pg.left-1&&r.right<=pg.right+1&&r.top>=pg.top-1&&r.bottom<=pg.bottom+1, whole:o.scrollHeight<=o.clientHeight+1&&o.scrollWidth<=o.clientWidth+1,
      below:lb?r.top>=lb.bottom-1:null, text:o.textContent};
    box.style.cssText=old;return out`, 8000);
  check(full && !full.none && /lena-lang/.test(full.text), 'E85: the own note on a full line prints on my paper', full);
  check(full && full.hit && full.hit.length === 0, 'E85: an own note with no free margin covers none of the line\'s chords or words', full);
  check(full && full.below === true && full.onPage && full.whole, 'E85: it is written below the line, on the page, fully readable', full);
  finish();
} catch (e) { finish(e) }
