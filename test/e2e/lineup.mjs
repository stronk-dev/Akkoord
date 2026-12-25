import { listenShots, uploadRound } from './listenshots.mjs';
// Browser test of band transitions (docs/DESIGN.md §10.2b, UX §4q): Bandregels
// accepted by the lids; a member
// leaves through the Vertrek (keeps one part as a band layer, takes one
// along) and becomes oud-lid; a newcomer gets a Leerlijst with the
// predecessor's part and ticks it off (shared as a count only); the band goes
// Rustend (edits refused, the export downloads, the Kroniek shows); two
// former lids, one of them the oud-lid, wake it.
// usage: node test/e2e/lineup.mjs <baseURL> <invite> <direct1> <direct2> <direct3>   (see run.sh)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const M54SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
const [BASE, INV, D1, D2, D3] = process.argv.slice(2);
const page = () => newPage(BASE);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const day = n => { const d = new Date(Date.now() + n * 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` };
const path = `return location.pathname.replace(RegExp('^/b/[a-z0-9-]+(?=/|$)'),'')`;
const tierOf = async p => (await call(p, 'GET', '/api/me')).j?.tier;
const stroke = id => ({ id, tool: 'pen', w: 0.12, s: 'Couplet', o: 0, k: '', p: [[1, 0.5], [3, 0.6]] });
// A two-click (armed) button.
const armClick = async (p, sel) => { await p.click(sel); await sleep(120); await p.click(sel) };

try {
  const A = await page(), B = await page(), S = await page(), N = await page();
  await A.join(INV, 'Anna');
  await B.join(D1, 'Bas');
  await S.join(D2, 'Sanne');
  await N.join(D3, 'Nina');
  const sid = (await call(S, 'GET', '/api/me')).j.id, nid = (await call(N, 'GET', '/api/me')).j.id;

  // The band's material: three songs on the next gig's setlist; Sanne's ink on two.
  const songs = [];
  for (const t of ['Havenlicht', 'Nachtbus', 'Zomerstorm']) songs.push((await call(A, 'POST', '/api/songs', { body: `Title: ${t}\nKey: C\n\n[Couplet]\nC        G\nla la la la\n` })).j.id);
  const sl = (await call(A, 'POST', '/api/setlists', { name: 'Zaterdag', items: songs.map(song => ({ song })) })).j;
  const gig = (await call(A, 'POST', '/api/planner/events', { day: day(7), part: 'avond', kind: 'optreden', place: 'Paradiso', setlist: sl.id })).j;
  for (const [i, song] of songs.slice(0, 2).entries()) await call(S, 'PUT', `/api/ink/${song}/${sid}`, { base: 0, strokes: [stroke('s' + i)] });
  // Her own notes (E85): a private stroke and an own kanttekening on Zomerstorm, seen by her alone.
  const zrev = (await call(S, 'GET', `/api/songs/${songs[2]}`)).j.rev;
  check((await call(S, 'PUT', `/api/ink/${songs[2]}/private`, { base: 0, strokes: [stroke('sanne-priv')] })).status === 200
    && (await call(S, 'POST', `/api/margin/${songs[2]}`, { rev_id: zrev, from: 3, to: 3, whole: true, text: 'tel vier na de break' })).status === 200, 'setup: Sanne\'s private pen and own note');

  // A shared upload can go in the farewell folder. A private one stays with its owner.
  const source = await uploadRound(S, 'Repetitie');
  const solo = await uploadRound(S, 'Thuisopname');
  check(source.id && solo.id && (await call(S, 'POST', `/api/recordings/${source.id}/share`, { band: true })).status < 300, 'one shared and one private upload');

  // ---- Bandregels: Anna proposes, Bas and Nina accept (3 of 4 lids) ----
  await A.size(1280, 860);
  await A.go('/band/leden#afspraken');
  check(await A.until(`return document.getElementById('agBody')?.value.includes('Vertrekken')`), 'afspraken: the form starts from the prompts');
  await A.type('#agBody', 'Naam\n- De naam blijft bij wie doorgaat.\n\nVertrekken\n- Een maand van tevoren zeggen.\n');
  await A.ev(`document.querySelector('#agEdit .pri').click()`);
  check(await A.until(`return document.getElementById('agDraft')?.textContent.includes('Anna: ja')`), 'afspraken: proposed, the proposer votes ja');
  for (const [P, who] of [[B, 'Bas'], [N, 'Nina']]) {
    await P.size(1280, 860);
    await P.go('/band/leden#afspraken');
    await P.until(`return !!document.querySelector('#agDraft [data-agvote=ja]')`);
    await P.click('#agDraft [data-agvote=ja]');
    check(await P.until(`return document.getElementById('bAgree').textContent.includes('${who}: ja')||!!document.getElementById('agCurrent')`), `afspraken: ${who} votes ja`);
  }
  check(await N.until(`return document.getElementById('agCurrent')?.textContent.includes('Een maand van tevoren')`), 'afspraken: accepted by the lids, version 1 applies');

  // ---- a row's menu survives a late panel above it ----
  // Leden's panels above the rows (Wacht op jullie, the line-up, the crew)
  // load after the rows. When one grows while a row's menu is open, Chrome
  // keeps the row in place by scrolling the view (scroll anchoring): the
  // person did not scroll, so the menu stays. A scroll of their own still
  // closes it.
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('#bLeden [data-mid="${sid}"]')`);
  const frames = `await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))`;
  const rowMenu = `const e=document.querySelector('#bLeden [data-mid="${sid}"]');e.scrollIntoView({block:'center',behavior:'instant'});${frames};
    const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}));${frames};
    return {top:Math.round(r.top),scroll:document.getElementById('vBand').scrollTop,menu:!!document.querySelector('.pop.ctx')}`;
  const opened = await A.ev(rowMenu);
  check(opened.menu && opened.scroll > 0, 'late panel: the row menu opens on a scrolled Leden', opened);
  const grown = await A.ev(`const box=document.getElementById('lnExtras'),v=document.getElementById('vBand'),before=v.scrollTop;
    const row0=document.querySelector('#bLeden [data-mid="${sid}"]'),log=[],at0=row0.getBoundingClientRect().top;
    const seen=e=>log.push([e.target.id||e.target.nodeName,row0.getBoundingClientRect().top,!!document.querySelector('.pop.ctx')]);addEventListener('scroll',seen,true);
    box.hidden=false;const d=document.createElement('div');d.id='lateGrow';d.style.height='240px';box.append(d);${frames};${frames};removeEventListener('scroll',seen,true);
    const row=document.querySelector('#bLeden [data-mid="${sid}"]');
    return {anchored:v.scrollTop-before,focus:document.activeElement?.id||document.activeElement?.className||document.activeElement?.nodeName,wacht:getComputedStyle(document.getElementById('wacht')).display,vtop:Math.round(v.getBoundingClientRect().top),btop:Math.round(box.getBoundingClientRect().top),at0,top:row.getBoundingClientRect().top,same:row===row0,log,menu:!!document.querySelector('.pop.ctx')}`);
  // S50: Leden opens with Wacht op jullie and the members, so the panel may grow in view (the person sees it);
  // scroll anchoring keeps the row only for a panel above the view. Either way the menu stays.
  check(grown.menu && (grown.anchored > 0 || grown.btop >= grown.vtop), 'late panel: a panel growing above the row keeps its menu open', grown);
  await A.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.getElementById('lateGrow')?.remove();${frames}`);
  check(await A.ev(`return !document.querySelector('.pop.ctx')`), 'late panel: Escape closes the row menu');
  await A.ev(rowMenu);
  const scrolled = await A.ev(`document.getElementById('vBand').scrollBy(0,120);${frames};${frames};return !!document.querySelector('.pop.ctx')`);
  check(!scrolled, 'late panel: the person scrolling still closes the row menu');

  // ---- a member leaves: Anna starts it from Sanne's row in Leden ----
  await A.go('/band/leden');
  await A.until(`return !!document.querySelector('#bLeden [data-mid="${sid}"]')`);
  await A.ev(`const e=document.querySelector('#bLeden [data-mid="${sid}"]');const r=e.getBoundingClientRect();e.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,clientX:r.left+20,clientY:r.top+10}))`);
  const item = await A.until(`return [...document.querySelectorAll('.pop.ctx button')].find(b=>b.textContent.includes('Sanne vertrekt'))?.textContent`);
  check(!!item, 'leave: a lid has "Sanne vertrekt…" on her row', item);
  await A.ev(`[...document.querySelectorAll('.pop.ctx button')].find(b=>b.textContent.includes('Sanne vertrekt')).click()`);
  check(await A.until(`return document.getElementById('depPanel')&&document.getElementById('inspT').textContent.includes('Sanne vertrekt')`), 'leave: the Vertrek opens for the lid');
  check(await A.ev(`return [...document.querySelectorAll('#depPanel [data-choice]')].every(b=>b.getAttribute('aria-disabled')==='true')&&document.querySelectorAll('#depPanel .depitems li').length===2`), 'leave: the lid sees her two songs, the choices are hers');
  check(await A.ev(`return document.querySelector('#depPanel .lnagree')?.textContent.includes('Een maand van tevoren')`), 'afspraken: shown when someone leaves');

  check(await A.ev(`return document.querySelector('#depPanel [data-dep=finish]')?.textContent==='Vertrek voltooien'`), 'a departure has its own completion action');
  await A.click('#depAfscheid');
  check(await A.until(`return (await (await fetch('/api/departures')).json()).some(d=>d.afscheid)`), 'lid leaves the folder open');

  // Sanne sees it in Leden and chooses: keep Havenlicht (default), take Nachtbus.
  await S.size(1280, 860);
  await S.go('/band/leden');
  check(await S.until(`return document.querySelector('#depList')?.textContent.includes('kies wat je achterlaat')`), 'leave: the leaver sees "Jij vertrekt" in Leden');
  await S.click('#depList [data-open-dep]');
  await S.until(`return !!document.getElementById('depPanel')`);
  check(await S.ev(`return document.querySelector('#depOwn a')?.getAttribute('href') === '/ik/opnames'`), 'leave: Vertrek links to the personal library');
  await S.type('#depPart', 'drums');
  await S.ev(`document.querySelector('#depPanel li[data-song="${songs[1]}"] [data-choice=take]').click()`);
  check(await S.until(`return document.querySelector('#depPanel li[data-song="${songs[1]}"] [data-choice=take]').classList.contains('on')`), 'leave: the leaver picks "Meenemen"');
  // The part saves on its own (debounced), apart from the choice: wait for both on the server.
  const depId = (await call(S, 'GET', '/api/departures')).j[0].id;
  let dep = {};
  for (let i = 0; i < 40; i++) { dep = (await call(S, 'GET', `/api/departures/${depId}`)).j; if (dep.part === 'drums' && dep.items?.find(x => x.song === songs[1])?.choice === 'take') break; await sleep(150) }
  check(dep.part === 'drums' && dep.items?.find(i => i.song === songs[1])?.choice === 'take', 'leave: part and choice saved', dep);
  const tk = await S.ev(`const h=document.getElementById('depTake').getAttribute('href');const r=await fetch(h);return {cd:r.headers.get('Content-Disposition'),t:await r.text()}`);
  check(/attachment/.test(tk.cd) && tk.t.includes('Nachtbus') && !tk.t.includes('Havenlicht') && !tk.t.includes('la la'), 'leave: the takeaway has the taken song, no text', tk);
  check(tk.t.includes('tel vier na de break') && tk.t.includes('sanne-priv') && /"section": "Couplet"/.test(tk.t), 'E85: her own note and private pen are in her download, with the section, no line', tk.t);
  check(await S.ev(`const p=document.getElementById('depOwnNotes');return !!p&&p.offsetWidth>0&&/download/.test(p.textContent)`), 'E85: the Vertrek says her own notes always go into her download');
  check(await A.ev(`return !document.getElementById('depOwnNotes')`), 'E85: the lid\'s Vertrek panel does not mention them');
  await armClick(S, '#depPanel [data-dep=finish]');
  check(await S.until(`return document.getElementById('vBye')?.classList.contains('active')&&document.getElementById('byeTitle')?.textContent.includes('Oud-lid')`, 12000), 'oud-lid: lands on the farewell page',
    await S.ev(`return [document.querySelector('.view.active')?.id, document.body.dataset.tier]`));
  check(await tierOf(S) === 'oud-lid', 'oud-lid: the tier');
  const kept = await S.ev(`return await (await fetch('/api/afscheid/takeaway')).text()`);
  check(kept.includes('tel vier na de break') && kept.includes('sanne-priv'), 'E85: after leaving, her download still has her own notes', kept.slice(0, 400));
  check(JSON.stringify(await S.ev(`return [...document.querySelectorAll('nav.rail a[data-nav]')].filter(a=>getComputedStyle(a).display!=='none').map(a=>a.dataset.nav)`)) === '["vandaag","overleg","scene","ik"]', 'oud-lid: Vandaag, Overleg, Scene (her home) and Ik in the rail');
  for (const p of ['/api/songs', `/api/songs/${songs[0]}`, '/api/members', '/api/convs', '/api/recordings', '/api/planner']) {
    const r = await call(S, 'GET', p);
    check(r.status === 403, `oud-lid: ${p} refused`, r.status);
  }
  await S.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await S.click('#byeMap [data-listen]');
  check(await S.until(`const a=document.querySelector('#recAudio');return a.currentTime>0 && a.src.includes('/recordings/${source.id}/audio') && document.querySelector('#recMini .rmvia')?.textContent.includes('Afscheidsmap')`), 'oud-lid: own recording plays through the shared controls');
  await listenShots(S, 'farewell', '#byeMap ak-preview');
  check(await S.ev(`return !document.querySelector('#byeMap [data-rec="${solo.id}"]')`), 'the personal round is outside the farewell folder');
  await S.click('#byeOwn');
  check(await S.until(`return location.pathname.endsWith('/ik/opnames') && !!document.querySelector('#ownRecs [data-rec="${solo.id}"] ak-preview')`), 'farewell links to the private recording');
  check(await S.ev(`return (await fetch(document.querySelector('#ownRecs ak-preview').dataset.url)).ok`), 'the departed owner still hears the private recording');
  check((await call(A, 'GET', `/api/recordings/${solo.id}/audio`)).status === 404, 'the former band has no access to the private original');
  await S.go('/liedjes');
  check(await S.until(`${path}==='/afscheid'`), 'oud-lid: Liedjes leads to the farewell page');
  await S.go('/ik');
  check(await S.until(`return !!document.querySelector('#ikOverview [data-farewell][href$="/afscheid"]')`), 'Ik shows the open farewell folder');
  await S.click('#ikOverview [data-farewell]');
  check(await S.until(`${path}==='/afscheid'&&!!document.querySelector('#byeMap [data-rec="${source.id}"]')`), 'the folder opens with my recording');
  // The folder is the former member's page only: a lid opening an old /afscheid link lands on Vandaag.
  await A.go('/afscheid');
  check(await A.until(`${path}==='/vandaag'&&document.getElementById('vToday').classList.contains('active')&&!document.getElementById('vBye').classList.contains('active')`), 'lid: /afscheid lands on Vandaag', await A.ev(path));
  // Overleg's composers and topic page are a band's: the oud-lid lands on their Inbox.
  for (const to of ['/overleg/nieuw', '/overleg/ruimte/nieuw', '/overleg/onderwerpen']) {
    await S.go(to);
    check(await S.until(`${path}==='/overleg/inbox'&&!!document.querySelector('#vTalk.active #talkIndex')&&!document.querySelector('#vTalk #tNew,#vTalk #tNewSp,#vTalk #bTalk')`), `oud-lid: ${to} lands on the Inbox`, await S.ev(path));
  }
  // The kept part is a labelled band layer; the taken one left.
  const ink0 = (await call(A, 'GET', `/api/ink/${songs[0]}`)).j, ink1 = (await call(A, 'GET', `/api/ink/${songs[1]}`)).j;
  check(ink0.length === 1 && ink0[0].layer === sid && ink0[0].part === 'Partij van Sanne (drums)', 'leave: the kept part is a band layer', ink0);
  check(ink1.length === 0, 'leave: the taken layer left the band', ink1);
  await A.go(`/band/leden`);
  check(await A.until(`return document.querySelector('#bLeden [data-mid="${sid}"] .tierpill')?.textContent==='Oud-lid'`), 'leave: Leden shows her as oud-lid');

  // ---- a newcomer's werklijst (M54: given from the gig, with the former member's parts; Leden only lists) ----
  await A.go(`/band/leden#leerlijst`);
  await A.until(`return !!document.getElementById('bLeden')`);
  check(await A.ev(`return !document.getElementById('learnMake')`), 'M54: Band → Leden has no werklijst maker');
  await A.go(`/afspraak/${gig.id}`);
  check(await A.until(`return !!document.querySelector('#afLearn:not([hidden]) #afLearnPred')`, 9000), 'M54: the gig\'s set block offers the former member\'s parts');
  if (M54SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(400);
    await A.ev(`document.getElementById('afLearn')?.scrollIntoView({block:'center'})`); await sleep(150);
    await A.shot(`${M54SHOTS}/m54-werklijstgig-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  if (M54SHOTS) { await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1280, 860); await sleep(300) }
  await A.ev(`const w=document.getElementById('afLearnWho');w.value='${nid}';w.dispatchEvent(new Event('change'));document.getElementById('afLearnPred').value='${sid}'`);
  await A.click('#afLearnGo');
  await A.go(`/band/leden#leerlijst`);
  check(await A.until(`return document.querySelector('#bLearn .lnlist')?.textContent.includes('Nina')`), 'werklijst: given to Nina, listed under Gegeven werklijsten');
  if (M54SHOTS) for (const [w, h] of [[1440, 900], [390, 844]]) for (const dark of [false, true]) {
    await A.size(w, h); await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: dark ? 'dark' : 'light' }] }); await sleep(400);
    await A.ev(`document.getElementById('bLearn')?.scrollIntoView({block:'start'})`); await sleep(150);
    await A.shot(`${M54SHOTS}/m54-werklijsten-${w}-${dark ? 'dark' : 'light'}.png`);
  }
  if (M54SHOTS) { await A.send('Emulation.setEmulatedMedia', { features: [] }); await A.size(1280, 860); await sleep(300) }
  await N.size(1280, 860);
  await N.go('/band/leden#leerlijst');
  // Leden only counts and points to her one list (UX §4ap); the songs and their tick live on Oefenen.
  check(await N.until(`return document.getElementById('learnCount')?.textContent.startsWith('0 van 3 afgevinkt')&&!document.querySelector('#bLearn input[type=checkbox]')`), 'leerlijst: Leden counts, no second tick box',
    await N.ev(`return document.getElementById('bLearn').textContent`));
  check(await N.ev(`return document.getElementById('bLearn').textContent.includes('Paradiso')`), 'leerlijst: made for the next gig');
  await N.click('#learnGo');
  check(await N.until(`${path}==='/oefenen'&&document.querySelectorAll('#prLearnG li[data-learn]').length===3`), 'leerlijst: one tap to the band\'s three songs in her one list');
  const first = await N.ev(`const li=document.querySelector('#prLearnG li[data-learn]');return {title:li.querySelector('.t b').textContent,part:li.querySelector('.prExtra a[href^="/liedjes/"]')?.textContent.trim(),trainer:!!li.querySelector('[data-wissel="${songs[0]}"]')}`);
  check(first.title === 'Havenlicht' && first.part?.includes('Partij van Sanne (drums)') && first.trainer, 'leerlijst: ordered for the gig, the predecessor\'s part and the trainer', first);
  await N.click('#prLearnG li[data-learn] [data-done]');
  check(await N.until(`return document.getElementById('prLearnLeft')?.textContent.startsWith('1 van 3')`), 'leerlijst: ticked off on Oefenen');
  await A.go('/band/leden');
  check(await A.until(`return document.getElementById('learnOverview')?.textContent.includes('deelt de voortgang niet')`), 'leerlijst: private by default (the band sees no count)');
  await N.ev(`document.getElementById('prLearnShare').click()`);
  await sleep(400);
  await A.go('/band/leden');
  check(await A.until(`return document.getElementById('learnOverview')?.textContent.includes('1 van 3 afgevinkt')`), 'leerlijst: shared, the band sees only the count',
    await A.ev(`return document.getElementById('learnOverview')?.textContent`));

  // ---- Rustend ----
  await A.go('/band/instellingen#rusten');
  await A.until(`return !!document.getElementById('restBtn')`);
  await armClick(A, '#restBtn');
  check(await A.until(`return document.getElementById('rustVotes')?.textContent.includes('Anna')`), 'rust: Anna\'s vote counts (1 of 2)');
  await B.size(1280, 860);
  await B.go('/band/instellingen#rusten');
  await B.until(`return !!document.getElementById('restBtn')`);
  await armClick(B, '#restBtn');
  check(await B.until(`return document.getElementById('rustState')?.textContent.includes('rust de band')`, 12000), 'rust: the band rests');
  check(await B.until(`return document.getElementById('bandPausedBar')?.textContent.includes('Deze band rust')`), 'rust: the bar says so');
  const ed = await call(A, 'PUT', `/api/songs/${songs[0]}`, { body: 'Title: x', base: 1 });
  check(ed.status === 403 && ed.j?.reason === 'rustend', 'rust: edits are refused', ed);
  check((await call(A, 'GET', `/api/songs/${songs[0]}`)).status === 200, 'rust: reading works');
  await A.go('/band/instellingen#rusten');
  // One band export (Exporteren, lid only); the old /api/export path answers with the same zip.
  check(await A.until(`return !document.getElementById('exportBtn')&&document.querySelectorAll('#bExport').length===1`), 'one export button in Band → Instellingen (Exporteren)');
  const zip = await A.until(`const a=document.getElementById('bExport');if(!a)return null;const r=await fetch(a.getAttribute('href'));const b=new Uint8Array(await r.arrayBuffer());const s=new TextDecoder('latin1').decode(b);
    const o=await fetch('/api/export');const ob=new TextDecoder('latin1').decode(new Uint8Array(await o.arrayBuffer()));
    return {status:r.status,type:r.headers.get('Content-Type'),cd:r.headers.get('Content-Disposition'),pk:s.startsWith('PK'),index:s.includes('index.json'),song:/liedjes\\/Havenlicht-\\d+\\.txt/.test(s),vers:s.includes('/versies/'),
      old:o.status===200&&ob.startsWith('PK')&&ob.includes('README.txt')&&ob.includes('/versies/')}`);
  check(zip && zip.status === 200 && zip.type === 'application/zip' && /attachment/.test(zip.cd) && zip.pk && zip.index && zip.song && zip.vers && zip.old, 'rust: the export downloads (zip with songs, versions, index); the old path gives the same format', zip);
  await A.go('/band#kroniek');
  const kr = await A.until(`const t=document.getElementById('bKron')?.textContent||'';return t.includes('De band gaat rusten')&&t`);
  check(kr && kr.includes('Sanne neemt afscheid (drums)') && kr.includes('Eerste liedje') && kr.includes('Nina komt erbij'), 'rust: the Kroniek shows', kr);
  // The shared upload's day reads as an evening (W44), never "Sessie".
  check(kr && /Avond opgenomen \(\d+ opnames?\)/.test(kr) && !/sessie/i.test(kr), 'kroniek: a recorded day reads Avond opgenomen', kr);
  const SHOTS = process.env.E2E_SHOTS || process.env.SHOTS;
  if (SHOTS) for (const [w, h] of [[390, 844], [1440, 900]]) for (const theme of ['light', 'dark']) {
    await A.size(w, h);
    await A.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
    await A.ev(`const r=[...document.querySelectorAll('#bKron *')].find(e=>e.children.length===0&&/Avond opgenomen/.test(e.textContent));r?.scrollIntoView({block:'center'})`);
    await sleep(300);
    await A.shot(`${SHOTS}/w44-kroniek-${w}-${theme}.png`);
  }
  if (SHOTS) { await A.size(1440, 900); await A.send('Emulation.setEmulatedMedia', { features: [] }) }

  // ---- Wekken: the oud-lid and Bas, two former lids ----
  await S.go('/afscheid');
  check(await S.until(`return !!document.getElementById('byeWake')`), 'wekken: the oud-lid may wake the resting band');
  check(await S.until(`return document.getElementById('byeKroniek')?.textContent.includes('De band gaat rusten')`), 'wekken: the oud-lid reads the Kroniek of the resting band');
  await armClick(S, '#byeWake');
  check(await S.until(`return document.getElementById('byeWake')?.disabled`), 'wekken: one vote (needs two)');
  check((await call(A, 'GET', '/api/rust')).j.resting, 'wekken: still resting after one vote');
  await B.go('/band/instellingen#rusten');
  await B.until(`return !!document.getElementById('wakeBtn')`);
  await armClick(B, '#wakeBtn');
  check(await B.until(`return !(await (await fetch('/api/rust')).json()).resting`, 9000), 'wekken: two former lids wake the band');
  const ed2 = await call(A, 'POST', '/api/songs', { body: 'Title: Reünie\n\n[Couplet]\nC\nla\n' });
  check(ed2.status === 201, 'wekken: edits work again', ed2.status);
  // The live tier change reloads Sanne's tab. Wait through that navigation
  // and verify the restored membership on the same account.
  check(await S.until(`const r=await fetch('/api/me');const me=await r.json();return me.id===${sid}&&me.tier==='lid'`,9000), 'wekken: Sanne has her place back');
  await A.go('/overleg');
  check(await A.until(`return document.getElementById('vTalk').textContent.includes('De band is wakker')`, 9000), 'wekken: the band hears it in Algemeen');
  finish();
} catch (e) { finish(e) }
