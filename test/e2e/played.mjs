// Browser test of Gespeeld from the recording (Planner gig/jam, 16 Dec):
// a gig in the planner with a recording tagged with three band songs and one
// unlinked segment "Superstition". The event's Gespeeld shows those four by
// itself, in recorded order, with the takes to play; a hand edit (one song
// out, a title added as a los nummer) sticks and "Terug naar opname" undoes
// it; "Maak er een liedje van"; stats count it; Toegift is gone. The songs
// played at the gig are Klaar by themselves (P0-24); a status set by hand
// shows a pen and its menu offers Weer vanzelf laten gaan.
// usage: node test/e2e/played.mjs <baseURL> <invite1> <invite2> [screenshot dir]
import { songMenu } from './song-actions.mjs';
import { brokenWords, clipped, wrapped } from './labels.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV1, INV2, SHOTS] = process.argv.slice(2);
const DAY = '2026-12-12';
const strip = `location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();return {status:r.status,j:t?JSON.parse(t):null}})()`;
// 48 s at 8 kHz mono: four tones of 8 s with quiet between.
const UPLOAD = (meta) => `
  const rate=8000, sec=48, n=rate*sec, data=new Int16Array(n);
  for(let i=0;i<n;i++){const t=i/rate,k=Math.floor(t/12),inSong=t%12>=1&&t%12<9;data[i]=inSong?Math.round(9000*Math.sin(2*Math.PI*(220+k*55)*t)):0}
  const b=new Uint8Array(44+data.byteLength),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+data.byteLength,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,data.byteLength,true);
  b.set(new Uint8Array(data.buffer),44);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  const rec=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({...${JSON.stringify(meta)},size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+rec.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+rec.id+'/complete',{method:'POST',headers:H});
  return rec.id;`;

try {
  const A = await newPage(BASE), B = await newPage(BASE);
  await A.join(INV1, 'Anna'); await B.join(INV2, 'Bas');
  await A.size(1280, 900); await B.size(1280, 900);
  await A.go('/liedjes');
  const mk = async t => (await A.ev(req('POST', '/api/songs', { body: `Title: ${t}\n\n[V]\nC G\n` }))).j.id;
  const een = await mk('Een'), twee = await mk('Twee'), drie = await mk('Drie'), vier = await mk('Vier');
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Café de Zon', items: [{ song: een }, { song: twee }, { song: drie }, { song: vier }] }))).j;
  const ev = (await A.ev(req('POST', '/api/planner/events', { day: DAY, part: 'avond', kind: 'optreden', place: 'Café de Zon', setlist: set.id }))).j;
  check(een && vier && set.id && ev.id, 'songs, setlist and gig made');

  // Anna's recording of the gig: Een, Twee, an unlinked "Superstition", Drie.
  const id = await A.ev(UPLOAD({ name: 'Optreden', day: DAY, part: 'avond', event: ev.id }));
  const ff = (await A.ev(req('GET', '/api/recordings/caps'))).j?.ffmpeg;
  const done = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();return r.state!=='uploading'&&(!${!!ff}||r.probed)&&r`, 30000);
  check(done && done.state === 'draft', 'recording uploaded', done && { state: done.state, probed: done.probed });
  const chapters = [
    { start: 1, end: 9, title: '', song: een }, { start: 13, end: 21, title: '', song: twee },
    { start: 25, end: 33, title: 'Superstition', omit: true }, { start: 37, end: 45, title: '', song: drie }];
  const put = await A.ev(req('PUT', `/api/recordings/${id}`, { name: 'Optreden', day: DAY, part: 'avond', event: ev.id, state: 'draft', duration: 48, rev: done.rev, chapters, skips: [] }));
  check(put.status === 200, 'chapters tagged', put.status);
  // Still Anna's own round: the band's Gespeeld knows nothing yet.
  check((await B.ev(req('GET', `/api/played?event=${ev.id}`))).j.length === 0, 'own round: not in the band\'s played log');

  let takes = {};
  if (ff) { // the three songs as takes (the server renders them)
    const pub = await A.ev(req('POST', `/api/recordings/${id}/publish`, { rev: put.j.rev }));
    check(pub.status === 200, 'three songs published', pub);
    const pubs = await A.until(`const r=await (await fetch('/api/recordings/${id}')).json();const p=(r.published||[]).filter(x=>x.take);return p.length===3&&p`, 60000);
    for (const p of pubs || []) takes[put.j.chapters.find(c => c.id === p.chapter).song] = p.take;
    check(Object.keys(takes).length === 3, 'takes made', pubs);
  } else console.log('note: server without ffmpeg, no takes to link');
  const cur = (await A.ev(req('GET', `/api/recordings/${id}`))).j;
  const sh = await A.ev(req('POST', `/api/recordings/${id}/share`, { band: true, rev: cur.rev }));
  check(sh.status === 200, 'whole recording shared with the band', sh.status);

  // ----- Bas opens the gig in the planner: Gespeeld is already filled -----
  await B.go('/planner/' + DAY.slice(0, 7));
  await B.until(`return !!document.querySelector('#plGrid .pday')`); await B.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  await B.click(`.pday[data-day="${DAY}"] .dn`);
  await B.until(`return !!document.querySelector('#inspB [data-afspraak="${ev.id}"]')`);
  await B.click(`#inspB [data-afspraak="${ev.id}"]`);
  await B.until(`return !!document.querySelector('#vAfspraak [data-fase=erna]')`);
  await B.click('#vAfspraak [data-fase=erna]');
  // K27 step 2: the one Afronden holds Gespeeld itself (no hop to the session's Afronden tab).
  await B.until(`return document.querySelector('#vAfspraak [data-b=afronden] [data-a=played][data-id="${ev.id}"]')`);
  // S56: the organiser reads the wrap-up at a desk; a narrow column wraps between words, never inside one.
  const whole = async open => { for (const w of [1221, 1280, 1440]) { await B.size(w, 900); await sleep(300);
    const bad = await B.ev(brokenWords('#afronden')); check(!bad.length, `Afronden: no word broken at ${w}${open ? ' beside the inspector' : ''}`, bad) } };
  await whole(false);
  // S56: a mouse click opens Gespeeld: focus moves to its title (for screen readers) without a ring;
  // opened with the keyboard, the ring shows.
  const ring = `const t=document.getElementById('inspT'),s=getComputedStyle(t);return {focus:document.activeElement===t,ring:s.outlineStyle!=='none'&&parseFloat(s.outlineWidth)>0}`;
  const s56shots = async tag => { if (!process.env.E2E_SHOTS) return;
    for (const [w, h] of [[1440, 900], [390, 844]]) for (const theme of ['light', 'dark']) {
      await B.size(w, h); await B.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(350);
      await B.ev(`document.querySelector('#afronden [data-wrap=kosten]')?.scrollIntoView({block:'center'})`); await sleep(150);
      await B.shot(`${process.env.E2E_SHOTS}/s56-${tag}-${w}-${theme}.png`);
    }
    await B.ev(`document.documentElement.dataset.theme='light'`); await B.size(1440, 900); await sleep(300) };
  const openBtn = `[data-a=played][data-id="${ev.id}"]`;
  // Opened without any pointer or key first (a script, as a link that opens the panel on load does): no ring.
  await B.click(openBtn);
  const byScript = await B.until(`const r=(()=>{${ring}})();return r.focus&&r`);
  check(byScript && !byScript.ring, 'Gespeeld opened without a key: focus on its title, no focus ring', byScript || await B.ev(ring));
  await B.click('#inspX');
  await B.until(`return document.getElementById('insp').hidden`);
  await B.ev(`document.querySelector('${openBtn}').scrollIntoView({block:'center'})`); await sleep(200);
  const at = await B.ev(`const r=document.querySelector('${openBtn}').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased']) await B.send('Input.dispatchMouseEvent', { type, x: at.x, y: at.y, button: 'left', buttons: type === 'mousePressed' ? 1 : 0, clickCount: 1 });
  const byMouse = await B.until(`const r=(()=>{${ring}})();return r.focus&&r`);
  check(byMouse && !byMouse.ring, 'Gespeeld opened by mouse: focus on its title, no focus ring', byMouse || await B.ev(ring));
  await whole(true);
  await s56shots('open');
  await B.click('#inspX');
  await B.until(`return document.getElementById('insp').hidden`);
  await s56shots('card');
  await B.ev(`document.querySelector('${openBtn}').focus()`);
  for (const type of ['keyDown', 'keyUp']) await B.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) });
  const byKey = await B.until(`const r=(()=>{${ring}})();return r.focus&&r`);
  check(byKey && byKey.ring, 'Gespeeld opened with the keyboard: focus on its title with the ring', byKey || await B.ev(ring));
  await B.size(1280, 900);
  const titles = `return [...document.querySelectorAll('#pfItems li .pft')].map(e=>e.childNodes[0].textContent.trim()).join('|')`;
  check(await B.until(`${titles.replace('return ', 'return (')})==='Een|Twee|Superstition|Drie'`), 'Gespeeld fills itself from the recording, in recorded order', await B.ev(titles));
  check(await B.ev(`return !!document.querySelector('.pfsrc[data-src=auto]')`), 'marked "Uit de opname"');
  check(await B.ev(`return document.querySelector('#pfItems li:nth-child(3) .pfbadge')?.textContent==='los nummer'&&!!document.querySelector('#pfItems li:nth-child(3) [data-a=adopt]')`), 'the unlinked segment is a los nummer with "Maak er een liedje van"');
  // S57: after the gig the organiser goes through Gespeeld on the phone and turns the loose cover into a
  // band song with one tap: the badge stays on one line and the action is whole and a 44 px target.
  const losRow = '#pfItems li.los';
  const losWhole = `const li=document.querySelector('${losRow}'),b=li?.querySelector('.pfbadge'),a=li?.querySelector('[data-a=adopt]');if(!b||!a)return ['no los row'];
    const out=[],lines=e=>{const w=document.createTreeWalker(e,NodeFilter.SHOW_TEXT),tops=new Set();let n;while((n=w.nextNode())){if(!n.textContent.trim())continue;const r=document.createRange();r.selectNodeContents(n);for(const x of r.getClientRects())if(x.width>0)tops.add(Math.round(x.top))}return tops.size};
    if(lines(b)!==1)out.push('badge on '+lines(b)+' lines');
    const t=document.createRange();t.selectNodeContents(a);const tr=t.getBoundingClientRect(),ar=a.getBoundingClientRect(),lr=li.getBoundingClientRect();
    for(let e=a.parentElement;e&&e!==li.parentElement;e=e.parentElement){const r=e.getBoundingClientRect();if(getComputedStyle(e).overflowX!=='visible'&&(tr.right>r.right+1||tr.left<r.left-1))out.push('action cut by '+(e.className||e.tagName)+' ('+Math.round(r.right-tr.left)+' of '+Math.round(tr.width)+' px shown)')}
    if(tr.right>Math.min(ar.right,lr.right,innerWidth)+1)out.push('action text runs past its row ('+Math.round(tr.right)+'>'+Math.round(Math.min(ar.right,lr.right))+')');
    if(lines(a)!==1)out.push('action on '+lines(a)+' lines');
    if(ar.height<44-0.5)out.push('action '+Math.round(ar.height)+' px tall');
    return out`;
  for (const [w, h] of [[390, 844], [360, 780]]) {
    await B.size(w, h); await sleep(400);
    const bad = [...await B.ev(losWhole), ...await B.ev(clipped(losRow)), ...await B.ev(wrapped(losRow)), ...await B.ev(brokenWords(losRow))];
    check(!bad.length, `Gespeeld at ${w}: the los nummer badge on one line, "Maak er een liedje van" whole and 44 px`, bad);
  }
  if (process.env.E2E_SHOTS) for (const [w, h] of [[390, 844], [360, 780], [1440, 900]]) for (const theme of ['light', 'dark']) {
    await B.size(w, h); await B.ev(`document.documentElement.dataset.theme='${theme}'`); await sleep(350);
    await B.ev(`document.querySelector('${losRow}')?.scrollIntoView({block:'center'})`); await sleep(150);
    await B.shot(`${process.env.E2E_SHOTS}/s57-los-${w}-${theme}.png`);
  }
  await B.ev(`document.documentElement.dataset.theme='light'`);
  await B.size(1280, 900); await sleep(300);
  check(await B.ev(`return [...document.querySelectorAll('.pfnot li .pft')].map(e=>e.textContent).join('|')==='Vier'`), 'the setlist song not played is shown greyed as niet gespeeld');
  check(await B.ev(`const t=document.querySelector('.pfev')?.textContent||'';return t.includes('Optreden')&&t.includes('Café de Zon')&&t.includes('12 december 2026')&&!document.querySelector('#pfForm input[type=date]')`), 'date, place and kind come from the event');
  check(!(await B.ev(`return /toegift/i.test(document.getElementById('inspB').innerHTML)`)), 'no Toegift in the form');
  if (ff) {
    check(await B.ev(`return [...document.querySelectorAll('#pfItems li')].map(l=>l.querySelector('[data-a=play]')?'p':'-').join('')==='pp-p'`), 'a play button on each song with a take');
    check(await B.ev(`return document.querySelector('#pfItems li:first-child .pft a')?.getAttribute('href')==='/opnames/${takes[een]}'`), 'the song links to its take');
    await B.click('#pfItems li:nth-child(2) [data-a=play]');
    check(await B.until(`const a=document.getElementById('recAudio');return a&&a.src.includes('/${takes[twee]}/')&&!document.getElementById('recMini').hidden`, 8000), 'play: the take of that song in the mini player',
      await B.ev(`return [document.getElementById('recAudio')?.src, document.getElementById('recMini')?.hidden, document.getElementById('toast')?.textContent]`));
  }
  if (SHOTS) await B.shot(SHOTS + '/after-gespeeld-auto.png');

  // ----- a hand edit: Twee was not played after all, "Valerie" was -----
  await B.click('#pfItems li:nth-child(2) [data-a=rm]');
  check(await B.until(`return !!document.querySelector('.pfsrc[data-src=hand]')&&!!document.querySelector('[data-a=reset]')`), 'removing a song marks it "Aangepast" with "Terug naar opname"');
  await B.ev(`const i=document.getElementById('pfAdd');i.focus();i.value='Valerie';i.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await B.until(`return [...document.querySelectorAll('#pfSug [data-sug]')].some(b=>b.textContent.includes('‘Valerie’ toevoegen'))`), 'typing a title offers "‘Valerie’ toevoegen (los nummer)"');
  if (SHOTS) await B.shot(SHOTS + '/after-gespeeld-add.png');
  await B.ev(`const i=document.getElementById('pfAdd');i.value='twe';i.dispatchEvent(new Event('input',{bubbles:true}))`);
  check(await B.until(`const s=[...document.querySelectorAll('#pfSug [data-sug]')].map(b=>b.textContent);return s[0]==='Twee'&&s[1].includes('‘twe’ toevoegen')`), 'and band songs that match first');
  await B.ev(`const i=document.getElementById('pfAdd');i.value='Valerie';i.dispatchEvent(new Event('input',{bubbles:true}))`);
  await B.ev(`[...document.querySelectorAll('#pfSug [data-sug]')].find(b=>b.textContent.includes('Valerie')).click()`);
  check(await B.until(`${titles.replace('return ', 'return (')})==='Een|Superstition|Drie|Valerie'`), 'the list after the edit', await B.ev(titles));
  const hand = await B.until(`const l=await (await fetch('/api/played?event=${ev.id}')).json();return l[0]&&!l[0].auto&&l[0].items.length===4&&l[0]`);
  check(hand && hand.items[3].song === 0 && hand.items[3].title === 'Valerie', 'saved at once, by hand, Valerie by title only', hand && hand.items);
  check(await B.ev(`return [...document.querySelectorAll('.pfnot li .pft')].map(e=>e.textContent).join('|')==='Twee|Vier'`), 'Twee now under niet gespeeld');
  if (SHOTS) await B.shot(SHOTS + '/after-gespeeld-edited.png');

  // Stats count the los nummer as a one-off by its title.
  await B.go('/band/statistiek');
  check(await B.until(`const s=document.getElementById('bStats');return s&&[...s.querySelectorAll('.stlist li')].some(l=>l.textContent.includes('Valerie')&&l.textContent.includes('los nummer'))`), 'stats: Valerie counted as a los nummer');
  check(await B.ev(`const l=document.querySelectorAll('#bStats .stlog li');return l.length===1&&l[0].textContent.includes('4 liedjes')`), 'stats: the gig in the log');
  check(!(await B.ev(`return /toegift/i.test(document.getElementById('bStats').innerHTML)`)), 'no Toegift on the stats page');
  // The Kroniek: a timeline per year with the gig as a milestone, and the band's months as two sparklines.
  await B.go('/band#kroniek');
  const kron = await B.until(`const k=document.getElementById('bKron');const g=k?.querySelector('.ktimeline li[data-milestone][data-kind=gig]');const s=[...(k?.querySelectorAll('.ksparks svg.spark')??[])].map(x=>x.getAttribute('aria-label'));return g&&s.length===2&&{gig:g.textContent.replace(/\\s+/g,' '),icon:!!g.querySelector('.kdot .ic'),s}`);
  check(kron && kron.gig.includes('Eerste optreden in Café de Zon') && kron.icon && kron.s[0].startsWith('Optredens per maand: ') && kron.s[1].startsWith('Repetities per maand: '), 'kroniek: the first gig a milestone on the timeline, gigs and rehearsals per month', kron);
  if (process.env.E2E_SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) { await B.size(w, h); await sleep(400); await B.ev(`document.querySelector('#kroniek')?.scrollIntoView({block:'start'})`); await sleep(250); await B.shot(`${process.env.E2E_SHOTS}/u66-kroniek-${w}.png`) }
  await B.size(1280, 900);
  // A rehearsal with three run-throughs of Twee (as a recording with three tagged takes fills it):
  // Meest gespeeld counts every run-through, and says on how many nights.
  const P = { song: 0, title: 'Probeerlied' };
  const reh = await B.ev(req('POST', '/api/played', { day: '2026-12-01', kind: 'repetitie', items: [P, { song: een }, P, P] }));
  const reh2 = await B.ev(req('POST', '/api/played', { day: '2026-12-03', kind: 'repetitie', items: [P] }));
  check(reh.status === 201 && reh2.status === 201, 'two rehearsals: Probeerlied three times, then once', [reh.status, reh2.status]);
  await B.go('/band/statistiek');
  const tw = await B.until(`const li=[...document.querySelectorAll('#bStats .stlist li')].find(l=>l.textContent.includes('Probeerlied'));return li&&li.textContent.replace(/\\s+/g,' ')`);
  check(tw && /4×/.test(tw) && /op 2 avonden/.test(tw), 'stats: Meest gespeeld counts each run-through (4×, op 2 avonden)', tw);
  await B.ev(req('DELETE', `/api/played/${reh.j.id}`)); await B.ev(req('DELETE', `/api/played/${reh2.j.id}`));

  // Liedjes (U56): each row says how often and when the band played it, its takes, and "lang niet gespeeld" after three months.
  const old = await B.ev(req('POST', '/api/played', { day: '2026-06-01', kind: 'optreden', items: [{ song: vier }] }));
  await B.go('/liedjes');
  const row = t => `return [...document.querySelectorAll('#sList li button[data-k]')].find(b=>b.querySelector('b')?.textContent==='${t}')?.querySelector('.sl-meta')?.textContent||''`;
  check(await B.until(`const t=(${row('Een').replace('return ', '')});return /laatst 12 dec/.test(t)&&document.querySelector('#sList [data-k="b${een}"] .sl-played [title]')?.title.includes('1× gespeeld · 12 dec')&&t.includes('Klaar')&&(${!ff}||/1 take/.test(t))`), 'Liedjes row: status word (Klaar by itself: played at a gig), 1× gespeeld · 12 dec and the take', await B.ev(row('Een')));
  check(await B.until(`return (${row('Vier').replace('return ', '')}).includes('lang niet gespeeld')`), 'Liedjes row: lang niet gespeeld after three months', await B.ev(row('Vier')));
  // P0-24: the status works itself out. Een and Drie were played at the gig (the log says so): Klaar
  // without anyone setting it. Twee was on the gig's set, but the log (edited by hand) says it was
  // not played: still Uitzoeken. Nothing marks them as set by hand.
  check(await B.until(`return ${['Een','Drie'].map(t=>`(${row(t).replace('return ', '')}).includes('Klaar')`).join('&&')}&&(${row('Twee').replace('return ', '')}).includes('Uitzoeken')&&!document.querySelector('#sList .stw[data-manual]')`),
    'derived status: Een and Drie Klaar (played at the gig), Twee Uitzoeken (on the set, not played); none marked as by hand', await B.ev(`return [${['Een','Twee','Drie'].map(t=>row(t).replace('return ', '')).join(',')}]`));
  // The status changes from the row's ⋯ (Status first); the word on the row is a quiet label (S53).
  const stw = `#sList [data-k="b${een}"] .stw`, rowMenu = `#sList [data-song-menu="${een}"]`;
  const menuLine = `return document.querySelector('.pop .ctxi .mi-l')?.textContent||''`;
  const closeMenu = () => B.ev(`(document.querySelector('.pop')||document).dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await B.click(rowMenu);
  check(/^Vanzelf: gespeeld op za 12 dec/.test(await B.until(menuLine)) && !(await B.ev(`return !!document.querySelector('.pop [data-a=status-auto]')`)), 'the status menu says where Klaar comes from, and offers no way back (it is not by hand)', await B.ev(menuLine));
  // A choice by hand overrides the facts and shows as manual; Weer vanzelf hands it back.
  await B.ev(`[...document.querySelectorAll('.pop [role=menuitemradio],.pop [role=menuitem]')].find(b=>b.dataset.status==='uitzoeken'||/^Uitzoeken/.test(b.textContent)).click()`);
  check(await B.until(`const e=document.querySelector('${stw}');return e?.dataset.st==='uitzoeken'&&e.dataset.manual==='1'&&!!e.querySelector('.stman')`), 'by hand: Een on Uitzoeken, with a pen on the row');
  const manual = await B.ev(`return (await (await fetch('/api/songs/${een}')).json()).status_from`);
  check(manual?.kind === 'manual' && manual.by === 'Bas' && manual.auto === 'klaar' && manual.from === 'gig', 'the API says who set it by hand and what the facts give', manual);
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await B.size(w, h); await sleep(300);
    if (w === 390 && await B.ev(`return !!document.querySelector('#vSongs .objback')?.offsetWidth`)) await B.click('#vSongs .objback');
    await B.until(`return !!document.querySelector('${stw}')?.checkVisibility()`);
    await B.click(rowMenu);
    const m = await B.until(`const l=document.querySelector('.pop .ctxi .mi-l')?.textContent||'',a=document.querySelector('.pop [data-a=status-auto]');if(!a)return false;const r=a.getBoundingClientRect();return {line:l,auto:a.textContent,fits:r.width>0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1}`);
    check(m && /^Met de hand gezet door Bas/.test(m.line) && /Weer vanzelf laten gaan/.test(m.auto) && /Wordt Klaar: gespeeld op za 12 dec/.test(m.auto) && m.fits, `the menu at ${w}: by hand, by whom, and Weer vanzelf with what it gives`, m);
    if (process.env.E2E_SHOTS) await B.shot(process.env.E2E_SHOTS + '/played-status-manual-' + w + '.png');
    if (w === 1440) await closeMenu(); else await B.click('.pop [data-a=status-auto]');
    await sleep(200);
  }
  check(await B.until(`const e=document.querySelector('${stw}');return e?.dataset.st==='klaar'&&!e.dataset.manual&&!e.querySelector('.stman')`), 'Weer vanzelf: Klaar again, the pen gone');
  check(await B.until(`return /Status gaat weer vanzelf: Klaar/.test(document.getElementById('toast')?.textContent||'')`), 'Weer vanzelf says what it is now');
  await B.size(1280, 900);
  for (const [w,h] of [[390,844],[1440,900]]) {
    await B.size(w,h);
    // Shrinking a desktop reader leaves the song open. Return to the visible
    // library before measuring its rows on a phone.
    if (w === 390 && await B.ev(`return !!document.querySelector('#vSongs .objback')?.offsetWidth`))
      await B.click('#vSongs .objback');
    const rhythm=await B.until(`const row=document.querySelector('#sList [data-k="b${een}"]'), svg=row?.querySelector('.sl-rhythm');
      if(!svg?.checkVisibility())return false;
      const r=svg.getBoundingClientRect(), box=row.getBoundingClientRect();
      return {label:svg.getAttribute('aria-label'),inside:r.left>=box.left&&r.right<=box.right+1,plain:!svg.closest('.sl-played').querySelector('[tabindex],button,a'),hits:svg.querySelectorAll('ellipse').length}`);
    check(rhythm&&rhythm.inside&&rhythm.plain&&rhythm.hits===1&&rhythm.label.includes('1 van de laatste 2 avonden')&&rhythm.label.includes('1 keer op een optreden'),'rhythm: one accent and one rest on the row, no extra control at '+w,rhythm);
    if(process.env.E2E_SHOTS)await B.shot(process.env.E2E_SHOTS+'/played-rhythm-'+w+'.png');
  }
  await B.go('/liedjes/' + een);
  await B.until(`return document.getElementById('sTitle')?.textContent.trim()`);
  await songMenu(B);
  check(await B.until(`return document.querySelector('.pop [data-a=played]')?.textContent.includes('1×')`), 'song menu shows the played count');
  await B.click('.pop [data-a=played]');
  check(await B.until(`return document.querySelector('#insp [data-played] .pfcount')?.textContent.includes('1× gespeeld')`), 'the played action opens the history');
  await B.ev(`document.getElementById('inspX')?.click()`);
  await B.ev(req('DELETE', `/api/played/${old.j.id}`));

  // ----- Terug naar opname -----
  await B.go('/planner/' + DAY.slice(0, 7));
  await B.until(`return !!document.querySelector('#plGrid .pday')`); await B.ev(`document.querySelector('#plGrid [data-a=gone][aria-expanded=false]')?.click()`); // G24: past weeks of this month fold
  await B.click(`.pday[data-day="${DAY}"] .dn`);
  await B.until(`return !!document.querySelector('#inspB [data-afspraak="${ev.id}"]')`);
  await B.click(`#inspB [data-afspraak="${ev.id}"]`);
  await B.until(`return !!document.querySelector('#vAfspraak [data-fase=erna]')`);
  await B.click('#vAfspraak [data-fase=erna]');
  // K27 step 2: the one Afronden holds Gespeeld itself (no hop to the session's Afronden tab).
  await B.until(`return document.querySelector('#vAfspraak [data-b=afronden] [data-a=played][data-id="${ev.id}"]')`);
  await B.click(`[data-a=played][data-id="${ev.id}"]`);
  await B.until(`return document.querySelector('[data-a=reset]')`);
  await B.click('[data-a=reset]');
  check(await B.until(`return !!document.querySelector('.pfsrc[data-src=auto]')&&(${titles.replace('return ', '')})==='Een|Twee|Superstition|Drie'`), 'Terug naar opname: the recording\'s list again', await B.ev(titles));

  // ----- Maak er een liedje van -----
  await B.click('#pfItems li:nth-child(3) [data-a=adopt]');
  // Adopting makes the song, then links the log's row to it: wait for the link, not only the song.
  const sup = await B.until(`const l=await (await fetch('/api/songs')).json();const s=l.find(s=>s.title==='Superstition');return s&&s.status==='klaar'?s:false`) || await B.ev(`const l=await (await fetch('/api/songs')).json();return l.find(s=>s.title==='Superstition')`);
  // Made from a gig's log: played at a gig, so its status works itself out to Klaar (P0-24).
  check(sup && sup.status === 'klaar' && sup.status_from?.kind === 'gig', 'Superstition is a band song now (Klaar: played at the gig)', sup);
  check(await B.until(`const a=document.querySelector('#pfItems li:nth-child(3) .pft a');return a&&!document.querySelector('#pfItems li:nth-child(3) .pfbadge')&&a.getAttribute('href')==='/liedjes/${sup?.id}'`), 'the entry links the new song');
  const after = (await B.ev(req('GET', `/api/played?event=${ev.id}`))).j[0];
  check(after?.auto && after.items[2].song === sup?.id, 'still from the recording', after);

  // Retagging the recording updates the night by itself (Drie unlinked).
  const r2 = (await A.ev(req('GET', `/api/recordings/${id}`))).j;
  const ch2 = r2.chapters.map(c => c.song === drie ? { ...c, song: undefined, title: 'Nummer' } : c);
  check((await A.ev(req('PUT', `/api/recordings/${id}`, { name: r2.name, day: DAY, part: 'avond', event: ev.id, state: r2.state, duration: r2.duration, rev: r2.rev, chapters: ch2, skips: r2.skips }))).status === 200, 'Drie untagged in the recording');
  await B.pull();
  check(await B.until(`return (${titles.replace('return ', '')})==='Een|Twee|Superstition'`, 8000), 'the open Gespeeld follows the retag', await B.ev(titles));
  if (SHOTS) { await B.size(390, 844); await sleep(400); await B.shot(SHOTS + '/after-gespeeld-mobile.png'); await B.size(1280, 900) }
  check(!(await B.ev(`return /toegift/i.test(await (await fetch(document.querySelector('script[src*="app"]').src)).text())`)), 'no Toegift anywhere in the app');
  // Review completed rehearsal items against the actual, edited log. Two
  // passes of Een and a loose title stay on the same evening, in order.
  const day = '2026-11-29';
  const event = (await A.ev(req('POST', '/api/planner/events', { day, kind: 'repetitie', part: 'avond', place: 'Studio West', setlist: set.id }))).j;
  const items = [{id:'a',song:een,done:true},{id:'b',song:twee,section:'Bridge',done:true},
    {id:'c',song:twee,done:true},{id:'d',song:drie},{id:'e',song:vier,done:true,moved:2},{id:'f',topic:'Pauze',done:true}];
  const agPath = '/api/agenda/' + event.id;
  const ag = await A.ev(req('PUT', agPath, { items }));
  const existing = (await A.ev(req('POST', '/api/played', {day, kind:'repetitie', event:event.id, note:'Tweede ronde',
    items:[{song:een},{song:een},{title:'Toonladder'}]}))).j;
  check(ag.status===200 && existing.items.length===3,'rehearsal has agenda work and actual plays');
  await B.go('/repetitie/' + event.id);
  const reviewBtn = '#rSum [data-a=reconcile]', pick = '#rehReview select[data-song="'+twee+'"]';
  await B.until(`return document.querySelector('${reviewBtn}')`);
  await B.ev("document.getElementById('rSum').open=true");
  await B.click(reviewBtn);
  check(await B.until(`const root=document.querySelector('#rehReview');return root?.querySelectorAll('select').length===1
    &&root.querySelector('[data-save]').disabled&&root.textContent.includes('2× in Gespeeld')
    &&root.textContent.includes('Bridge')&&root.querySelectorAll('ol li').length===3`),
    'review protects repeats and ignores open, moved and topic items');
  await B.type(pick, '1');
  check(await B.until(`return document.querySelector('#rehReview [role=status]')?.textContent.includes('4×')`),'adding one play is an explicit choice');
  for(const [w,h] of [[1440,900],[390,844]]){
    await B.size(w,h); await sleep(220);
    check(await B.ev(`const r=document.getElementById('rehReview'),a=r.querySelector('[data-save]').getBoundingClientRect();
      return r.scrollWidth<=r.clientWidth+1&&a.left>=0&&a.right<=innerWidth+1&&document.getElementById('inspX').getBoundingClientRect().top>=0`),
      'review fits '+w);
    if(process.env.REVIEW_SHOTS)await B.shot(process.env.REVIEW_SHOTS+'/review-'+w+'.png');
  }
  await A.ev(req('PUT',agPath,{ rev:ag.j.rev,items:[...items,{id:'g',topic:'Nieuwe vraag'}] }));
  await B.click('#rehReview [data-save]');
  check(await B.until(`return document.querySelector('#rehReview [role=alert]')?.textContent.includes('veranderd')`),'stale review needs an explicit fresh choice');
  await B.click('#rehReview button');
  check(await B.until(`return document.querySelector('${pick}')?.value==='0'`),'new review starts at zero');
  await B.type(pick,'1');
  await B.click('#rehReview [data-save]');
  check(await B.until(`${titles.replace('return ', 'return (')})==='Een|Een|Toonladder|Twee'`),'review opens the actual entry with one extra play');
  const log = (await A.ev(req('GET','/api/played?event='+event.id))).j;
  check(log.length===1 && log[0].id===existing.id && log[0].note==='Tweede ronde' && log[0].items.length===4,'one evening, earlier notes and repeats survive');
  const second = '#pfItems li:nth-child(2) [data-a=detail]';
  await B.click(second);
  await B.type('#pfDetail textarea', 'Strakke inzet');
  check(!await B.ev(`return !!document.querySelector('#pfDetail [name=energy]')`),'the editor has no energy field');
  await B.type('#pfDetail [name=segue]', 'door');
  for(const [w,h] of [[1440,900],[390,844]]){
    await B.size(w,h); await sleep(220);
    check(await B.ev(`const d=document.getElementById('pfDetail'), f=d.querySelector('form');
      return d.open && d.scrollWidth<=d.clientWidth+1 && f.scrollWidth<=f.clientWidth+1 && [...d.querySelectorAll('button')].every(b=>{
        const r=b.getBoundingClientRect();return r.top>=0&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1
      })`),'performance editor fits '+w);
    if(process.env.E2E_SHOTS)await B.shot(process.env.E2E_SHOTS+'/played-detail-'+w+'.png');
  }
  await B.click('#pfDetail [type=submit]');
  check(await B.until(`return document.querySelector('#pfItems li:nth-child(2) .pfObservation')?.textContent==='Door naar Toonladder · Strakke inzet'`),'review notes the specific play with its next song');
  const played=(await A.ev(req('GET','/api/played?event='+event.id))).j[0];
  check(played.items.filter(i=>i.performance).length===1 && played.items[1].performance?.note==='Strakke inzet' &&
    !('energy' in played.items[1].performance) && played.items[1].performance.segue==='door' && played.note==='Tweede ronde',
    'another member sees the observation only on the second repeat');
  await B.size(1440,900);
  await B.click('#inspX');
  await B.ev("document.getElementById('rSum').open=true");
  await B.click(reviewBtn);
  check(await B.until(`return document.querySelector('${pick}')?.options.length===2 && document.querySelector('#rehReview [data-save]').disabled`),'repeat review offers only the remaining missing play and defaults to no change');
  // ----- S55: a song skipped tonight on Podium is not proposed as played -----
  // Tonight's gig (the session day: until 04:00 still the evening before) with a set of three.
  // Anna runs the set on Podium and skips Overslag with Overslaan; afterwards
  // Zoals de setlijst logs Opener and Afsluiter, and Gespeeld keeps Overslag one tap away.
  const tonight = await A.ev(`const n=new Date(),d=new Date(n.getFullYear(),n.getMonth(),n.getDate()-(n.getHours()<4?1:0),12);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')`);
  const op = await mk('Opener'), ov = await mk('Overslag'), af = await mk('Afsluiter');
  const kroeg = (await A.ev(req('POST', '/api/setlists', { name: 'Kroeg vanavond', items: [{ song: op }, { song: ov }, { song: af }] }))).j;
  const gig = (await A.ev(req('POST', '/api/planner/events', { day: tonight, part: 'avond', kind: 'optreden', place: 'Kroeg', setlist: kroeg.id }))).j;
  check(kroeg.id && gig.id, 'S55: tonight\'s gig with its set', { kroeg, gig, tonight });
  await A.size(1440, 900);
  await A.ev("localStorage.removeItem('akkoord.stage.auto')");
  await A.go('/setlijsten/' + kroeg.id);
  await A.until("return !!document.querySelector('#lMain [data-a=playall]')");
  await A.click('#lMain [data-a=playall]');
  check(await A.until("return !stage.hidden&&stageQ.textContent.startsWith('1/')&&stageNextTitle.textContent==='Overslag'"), 'S55: the set runs on Podium, Overslag next');
  if (await A.ev("return document.getElementById('stageMore').offsetWidth>0")) await A.click('#stageMore');
  else await A.click('#stageSwap .swbtn');
  await A.until("const s=document.querySelector('#stageSwap [data-sw=skip]');return !!s&&s.offsetHeight>0");
  await A.click('#stageSwap [data-sw=skip]');
  check(await A.until("return stageNextTitle.textContent==='Afsluiter'"), 'S55: Overslaan skips Overslag for tonight');
  check(await A.until(`const r=await fetch('/api/setlists/${kroeg.id}/skips?day=${tonight}');if(!r.ok)return false;const j=await r.json();return j.songs?.length===1&&j.songs[0]===${ov}`, 8000), 'S55: the skip reached the band (the set itself unchanged)',
    await A.ev(`return (await fetch('/api/setlists/${kroeg.id}/skips?day=${tonight}')).status`));
  await A.click('#stageX');

  // Afterwards, on Bas's phone: Afronden's Zoals de setlijst leaves Overslag out.
  await B.size(390, 844);
  await B.go(`/afspraak/${gig.id}?fase=erna`);
  check(await B.until(`return !!document.querySelector('#vAfspraak #rnPlayed [data-a=asset]')`), 'S55: Afronden offers Zoals de setlijst');
  await B.click('#vAfspraak #rnPlayed [data-a=asset]');
  const logged = await B.until(`const l=await (await fetch('/api/played?event=${gig.id}')).json();return l[0]&&l[0].items.map(i=>i.title).join('|')`);
  check(logged === 'Opener|Afsluiter', 'S55: Zoals de setlijst logs the set without the song skipped tonight', logged);
  check(await B.until(`return /overgeslagen/i.test(document.getElementById('toast')?.textContent||'')`), 'S55: the toast says what was skipped', await B.text('#toast'));
  // Gespeeld: Overslag under the set's songs not played, marked as skipped, one tap to add back.
  await B.until(`return !!document.querySelector('#vAfspraak [data-a=played][data-id="${gig.id}"]')`);
  await B.click(`#vAfspraak [data-a=played][data-id="${gig.id}"]`);
  check(await B.until(`${titles.replace('return ', 'return (')})==='Opener|Afsluiter'`), 'S55: Gespeeld lists Opener and Afsluiter', await B.ev(titles));
  const skipRow = `#pfForm .pfnot li[data-song="${ov}"]`;
  check(await B.until(`const l=document.querySelector('${skipRow}');return !!l&&/overgeslagen/.test(l.textContent)&&!!l.querySelector('[data-a=addplan]')`), 'S55: Overslag shows as overgeslagen, with + to add it back',
    await B.ev(`return document.querySelector('#pfForm .pfnot')?.textContent`));
  check(await B.ev(`const l=document.querySelector('${skipRow}');l.scrollIntoView({block:'center'});const b=l.querySelector('[data-a=addplan]').getBoundingClientRect(),hit=document.elementFromPoint(b.left+b.width/2,b.top+b.height/2);return b.width>0&&b.right<=innerWidth+1&&!!hit?.closest('[data-a=addplan]')`), 'S55: the add-back button can be tapped at 390');
  if (process.env.E2E_SHOTS) for (const [w, h, dk] of [[390, 844, false], [390, 844, true], [1440, 900, false], [1440, 900, true]]) {
    await B.size(w, h);
    await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dk ? 'dark' : 'light' }] });
    await sleep(300); await B.ev(`document.querySelector('${skipRow}')?.scrollIntoView({block:'center'})`); await sleep(150);
    await B.shot(`${process.env.E2E_SHOTS}/s55-gespeeld-${w}${dk ? '-dark' : ''}.png`);
  }
  await B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  await B.size(390, 844);
  await B.ev(`document.querySelector('${skipRow} [data-a=addplan]').click()`);
  check(await B.until(`const l=await (await fetch('/api/played?event=${gig.id}')).json();return l[0]?.items.map(i=>i.title).join('|')==='Opener|Afsluiter|Overslag'`), 'S55: one tap adds Overslag back as played after all',
    await B.ev(`return (await (await fetch('/api/played?event=${gig.id}')).json())[0]?.items.map(i=>i.title)`));
  finish();
} catch (e) { finish(e) }
