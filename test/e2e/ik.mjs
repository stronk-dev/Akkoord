// Browser test of Ik → Instellingen with structure (U40a, UX §4ad): Bram is
// lid of De Wolven and of Koperkapel. Instellingen is one page of ten groups
// with a jump list and a filter; every setting is one row (label, value,
// Wijzigen). Privacy and Account are groups, their old URLs open them. The
// bell ends with "Meldingen instellen"; Meldingen holds one reminders switch
// per band. Ingrijpend lists a leave row per band (another band's switches
// there first) and Account verwijderen last. On a phone each group is a page
// of its own. Ik → Overzicht (U40c, /ik) is Bram as a person: his bands
// with his roles and an invaller's end date, the account state and one line
// to Vandaag, a row for gig tasks; Jij in {band} (/ik/profiel) holds the profile.
// usage: node test/e2e/ik.mjs <baseURL> <newWolven> <newKoperkapel> <directKoperkapel> <db>   (see runner.mjs)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIRECT_K] = process.argv.slice(2);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS;
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const shot = async (p, name) => { if (SHOTS) { await sleep(200); await p.shot(`${SHOTS}/ik-${name}.png`) } };
const shown = sel => `return [...document.querySelectorAll(${JSON.stringify(sel)})].filter(e=>e.offsetWidth>0)`;
const typeFilter = v => `const f=document.getElementById('ikFilter');f.value=${JSON.stringify(v)};f.dispatchEvent(new Event('input',{bubbles:true}))`;
const fits = p => p.ev(`return document.documentElement.scrollWidth<=innerWidth+1&&document.getElementById('vIk').scrollWidth<=document.getElementById('vIk').clientWidth+1`);

try {
  const K = await newPage(BASE), A = await newPage(BASE);
  await K.join(NEW_K, 'Karel');
  await A.join(NEW_W, 'Bram');
  await A.go(DIRECT_K.replace(BASE, ''));
  await A.until(`return document.getElementById('inbT')?.textContent.includes('Meedoen als')`);
  await A.age16(); await A.click('#inbA .pri');
  check(await A.until(`return location.pathname.startsWith('/b/koperkapel/')`), 'setup: Bram is in Koperkapel too');

  // ---------- one page, ten groups ----------
  await A.size(1440, 900);
  await A.go('/b/de-wolven/ik/instellingen');
  check(await A.until(`return document.querySelectorAll('#ikJump a').length===10`), 'Instellingen: a jump list of ten groups');
  const tabs = await A.ev(`return [...document.querySelectorAll('#ikTabs a')].filter(a=>!a.hidden).map(a=>a.dataset.tab).join(',')`);
  check(tabs === 'overzicht,agenda,wiebetaaldwat,muzikantkaart,uitnodigen,instellingen', 'Ik: six tabs (Uitnodigen: SC08), Overzicht first, no Profiel, Privacy or Account tab', tabs);
  check(await A.ev(`const nav=document.getElementById('ikJump').getBoundingClientRect();
    const row=[...document.querySelectorAll('#ikSet .srhead')].find(e=>e.offsetWidth)?.getBoundingClientRect();
    return row && row.left>=nav.right && row.width>=800 && row.right<=innerWidth+1`),
    'settings leave room for both the jump list and the active label, value and edit action');
  const groups = await A.ev(`return [...document.querySelectorAll('#ikJump a')].map(a=>a.querySelector('.jt').textContent).join(' | ')`);
  check(groups === 'Jij in De Wolven | Weergave en muziek | Luisteren en diensten | Meldingen instellen | Privacy | Account | Apparaten | Dit apparaat | Je gegevens en hulp | Ingrijpend', 'the groups in the designed order', groups);
  check(await A.ev(`const r=document.querySelector('[data-row="f-theme"]');return r.querySelector('.srlab').textContent==='Thema'&&r.querySelector('.srv').textContent.length>0&&r.querySelector('[data-unfold]').textContent==='Wijzigen'&&r.querySelector('.sred').hidden`), 'a row: label, value in words, Wijzigen; the editor folded');
  await A.click('[data-unfold="f-theme"]');
  check(await A.until(`return !document.querySelector('[data-row="f-theme"] .sred').hidden&&!!document.querySelector('[data-set=theme][data-v=dark]').offsetWidth`), 'Wijzigen unfolds the control under the row');
  await A.click('[data-set=theme][data-v=dark]');
  check(await A.until(`const r=document.querySelector('[data-row="f-theme"]');return r.querySelector('.srv').textContent==='Donker'&&!r.querySelector('.sred').hidden`), 'a change shows in the value; the row stays open');
  check(await A.ev(`const p=document.querySelector('#ikProfile > .small');return p?.textContent.includes('In Koperkapel heb je een eigen naam, foto en rollen')&&!!p.querySelector('a[href="/b/koperkapel/ik/instellingen#jij"]')`), 'Jij in De Wolven: points to the own profile in Koperkapel');
  check(await A.ev(`return document.querySelector('[data-group=jij]').getBoundingClientRect().top<document.querySelector('[data-group=weergave]').getBoundingClientRect().top`), 'Jij in De Wolven comes first');
  check(await fits(A), '1440: no sideways scroll');
  await shot(A, 'instellingen-1440');

  // ---------- the filter ----------
  await A.ev(typeFilter('wachtwoord'));
  check(await A.until(`const v=[...document.querySelectorAll('#ikGroups .srow')].filter(r=>r.offsetWidth>0).map(r=>r.dataset.row);return v.includes('signin')&&!v.includes('f-theme')&&v`), 'filter "wachtwoord": Inloggen zonder dit apparaat, not Thema');
  check(await A.ev(`return [...document.querySelectorAll('#ikGroups .sgroup')].filter(g=>g.offsetWidth>0).map(g=>g.dataset.group).join()==='account'`), 'filter: only the matching group, its heading kept');
  await shot(A, 'filter-1440');
  await A.ev(typeFilter('zzqx'));
  check(await A.until(`const n=document.getElementById('ikNoHit');return n.offsetWidth>0&&n.textContent.includes('Geen instelling gevonden')&&n.textContent.includes('Zoek in heel Akkoord')`), 'filter, nothing found: one line and Zoek in heel Akkoord');
  await A.ev(`document.getElementById('ikFilter').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  check(await A.until(`return document.getElementById('ikFilter').value===''&&document.getElementById('ikNoHit').hidden&&document.querySelector('[data-row="f-theme"]').offsetWidth>0`), 'Esc clears the filter');

  // ---------- the jump list ----------
  await A.click('#ikJump a[data-jump=meldingen]');
  check(await A.until(`return location.hash==='#meldingen'&&location.pathname==='/b/de-wolven/ik/instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='meldingen'`), 'jump: sets /ik/instellingen#meldingen and lights the group');
  check(await A.until(`const r=document.querySelector('[data-group=meldingen]').getBoundingClientRect();return r.top>=-2&&r.top<200`), 'jump: Meldingen scrolled into view');

  // ---------- Meldingen: reminders per band ----------
  check(await A.until(`return /De Wolven aan · Koperkapel aan/.test(document.querySelector('[data-row=reminders] .srv')?.textContent||'')`), 'Herinneringen: one value per band, both on', await A.ev(`return document.querySelector('[data-row=reminders]')?.textContent`));
  check(await A.ev(`return [...document.querySelectorAll('#ikReminders [data-remind-band]')].map(i=>i.dataset.remindBand).join()==='de-wolven,koperkapel'`), 'the tab\'s band first');
  await A.click('[data-unfold=reminders]');
  await A.click('#ikReminders [data-remind-band=koperkapel]');
  check(await A.until(`return (await (await fetch('/api/b/koperkapel/reminders')).json()).enabled===false`), 'Koperkapel off from De Wolven, no band switch');
  check(await A.until(`return /De Wolven aan · Koperkapel uit/.test(document.querySelector('[data-row=reminders] .srv').textContent)&&location.pathname.startsWith('/b/de-wolven/')`), 'the value follows; still in De Wolven');
  check((await call(A, 'GET', '/api/b/de-wolven/reminders')).j?.enabled === true, 'De Wolven stays on');
  check(await A.ev(`return !!document.querySelector('[data-group=meldingen] #ntDevices')&&!document.querySelector('#pvPush')&&!!document.querySelector('[data-group=apparaten] #devices')&&!!document.querySelector('[data-group=meldingen] [data-field=moments]')`), 'Meldingen links to the single device list and keeps the tips');
  // Bandgesprekken stil, per band: Stil, and under it "Ook vermeldingen stil" (only with Stil).
  await A.click('[data-unfold=talkmute]');
  await A.until(`return !!document.querySelector('#ikTalkMute input[data-talkmute=koperkapel]:not([disabled])')`);
  check(await A.ev(`return document.querySelector('#ikTalkMute [data-talkquiet=koperkapel]').disabled&&/@naam/.test(document.querySelector('[data-row=talkmute] .sred').textContent)`), 'Bandgesprekken stil: Ook vermeldingen stil waits for Stil; the line says mentions still come through');
  await A.click('#ikTalkMute input[data-talkmute=koperkapel]');
  await A.until(`return !document.querySelector('#ikTalkMute [data-talkquiet=koperkapel]').disabled`);
  await A.click('#ikTalkMute input[data-talkquiet=koperkapel]');
  check(await A.until(`const j=await (await fetch('/api/b/koperkapel/talk/muted')).json();return j.muted&&j.quiet&&/Koperkapel helemaal stil/.test(document.querySelector('[data-row=talkmute] .srv').textContent)`), 'Koperkapel helemaal stil: stored and in the value');
  await A.click('#ikTalkMute input[data-talkmute=koperkapel]');
  check(await A.until(`const j=await (await fetch('/api/b/koperkapel/talk/muted')).json();return !j.muted&&!j.quiet&&document.querySelector('#ikTalkMute [data-talkquiet=koperkapel]').disabled`), 'Stil off takes Ook vermeldingen stil with it');
  await shot(A, 'meldingen-1440');

  // ---------- the bell: Meldingen instellen ----------
  await A.go('/b/de-wolven/liedjes');
  await A.click('#noticeBtn');
  check(await A.until(`const settings=document.getElementById('ntSettings');return settings?.textContent.trim()==='Meldingen instellen' && settings.getAttribute('href')==='/ik/instellingen#meldingen'`), 'bell: Meldingen instellen at its foot');
  await A.click('#ntSettings');
  check(await A.until(`return location.pathname.endsWith('/ik/instellingen')&&location.hash==='#meldingen'&&!document.getElementById('ikSettings').hidden&&document.getElementById('insp').hidden`), 'bell → Ik → Instellingen → Meldingen');

  // ---------- old URLs open their groups ----------
  await A.go('/b/de-wolven/ik/privacy');
  check(await A.until(`return !!document.getElementById('pvOpen')&&document.querySelector('#ikTabs a.on')?.dataset.tab==='instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='privacy'`), '/ik/privacy: Instellingen at Privacy');
  await A.go('/b/de-wolven/ik/account');
  check(await A.until(`return !!document.querySelector('#ikAccount #personal')&&document.querySelector('#ikJump a.on')?.dataset.jump==='account'`), '/ik/account: Instellingen at Account');
  check(await A.until(`return /Nog niet gemaakt/.test(document.getElementById('phraseVal')?.textContent||'')`), 'Herstelcode row: Nog niet gemaakt');
  check(await A.ev(`return !document.querySelector('[data-adm=go]')&&![...document.querySelectorAll('#ikSettings button')].some(b=>b.textContent.includes('Naar Beheer'))`), 'no Naar Beheer in Account');

  // ---------- Ingrijpend ----------
  const danger = await A.ev(`return [...document.querySelectorAll('#ikDanger .srow')].map(r=>r.querySelector('.srlab').textContent).join(' | ')`);
  check(danger === 'Uit De Wolven vertrekken… | Uit Koperkapel vertrekken… | Account verwijderen…', 'Ingrijpend: a leave row per band, Account verwijderen last', danger);
  check(await A.ev(`return document.querySelector('[data-group=ingrijpend] .sgi').textContent.startsWith('Dingen die je niet zomaar terugdraait')&&document.querySelector('[data-row=delete] .srv').textContent.includes('niet over één band')`), 'Ingrijpend: its intro and "niet over één band"');
  check(await A.ev(`return document.querySelector('[data-row=leave-koperkapel] .srv').textContent.includes('Akkoord gaat eerst naar Koperkapel')`), 'another band\'s row says it switches first');
  await A.ev(`document.querySelector('#ikJump a[data-jump=ingrijpend]').click()`);
  await shot(A, 'ingrijpend-1440');
  await A.click('[data-leave=koperkapel]');
  check(await A.until(`return location.pathname==='/b/koperkapel/ik/instellingen'&&location.hash==='#ingrijpend'&&!location.search.includes('vertrek')`, 10000), 'leave Koperkapel: switches to Koperkapel, at Ingrijpend');
  check(await A.until(`return !!document.getElementById('depPanel')&&document.getElementById('inspT')?.textContent==='Ik vertrek'`, 8000), 'leave Koperkapel: the Vertrek opens, as from Leden');
  await A.ev(`document.getElementById('inspX').click()`);

  // ---------- a phone: each group a page of its own ----------
  await A.size(390, 844);
  await A.go('/b/de-wolven/ik/instellingen');
  check(await A.until(`return document.querySelectorAll('#ikJump a').length===10&&document.getElementById('ikJump').offsetWidth>0&&document.querySelector('#ikGroups .sgroup')?.offsetWidth===0`), '390: the list of groups');
  check(await A.ev(`const a=document.querySelector('#ikJump a[data-jump=jij]');return a.getBoundingClientRect().height>=44&&a.querySelector('.js').textContent.startsWith('Bram')`), '390: a group with its summary, at least 44 px');
  check(await fits(A), '390: no sideways scroll');
  await shot(A, 'groups-390');
  await A.click('#ikJump a[data-jump=meldingen]');
  check(await A.until(`return location.hash==='#meldingen'&&document.querySelector('[data-group=meldingen]').offsetWidth>0&&document.querySelector('[data-group=weergave]').offsetWidth===0&&document.getElementById('ikJump').offsetWidth===0`), '390: Meldingen opens as its own page');
  check(await A.ev(`return document.querySelector('[data-group=meldingen] .sgback').offsetWidth>0`), '390: with a way back to the list');
  check(await fits(A), '390: Meldingen fits');
  await shot(A, 'meldingen-390');
  await A.click('[data-group=meldingen] .sgback');
  check(await A.until(`return document.getElementById('ikJump').offsetWidth>0&&!location.hash`), '390: back to the list of groups');
  await A.ev(typeFilter('thema'));
  check(await A.until(`const r=document.querySelector('[data-row="f-theme"]');return r.offsetWidth>0&&r.closest('.sgroup').querySelector('.sgh').offsetWidth>0`), '390: the filter searches every group and names it');
  await shot(A, 'filter-390');
  await A.ev(typeFilter(''));
  await A.go('/b/de-wolven/ik/account');
  check(await A.until(`return document.getElementById('ikAccount').offsetWidth>0&&document.getElementById('ikJump').offsetWidth===0`), '390: /ik/account opens the Account group');

  // ---------- Ik → Overzicht: Bram as a person ----------
  // Karel makes Bram an invaller in Koperkapel until twelve days from now, then aanhang.
  const until = new Date(Date.now() + 12 * 864e5).toISOString().slice(0, 10);
  const bramK = (await call(K, 'GET', '/api/b/koperkapel/members')).j.find(m => m.name === 'Bram')?.id;
  check((await call(K, 'PUT', `/api/b/koperkapel/members/${bramK}/tier`, { tier: 'invaller' })).status === 200, 'setup: Bram is an invaller in Koperkapel');
  check((await call(K, 'PUT', `/api/b/koperkapel/members/${bramK}/invaller`, { until, after: 'aanhang' })).status === 200, 'setup: until day+12, then aanhang');
  await A.size(1440, 900);
  await A.go('/b/de-wolven/liedjes');
  await A.click('nav.rail a[data-nav=ik]');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik'&&document.querySelector('#ikTabs a.on')?.dataset.tab==='overzicht'&&!!document.querySelector('#ovBands .ovband')`, 10000), '1440: one tap on Ik opens Overzicht');
  check(await A.ev(`return document.querySelector('#ikOverview .tkop h2').textContent==='Bram'`), 'the Kop: your name');
  for (const [w,h] of [[1366,768],[1536,864],[1920,1080],[1440,900]]) {
    await A.size(w,h);
    const row = await A.ev(`const tiles=['ovBands','ovCard','ovAccount'].map(id=>document.getElementById(id));
      if (tiles.some(t=>!t)) return null;
      const boxes=tiles.map(t=>t.getBoundingClientRect());
      return {sameLine:boxes.every(r=>Math.abs(r.top-boxes[0].top)<2),
        usable:boxes.every(r=>r.width>=230 && r.right<=innerWidth+1),
        fit:tiles.every(t=>t.scrollWidth<=t.clientWidth+1),
        span:Math.round(boxes.at(-1).right-boxes[0].left)}`);
    check(row && row.sameLine && row.usable && row.fit && row.span>=1000,
      `${w}: bands, musician card and account can be scanned together`, row);
  }
  check(await A.ev(`const a=document.querySelector('#ovAccount .tuner[data-missing="3"]');
    if(!a)return false;
    const g=a.querySelector('.tuneGauge'), s=a.querySelector('.tuneStrings');
    return g.getBoundingClientRect().right<=s.getBoundingClientRect().left &&
      g.getAttribute('href').endsWith('/ik/instellingen#personal') &&
      g.querySelector('svg[role=img] title').textContent.includes('Nog 3 snaren te stemmen') &&
      g.querySelector('.tuneNeedle').parentElement.getAttribute('transform')==='rotate(-45 95 94)' &&
      [...s.querySelectorAll('a[data-tuned=false]')].map(e=>e.dataset.string).join()==='recovery,signin,device'`),
    '1440: the needle points three steps towards flat, with three missing strings beside it');
  const ctx = await A.ev(`return document.querySelector('#ikOverview .tkctx').textContent`);
  check(/Lid van De Wolven/.test(ctx) && /Invaller in Koperkapel t\/m \d+ \S+, daarna aanhang/.test(ctx), 'the Kop: who you are in each band, with the invaller\'s end date', ctx);
  const bands = await A.ev(`return [...document.querySelectorAll('#ovBands .ovband')].map(a=>a.textContent.replace(/\\s+/g,' ').trim())`);
  check(bands.length === 2 && bands[0].startsWith('De Wolven') && /Koperkapel invaller · t\/m .*, daarna aanhang/.test(bands[1]), 'Mijn bands: one row per band; the invaller row says until when', bands);
  check(await A.ev(`return !!document.querySelector('#ovBands [data-code]')`), 'Mijn bands: + Aansluiten met een code');
  check(await A.ev(`const a=document.getElementById('ovAccount');return a.querySelector('.tv').textContent==='Nog 3 dingen'&&a.querySelector('a.tmain').getAttribute('href').endsWith('/ik/instellingen#personal')&&/Herstelcode/.test(a.textContent)`), 'Je account: three strings missing; it opens the first one');
  check(await A.ev(`return document.querySelector('#ikOverview .tksum').textContent.startsWith('Nog 3 dingen te regelen voor je account.')`), 'the summary is about you: the account first');
  check(await A.ev(`const a=document.querySelector('#ovWait a');return /^(\\d+ dingen wachten op je|1 ding wacht op je|Niets dat op je wacht) · Vandaag ›$/.test(a.textContent.trim())&&a.getAttribute('href').endsWith('/vandaag')`), 'one line to Vandaag with its count', await A.ev(`return document.querySelector('#ovWait')?.textContent`));
  check(await A.ev(`return !document.querySelector('#ikOverview .tlist,#ikOverview .trow') &&
    document.querySelectorAll('#ikOverview #ikCrew[aria-haspopup=dialog]').length===1 &&
    document.querySelector('#ikCrew b')?.textContent==='Mijn taken'`), 'one row opens gig tasks without copying the Vandaag task list');
  check(await A.ev(`return document.getElementById('ovBands').getBoundingClientRect().bottom<=innerHeight&&document.getElementById('ovAccount').getBoundingClientRect().bottom<=innerHeight`), '1440: the bands and the account above the fold');
  check(await fits(A), '1440: Overzicht fits');
  await shot(A, 'overzicht-1440');
  // The picture opens Jij in De Wolven, unfolded to edit.
  await A.click('#ikOverview .ovpic');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/profiel'&&document.querySelector('#ikJump a.on')?.dataset.jump==='jij'&&document.getElementById('prName')?.offsetWidth>0&&!!document.querySelector('#ikProfile [data-p=pick]')?.offsetWidth`), 'the picture opens Jij in De Wolven with the name and photo editors open');
  await shot(A, 'profiel-1440');
  // The old profile anchor lands on the roles row.
  await A.go('/b/de-wolven/ik#prRoles');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/profiel'&&location.hash==='#prRoles'&&document.getElementById('prRoles')?.offsetWidth>0`), '/ik#prRoles → Jij in De Wolven, the roles open');
  await A.go('/b/de-wolven/ik');
  await A.until(`return !!document.querySelector('#ovAccount a.tmain')`);
  await A.click('#ovAccount a.tmain');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/instellingen'&&document.querySelector('#ikJump a.on')?.dataset.jump==='account'`), 'Je account → Instellingen → Account');
  check(await A.until(`const gauge=document.querySelector('#ikAccount #accountTuner .tuner[data-missing="3"]');
    return gauge?.offsetWidth>0 && gauge.getBoundingClientRect().bottom<=document.querySelector('[data-row=phrase]').getBoundingClientRect().top &&
      document.getElementById('generate')?.offsetWidth>0`), 'Account repeats the same tuner above the open recovery setting');
  await A.click('#accountTuner [data-string=signin]');
  check(await A.until(`return !!document.querySelector('#secondWay[open]')`), 'the second string offers a way back in');
  // A band row switches to that band.
  await A.go('/b/de-wolven/ik');
  await A.until(`return document.querySelectorAll('#ovBands .ovband').length===2`);
  await A.ev(`document.querySelectorAll('#ovBands .ovband')[1].click()`);
  check(await A.until(`return location.pathname==='/b/koperkapel/band'`, 10000), 'a band row switches to that band');

  await A.size(390, 844);
  await A.go('/b/de-wolven/ik');
  check(await A.until(`return !!document.querySelector('#ovBands .ovband')&&document.getElementById('ovBands').getBoundingClientRect().bottom<=innerHeight`), '390: Mijn bands above the fold');
  check(await fits(A), '390: Overzicht fits');
  await shot(A, 'overzicht-390');
  // U92 (U78 M8): on a phone no tab strip; Overzicht lists the sections under the Kop, a line each.
  const l = await A.until(`const n=document.getElementById('ikSecs');if(!n?.offsetWidth)return null;const sum=k=>n.querySelector('[data-sum='+k+']')?.textContent||'';
    if(!sum('agenda')||!sum('instellingen'))return null;
    return {strip:document.getElementById('ikTabs').offsetWidth,back:document.getElementById('ikBack').offsetWidth,rows:[...n.querySelectorAll('a.secrow')].map(r=>r.dataset.tab).join(),
      agenda:sum('agenda'),wbw:sum('wiebetaaldwat'),inst:sum('instellingen'),instHref:n.querySelector('[data-tab=instellingen]').getAttribute('href'),
      h:Math.min(...[...n.querySelectorAll('a.secrow')].map(r=>r.offsetHeight)),after:n.compareDocumentPosition(document.querySelector('#ikOverview .tkop'))&Node.DOCUMENT_POSITION_PRECEDING,
      tiles:[...document.querySelectorAll('#ikOverview .tile')].filter(t=>t.offsetWidth).map(t=>t.id).join()}`, 10000);
  check(l && l.strip === 0 && l.back === 0 && l.rows === 'agenda,wiebetaaldwat,muzikantkaart,uitnodigen,opnames,instellingen' && l.h >= 44 && l.after, '390: a section list under the Kop instead of the tab strip', l);
  check(l && /^(Volgende: |Niets gepland)/.test(l.agenda) && /^Je account: nog 3 dingen$/.test(l.inst) && l.instHref.endsWith('/ik/instellingen#personal'), '390: live lines: the next date, the account (it opens what is missing)', l);
  check(l && !/ovMoney|ovCard/.test(l.tiles) && /ovBands/.test(l.tiles) && /ovAccount/.test(l.tiles), '390: Mijn bands and the tuner stay below the list', l?.tiles);
  check(await A.ev(`const a=document.getElementById('ovAccount'), g=a.querySelector('.tuneGauge').getBoundingClientRect();
    const strings=[...a.querySelectorAll('.tuneString')].map(e=>e.getBoundingClientRect());
    return strings.length===3&&strings.every(r=>r.height>=44&&r.top>=g.bottom&&r.left>=0&&r.right<=innerWidth)`),
    '390: each string is a tappable chip below the needle');
  await A.click('#ovAccount .tuneGauge');
  check(await A.until(`return location.hash==='#personal' && document.getElementById('generate')?.offsetWidth>0 &&
    document.querySelectorAll('#accountTuner .tuneString[data-tuned=false]').length===3`), '390: the needle opens the first missing setting');
  await A.click('#accountTuner [data-string=device]');
  check(await A.until(`return document.getElementById('ikSet').dataset.at==='apparaten' && document.getElementById('myDevices').textContent.trim()==='Ingelogd op' && document.querySelector('#devices .grant')?.offsetWidth>0`),
    '390: the device chip opens the device list in Apparaten');
  await A.go('/b/de-wolven/ik');
  await A.until(`return document.querySelector('#ikSecs [data-tab=wiebetaaldwat]')?.offsetWidth>0`);
  await A.ev(`document.querySelector('#ikSecs a[data-tab=wiebetaaldwat]').click()`);
  check(await A.until(`return location.pathname==='/b/de-wolven/ik/wiebetaaldwat'&&document.getElementById('ikBack').offsetWidth>0&&!document.getElementById('ikSecs')?.offsetWidth&&!!document.querySelector('#ikWbw h2')`), '390: a row opens its section with "‹ Ik"');
  check(await fits(A), '390: Wie betaalde wat fits');
  await A.click('#ikBack a');
  check(await A.until(`return location.pathname==='/b/de-wolven/ik'&&document.getElementById('ikSecs')?.offsetWidth>0`), '390: ‹ Ik returns to the list');
  for (const [w, path] of [[360, '/b/de-wolven/ik/agenda'], [360, '/b/de-wolven/ik/muzikantkaart'], [360, '/b/de-wolven/ik/instellingen']]) {
    await A.size(w, 780); await A.go(path);
    check(await A.until(`return document.getElementById('ikBack').offsetWidth>0&&!document.getElementById('ikTabs').offsetWidth`, 8000), `${w}px: ${path.split('/').pop()} opens directly, with "‹ Ik"`);
    await sleep(300);
    check(await fits(A), `${w}px: ${path.split('/').pop()} fits`);
  }
  // In a group of Instellingen the group's own back leads; "‹ Ik" steps aside so there is one way back.
  await A.click('#ikJump a[data-jump=weergave]');
  check(await A.until(`return document.getElementById('ikSet').dataset.at==='weergave'&&!document.getElementById('ikBack').offsetWidth`), '360: inside a settings group only the group\'s back');
  await A.size(1440, 900); await A.go('/b/de-wolven/ik');
  check(await A.until(`return document.getElementById('ikTabs').offsetWidth>0&&!document.getElementById('ikSecs')?.offsetWidth&&!document.getElementById('ikBack').offsetWidth`), '1440: the tabs stay, no list or back row');
} catch (e) { check(false, 'script error: ' + (e?.stack || e)) }
finish();
