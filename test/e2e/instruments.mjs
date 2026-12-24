// One list of instruments and which one I play per song (J57, UX §4aw).
// Bram plays bass and sings one song: on stage each song of the set shows
// his part from its Bezetting ("Jij: Bas", "Jij: Zang"), without a tap
// between songs. Bassists rarely read grip diagrams, so his sheet shows none
// until he chooses a place in Blad → Scherm (P59 B5, W82). Lies plays alto sax: she sets it once
// in Ik → Instellingen from the list grouped by family. Anna, the leader,
// gives a song's parts their instrument at the desk with the same list and
// "Andere…" for what it lacks. At 390 and 1440.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, three] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const key = (p, k) => p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
const shotDir = process.env.E2E_SHOTS;
// What the stage shows: the head's sub line and the grip strip's diagrams.
const HEAD_LINES = `const h=[...document.querySelectorAll('#stage .ak-head')].find(e=>e.getBoundingClientRect().width>0);const l=h?[...h.querySelectorAll('.ak-t,.ak-s')]:[];`;
const HEAD_WHOLE = HEAD_LINES + `return l.length===2&&l.every(e=>e.clientWidth>0&&e.scrollWidth<=e.clientWidth+1)&&/Jij: Bas/.test(l[1].textContent)`;
const HEAD_SIZES = HEAD_LINES + `return l.map(e=>[e.className,e.textContent,e.scrollWidth,e.clientWidth,e.style.fontSize])`;
const stageNow = p => p.ev(`return {q:stageQ.textContent,sub:[...document.querySelectorAll('#stage .ak-s')].map(e=>e.textContent).join('|'),grips:document.querySelectorAll('#stage .ak-grips svg').length,box:document.querySelector('#stage .ak-grips svg')?.getAttribute('viewBox')||''}`);
try {
  const A = await page(base), B = await page(base), L = await page(base);
  await A.join(one, 'Anna'); await B.join(two, 'Bram'); await L.join(three, 'Lies');
  await call(A, 'PUT', '/api/planner/roles', { roles: ['gitaar'] });
  await call(B, 'PUT', '/api/planner/roles', { roles: ['bas'] });
  await call(L, 'PUT', '/api/planner/roles', { roles: ['saxofoon'] });
  const bram = (await call(B, 'GET', '/api/me')).j.id, anna = (await call(A, 'GET', '/api/me')).j.id;
  const mk = async t => (await call(A, 'POST', '/api/songs', { body: `Title: ${t}\nKey: C\n\n[Couplet]\nC G Am F\nLa la la la\n` })).j.id;
  const s1 = await mk('Havenlicht'), s2 = await mk('Nachtbus');
  // Song 2: Anna plays the bass, Bram sings (the leader's Bezetting for this song).
  let r = (await call(A, 'GET', '/api/songroles/' + s2)).j;
  const bas = r.parts.find(p => /bas/.test(p.label));
  check(!!bas && bas.players.some(x => x.id === bram), 'the line-up gives Bram the bass part in every song', r.parts);
  r = (await call(A, 'PUT', '/api/songroles/' + s2, { key: bas.key, base: r.base, part: { ...bas, players: [{ id: anna }], state: 'assigned' } })).j;
  r = (await call(A, 'PUT', '/api/songroles/' + s2, { key: '', base: r.base, part: { label: 'Zang', instrument: 'zang', cue: '', players: [{ id: bram }], state: 'assigned' } })).j;
  check(r.parts.some(p => p.label === 'Zang' && p.players.some(x => x.id === bram)), 'song 2: Bram sings, Anna plays bass');
  const set = (await call(A, 'POST', '/api/setlists', { name: 'Vrijdag', items: [{ song: s1 }, { song: s2 }] })).j.id;

  // 1. Bram on stage: each song shows his part, nothing to switch; no grips (P59 B5).
  for (const [w, h] of [[390, 844], [360, 780], [1440, 900]]) {
    await B.size(w, h);
    await B.go('/setlijsten/' + set);
    await B.until(`return !!document.querySelector('[data-a=playall]')`, 8000);
    await B.ev(`document.querySelector('[data-a=playall]').click()`);
    check(await B.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/2')&&[...document.querySelectorAll('#stage .ak-s')].some(e=>e.textContent.includes('Jij: Bas'))`, 8000), `stage ${w}: song 1 says "Jij: Bas"`, await stageNow(B));
    // S51: the stand-in reads the whole title and her part at a glance; nothing in the head ends in "…".
    check(await B.until(HEAD_WHOLE, 4000), `stage ${w}: the title and "Jij: Bas" are whole in the head, not cut off (S51)`, await B.ev(HEAD_SIZES));
    let st = await stageNow(B);
    check(st.grips === 0, `stage ${w}: song 1, the bass part: no grips by default (P59 B5)`, st);
    if (shotDir) await B.shot(`${shotDir}/instruments-stage-bas-${w}.png`);
    await key(B, 'ArrowRight');
    check(await B.until(`return stageQ.textContent.startsWith('2/2')&&[...document.querySelectorAll('#stage .ak-s')].some(e=>e.textContent.includes('Jij: Zang'))`, 6000), `stage ${w}: song 2 says "Jij: Zang" after one page turn`, await stageNow(B));
    st = await stageNow(B);
    check(st.grips === 0, `stage ${w}: singing, no grips on song 2`, st);
    check(await B.ev(`return !!document.querySelector('#stage .ak-ly')&&!document.querySelector('#stage .ak-c')`), `stage ${w}: voice shows lyrics without chords`);
    if (shotDir) await B.shot(`${shotDir}/instruments-stage-zang-${w}.png`);
    await key(B, 'ArrowLeft');
    check(await B.until(`return stageQ.textContent.startsWith('1/2')&&[...document.querySelectorAll('#stage .ak-s')].some(e=>e.textContent.includes('Jij: Bas'))`, 6000)&&(await stageNow(B)).grips===0, `stage ${w}: back to song 1, still no grips`, await stageNow(B));
    await B.ev(`document.getElementById('stageX')?.click()`); await sleep(200);
    if (!(await B.ev(`return stage.hidden`))) await key(B, 'Escape');
  }
  // S51 visual review: the stage head and bar at 390, 1280 and 1440 in Dutch and German, light and dark,
  // with the desk Meer open at the wide widths. The head check holds in German too ("Sie: …").
  if (shotDir) {
    const dark = on => B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
    const both = async name => { await sleep(300); await B.shot(`${shotDir}/${name}.png`); await dark(true); await sleep(400); await B.shot(`${shotDir}/${name}-dark.png`); await dark(false); await sleep(200) };
    for (const l of ['nl', 'de']) {
      await B.go('/ik/instellingen#weergave');
      await B.until(`return !!document.querySelector('[data-lang="${l}"]')`, 12000);
      await B.click(`[data-lang="${l}"]`);
      check(await B.until(`return document.documentElement.lang==='${l}'&&document.body.dataset.ready==='1'`, 15000), `${l}: the interface is in ${l}`);
      for (const [w, h] of [[390, 844], [1280, 900], [1440, 900]]) {
        await B.size(w, h);
        await B.go('/setlijsten/' + set);
        await B.until(`return !!document.querySelector('[data-a=playall]')`, 8000);
        await B.ev(`document.querySelector('[data-a=playall]').click()`);
        check(await B.until(HEAD_LINES + `return !stage.hidden&&l.length===2&&l.every(e=>e.clientWidth>0&&e.scrollWidth<=e.clientWidth+1)&&/${l === 'de' ? 'Sie: ' : 'Jij: Bas'}/.test(l[1].textContent)`, 8000),
          `${l} stage ${w}: title and part whole (S51)`, await B.ev(HEAD_SIZES));
        await both(`s51-${l}-stage-${w}`);
        if (w > 1279) {
          await B.click('#stageMore');
          await B.until(`return !!document.getElementById('stageDesk')?.matches(':popover-open')`);
          await both(`s51-${l}-meer-${w}`);
          await B.ev(`const t=document.getElementById('stageDesk');if(t?.matches(':popover-open'))t.hidePopover()`);
        } else {
          await B.click('#stageMore');
          await B.until(`return document.getElementById('stageTools').matches(':popover-open')`);
          await both(`s51-${l}-meer-${w}`);
          await B.ev(`const t=document.getElementById('stageTools');if(t.matches(':popover-open'))t.hidePopover()`);
        }
        await B.ev(`document.getElementById('stageX')?.click()`); await sleep(200);
        if (!(await B.ev(`return stage.hidden`))) await key(B, 'Escape');
      }
    }
    await B.go('/ik/instellingen#weergave');
    await B.until(`return !!document.querySelector('[data-lang="nl"]')`, 12000);
    await B.click('[data-lang="nl"]');
    await B.until(`return document.documentElement.lang==='nl'&&document.body.dataset.ready==='1'`, 15000);
  }
  // The song page follows the same rule; Grepen keeps my band's instrument.
  await B.go('/liedjes/' + s2);
  check(await B.until(`return sRoles.textContent.includes('Jij: Zang')&&!document.querySelector('#pages .ak-grips svg')`, 8000), 'song page: Nachtbus, "Jij: Zang", no grips');
  check(await B.until(`return !!document.querySelector('#pages .ak-ly')&&!document.querySelector('#pages .ak-c')`),
    'the singer starts with lyrics only on the song page too');
  await B.go('/ik/instellingen');
  const chords = '[data-set=sheetReading][data-v=chords]';
  await B.until(`return !!document.querySelector('${chords}')`);
  await B.click(chords);
  check(await B.until(`return (await (await fetch('/api/me/settings')).json()).settings.sheetReading==='chords'`), 'a singer can opt into chord symbols');
  await B.go('/liedjes/' + s2);
  await B.until(`return !!document.querySelector('#pages .ak-c[data-c="C"]')`);
  await B.click('#pages .ak-c[data-c="C"]');
  check(await B.until(`return chordLook.querySelector('strong').textContent==='C'&&chordLook.textContent.includes('C · E · G')&&
    !chordLook.querySelector('svg,button')`),'the singer sees the notes of the chord without a guitar picker');
  await B.click('#inspX');
  await B.go('/liedjes/' + s1);
  check(await B.until(`return sRoles.textContent.includes('Jij: Bas')&&!!document.querySelector('#pages .ak-c')`, 8000)&&await B.ev(`return !document.querySelector('#pages .ak-grips svg')`), 'song page: Havenlicht, "Jij: Bas", chords without grips (P59 B5)');
  // Blad → Scherm says so (Grepen: Geen), and one tap there brings the bass grips back, stored as his choice.
  await B.size(1440, 900);
  await B.go('/liedjes/' + s1);
  await B.until(`return sRoles.textContent.includes('Jij: Bas')`, 8000);
  if (await B.ev(`return pLay.getAttribute('aria-expanded')!=='true'`)) await B.click('#pLay');
  await B.until(`return !!document.getElementById('pLayBar').offsetWidth`);
  check(await B.until(`return !!document.querySelector('#pLayBar [data-ps=grips][data-v=off].on')&&!document.querySelector('#pLayBar [data-ps=grips][data-v=top].on')`), 'Blad: Grepen shows Geen for the bassist');
  if (shotDir) await B.shot(`${shotDir}/w82-bas-geen-1440.png`);
  await B.click('#pLayBar [data-ps=grips][data-v=top]');
  check(await B.until(`return !!document.querySelector('#pages .ak-grips svg')&&!!document.querySelector('#pLayBar [data-ps=grips][data-v=top].on')`, 6000), 'Boven: the bass grips appear');
  // Grepen is a choice for this screen (Blad → Scherm): kept on this device and still winning after a reload.
  check(await B.until(`return JSON.parse(localStorage.getItem('akkoord.settings.device')||'{}').grips==='top'`), 'the choice is stored on this device');
  await B.go('/liedjes/' + s1);
  check(await B.until(`return sRoles.textContent.includes('Jij: Bas')&&!!document.querySelector('#pages .ak-grips svg')`, 8000), 'after a reload the chosen grips stay');
  if (await B.ev(`return pLay.getAttribute('aria-expanded')!=='true'`)) await B.click('#pLay');
  await B.until(`return !!document.getElementById('pLayBar').offsetWidth`);
  if (shotDir) await B.shot(`${shotDir}/w82-bas-boven-1440.png`);
  if (shotDir) { // W82 visual review: Blad with the bassist's Grepen row at 390 and 1440, light and dark
    const dark = on => B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await B.size(w, h); await sleep(300);
      if (await B.ev(`return !document.getElementById('pLayBar').offsetWidth`)) { if (await B.ev(`return !!document.getElementById('pLay')?.offsetWidth`)) await B.click('#pLay'); await sleep(300) }
      await B.ev(`document.querySelector('#pLayBar [data-ps=grips]')?.scrollIntoView({block:'center'})`); await sleep(200);
      await B.shot(`${shotDir}/w82-blad-${w}.png`); await dark(true); await sleep(300); await B.shot(`${shotDir}/w82-blad-${w}-dark.png`); await dark(false);
    }
  }
  await B.size(390, 844);

  // 2. Lies sets alto sax once, from the list grouped by family (390).
  await L.size(390, 844);
  await L.go('/ik/instellingen');
  check(await L.until(`const s=document.querySelector('#ikSettings .ikinst select');return s&&[...s.querySelectorAll('optgroup')].length>=7&&!!s.querySelector('option[value=altosax]')`, 8000), 'Ik: the instrument list has every family, alto sax included',
    await L.ev(`return [...document.querySelectorAll('#ikSettings .ikinst optgroup')].map(g=>g.label)`));
  await L.ev(`const s=document.querySelector('#ikSettings .ikinst select');s.value='altosax';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await L.until(`return (await (await fetch('/api/me')).json()).instrument==='altosax'`), 'Ik: alto sax saved for this band');
  if (shotDir) { await L.ev(`document.querySelector('#ikSettings .ikinst')?.scrollIntoView({block:'center'})`); await L.shot(`${shotDir}/instruments-ik-390.png`) }
  await L.go('/liedjes/' + s1);
  check(await L.until(`return sRoles.textContent.includes('Jij: Saxofoon')&&!!document.querySelector('#pages .ak-c')&&!document.querySelector('#pages .ak-grips svg')`, 8000), 'Lies: her sax part, no guitar grips on the sheet');

  const shown = (root, symbols) => `return [...document.querySelectorAll('${root} .ak-c')].map(e=>e.textContent).join(' ').startsWith('${symbols}')`;
  check(await L.until(shown('#pages', 'A E F#m D')), 'alto reads the written chords on the song page');
  await L.size(1024, 768);
  await L.go('/setlijsten/' + set);
  await L.until(`return !!document.querySelector('[data-a=playall]')`, 8000);
  await L.ev(`document.querySelector('[data-a=playall]').click()`);
  check(await L.until(shown('#stage', 'A E F#m D'), 8000), 'alto on a tablet stand reads A for concert C without touching a setting', await stageNow(L));
  const alto = await stageNow(L);
  check(alto.sub.includes('Toonsoort A') && alto.sub.includes('klinkt in C') && !alto.grips, 'the head distinguishes written and sounding key', alto);
  if (shotDir) await L.shot(`${shotDir}/instruments-stage-alto-1024.png`);
  await key(L, 'Escape');
  for (const [mode, symbols] of [['roman', 'I V vi IV'], ['nashville', '1 5 6m 4'], ['chords', 'C G Am F']]) {
    await L.go('/ik/instellingen');
    await L.until(`return !!document.querySelector('[data-set=sheetReading][data-v=${mode}]')`);
    await L.ev(`document.querySelector('[data-set=sheetReading][data-v=${mode}]').click()`);
    check(await L.until(`return (await (await fetch('/api/me/settings')).json()).settings.sheetReading==='${mode}'`), `${mode} saved for this reader`);
    await L.go('/liedjes/' + s1);
    check(await L.until(shown('#pages', symbols)), `${mode} reads ${symbols}`);
  }
  check((await call(L, 'GET', '/api/songs/' + s1 + '/myview')).j?.semis === 0, 'reading the alto part never transposes playback');
  // 3. Anna gives a song's parts their instrument at the desk (1440).
  await A.size(1440, 900);
  await A.go('/liedjes/' + s1);
  await A.until(`return !!document.getElementById('sRoles')&&!sRoles.hidden`, 8000);
  await A.ev(`sRoles.click()`);
  await A.until(`return !!document.querySelector('#ownPart[open] [data-own=lineup]')`); await A.click('#ownPart[open] [data-own=lineup]'); // the chip opens Jouw partij (G25 B9); the whole Bezetting is one tap on
  await A.until(`return !!document.querySelector('.songRoles[open] [data-role=add]')`);
  await A.ev(`document.querySelector('.songRoles[open] [data-role=add]').click()`);
  await A.click('.songRoles[open] .srExtra summary');
  check(await A.until(`const s=document.querySelector('.songRoles[open] select[name=instrument]');return s&&[...s.querySelectorAll('optgroup')].map(g=>g.label).join('|').includes('Blazers')&&!!s.querySelector('option[value=" andere"]')`), 'Bezetting: the instrument is chosen from the list, grouped, with Andere…');
  await A.type('.songRoles[open] select[name=instrument]','tweede stem');
  await A.click('.songRoles[open] [name=voiceKind][value=backing]');
  await A.type(`.songRoles[open] select[data-member="${bram}"]`,'yes');
  check(await A.ev(`return document.querySelector('.songRoles[open] [name=label]').value==='Tweede stem'`), 'Bezetting: picking the instrument names the part');
  if (shotDir) await A.shot(`${shotDir}/instruments-bezetting-1440.png`);
  await A.ev(`document.querySelector('.songRoles[open] [type=submit]').click()`);
  check(await A.until(`const r=await (await fetch('/api/songroles/${s1}')).json();return r.parts.some(p=>p.instrument==='tweede stem'&&p.players.some(x=>x.id===${bram}))`), 'Bezetting: saved as tweede stem, Bram on it');
  await A.until(`return !!document.querySelector('.songRoles[open] [data-role=add]')`);
  await A.ev(`document.querySelector('.songRoles[open] [data-role=add]').click()`);
  await A.click('.songRoles[open] .srExtra summary');
  await A.ev(`const f=document.querySelector('.songRoles[open] form');f.querySelector('[name=label]').value='Steeldrum';const s=f.querySelector('select[name=instrument]');s.value=' andere';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await A.ev(`const i=document.querySelector('.songRoles[open] .instother');return !!i&&!i.hidden`), 'Andere…: a box to type the instrument');
  await A.ev(`const i=document.querySelector('.songRoles[open] .instother');i.value='Steel  Drum';document.querySelector('.songRoles[open] [type=submit]').click()`);
  check(await A.until(`const r=await (await fetch('/api/songroles/${s1}')).json();return r.parts.some(p=>p.label==='Steeldrum'&&p.instrument==='steel drum')`), 'Andere…: kept as typed, normalised (steel drum)');
  // Bram now has two parts in song 1: bass and tweede stem; the grips stay the bass's.
  await B.go('/liedjes/' + s1);
  check(await B.until(`return /Jij: .*bas/i.test(sRoles.textContent)&&/Tweede stem/i.test(sRoles.textContent)&&!!document.querySelector('#pages .ak-grips svg')`, 8000), 'bass and tweede stem in one song: the bass grips stay', await B.ev(`return sRoles.textContent`));
  // A phone fits the dialog's picker.
  await A.size(390, 844); await sleep(200);
  check(await A.ev(`const d=document.querySelector('.songRoles[open]');return !d||d.scrollWidth<=d.clientWidth+1`), 'Bezetting fits at 390');
  // A fixed role is a suggestion, not permission to publish or opt in.
  await call(B, 'PUT', '/api/planner/roles', { roles: ['bas', 'drums'], usual: ['bas'] });
  for (const w of [390,1440]) {
    await B.size(w,w===390?844:900);
    await B.go('/ik/muzikantkaart');
    check(await B.until(`const b=document.querySelector('#mkSuggest [data-addinst=bas]'),i=document.querySelector('#ivList [data-inst=basgitaar]');
      return b && b.offsetWidth>=44 && b.offsetHeight>=44 && !document.querySelector('#mkSuggest [data-addinst=drums]') && i && !i.checked && !document.querySelector('#mkOn').checked`),`${w}: fixed bass, not occasional drums, suggested without sharing or signing up`);
    if (shotDir) { await B.ev(`document.getElementById('mkSuggest').scrollIntoView({block:'center',behavior:'instant'})`); await B.shot(`${shotDir}/card-suggestion-${w}.png`) }
    await B.click('#mkSuggest [data-addinst=bas]');
    check(await B.ev(`return document.querySelector('#mkForm [name=instruments]').value==='bas' && !!document.querySelector('#mkLevels [data-lvinst=bas]') && document.querySelector('#mkSuggest').hidden`), `${w}: one tap adds the suggested part and its level controls`);
    await B.click('#mkInsts [data-rminst=bas]');
    check(await B.ev(`return !document.querySelector('#mkForm [name=instruments]').value && !!document.querySelector('#mkSuggest [data-addinst=bas]') && !document.querySelector('#ivList [data-inst=basgitaar]').checked`), `${w}: removing it leaves the suggestion and opt-in alone`);
  }
  check(await B.ev(`const f=(await (await fetch('/api/me/muzikantkaart')).json()).card;
    return !f.on && !f.instruments.length && !(await (await fetch('/api/me/invaller')).json()).optin.instruments.length`), 'trying an instrument changes neither saved card nor private opt-ins');

  // P0-30, asked once: Bram said "Vast: bas" in Jij in De Wolven. Grepen → Instrument shows
  // that answer and where it came from, never a guitar he did not choose; a choice for this
  // band overrides it and Weer volgen gives the answer back.
  const instRow = '[data-row="f-instrument"]';
  for (const w of [390, 1440]) {
    await B.size(w, w === 390 ? 844 : 900);
    await B.go('/ik/instellingen#muziek');
    check(await B.until(`const v=document.querySelector('${instRow} .srv');return !!v&&/bas/i.test(v.textContent)&&/volgt je vaste rol/.test(v.textContent)&&!/^\\s*Gitaar/.test(v.textContent)`, 8000),
      `${w}: Grepen → Instrument says Basgitaar, following the fixed role`, await B.ev(`return document.querySelector('${instRow}')?.textContent.replace(/\\s+/g,' ').slice(0,200)`));
    if (shotDir) { await B.ev(`document.querySelector('${instRow}').scrollIntoView({block:'center',behavior:'instant'})`); await B.shot(`${shotDir}/instrument-follows-${w}.png`) }
  }
  if (!(await B.ev(`return !!document.querySelector('${instRow} .ikinst select')?.offsetWidth`))) await B.click(`${instRow} [data-unfold]`);
  check(await B.until(`return document.querySelector('${instRow} .ikinst select')?.value===''&&!!document.querySelector('#ikInstLine a[href="/ik/profiel#prRoles"]')`), 'the editor: follows what I play, with the way to Jij in De Wolven');
  await B.ev(`const s=document.querySelector('${instRow} .ikinst select');s.value='guitar7';s.dispatchEvent(new Event('change',{bubbles:true}))`);
  check(await B.until(`return (await (await fetch('/api/me')).json()).instrument==='guitar7'&&/zelf gekozen voor/.test(document.querySelector('${instRow} .srv')?.textContent)`), 'a choice for this band overrides, and says so');
  check(await B.until(`return !!document.querySelector('#ikInstFollow')?.offsetWidth&&document.querySelector('#ikInstFollow').offsetHeight>=32`), 'Weer volgen wat je speelt is offered');
  await B.click('#ikInstFollow');
  check(await B.until(`return (await (await fetch('/api/me')).json()).instrument===''&&/volgt je vaste rol/.test(document.querySelector('${instRow} .srv')?.textContent)`), 'Weer volgen: the band choice is dropped, the fixed role decides again');
  // Beschikbaar on the Prikbord asks "Wat speel je": it starts from the same answer, nothing placed.
  await B.go('/scene/prikbord/nieuw?soort=beschikbaar');
  check(await B.until(`return !!document.querySelector('#pkForm [name=inst][value=basgitaar]:checked')&&!document.querySelector('#pkForm [name=inst][value=drums]:checked')`, 8000), 'Prikbord → Beschikbaar: basgitaar ticked from the fixed role, not the occasional drums');
  check(!(await call(B, 'GET', '/api/prikbord/mine')).j?.length, 'nothing is placed before Plaatsen');

  // The card's jobs by moment: Gevonden worden (card, invallerlijst) and Eigen werk (release, posts).
  for (const w of [390, 1440]) {
    await B.size(w, w === 390 ? 844 : 900);
    await B.go('/ik/muzikantkaart');
    const vis = sel => `!!document.querySelector('${sel}')?.offsetWidth`;
    check(await B.until(`return !!document.querySelector('#mkTabs a.on[data-mktab=gevonden]')&&${vis('#mkForm')}&&${vis('#ivList')}&&!${vis('#ikCard [data-demo]')}`, 8000), `${w}: the card opens on Gevonden worden: the card and the invallerlijst, no release button`);
    check(await B.ev(`const n=document.getElementById('mkTabs'),r=n.getBoundingClientRect();return [...n.querySelectorAll('a')].every(a=>{const b=a.getBoundingClientRect();return b.height>=44&&b.left>=r.left-1&&b.right<=r.right+1&&b.right<=innerWidth})&&document.documentElement.scrollWidth<=innerWidth+1`), `${w}: both moment tabs fit, 44 px high`);
    if (shotDir) await B.shot(`${shotDir}/card-moments-gevonden-${w}.png`);
    await B.click('#mkTabs [data-mktab=eigenwerk]');
    check(await B.until(`return location.hash==='#eigenwerk'&&${vis('#ikCard [data-demo]')}&&${vis('#mkReleases')}&&!${vis('#mkForm')}&&!${vis('#ivList')}`), `${w}: Eigen werk: Iets uitbrengen and Mijn releases, the card form out of the way`);
    check(await B.ev(`return ${vis('#mkOwnOff')}&&!${vis('#mkChannel')}`), `${w}: card off: Eigen werk says where posts come from instead of an empty area`);
    if (shotDir) await B.shot(`${shotDir}/card-moments-eigenwerk-${w}.png`);
    await B.click('#mkOwnOff a[data-mktab=gevonden]');
    check(await B.until(`return location.hash==='#gevonden'&&${vis('#mkOn')}`), `${w}: its link opens Gevonden worden at the switch`);
  }
  await B.go('/ik/muzikantkaart#invallerlijst');
  check(await B.until(`return !!document.querySelector('#mkTabs a.on[data-mktab=gevonden]')&&!!document.querySelector('#ivList')?.offsetWidth`, 8000), 'a moment card\'s link to the invallerlijst opens Gevonden worden');
  await B.go('/ik/muzikantkaart#mkPosts');
  check(await B.until(`return !!document.querySelector('#mkTabs a.on[data-mktab=eigenwerk]')`, 8000), 'Mijn opnames → Muzikantkaart (#mkPosts) opens Eigen werk');

  // W82: "refrein tot de zanger stopt". Anna writes VAMP in the bars; Bram reads it on the sheet and on stage.
  const vamp = (await call(A, 'POST', '/api/songs', { body: 'Title: Kadeblues\nKey: A\n\n[Refrein]\n|: Am | F | vamp :|\nRegen op het water\n' })).j.id;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await B.size(w, h);
    await B.go('/liedjes/' + vamp);
    check(await B.until(`const m=document.querySelector('#pages .ak-rhythm[data-rhythm=VAMP]');return !!m&&m.textContent==='VAMP'&&m.title==='Herhalen tot de cue'&&m.checkVisibility()`, 8000), `${w}: VAMP shows as a direction with its meaning`);
    if (shotDir) {
      const dark = on => B.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: on ? 'dark' : 'light' }] });
      await B.shot(`${shotDir}/w82-vamp-${w}.png`); await dark(true); await sleep(300); await B.shot(`${shotDir}/w82-vamp-${w}-dark.png`); await dark(false);
    }
  }
  const share = (await call(A, 'POST', '/api/songs/' + vamp + '/share', {})).j;
  const out = await page(base);
  await out.go(share.path);
  check(await out.until(`return !!document.querySelector('.ak-rhythm[data-rhythm=VAMP]')&&!document.body.textContent.includes('Regen op het water')`, 8000), 'the scat share keeps VAMP as structure, never the words', await out.ev(`return document.body.innerText.slice(0,400)`));
  await out.closeTab();
} catch (e) { check(false, 'script error', String(e?.stack || e)) }
finish();
