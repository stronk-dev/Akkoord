// Browser test of the global search (UX §4g): Ctrl/⌘ K opens it, typing finds
// a song (also by its text), a published take by its marker, an Overleg
// message; Enter opens the result in the app; the magnifier in the top bar
// opens it on a phone; a private round (its name, marker, comment) is never
// listed, not even for its uploader.
// usage: node test/e2e/search.mjs <baseURL> <invite>
import { mkdirSync } from 'node:fs';
import { page as newPage, sleep, check, finish } from './cdp.mjs';
const [BASE, INV] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);

// A 12 s WAV uploaded through the API; the edit gives it one chapter with a marker.
const upload = (name, day, chapter, mark, share) => `const rate=8000,n=rate*12,b=new Uint8Array(44+n*2),v=new DataView(b.buffer),tag=(o,s)=>[...s].forEach((c,i)=>b[o+i]=c.charCodeAt(0));
  tag(0,'RIFF');v.setUint32(4,36+n*2,true);tag(8,'WAVE');tag(12,'fmt ');v.setUint32(16,16,true);v.setUint16(20,1,true);v.setUint16(22,1,true);v.setUint32(24,rate,true);v.setUint32(28,rate*2,true);v.setUint16(32,2,true);v.setUint16(34,16,true);tag(36,'data');v.setUint32(40,n*2,true);
  for(let i=0;i<n;i++)v.setInt16(44+i*2,Math.sin(i/5)*9000,true);
  const h={'Content-Type':'application/json','X-Akkoord':'1'};
  const r=await (await fetch('/api/recordings',{method:'POST',headers:h,body:JSON.stringify({name:${JSON.stringify(name)},day:'${day}',size:b.length})})).json();
  await fetch('/api/recordings/'+r.id+'/chunk?offset=0',{method:'PUT',headers:{'X-Akkoord':'1'},body:b});
  const done=await (await fetch('/api/recordings/'+r.id+'/complete',{method:'POST',headers:h})).json();
  const ed=await (await fetch('/api/recordings/'+r.id,{method:'PUT',headers:h,body:JSON.stringify({name:${JSON.stringify(name)},day:'${day}',state:'draft',duration:12,rev:done.rev,
    chapters:[{start:1,end:11,title:${JSON.stringify(chapter)},marks:[{t:4,label:${JSON.stringify(mark)}}]}]})})).json();
  ${share ? `await fetch('/api/recordings/'+r.id+'/share',{method:'POST',headers:h,body:JSON.stringify({band:true})});` : ''}
  return {id:r.id,rev:ed.rev}`;

const optTitles = `return [...document.querySelectorAll('#srch .sropt b')].map(b=>b.textContent)`;
const typeQ = q => `const i=document.querySelector('#srch input');i.value=${JSON.stringify(q)};i.dispatchEvent(new Event('input',{bubbles:true}))`;
const key = (k, mod = {}) => `document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:${JSON.stringify(k)},bubbles:true,cancelable:true,${Object.entries(mod).map(([a, b]) => `${a}:${b}`).join(',')}}))`;

try {
  const A = await newPage(BASE);
  await A.size(1400, 900);
  await A.join(INV, 'Anna');
  await A.go('/liedjes');
  const song = (await call(A, 'POST', '/api/songs', { body: 'Title: Havenlicht\nArtist: De Wolven\n\n[Couplet]\nG Em\nhet zoutwater komt binnen\n' })).j;
  // A session shared with the band (a marker), and a private round with secrets of its own.
  const shared = await A.ev(upload('Repetitie dinsdag', '2026-12-08', 'Havenlicht', 'gitaarsolo', true));
  const priv = await A.ev(upload('Geheimsessie', '2026-12-09', 'Geheimnummer', 'geheimsolo', false));
  await call(A, 'POST', `/api/recordings/${priv.id}/comments`, { at: 3, body: 'geheimopmerking' });
  // Publish the private round's chapter: the band gets a take with the marker; the round stays private.
  const pub = (await call(A, 'POST', `/api/recordings/${priv.id}/publish`, { rev: priv.rev })).j;
  const take = pub?.state === 'browser' ? null : await A.until(`const l=await (await fetch('/api/recordings')).json();return l.find(r=>r.take)?.id`, 30000);
  const alg = (await call(A, 'GET', '/api/convs?kind=channel')).j.find(c => c.title === 'Algemeen').id;
  const msg = (await call(A, 'POST', `/api/convs/${alg}/messages`, { text: 'wie neemt de capodaster mee?' })).j;
  check(song?.id && shared?.id && priv?.id && msg?.id, 'seed: song, recordings, message', { song, shared, priv, pub, take });

  // Ctrl+K opens the dialog with the cursor in it.
  await A.go('/planner');
  await A.ev(`document.body.focus();${key('k', { ctrlKey: true })}`);
  check(await A.until(`return !document.getElementById('srch').hidden&&document.activeElement===document.querySelector('#srch input')`), 'Ctrl+K opens the search, ready to type');
  await A.ev(typeQ('uitbrengen'));
  check(await A.until(`return !!document.querySelector('#srch a[href="/ik/opnames#releases"]') && !!document.querySelector('#srch a[href="/band/bandpagina#uitgaven"]')`), 'Uitbrengen offers both personal and band destinations');
  // Hulp (I20 F18): the explanation of a place and the tour's chapters are found too.
  await A.ev(typeQ('pot'));
  check(await A.until(`return !!document.querySelector('#srch a[href="/band/geld"]') && !!document.querySelector('#srch a[href="/hulp?uitleg=bandPot"]')`), '"pot" finds Band → Geld and its explanation on Hulp',
    await A.ev(`return [...document.querySelectorAll('#srch a')].map(a=>a.getAttribute('href'))`));
  await A.ev(typeQ('invallen'));
  check(await A.until(`return !!document.querySelector('#srch a[href^="/hulp?"]')`), '"invallen" finds Hulp',
    await A.ev(`return [...document.querySelectorAll('#srch a')].map(a=>a.getAttribute('href'))`));
  // A song by its title, and by a word of its text.
  await A.ev(typeQ('haven'));
  check(await A.until(`return document.querySelector('#srch h3')?.textContent==='Liedjes'&&[...document.querySelectorAll('#srch .sropt b')].some(b=>b.textContent==='Havenlicht')`), 'typing finds the song');
  await A.ev(typeQ('zoutwater'));
  check(await A.until(`return [...document.querySelectorAll('#srch .sropt')].some(o=>o.textContent.includes('Havenlicht')&&o.textContent.includes('in de tekst'))`), 'a word of the lyrics finds the song ("in de tekst")');
  // The marker finds the band's recording, with the time to jump to.
  await A.ev(typeQ('gitaarsolo'));
  check(await A.until(`const o=document.querySelector('#srch .sropt');return o&&o.getAttribute('href')==='/opnames/${shared.id}?t=4'&&o.textContent.includes('markering gitaarsolo op 0:04')`), 'a marker finds the recording at its time');
  if (take) {
    await A.ev(typeQ('geheimsolo'));
    // (A lid also gets "… voorstellen aan de band" when no song has that title, K38: not a result.)
    check(await A.until(`const o=[...document.querySelectorAll('#srch .sropt')].filter(o=>o.getAttribute('href')!=='#voorstellen');return o.length===1&&o[0].getAttribute('href').startsWith('/opnames/${take}?t=')&&o[0].textContent.includes('take')`),
      'the published take is found by its marker; the private round is not', await A.ev(`return [...document.querySelectorAll('#srch .sropt')].map(o=>o.getAttribute('href'))`));
  }
  // The private round: not by name, comment or day, not even for its uploader.
  for (const q of ['Geheimsessie', 'geheimopmerking', '2026-12-09']) {
    await A.ev(typeQ(q));
    await A.until(`return document.querySelector('#srch .srnote')||document.querySelector('#srch .sropt')`);
    await sleep(400);
    check(!(await A.ev(`return [...document.querySelectorAll('#srch .sropt')].some(o=>o.getAttribute('href').startsWith('/opnames/${priv.id}'))`)), `the private round is not listed for "${q}"`);
  }
  // A conversation message; ↓ and Enter open it in the app.
  await A.ev(typeQ('capodaster'));
  check(await A.until(`return document.querySelector('#srch h3')?.textContent==='Overleg'&&document.querySelector('#srch .sropt').textContent.includes('Algemeen')`), 'an Overleg message is found');
  await A.ev(typeQ('haven'));
  await A.until(`return document.querySelectorAll('#srch .sropt').length>0&&document.querySelector('#srch .sropt b').textContent==='Havenlicht'`);
  await A.ev(key('Enter'));
  check(await A.until(`return document.getElementById('srch').hidden&&location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/liedjes/${song.id}'&&document.getElementById('vSongs').classList.contains('active')`), 'Enter opens the result in the app');
  // Esc closes.
  await A.ev(key('k', { metaKey: true }));
  await A.until(`return !document.getElementById('srch').hidden`);
  await A.ev(key('Escape'));
  check(await A.until(`return document.getElementById('srch').hidden`), 'Esc closes it');

  // W38: a hit lands where it points. A line of the text opens the song at its
  // section with that line marked and in view; a version's own text opens that
  // version; a rehearsal note opens its rehearsal at the note; the palette
  // starts a new song or a recording.
  const filler = n => Array.from({ length: n }, (_, i) => `C G\nregel ${i + 1} van het lange verhaal`).join('\n');
  const long = (await call(A, 'POST', '/api/songs', { body: `Title: Lange nacht\n\n[Couplet 1]\n${filler(12)}\n\n[Couplet 2]\n${filler(12)}\n\n[Refrein]\nAm F\nhet duurt tot de ochtendzon\nG C\nen dan gaan we naar huis\n` })).j;
  const rowOf = (body, word) => body.split('\n').findIndex(l => l.includes(word));
  const longBody = (await call(A, 'GET', `/api/songs/${long.id}`)).j;
  const row = rowOf(longBody.body, 'ochtendzon');
  // Shots in light and dark (E2E_SHOTS only) for the visual review.
  const shots = async name => {
    if (!process.env.E2E_SHOTS) return;
    mkdirSync(process.env.E2E_SHOTS, { recursive: true });
    for (const dark of [false, true]) {
      await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] });
      await sleep(250);
      await A.shot(`${process.env.E2E_SHOTS}/${name}-${dark ? 'dark' : 'light'}.png`);
    }
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'light' }] });
  };
  const landed = word => `const l=document.querySelector('#pages [data-landed-line]'),r=l?.getBoundingClientRect();return !!l&&l.textContent.includes(${JSON.stringify(word)})&&r.top>=0&&r.bottom<=innerHeight&&!location.search.includes('regel')`;
  for (const [w, h] of [[1400, 900], [390, 844]]) {
    await A.size(w, h);
    await A.go('/planner');
    await A.click('#srchBtn');
    await A.ev(typeQ('ochtendzon'));
    check(await A.until(`const o=document.querySelector('#srList a[href^="/liedjes/${long.id}?"]');return o?.getAttribute('href')==='/liedjes/${long.id}?sectie=Refrein&regel=${row}'&&o.textContent.includes('in de tekst: het duurt tot de ochtendzon')`),
      `${w}: a line of the text points at its section and line`, await A.ev(`return [...document.querySelectorAll('#srList a')].map(a=>a.getAttribute('href'))`));
    await shots(`search-hits-${w}`);
    await A.ev(key('Enter'));
    check(await A.until(`return location.pathname.endsWith('/liedjes/${long.id}')&&!!document.querySelector('#pages section[data-landed][data-sec="Refrein"]')`), `${w}: Enter opens the song at the Refrein, marked`);
    check(await A.until(landed('ochtendzon')), `${w}: the line itself is marked and in view`,
      await A.ev(`const l=document.querySelector('#pages [data-landed-line]');return l&&[l.textContent,JSON.stringify(l.getBoundingClientRect()),innerHeight]`));
    await shots(`search-line-${w}`);
  }
  await A.size(1400, 900);
  // A version with text of its own.
  const ver = (await call(A, 'POST', `/api/songs/${long.id}/versions`, { base: longBody.rev, name: 'Akoestisch' })).j;
  const vdoc = (await call(A, 'GET', `/api/songs/${ver.id}`)).j;
  const vbody = vdoc.body + '\n[Slot]\nC\nhet kampvuur dooft\n';
  check((await call(A, 'PUT', `/api/songs/${ver.id}`, { body: vbody, base: vdoc.rev })).status === 200, 'seed: a version with its own last section');
  await A.go('/planner');
  await A.click('#srchBtn');
  await A.ev(typeQ('kampvuur'));
  check(await A.until(`const o=document.querySelector('#srList a[href^="/liedjes/${long.id}?versie=${ver.id}&sectie=Slot&regel="]');return !!o&&o.textContent.includes('Lange nacht')&&o.textContent.includes('versie Akoestisch')`),
    'a version’s own text is found, named by its version', await A.ev(`return document.querySelector('#srList')?.textContent`));
  await A.ev(key('Enter'));
  check(await A.until(landed('kampvuur')), 'Enter opens that version at the line');
  // A rehearsal note.
  const day = new Date(Date.now() + 7 * 86400e3).toISOString().slice(0, 10);
  const ev = (await call(A, 'POST', '/api/planner/events', { day, part: 'avond', kind: 'repetitie', place: 'Studio Vlinder' })).j;
  const agd = (await call(A, 'GET', `/api/agenda/${ev.id}`)).j;
  await call(A, 'PUT', `/api/agenda/${ev.id}`, { rev: agd?.rev ?? 0, items: [{ id: 'w38a', song: long.id, section: 'Refrein' }] });
  const note = (await call(A, 'POST', `/api/agenda/${ev.id}/notes`, { item: 'w38a', song: long.id, section: 'Refrein', text: 'brug te snel ingezet' })).j;
  check(ev?.id && note?.id, 'seed: a rehearsal with a note', { ev, note });
  await A.click('#srchBtn');
  await A.ev(typeQ('brug te snel'));
  check(await A.until(`return document.getElementById('srh-note')?.textContent==='Repetitienotities'&&!!document.querySelector('#srList a[href="/afspraak/${ev.id}#n${note.id}"]')`),
    'a rehearsal note is found under Repetitienotities', await A.ev(`return document.querySelector('#srList')?.textContent`));
  await A.ev(key('Enter'));
  check(await A.until(`const li=document.querySelector('#vAfspraak li[data-note="${note.id}"][data-landed]'),r=li?.getBoundingClientRect();return location.pathname.endsWith('/afspraak/${ev.id}')&&!!li&&r.top>=0&&r.bottom<=innerHeight`, 12000),
    'Enter opens the rehearsal at the note, marked and in view');
  await sleep(1500); // the agenda redraws after its song bodies load and on live events: the mark stays
  check(await A.ev(`const li=document.querySelector('#vAfspraak li[data-note="${note.id}"][data-landed]');return !!li&&getComputedStyle(li).outlineStyle==='solid'`), 'the note stays marked (outlined) after the agenda redraws');
  await shots('search-note-1400');
  // The same landing on a phone (the note's link from a bookmark or a reload).
  await A.size(390, 844);
  await A.go(`/afspraak/${ev.id}#n${note.id}`);
  check(await A.until(`const li=document.querySelector('#vAfspraak li[data-note="${note.id}"][data-landed]'),r=li?.getBoundingClientRect();return !!li&&r.top>=0&&r.bottom<=innerHeight&&getComputedStyle(li).outlineStyle==='solid'`, 12000), '390: the rehearsal opens at the note, outlined and in view');
  await shots('search-note-390');
  await A.size(1400, 900);
  // The palette: Nieuw liedje and Opname starten.
  await A.click('#srchBtn');
  await A.ev(typeQ('nieuw liedje'));
  check(await A.until(`return document.getElementById('srh-action')?.textContent==='Doen'&&document.querySelector('#srList .sropt[aria-selected=true]')?.getAttribute('href')==='/liedjes?toevoegen=1'`), '"nieuw liedje" offers the action first');
  await shots('search-action-1400');
  await A.ev(key('Enter'));
  check(await A.until(`return location.pathname.endsWith('/liedjes')&&!location.search.includes('toevoegen')&&[...document.querySelectorAll('.pop [role=menuitem]')].some(b=>b.textContent.includes('Leeg liedblad'))`), 'Nieuw liedje opens the ways to add a song');
  await A.ev(key('Escape'));
  await A.click('#srchBtn');
  await A.ev(typeQ('opname starten'));
  check(await A.until(`return document.querySelector('#srList .sropt[aria-selected=true]')?.getAttribute('href')==='/opnames?microfoon=1'`), '"opname starten" offers the action first');
  await A.ev(key('Enter'));
  check(await A.until(`return location.pathname.endsWith('/opnames')&&!!document.querySelector('#vRec [data-a=record]')`, 12000), 'Opname starten opens the recorder');

  // A setting may also match these words (the instrument is asked once now,
  // on the Muzikantkaart). Exact titles win a settled search and a quick Enter.
  const title = 'Snaren voor de bas';
  const named = (await call(A, 'POST', '/api/songs', { body: `Title: ${title}\n\n[Intro]\nG Em\n` })).j;
  await A.click('#srchBtn');
  await A.ev(typeQ(title));
  check(await A.until(`return !!document.querySelector('#srch .sropt[aria-selected=true][href="/liedjes/${named.id}"]')`), 'an exact title is selected ahead of a setting keyword', await A.ev(`return [...document.querySelectorAll('#srch .sropt')].slice(0,8).map(o=>(o.getAttribute('aria-selected')==='true'?'*':'')+o.getAttribute('href'))`));
  await A.ev(`${typeQ(title)};${key('Enter')}`);
  check(await A.until(`return document.getElementById('srch').hidden&&location.pathname.endsWith('/liedjes/${named.id}')`), 'fast Enter opens the exact title ahead of settings');

  // Replace a settled conversation query and submit in the same event turn.
  // The earlier choice must not open while the new query is still waiting.
  await A.go('/planner');
  await A.click('#srchBtn');
  await A.ev(typeQ('capodaster'));
  check(await A.until(`return document.querySelector('#srch .sropt')?.textContent.includes('Algemeen')`), 'a conversation is selected before replacing the query');
  await A.ev(`${typeQ('zoutwater')};${key('Enter')}`);
  check(await A.until(`return document.getElementById('srch').hidden&&location.pathname.endsWith('/liedjes/${song.id}')`), 'a quick Enter opens only the new match');
  await A.click('#srchBtn');
  await A.ev(`${typeQ('onvindbaarxyz')};${key('Enter')}`);
  check(await A.until(`return !document.getElementById('srch').hidden&&document.querySelector('#srch .sropt[href="#voorstellen"]')`), 'a quick Enter without a match leaves proposing a song to the member');
  await A.ev(key('Escape'));

  // A chord query must open that grip even with a fast Enter. Single-letter
  // chords are local matches and do not need a server round trip.
  await A.click('#srchBtn');
  await A.ev(`${typeQ('F#m7')};${key('Enter')}`);
  check(await A.until(`return location.pathname.endsWith('/grepen') && new URLSearchParams(location.search).get('akkoord')==='F#m7' && !!document.querySelector('#gLib:has([data-r="6"].on):has([data-q="m7"].on) #gGrid button.gb svg')`), 'a sharp minor seventh opens the matching library and diagram');
  await A.click('#srchBtn');
  await A.ev(typeQ('C/E'));
  check(await A.until(`return !document.querySelector('#srh-grip') && document.querySelector('#srList').textContent.includes('C/E')`), 'no misleading C grip for a separate slash bass');
  await A.ev(key('Escape'));

  // Phone: the magnifier in the top bar opens it, the dialog fits the screen.
  await A.size(390, 844);
  await A.go('/liedjes');
  check(await A.until(`const b=document.getElementById('srchBtn');return b&&!b.hidden&&b.getBoundingClientRect().width>0&&b.getBoundingClientRect().right<=390`), 'phone: a search button in the top bar');
  await A.click('#srchBtn');
  await A.ev(typeQ('capodaster'));
  check(await A.until(`const b=document.querySelector('#srch .srbox').getBoundingClientRect();return !document.getElementById('srch').hidden&&document.querySelector('#srch .sropt')&&b.left>=0&&b.right<=390`), 'phone: it opens and fits the screen');
  await A.shot?.(process.env.SHOT_DIR ? process.env.SHOT_DIR + '/search-phone.png' : '/dev/null');
  await A.ev(`document.querySelector('#srch .sropt').click()`);
  check(await A.until(`return document.getElementById('srch').hidden&&location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')==='/overleg/${alg}'`), 'phone: tapping a result opens it');
  await A.click('#srchBtn');
  await A.ev(typeQ('G'));
  await A.click('#srList a[href="/grepen?akkoord=G"]');
  check(await A.until(`return location.pathname.endsWith('/grepen') && !!document.querySelector('#gLib:has([data-r="7"].on):has([data-q="maj"].on) #gGrid button.gb svg')`), 'phone: tap a single-letter chord to open its diagram');
  // Pages and settings: "pedaal" finds the pedal setting and lands on it.
  await A.go('/liedjes');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))`);
  await A.until(`return !document.getElementById('srch').hidden`);
  await A.ev(typeQ('pedaal'));
  check(await A.until(`const h=document.querySelector('#srch h3'),o=document.querySelector('#srch .sropt');return h?.textContent.includes('instellingen')&&o?.textContent.includes('Pedaal')&&o.textContent.includes('Dit apparaat')`), 'pages and settings: "pedaal" finds Ik → Instellingen → Pedaal first');
  await A.ev(`document.querySelector('#srch input').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))`);
  // The highlight lasts about two seconds and the scroll is smooth: check that
  // the field lights up, then that it rests inside the screen once the scroll
  // has settled (the page may redraw in between; the field must stay put).
  check(await A.until(`const f=document.querySelector('[data-ik=pedal]')?.closest('.srow');return location.pathname.endsWith('/ik/instellingen')&&f?.classList.contains('plflash')`, 8000), 'Enter opens Instellingen with Pedaal highlighted');
  check(await A.until(`const at=()=>{const r=document.querySelector('[data-ik=pedal]')?.getBoundingClientRect();return r&&r.top>=0&&r.bottom<=innerHeight&&Math.round(r.top)};const a=at();if(a===false||a===undefined)return false;await new Promise(ok=>setTimeout(ok,300));return at()===a`, 8000), 'Enter scrolls Instellingen to Pedaal');
  await A.ev(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'k',ctrlKey:true,bubbles:true}))`);
  await A.until(`return !document.getElementById('srch').hidden`);
  await A.ev(typeQ('podiumlicht'));
  check(await A.until(`const o=document.querySelector('#srch .sropt');return o?.textContent.includes('Podiumlicht')`), 'a setting from the settings list is found too (podiumlicht)');
  await A.ev(`document.querySelector('#srch input').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  // The phone rehearsal route starts from the actual app header.
  const home = (await call(A,'GET','/api/me')).j.workspace;
  const summer = (await call(A,'POST','/api/songs',{body:'Title: Zomerregen\n\n[Intro]\nC G\n'})).j;
  await A.size(390,844);
  await A.go('/b/'+home.slug+'/vandaag');
  await A.click('#srchBtn');
  await A.ev(`${typeQ('Zomerregen')};${key('Enter')}`);
  check(await A.until(`return location.pathname.endsWith('/liedjes/${summer.id}')&&document.querySelector('#vSongs.active .objtitle')?.textContent.includes('Zomerregen')`),
    'phone rehearsal: magnifier and title with Enter open the requested chart');
  await A.click('.view.active .objhead .objmore');
  await A.click('.pop.sheet [data-a=objectSearch]');
  check(await A.until(`return !!document.querySelector('#srch input:focus')&&document.querySelector('#srch .srclose')?.offsetWidth>=44`),'search and a touch close control on the chart');
  await A.click('#srch .srclose');

  const other = (await call(A,'POST','/api/bands',{name:'De tweede avond'})).j;
  const remote = '/api/b/'+other.slug;
  const foreign = (await call(A,'POST',remote+'/songs',{body:'Title: Havenlicht\n\n[Intro]\nCm7 F\nDe maan bij de strandpaal\n'})).j;
  const saved = (await call(A,'POST',remote+'/sheets',{name:'Blauwe grepen',chords:[{n:'Cm7',b:1,f:[-1,3,1,3,1,3],g:[0,2,1,3,1,4]}]})).j;
  for (const [w,h] of [[390,844],[1440,900]]) {
    await A.size(w,h);
    await A.go('/b/'+home.slug+'/vandaag');
    await A.click('#srchBtn');
    await A.ev(`${typeQ('Havenlicht')};${key('Enter')}`);
    check(await A.until(`const rows=[...document.querySelectorAll('#srList [aria-labelledby="srh-song"] [role=option]')];
      return !srch.hidden&&rows.length===2&&rows[0].querySelector('.srband').textContent===${JSON.stringify(home.name)}
        &&rows[1].querySelector('.srband').textContent===${JSON.stringify(other.name)}
        &&rows.every(a=>a.scrollWidth<=a.clientWidth+1&&a.getBoundingClientRect().right<=innerWidth)`),
      w+' same title in two bands shows both band labels and waits for a choice');
    if(process.env.E2E_SHOTS){
      mkdirSync(process.env.E2E_SHOTS,{recursive:true});
      await A.shot(`${process.env.E2E_SHOTS}/search-bands-${w}.png`);
    }
    await A.click(`#srList a[href="/b/${other.slug}/liedjes/${foreign.id}"]`);
    check(await A.until(`return location.pathname==='/b/${other.slug}/liedjes/${foreign.id}'&&
      !!document.querySelector('#vSongs.active.has-song')&&(await (await fetch('/api/me')).json()).id===${other.member}`),
      w+' selecting the other result actually switches the tab to that membership');
  }
  await A.go('/b/'+home.slug+'/vandaag');
  await A.click('#srchBtn');
  await A.ev(typeQ('strandpaal'));
  check(await A.until(`return document.querySelector('#srList .sropt .srband')?.textContent===${JSON.stringify(other.name)}`),'a permitted lyric match is labeled with its home band');
  await A.ev(typeQ('Cm7'));
  check(await A.until(`return !!document.querySelector('#srh-grip')&&document.querySelector('#srList a[href="/b/${other.slug}/grepen?collectie=${saved.id}"]')?.textContent.includes('Blauwe grepen')`),
    'chord lookup finds a saved voicing as well as the local instrument library');
  await A.ev(typeQ('Anna'));
  const person=`#srList a[href="/b/${other.slug}/band/leden?lid=${other.member}"]`;
  check(await A.until(`return !!document.querySelector(${JSON.stringify(person)})`),'a member result points to the chosen band profile');
  await A.click(person);
  check(await A.until(`return location.pathname==='/b/${other.slug}/band/leden'&&
    document.querySelector('#inspB .mcardp[data-card="${other.member}"]')?.textContent.includes('Anna')`),
    'open that member’s active profile in the right band');
  finish();
} catch (e) { finish(e) }
