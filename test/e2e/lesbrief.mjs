// Browser test of the Lesbrief (U38): a teacher (a lid of a lesson band)
// opens a setlist, Meer → Lesbrief…, fills in when and where, puts his own
// practice take and a recording of the lesson on it. Without the parents'
// consent tick the lesson recording blocks the link; with it the link is
// made and the list shows who confirmed it. A signed-out browser at 390 px
// (a pupil or parent) sees the times, place, chord charts and grips per
// instrument and two players, and never lyrics, member or pupil names, the
// setlist's name or notes, or recording names. Dates come as tiles with
// "les of repetitie" or "optreden" in words; chords as bars per section and
// grips as diagrams. A transposed song shows its
// grips in the lesson key; after the key changes, Bijwerken updates them.
// Revoking stops the page.
// The practice list (H21): the teacher picks what to practise for the next
// lesson (a position of the set, also a song that is on it twice, a section,
// instrument, how often and a tempo) and his take to play along with, sees
// "Zo zien leerlingen het" first and shares it on a new link. The pupil sees
// "Oefenen voor <dag>" at the top without a tap, plays the take inside the
// assignment and jumps to the right chords. When the set changes under an
// assignment, the page hides it and the panel says Controleer werklijst.
// No attendance, no names, no lyrics.
// usage: node test/e2e/lesbrief.mjs <baseURL> <invite> [screenshot dir]
import { oneTransport } from './onetransport.mjs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
import { checkPublicLanguage } from './publang.mjs';
const [BASE, INV] = process.argv.slice(2), SHOTS = process.argv[4] || process.env.E2E_SHOTS;
const req = (method, path, body) => `return await (async()=>{const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body === undefined ? 'undefined' : `JSON.stringify(${JSON.stringify(body)})`}});const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{};return {status:r.status,j,t}})()`;
const wav = (name,meta={}) => `const rate=8000,n=rate*3,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);
  v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.round(6000*Math.sin(2*Math.PI*220*i/rate)),true);
  const H={'Content-Type':'application/json','X-Akkoord':'1'};
  let r=await (await fetch('/api/recordings',{method:'POST',headers:H,body:JSON.stringify({...${JSON.stringify(meta)},name:${JSON.stringify(name)},day:'2026-11-03',part:'middag',size:b.length,type:'audio/wav'})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:{'X-Akkoord':'1'}});
  return r.id`;

try {
  const A = await newPage(BASE);
  await A.join(INV, 'Joost');
  await A.size(1440, 900);
  await A.go('/setlijsten');
  const song = (await A.ev(req('POST', '/api/songs', { body: 'Title: Kadelicht\nArtist: De Voorbeelden\nKey: G\nTempo: 96\n\n[Couplet]\nG        D\nvlinderkoorts in de stille straat\nEm   C\nmaanlicht over het plein\n' }))).j.id;
  await A.ev(req('POST', `/api/songs/${song}/sheet`, { chords: [{ n: 'G', b: 1, f: [3, 2, 0, 0, 0, 3], g: [2, 1, 0, 0, 0, 3] }, { n: 'G', b: 1, f: [0, 2, 3, 2], g: [0, 1, 3, 2], i: 'ukulele' }] }));
  const song2 = (await A.ev(req('POST', '/api/songs', { body: 'Title: Tweede Liedje\nKey: C\n\n[Couplet]\nC   F\nnachtvlinder danst\n' }))).j.id;
  await A.ev(req('POST', `/api/songs/${song2}/sheet`, { chords: [{ n: 'C', b: 3, f: [-1, 3, 5, 5, 5, 3], g: [0, 1, 2, 3, 4, 1] }] }));
  const set = (await A.ev(req('POST', '/api/setlists', { name: 'Winterset', place: 'Lokaal 3', items: [{ song, note: 'Mila zingt het refrein' }, { song: song2, transpose: 2 }] }))).j;
  const day = n => { const d = new Date(Date.now() + n * 864e5); return d.toISOString().slice(0, 10) };
  for (const [n, kind, start] of [[3, 'repetitie', '15:00'], [9, 'optreden', '20:30']])
    await A.ev(req('POST', '/api/planner/events', { day: day(n), part: 'avond', kind, start, place: 'Lokaal 3', setlist: set.id }));
  const own = await A.ev(wav('Oefentake Kadelicht')), lesson = await A.ev(wav('Les met Mila en Daan',{kind:'home',origin:'les',song}));
  check(set?.id && own > 0 && lesson > 0, 'a song with grips, a setlist and two own recordings', [set, own, lesson]);

  // ---------- the teacher makes the link from the setlist ----------
  await A.go('/setlijsten/' + set.id);
  await A.until(`return document.querySelector('[data-a=options]')`);
  await sleep(600);
  check(!(await A.ev(`return !!document.querySelector('#lMain [data-brief-chip]')`)), 'S97 P4: a set without a lesbrief shows no Lesbrief chip (Lesbrief stays under Meer)');
  await A.click('[data-a=options]');
  await A.until(`return document.querySelector('[data-a=lesbrief]')`);
  await A.click('[data-a=lesbrief]');
  check(await A.until(`return document.querySelector('#lbPanel [data-b=make]')`, 8000), 'Meer → Lesbrief… opens the panel');
  const intro = await A.text('#lbPanel');
  check(/Nooit songteksten, namen of foto/.test(intro) && /zonder account/.test(intro), 'it says what never goes along', intro);
  check(await A.ev(`return document.querySelector('#lbPanel input[name=place]').value==='Lokaal 3'`), 'Waar is prefilled from the setlist');
  check(await A.ev(`return !document.querySelector('#lbPanel select[name="take-${lesson}"] option[value="docent"]') &&
    !!document.querySelector('#lbPanel select[name="take-${lesson}"] option[value="les"]')`), 'a lesson recording can only be offered with consent');
  check(await A.ev(`return document.getElementById('lbConsent').hidden`), 'no consent tick until a lesson recording is picked');
  await A.ev(`const t=document.querySelector('#lbPanel input[name=times]');t.value='Dinsdag 15:00-16:00';
    const pick=(id,v)=>{const s=document.querySelector('#lbPanel select[name="take-'+id+'"]');s.value=v;s.dispatchEvent(new Event('change',{bubbles:true}))};
    pick(${own},'docent');pick(${lesson},'les')`);
  check(!(await A.ev(`return document.getElementById('lbConsent').hidden`)), 'picking a lesson recording shows the consent tick');
  await A.click('#lbPanel [data-b=make]'); await sleep(400);
  check(!(await A.ev(`return !!document.getElementById('lbUrl')`)) && (await A.ev(req('GET', `/api/setlists/${set.id}/lesbrief`))).j.links.length === 0, 'without the tick no link is made');
  await A.ev(`document.querySelector('#lbPanel input[name=consent]').click()`);
  await A.click('#lbPanel [data-b=make]');
  const url = await A.until(`return document.getElementById('lbUrl')?.value`);
  check(/\/lesbrief\/[A-Za-z0-9_-]+$/.test(url || ''), 'a read-only link for pupils and parents', url);
  const listed = await A.text('#lbLinks');
  check(/1 oefenopname/.test(listed) && /1 opname van de les/.test(listed) && /toestemming bevestigd door Joost/.test(listed), 'the list says what it carries and who confirmed the consent', listed);
  if (SHOTS) await A.shot(SHOTS + '/lesbrief-panel-1440.png');
  await A.size(390, 844); await sleep(250);
  if (SHOTS) await A.shot(SHOTS + '/lesbrief-panel-390.png');
  check(await A.ev(`const p=document.getElementById('lbPanel');const b=p.querySelector('[data-b=make]').getBoundingClientRect();return b.right<=391&&p.scrollWidth<=p.clientWidth+1`), 'the panel fits a phone');
  await A.size(1440, 900);

  // ---------- S97 P4: the evening before the lesson, the set page shows the link as a chip ----------
  // Pieter (R16) resends or checks the lesbrief: the chip sits beside Podium and Luisteren, no Meer.
  const chipSel = '#lMain [data-brief-chip]';
  const chipAt = async w => {
    await A.size(w, w === 390 ? 844 : 900);
    await A.go('/setlijsten/' + set.id);
    const t = await A.until(`const b=document.querySelector(${JSON.stringify(chipSel)});if(!b)return '';const r=b.getBoundingClientRect();return r.width>0&&r.top>=0&&r.bottom<=innerHeight&&b.textContent.trim()`, 8000);
    check(/^Lesbrief · tot \d+ \S+/.test(t || ''), `the Lesbrief chip on the set page at ${w} px, on the first screen, with its last day`, t);
    check(await A.ev(`const b=document.querySelector(${JSON.stringify(chipSel)}).getBoundingClientRect();return b.height>=(${w}===390?40:28)&&document.documentElement.scrollWidth<=innerWidth`), `the chip is a real target and nothing overflows at ${w} px`);
    if (SHOTS) await A.shot(SHOTS + `/lesbrief-chip-${w}.png`);
    if (SHOTS) { await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] }); await sleep(300); await A.shot(SHOTS + `/lesbrief-chip-${w}-dark.png`); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] }); await sleep(150) }
  };
  await chipAt(390);
  await A.click(chipSel);
  check(await A.until(`return document.querySelector('#lbLinks [data-b=revoke]')`, 8000), 'one tap on the chip opens the panel with the link');
  await chipAt(1440);

  // ---------- signed out: what a pupil or parent sees ----------
  const O = await newPage(BASE); // a fresh browser context: signed out
  await O.size(390, 844);
  await O.send('Page.navigate', { url }); await sleep(900);
  const view = await O.ev(`return document.body.innerText`);
  check(/Lesbrief · Bandklas/.test(view) && /Dinsdag 15:00-16:00/.test(view) && /Lokaal 3/.test(view), 'signed out: when and where', view);
  const bars = i => `return [...document.querySelectorAll('.song')[${i}].querySelectorAll('.bars')].map(r=>[...r.querySelectorAll('.bar')].map(b=>b.textContent).join(' ')).join(' / ')`;
  const grip = (i, inst, label) => `const s=document.querySelectorAll('.song')[${i}];const h=[...s.querySelectorAll('.grips h4')].find(h=>h.textContent===${JSON.stringify(inst)});return !!h&&!!h.nextElementSibling.querySelector('svg[aria-label=${JSON.stringify(label)}]')`;
  // One set per gig (M18): the gig on day 9 links a copy of Winterset, so the lesbrief (which stays with the original) lists the rehearsal only.
  check(await O.ev(`const t=[...document.querySelectorAll('.dates li')];return t.length===1&&!!t[0].querySelector('.tile b')&&t[0].querySelector('.what').textContent==='Les of repetitie'&&!t[0].matches('.gig')`), 'dates as tiles, in words: les of repetitie; the gig with its own copy of the set is not on it', await O.ev(`return document.querySelector('.dates')?.innerText`));
  check(/Kadelicht/.test(view) && /Toonsoort G/.test(view) && /Tempo 96 bpm/.test(view) && await O.ev(bars(0)) === 'G D / Em C' && await O.ev(`return document.querySelector('.song .sec h4')?.textContent==='Couplet'`), 'the song with key, tempo and its chord chart as section bars', await O.ev(bars(0)));
  check(await O.ev(grip(0, 'Gitaar', 'G 320003')) && await O.ev(grip(0, 'Ukelele', 'G 0232')), 'grip diagrams per instrument', await O.ev(`return document.querySelector('.grips')?.outerHTML.slice(0,300)`));
  check(/Toonsoort D/.test(view) && await O.ev(bars(1)) === 'D G' && await O.ev(grip(1, 'Gitaar', 'D x57775')), 'a transposed song: chords and grips in the lesson key, computed in the teacher\'s browser', await O.ev(bars(1)));
  const report = await O.ev(`return document.querySelector('a[href*="melden"]')?.getAttribute('href')||''`);
  check(!report || (/^\/melden\?lesbrief=[0-9a-f]{24}$/.test(report) && !url.includes(report.split('=')[1])), 'Probleem melden, when this server has the form, carries only an opaque id', report);
  check(/Oefenopname van de docent/.test(view) && /Opname van de les/.test(view) && /toestemming/.test(view) && await O.ev(`return document.querySelectorAll('audio').length===2`), 'two players, labelled by kind, with the consent line');
  check(!/vlinderkoorts|stille straat|maanlicht|plein|nachtvlinder|Mila|Daan|Joost|Winterset|Oefentake|Les met/.test(view), 'no lyrics, member or pupil names, setlist, note or recording names', view);
  check(!(await O.ev(`return !!document.querySelector('script')||!!document.querySelector('img')`)) && await O.ev(`return document.querySelector('meta[name=robots]')?.content==='noindex'`), 'no script, no images, noindex');
  check(await O.ev(`return document.documentElement.scrollWidth<=390`), 'the Lesbrief fits a phone');
  if (SHOTS) await O.shot(SHOTS + '/lesbrief-public-390.png');
  if (SHOTS) { await O.size(1440, 900); await sleep(200); await O.shot(SHOTS + '/lesbrief-public-1440.png'); await O.size(390, 844) }
  // A parent whose browser speaks another language (P0-45): the same sheet in theirs; chords, titles and names as written.
  await checkPublicLanguage(newPage, BASE, url, { name: 'lesbrief', keys: ['pub.l.title', 'pub.l.takes', 'instrument.guitar', 'instrument.ukulele'], never: ['Oefenopname van de docent', 'toestemming', 'Ukelele'], shots: SHOTS });
  const audio = new URL(url).pathname + '/opname/1';
  check(await A.ev(`const r=await fetch(${JSON.stringify(audio)},{credentials:'omit'});return r.status===200&&(r.headers.get('content-type')||'').startsWith('audio/')`), 'the practice take plays without an account');

  // ---------- the key changes: Bijwerken ----------
  const cur = (await A.ev(req('GET', `/api/setlists/${set.id}`))).j;
  cur.items[1].transpose = 3;
  check((await A.ev(req('PUT', `/api/setlists/${set.id}`, { name: cur.name, place: cur.place, items: cur.items, rev: cur.rev }))).status === 200, 'the teacher moves the second song up another half tone');
  await O.send('Page.navigate', { url }); await sleep(800);
  check(/De docent kan de lesbrief bijwerken/.test(await O.ev(`return document.body.innerText`)), 'the page says the grips for the new key are not there yet');
  await A.go('/setlijsten/' + set.id);
  await A.until(`return document.querySelector('[data-a=options]')`);
  if (!(await A.ev(`return !!document.querySelector('[data-a=lesbrief]')&&!document.getElementById('lOptions').hidden`))) await A.click('[data-a=options]');
  await A.click('[data-a=lesbrief]');
  await A.until(`return document.querySelector('#lbLinks [data-b=update]')`, 8000);
  await A.click('#lbLinks [data-b=update]');
  let view3 = '';
  let moved = false;
  for (let i = 0; i < 8 && !moved; i++) { await sleep(500); await O.send('Page.navigate', { url }); await sleep(500); view3 = await O.ev(`return document.body.innerText`); moved = await O.ev(grip(1, 'Gitaar', 'Eb x68886')) }
  check(/Toonsoort Eb/.test(view3) && moved && !/bijwerken/.test(view3), 'Bijwerken puts the grips in the new key', view3);

  // ---------- revoke ----------
  await A.go('/setlijsten/' + set.id);
  await A.until(`return document.querySelector('[data-a=options]')`);
  if (!(await A.ev(`return !!document.querySelector('[data-a=lesbrief]')&&!document.getElementById('lOptions').hidden`))) await A.click('[data-a=options]');
  await A.click('[data-a=lesbrief]');
  await A.until(`return document.querySelector('#lbLinks [data-b=revoke]')`, 8000);
  await A.click('#lbLinks [data-b=revoke]'); await sleep(100);
  await A.click('#lbLinks [data-b=revoke]');
  check(await A.until(`const r=await (await fetch('/api/setlists/${set.id}/lesbrief')).json();return r.links.length===0`), 'Intrekken removes the link');
  await A.go('/setlijsten/' + set.id); await A.until(`return document.querySelector('[data-a=options]')`); await sleep(600);
  check(!(await A.ev(`return !!document.querySelector('#lMain [data-brief-chip]')`)), 'S97 P4: once the link is revoked the chip is gone');
  await O.send('Page.navigate', { url }); await sleep(800);
  check(/werkt niet meer/.test(await O.ev(`return document.body.innerText`)), 'the revoked Lesbrief no longer works');
  check(await A.ev(`return (await fetch(${JSON.stringify(audio)},{credentials:'omit'})).status===404`), 'nor does its audio');

  // ---------- the practice list for the next lesson (H21) ----------
  const pick = (sel, v) => A.ev(`const s=document.querySelector(${JSON.stringify(sel)});s.value=${JSON.stringify(String(v))};s.dispatchEvent(new Event('change',{bubbles:true}))`);
  const twice = (await A.ev(req('GET', `/api/setlists/${set.id}`))).j;
  check((await A.ev(req('PUT', `/api/setlists/${set.id}`, { name: twice.name, place: twice.place, items: [...twice.items, { song }], rev: twice.rev }))).status === 200, 'Kadelicht goes on the set a second time, as the closer');
  const openPanel = async () => {
    await A.go('/setlijsten/' + set.id);
    await A.until(`return document.querySelector('[data-a=options]')`);
    if (!(await A.ev(`return !!document.querySelector('[data-a=lesbrief]')&&!document.getElementById('lOptions').hidden`))) await A.click('[data-a=options]');
    await A.click('[data-a=lesbrief]');
    return A.until(`return document.querySelector('#lbPanel [data-b=make]')`, 8000);
  };
  await openPanel();
  check(await A.until(`return document.querySelector('#lbPanel .lbpractice select[name=for]')?.value===${JSON.stringify(day(3))}`, 4000), 'Oefenen voor de volgende les: the next confirmed lesson of the set is picked', await A.ev(`return document.querySelector('#lbPanel select[name=for]')?.outerHTML.slice(0,300)`));
  await A.ev(`const t=document.querySelector('#lbPanel input[name=times]');t.value='Dinsdag 15:00-16:00'`);
  await pick(`#lbPanel select[name="take-${own}"]`, 'docent');
  check(await A.ev(`const w=document.querySelector('#lbPanel .lbtake[data-id="${own}"] .lbwhole');return !!w&&!w.hidden&&/hele opname/.test(w.textContent)&&(w.querySelector('ak-preview')?.dataset.url||'').endsWith('/recordings/${own}/audio')`), 'Je deelt de hele opname, with its length and a player to listen first');
  await oneTransport(A, 'lesbrief', `#lbPanel .lbtake[data-id="${own}"] .lbwhole`);
  await A.click('#lbPanel [data-b=addtask]');
  check(await A.until(`return document.querySelectorAll('#lbPanel .lbtask').length===1`), 'Opdracht toevoegen adds an assignment of fixed choices');
  check(await A.ev(`const r=document.querySelector('#lbPanel .lbtask');return !r.querySelector('input[type=text],textarea')&&[...r.querySelector('[data-f=item]').options].map(o=>o.textContent).join('|')`) === '1. Kadelicht · G|2. Tweede Liedje · Eb|3. Kadelicht · G', 'the positions of the set, the same song twice by its place', await A.ev(`return [...document.querySelector('#lbPanel .lbtask [data-f=item]').options].map(o=>o.textContent).join('|')`));
  await pick('#lbPanel .lbtask [data-f=item]', 2);
  await pick('#lbPanel .lbtask [data-f=section]', 'Couplet');
  await pick('#lbPanel .lbtask [data-f=inst]', 'guitar');
  await pick('#lbPanel .lbtask [data-f=reps]', 3);
  await pick('#lbPanel .lbtask [data-f=bpm]', 80);
  await pick('#lbPanel .lbtask [data-f=take]', own);
  check(await A.ev(`return document.querySelector('#lbPanel .lbtask [data-f=take]').value==='${own}'`), 'his own take to play along with');
  await A.click('#lbPanel [data-b=preview]');
  const pv = await A.until(`const f=document.getElementById('lbPreview');return f&&!f.hidden&&f.contentDocument?.querySelector('#oefenen h2')?.textContent`, 8000);
  check(/^Oefenen voor /.test(pv || '') && !(await A.ev(`return /vlinderkoorts|maanlicht|Mila|Joost|Oefentake/.test(document.getElementById('lbPreview').contentDocument.body.innerText)`)), 'Zo zien leerlingen het shows the page before sharing, without names or lyrics', pv);
  if (SHOTS) await A.shot(SHOTS + '/lesbrief-practice-panel-1440.png');
  await A.click('#lbPanel [data-b=make]');
  const url2 = await A.until(`return document.getElementById('lbUrl')?.value`, 8000);
  check(/\/lesbrief\//.test(url2 || '') && /werklijst voor .*1 opdracht/.test(await A.text('#lbLinks')), 'the link is made; the list names the practice list', await A.text('#lbLinks'));
  await A.size(390, 844); await sleep(250);
  if (SHOTS) await A.shot(SHOTS + '/lesbrief-practice-panel-390.png');
  check(await A.ev(`const p=document.getElementById('lbPanel');return p.scrollWidth<=p.clientWidth+1&&[...p.querySelectorAll('.lbtask select')].every(s=>s.getBoundingClientRect().height>=44)`), 'the assignment fits a phone, with 44 px choices');
  await A.size(1440, 900);

  await O.size(390, 844);
  await O.send('Page.navigate', { url: url2 }); await sleep(900);
  const top = await O.ev(`const h=document.querySelector('#oefenen h2');return h?{t:h.textContent,y:h.getBoundingClientRect().top}:null`);
  check(top && /^Oefenen voor \w+ \d+ \w+$/.test(top.t) && top.y < 844, 'the pupil sees Oefenen voor <dag> on the first screen, no tap', top);
  const tsk = await O.ev(`const t=document.querySelector('#oefenen .task');return t?{b:t.querySelector('b').textContent,m:t.querySelector('.meta').textContent,a:t.querySelector('audio')?.getAttribute('src')||'',h:t.querySelector('a').getAttribute('href')}:null`);
  check(tsk && tsk.b === '3. Kadelicht' && tsk.m === 'Gitaar · Couplet · 3 keer · 80 bpm' && /\/opname\/1$/.test(tsk.a) && tsk.h === '#lied-2', 'the assignment: position, instrument, section, how often, tempo, and the take inside it', tsk);
  check(await A.ev(`const r=await fetch(${JSON.stringify(new URL(url2).pathname + '/opname/1')},{credentials:'omit'});return r.status===200`), 'the play-along take plays without an account');
  await O.ev(`document.querySelector('#oefenen .task a').click()`); await sleep(300);
  check(await O.ev(`const s=document.getElementById('lied-2');const y=s.getBoundingClientRect().top;return location.hash==='#lied-2'&&s.querySelector('h3').textContent.startsWith('3.')&&y>=-1&&y<innerHeight/2`), 'Bekijk akkoorden jumps to the third song, not the first Kadelicht');
  const pupil = await O.ev(`return document.body.innerText`);
  check(!/vlinderkoorts|stille straat|maanlicht|nachtvlinder|Mila|Daan|Joost|Winterset|Oefentake|Kom je|aanwezig/i.test(pupil) && !(await O.ev(`return !!document.querySelector('form,input,script')`)), 'no lyrics, names, attendance or form on the link', pupil);
  if (SHOTS) { await O.ev(`scrollTo(0,0)`); await O.shot(SHOTS + '/lesbrief-practice-390.png'); await O.size(1440, 900); await sleep(200); await O.shot(SHOTS + '/lesbrief-practice-1440.png'); await O.size(390, 844) }

  // The set changes under the assignment: hidden, and the teacher is asked to check.
  const shrunk = (await A.ev(req("GET", `/api/setlists/${set.id}`))).j;
  check((await A.ev(req('PUT', `/api/setlists/${set.id}`, { name: shrunk.name, place: shrunk.place, items: shrunk.items.slice(0, 2), rev: shrunk.rev }))).status === 200, 'the closer comes off the set');
  await O.send('Page.navigate', { url: url2 }); await sleep(800);
  check(!(await O.ev(`return !!document.querySelector('#oefenen .task')`)) && /Eén opdracht staat er even niet bij/.test(await O.ev(`return document.body.innerText`)), 'the page hides the assignment instead of pointing at the wrong song');
  await openPanel();
  const warn = await A.until(`return document.querySelector('#lbLinks [data-b=practice].warn')?.textContent`, 4000);
  check(/Controleer werklijst/.test(warn || ''), 'the panel asks Controleer werklijst (M54)', warn);
  await A.click('#lbLinks [data-b=practice].warn');
  check(await A.until(`return document.querySelector('#lbPanel [data-b=save]')&&document.querySelectorAll('#lbPanel .lbtask').length===1`), 'the list opens for this link');
  await pick('#lbPanel .lbtask [data-f=item]', 0);
  await pick('#lbPanel .lbtask [data-f=take]', own);
  await A.click('#lbPanel [data-b=save]');
  check(await A.until(`return !document.querySelector('#lbPanel [data-b=save]')&&!document.querySelector('#lbLinks [data-b=practice].warn')`, 6000), 'saved: the warning is gone');
  await O.send('Page.navigate', { url: url2 }); await sleep(800);
  check(await O.ev(`return document.querySelector('#oefenen .task b')?.textContent==='1. Kadelicht'&&(document.querySelector('#oefenen .task audio')?.getAttribute('src')||'').endsWith('/opname/1')`), 'the pupil sees the checked assignment again, with the same take');

  // ---------- M31: a scat Lesbrief numbers the singers ----------
  // R16 a teacher wrote who sings which line with the pupils' names; a
  // parent forwarding the Lesbrief sees zanger 1, zanger 2, never a name.
  const duet = (await A.ev(req('POST', '/api/songs', { body: 'Title: Duet\nKey: G\n\n[Couplet]\n> Zang: Mila\nG        D\nvlinderkoorts in de stille straat\n> Zang: Daan + 2e stem\nEm   C\nmaanlicht over het plein\n\n[Refrein]\n> Zang: Mila\nC   G\nnachtvlinder danst\n' }))).j.id;
  const dset = (await A.ev(req('POST', '/api/setlists', { name: 'Duetset', items: [{ song: duet }] }))).j;
  const durl = (await A.ev(req('POST', `/api/setlists/${dset.id}/lesbrief`, { times: 'Dinsdag', scat: true }))).j?.url;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await O.size(w, h);
    await O.send('Page.navigate', { url: durl }); await sleep(800);
    const dv = await O.ev(`return {t:document.body.innerText,cues:[...document.querySelectorAll('.cue')].map(c=>c.textContent),fits:document.documentElement.scrollWidth<=innerWidth}`);
    check(JSON.stringify(dv.cues) === JSON.stringify(['Zang: zanger 1', 'Zang: zanger 2 + 2e stem', 'Zang: zanger 1']) && !/Mila|Daan|vlinderkoorts|maanlicht|nachtvlinder/.test(dv.t) && dv.fits, `${w}: the scat Lesbrief says zanger 1 and zanger 2, no pupil's name, no lyric`, dv);
    if (SHOTS) for (const theme of ['light', 'dark']) {
      await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] }); await sleep(200);
      await O.ev(`document.querySelector('.cue')?.scrollIntoView({block:'center'})`); await O.shot(`${SHOTS}/m31-lesbrief-${w}-${theme}.png`);
    }
    await O.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  }
  finish();
} catch (e) { finish(e) }
