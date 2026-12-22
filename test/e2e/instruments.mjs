// One list of instruments and which one I play per song (J57, UX §4aw).
// Bram plays bass and sings one song: on stage each song of the set shows
// his part from its Bezetting ("Jij: Bas" with bass grips, "Jij: Zang" with
// none), without a tap between songs. Lies plays alto sax: she sets it once
// in Ik → Instellingen from the list grouped by family. Anna, the leader,
// gives a song's parts their instrument at the desk with the same list and
// "Andere…" for what it lacks. At 390 and 1440.
import { page, check, finish, sleep } from './cdp.mjs';
const [base, one, two, three] = process.argv.slice(2);
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {code:r.status,j:await r.json().catch(()=>null)}`);
const key = (p, k) => p.ev(`document.getElementById('stage').dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);
const shotDir = process.env.E2E_SHOTS;
// What the stage shows: the head's sub line and the grip strip's diagrams.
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

  // 1. Bram on stage: each song shows his part and its grips, nothing to switch.
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await B.size(w, h);
    await B.go('/setlijsten/' + set);
    await B.until(`return !!document.querySelector('[data-a=playall]')`, 8000);
    await B.ev(`document.querySelector('[data-a=playall]').click()`);
    check(await B.until(`return !stage.hidden&&stageQ.textContent.startsWith('1/2')&&[...document.querySelectorAll('#stage .ak-s')].some(e=>e.textContent.includes('Jij: Bas'))`, 8000), `stage ${w}: song 1 says "Jij: Bas"`, await stageNow(B));
    let st = await stageNow(B);
    check(st.grips > 0, `stage ${w}: song 1 has grips (the bass's)`, st);
    if (shotDir) await B.shot(`${shotDir}/instruments-stage-bas-${w}.png`);
    await key(B, 'ArrowRight');
    check(await B.until(`return stageQ.textContent.startsWith('2/2')&&[...document.querySelectorAll('#stage .ak-s')].some(e=>e.textContent.includes('Jij: Zang'))`, 6000), `stage ${w}: song 2 says "Jij: Zang" after one page turn`, await stageNow(B));
    st = await stageNow(B);
    check(st.grips === 0, `stage ${w}: singing, no grips on song 2`, st);
    check(await B.ev(`return !!document.querySelector('#stage .ak-ly')&&!document.querySelector('#stage .ak-c')`), `stage ${w}: voice shows lyrics without chords`);
    if (shotDir) await B.shot(`${shotDir}/instruments-stage-zang-${w}.png`);
    await key(B, 'ArrowLeft');
    check(await B.until(`return stageQ.textContent.startsWith('1/2')&&document.querySelectorAll('#stage .ak-grips svg').length>0`, 6000), `stage ${w}: back to song 1, the bass grips return`, await stageNow(B));
    await B.ev(`document.getElementById('stageX')?.click()`); await sleep(200);
    if (!(await B.ev(`return stage.hidden`))) await key(B, 'Escape');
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
  check(await B.until(`return sRoles.textContent.includes('Jij: Bas')&&!!document.querySelector('#pages .ak-grips svg')`, 8000), 'song page: Havenlicht, "Jij: Bas", grips');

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
} catch (e) { check(false, 'script error', String(e?.stack || e)) }
finish();
