// Browser test of availability across bands (docs/BANDS.md §13): event states
// in the planner and the automatic answers they give a person in their other
// bands. The De Wolven / De Kraaien journey: Sanne plays in both, Lars only in
// De Wolven, Kees only in De Kraaien.
// - a gig proposed in De Wolven on 14 March: nothing changes in De Kraaien;
// - optie: De Kraaien sees Sanne as misschien, "Bezet bij De Wolven" linking
//   to the band's page (live, without a reload), never the venue or time;
// - bevestigd: kan niet; Sanne overrides it, and puts it back;
// - released: it clears; a rehearsal elsewhere: misschien;
// - "Ruimte vragen" from the band page; Mijn agenda shows the clash;
// - the phone layout;
// - E12: Lars fills in Sanne's answer heard in the group chat ("via Lars"),
//   she sees it and makes it hers; her own answer wins; never across bands.
// usage: node test/e2e/availability.mjs <baseURL> <newWolven> <newKraaien> <directWolven> <directKraaien>   (see run.sh)
import { page as newPage, check, finish, sleep } from './cdp.mjs';
const [BASE, NEW_W, NEW_K, DIR_W, DIR_K] = process.argv.slice(2);
const page = opts => newPage(BASE, opts);
const SHOTS = process.env.SHOTS || process.env.E2E_SHOTS; // optional folder for screenshots
const call = (p, method, path, body) => p.ev(`const r=await fetch(${JSON.stringify(path)},{method:${JSON.stringify(method)},headers:{'Content-Type':'application/json','X-Akkoord':'1'},body:${body ? JSON.stringify(JSON.stringify(body)) : 'undefined'}});return {status:r.status,j:await r.json().catch(()=>null)}`);
const W = 'de-wolven', K = 'de-kraaien', DAY = '2027-03-14', MONTH = '2027-03';
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

/** Who is listed under an answer (kan | misschien | niet | geen) on a day part in the open day panel. */
const who = (p, ans, part = 'avond') => p.ev(`const dl=document.querySelector('#inspB .plpart[data-part=${part}] .plwho');if(!dl)return '';return dl.querySelector('dt.a-${ans}')?.nextElementSibling.textContent??''`);
/** A real key press (CDP), so the grid's own keyboard handling runs. */
const KEYS = { ' ': ['Space', 32], ArrowRight: ['ArrowRight', 39], ArrowDown: ['ArrowDown', 40] };
const press = async (p, key) => { const [code, vk] = KEYS[key]; const text = key === ' ' ? ' ' : undefined;
  await p.send('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', key, code, windowsVirtualKeyCode: vk, text });
  await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk }) };
const openDay = async (p, day) => { await p.click(`.pday[data-day="${day}"] .dn`); await p.until(`return !!document.querySelector('#inspB .plpart[data-part=avond]')`) };
/** Several people side by side, each with their page open: headless Chromium
 *  hides background pages at random, and a hidden page closes its live stream. */
const visible = p => p.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(Document.prototype,'hidden',{get:()=>false});Object.defineProperty(Document.prototype,'visibilityState',{get:()=>'visible'})` });
const front = async p => { await p.send('Page.bringToFront'); await sleep(300) };
const move = async (p, to) => {
  await p.until(`return !!document.querySelector('#inspB [data-a=state][data-to=${to}]')`);
  await p.click(`#inspB [data-a=state][data-to=${to}]`);
};

/** The day sheet on a phone (U87), on the leader's open proposal: Kom je? on
 *  top and sticky, management only behind ⋯ (a grouped bottom sheet), and the
 *  Maand grid with one 44 px target per day. */
async function phoneDay(L, w, h) {
  await L.size(w, h); await sleep(300);
  await L.go(`/b/${W}/planner/${MONTH}`);
  const grid = await L.until(`const d=[...document.querySelectorAll('#plGrid .pday:not(.out) .dn')];if(d.length<28)return false;return d.every(b=>{const r=b.getBoundingClientRect();return r.width>=44&&r.height>=44})&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1&&{last:Math.round(document.querySelector('#plGrid .pday:last-child').getBoundingClientRect().bottom),bar:Math.round(document.querySelector('nav.rail').getBoundingClientRect().top)}`);
  check(grid, `phone ${w}: Maand has one target of at least 44×44 per day, no sideways scroll`, grid);
  check(grid && grid.last <= grid.bar, `phone ${w}: the whole month fits above the bar`, grid);
  // A tap on a day part opens the day; it never cycles an answer on a phone.
  const before = JSON.stringify((await call(L, 'GET', `/api/planner?from=${DAY}&to=${DAY}`)).j.availability);
  await L.click(`.pday[data-day="${DAY}"] .pp[data-part=avond]`);
  await L.until(`return !!document.querySelector('#inspB .plkom')`);
  check(JSON.stringify((await call(L, 'GET', `/api/planner?from=${DAY}&to=${DAY}`)).j.availability) === before, `phone ${w}: a tap in the grid opens the day, the answer stays`);
  const top = await L.ev(`const k=document.querySelector('#inspB .plkom'),b=document.getElementById('inspB').getBoundingClientRect(),r=k.getBoundingClientRect(),cw=document.documentElement.clientWidth;const btn=[...k.querySelectorAll('[data-ans]')];return {text:k.textContent.replace(/\\s+/g,' ').trim(),top:Math.round(r.top-b.top),btns:btn.length,tall:btn.every(x=>{const q=x.getBoundingClientRect();return q.height>=44&&q.right<=cw+1&&q.left>=-1}),more:k.querySelector('[data-a=manage]')?.getBoundingClientRect().height,inline:[...document.querySelectorAll('#inspB .plday :is(.plmoves button,.plmorebtn,[data-remind],[data-a=findsub],.plroom)')].filter(x=>x.offsetWidth>0).length,wide:document.documentElement.scrollWidth<=cw+1}`);
  check(top.text.startsWith('Kom je?') && top.btns === 3 && top.tall && top.top <= 1 && top.more >= 44, `phone ${w}: Kom je? with Kan, Misschien, Kan niet (44 px) tops the day sheet, ⋯ beside it`, top);
  check(top.inline === 0 && top.wide, `phone ${w}: no management inline, no sideways scroll`, top);
  await L.ev(`document.getElementById('inspB').scrollTop=600`); await sleep(150);
  check(await L.ev(`const k=document.querySelector('#inspB .plkom'),b=document.getElementById('inspB');return b.scrollTop>0&&Math.abs(k.getBoundingClientRect().top-b.getBoundingClientRect().top)<=2`), `phone ${w}: Kom je? stays on top while the sheet scrolls`);
  // J40: Herinner sits beside the open count in the bar for whoever may manage, not a sheet away.
  // (Only while someone else still has to answer: the card's own wait line says so.)
  check(await L.ev(`if(!document.querySelector('#inspB .plday .plwait'))return 'nobody open';const b=document.querySelector('#inspB .plkom .plkc [data-remind]');if(!b)return false;const r=b.getBoundingClientRect();return r.height>=40&&r.top>=0&&r.bottom<=innerHeight&&r.right<=document.documentElement.clientWidth+1`), `phone ${w}: Herinner beside the open count in Kom je?`);
  // A voorstel: Bevestigen stays in view in the bar for whoever may confirm (2 taps from the grid).
  check(await L.ev(`const b=document.querySelector('#inspB .plkom [data-a=state][data-to=bevestigd]');if(!b)return false;const r=b.getBoundingClientRect();return r.height>=44&&r.top>=0&&r.bottom<=innerHeight&&r.right<=document.documentElement.clientWidth+1`), `phone ${w}: Bevestigen in view in Kom je? for the leader's voorstel`);
  await L.click('#inspB .plkom [data-a=manage]');
  const sheet = await L.until(`const m=document.querySelector('.pop.ctx.sheet');if(!m)return false;return {heads:[...m.querySelectorAll('.ctxh')].map(x=>x.textContent),items:[...m.querySelectorAll('[role=menuitem]')].map(x=>x.querySelector('.mi-l').firstChild.textContent.trim())}`);
  check(sheet && sheet.heads.join('|') === ['Status', 'Mensen', 'Regelen', 'Beheren'].filter(x => sheet.heads.includes(x)).join('|') && ['Status', 'Regelen', 'Beheren'].every(x => sheet.heads.includes(x)) && !sheet.items.includes('Bevestigen') && !sheet.items.includes('Herinner') && ['Optie nemen', 'Schrappen', 'Overleg', 'Bewerken', 'Verwijderen'].every(x => sheet.items.includes(x)), `phone ${w}: ⋯ opens one grouped sheet: Status (without Bevestigen and Herinner, which are in the bar), Regelen, Beheren`, sheet);
  await L.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))`);
  await L.until(`return !document.querySelector('.pop.ctx')`);
  // Kan in the bar, then the same again clears it.
  const lars = (await call(L, 'GET', '/api/me')).j.id;
  const mine = () => L.ev(`return (await (await fetch('/api/planner?from=${DAY}&to=${DAY}')).json()).availability.find(a=>a.member===${lars}&&a.part==='avond')?.answer??''`);
  await L.click('#inspB .plkom [data-ans=kan]');
  check(await L.until(`return document.querySelector('#inspB .plkom [data-ans=kan]')?.getAttribute('aria-pressed')==='true'`) && await mine() === 'kan', `phone ${w}: Kan in one tap`);
  await L.click('#inspB .plkom [data-ans=kan]');
  // The button flips before the save lands: wait for the planner to agree.
  check(await L.until(`return document.querySelector('#inspB .plkom [data-ans=kan]')?.getAttribute('aria-pressed')==='false'&&(await (await fetch('/api/planner?from=${DAY}&to=${DAY}')).json()).availability.every(a=>!(a.member===${lars}&&a.part==='avond'&&a.answer))`), `phone ${w}: Kan again clears the answer`, await mine());
}

try {
  // ---------- two bands, one shared member ----------
  const S = await page();
  await visible(S);
  await S.join(NEW_W, 'Sanne');
  await S.go(NEW_K.replace(BASE, ''));
  await S.until(`return document.getElementById('inbT').textContent.includes('Meedoen als')`);
  await S.age16(); await S.click('#inbA .pri');
  check(await S.until(`return location.pathname.startsWith('/b/${K}/')`), 'Sanne joins De Kraaien too (one account)');
  const L = await page();
  await visible(L);
  await L.join(DIR_W, 'Lars');
  const Kp = await page();
  await visible(Kp);
  await Kp.join(DIR_K, 'Kees');
  const wolvenId = (await call(L, 'GET', '/api/me')).j.workspace.id;

  // ---------- a gig proposed in De Wolven ----------
  await L.go(`/b/${W}/planner/${MONTH}`);
  await openDay(L, DAY);
  await L.click('#inspB .plpart[data-part=avond] [data-a=plan]');
  await L.until(`return !!document.getElementById('plForm')`);
  check(await L.ev(`return [...document.querySelectorAll('#plForm .plstate [data-state]')].map(b=>b.textContent.trim()).join('|')`) === 'Voorstel|Optie|Bevestigd', 'plan form: a state to choose (voorstel, optie, bevestigd)');
  await L.click('#plForm [data-kind=optreden]');
  await L.click('#plForm [data-state=voorstel]');
  await L.type('#plForm [name=place]', 'Paradiso');
  await L.type('#plForm [name=start]', '21:00');
  await L.ev(`document.getElementById('plForm').requestSubmit()`);
  check(await L.until(`return document.querySelector('.pday[data-day="${DAY}"] .pp[data-part=avond]')?.classList.contains('st-voorstel')`), 'proposal: the grid shows it as a voorstel (dashed)');
  check(await L.until(`return document.querySelector('#inspB .plev .plst')?.textContent.includes('Voorstel')&&!!document.querySelector('#inspB [data-a=state][data-to=optie]')`), 'proposal: state chip and "Optie nemen"');
  check(await L.ev(`return getComputedStyle(document.querySelector('.pday[data-day="${DAY}"] .pp[data-part=avond] .evb')).outlineStyle`) === 'dashed', 'proposal: visual is dashed');
  // Decide first (U51): the proposal, how the answers stand and Bevestigen open the day sheet; the card keeps no second set of moves.
  check(await L.until(`const d=document.querySelector('#inspB .plday')?.firstElementChild;return d?.matches('.pldecide')&&d.querySelector('.plmoves button')?.dataset.to==='bevestigd'&&/open|kan|kunnen/.test(d.querySelector('.pldc').textContent)&&!document.querySelector('#inspB .plev .plmoves')`), 'proposal: the decision tops the day sheet, Bevestigen first', await L.ev(`return document.querySelector('#inspB .plday')?.firstElementChild?.outerHTML.slice(0,300)`));

  await Kp.go(`/b/${K}/planner/${MONTH}`);
  await openDay(Kp, DAY);
  check(await who(Kp, 'geen').then(t => t.includes('Sanne')) && !(await Kp.ev(`return !!document.querySelector('#inspB .plauto')`)), 'De Kraaien: a proposal elsewhere changes nothing');
  check(await Kp.ev(`return document.getElementById('plAsk')?.hidden===true`), 'De Kraaien: no "Nog jouw antwoord" line without a question there');

  // ---------- Nog jouw antwoord (U74): the days that still ask me ----------
  // Sanne opens De Wolven's planner: one line names the proposal's day; a tap
  // opens the day on the part that asks; answering clears the line.
  for (const [w, h] of [[1440, 900], [390, 844]]) {
    await S.size(w, h);
    await S.go(`/b/${W}/planner/${MONTH}`);
    const line = await S.until(`const a=document.getElementById('plAsk');return a&&!a.hidden&&a.textContent.includes('Nog jouw antwoord')&&[...a.querySelectorAll('[data-askday]')].map(b=>b.dataset.askday+'='+b.textContent.trim()).join('|')`);
    check(line === `${DAY}=zo 14 mrt`, `${w}: "Nog jouw antwoord: zo 14 mrt" on top of the planner`, line);
    check(await S.ev(`const r=document.querySelector('#plAsk [data-askday]').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`), `${w}: the line is in view without scrolling`);
    await S.click(`#plAsk [data-askday="${DAY}"]`);
    // The answer is Kom je? on top of the day sheet, at every width (U87, U99a).
    const ans = '#inspB .plkom[data-part=avond]';
    check(await S.until(`return document.activeElement?.matches('${ans}')&&document.getElementById('inspT').textContent.includes('14')`), `${w}: one tap opens 14 March on the avond that asks`, await S.ev(`return document.activeElement?.className`));
    check(await S.ev(`const b=document.querySelector('${ans} [data-ans=kan]');const r=b.getBoundingClientRect();return r.height>0&&r.top>=0&&r.bottom<=innerHeight`), `${w}: the answer buttons are in view`);
    await S.click(`${ans} [data-ans=kan]`);
    check(await S.until(`return document.getElementById('plAsk').hidden`), `${w}: answering clears the line`);
    if (w > 700) check(await S.ev(`return getComputedStyle(document.querySelector('#inspB .plpart[data-part=avond] .plmine')).display==='none'`), `${w}: the part's own answer row gives way to Kom je? (one place to answer)`);
    await S.click(`${ans} [data-ans=kan]`); // Kom je?: the same answer again clears it
    check(await S.until(`return !document.getElementById('plAsk').hidden`), `${w}: clearing the answer brings the day back`);
    if (SHOTS) await S.shot(`${SHOTS}/u74-ask-${w}.png`);
  }
  await S.size(1280, 800);

  // ---------- optie → misschien · Bezet bij De Wolven ----------
  await front(Kp); // Kees has De Kraaien's planner open while Lars works in De Wolven
  await move(L, 'optie');
  check(await L.until(`return document.querySelector('.pday[data-day="${DAY}"] .pp[data-part=avond]')?.classList.contains('st-optie')`), 'optie: the grid shows it hatched');
  if (SHOTS) { await L.size(1366, 860); await L.shot(`${SHOTS}/avail-wolven.png`) }
  check(await Kp.until(`const dl=document.querySelector('#inspB .plpart[data-part=avond] .plwho');return dl&&dl.querySelector('dt.a-misschien').nextElementSibling.textContent.includes('Sanne')`, 8000), 'De Kraaien: Sanne is misschien, live (no reload)', await who(Kp, 'misschien'));
  // By default De Kraaien sees only "bezet": not where, no link (band leader, 20 Dec 2026, J38).
  const anon = await Kp.ev(`const a=document.querySelector('#inspB .plpart[data-part=avond] .plauto');return a&&{t:a.textContent,link:!!a.querySelector('a'),anon:!!a.querySelector('[data-busy-anon]')}`);
  check(anon && anon.anon && !anon.link && /Bezet \(optie\)/.test(anon.t) && !anon.t.includes('De Wolven'), 'De Kraaien: only "Bezet (optie)", no band name or link', anon);
  const kanon = await Kp.ev(`return JSON.stringify(await (await fetch('/api/planner?from=2027-03-01&to=2027-03-31')).json())`);
  check(!kanon.includes('De Wolven') && !kanon.includes(`"band":${wolvenId}`), 'privacy: De Kraaien\'s planner data does not say where', kanon.slice(0, 400));
  // Sanne lets her other bands see De Wolven by name: Ik → Instellingen → Privacy, per band.
  await front(S);
  await S.go('/ik/privacy#pvBusy');
  const boxes = await S.until(`const l=[...document.querySelectorAll('#pvBusy label')];return l.length>=2&&l.map(x=>x.textContent.trim()+'='+x.querySelector('input').checked).join('|')`);
  check(boxes && /De Wolven is=false/.test(boxes) && /De Kraaien is=false/.test(boxes), 'Privacy: one switch per band, off by default', boxes);
  await S.ev(`[...document.querySelectorAll('#pvBusy label')].find(l=>l.textContent.includes('De Wolven')).querySelector('input').click()`);
  check(await S.until(`return [...document.querySelectorAll('#pvBusy label')].find(l=>l.textContent.includes('De Wolven'))?.querySelector('input').checked===true`), 'Privacy: Sanne shows De Wolven by name');
  await front(Kp);
  check(await Kp.until(`return document.querySelector('#inspB .plpart[data-part=avond] .plauto')?.textContent.includes('Bezet bij De Wolven')`, 8000), 'De Kraaien: now "Bezet bij De Wolven", live', await Kp.ev(`return document.querySelector('#inspB .plpart[data-part=avond] .plauto')?.textContent`));
  const auto = await Kp.ev(`const a=document.querySelector('#inspB .plpart[data-part=avond] .plauto');return a&&{t:a.textContent,href:a.querySelector('a')?.getAttribute('href')}`);
  check(auto && auto.t.includes('automatisch') && auto.t.includes('Bezet bij De Wolven') && auto.t.includes('(optie)'), 'De Kraaien: marked automatisch · Bezet bij De Wolven (optie)', auto);
  check(auto && auto.href === `/scene/bands/${wolvenId}`, 'De Kraaien: "De Wolven" links to the band page', auto);
  const kjson = await Kp.ev(`return JSON.stringify(await (await fetch('/api/planner?from=2027-03-01&to=2027-03-31')).json())`);
  const ktext = (await Kp.ev(`return document.body.textContent`)) + kjson;
  check(!ktext.includes('Paradiso') && !ktext.includes('21:00') && !kjson.includes('optreden'), 'privacy: no venue, time or kind from De Wolven in De Kraaien', ['Paradiso','21:00','optreden'].filter(w=>ktext.includes(w)).map(w=>{const i=ktext.indexOf(w);return w+' @ '+ktext.slice(Math.max(0,i-120),i+60)}));

  // ---------- bevestigd → kan niet ----------
  await move(L, 'bevestigd');
  check(await L.until(`const p=document.querySelector('.pday[data-day="${DAY}"] .pp[data-part=avond]');return p&&!p.classList.contains('st-optie')&&p.classList.contains('st-bevestigd')`), 'bevestigd: solid in the grid');
  check(await Kp.until(`const dl=document.querySelector('#inspB .plpart[data-part=avond] .plwho');return dl&&dl.querySelector('dt.a-niet').nextElementSibling.textContent.includes('Bezet bij De Wolven')`, 8000), 'De Kraaien: Sanne kan niet · Bezet bij De Wolven', await who(Kp, 'niet'));

  // ---------- Sanne's own view, and the override ----------
  await S.go(`/b/${K}/planner/${MONTH}`);
  check(await S.until(`return document.querySelector('.pday[data-day="${DAY}"] .pp[data-part=avond] .me')?.classList.contains('auto')`), 'Sanne: her answer in the grid is marked automatic');
  await openDay(S, DAY);
  check(await S.until(`return document.querySelector('#inspB .plpart[data-part=avond] .plautome')?.textContent.includes('Automatisch ingevuld')`), 'Sanne: "Automatisch ingevuld: Bezet bij De Wolven"');
  if (SHOTS) { await S.size(1366, 860); await S.shot(`${SHOTS}/avail-sanne.png`) }
  await S.click('#inspB .plpart[data-part=avond] .plmine [data-ans=kan]');
  check(await S.until(`return document.querySelector('#inspB .plpart[data-part=avond] .plautome.ov')?.textContent.includes('overschreven')`), 'override: Sanne says kan anyway');
  await front(Kp);
  check(await Kp.until(`const dl=document.querySelector('#inspB .plpart[data-part=avond] .plwho');return dl&&dl.querySelector('dt.a-kan').nextElementSibling.textContent.includes('zelf')`, 8000), 'override: De Kraaien sees kan, given by hand', await who(Kp, 'kan'));
  // It sticks when De Wolven edits the gig without moving it.
  const gig = (await call(L, 'GET', `/api/b/${W}/planner?from=${MONTH}-01&to=${MONTH}-31`)).j.events.find(e => e.day === DAY);
  await call(L, 'PUT', `/api/b/${W}/planner/events/${gig.id}`, { day: DAY, part: 'avond', kind: 'optreden', place: 'Melkweg', start: '21:00', rev: gig.rev });
  await front(S);
  await sleep(600);
  check(await S.until(`return !!document.querySelector('#inspB .plpart[data-part=avond] .plautome.ov')`), 'override: sticks through an edit in De Wolven');
  await S.click('#inspB .plpart[data-part=avond] .plautome.ov [data-ans=""]');
  check(await S.until(`return document.querySelector('#inspB .plpart[data-part=avond] .plautome')&&!document.querySelector('#inspB .plpart[data-part=avond] .plautome.ov')`), 'override: "Automatisch terugzetten" brings the automatic answer back');

  // ---------- release → it clears ----------
  await front(L);
  await L.until(`return document.querySelector('#inspB .plev')?.textContent.includes('Melkweg')`, 8000);
  const staffing = '/api/b/'+W+'/crew';
  const eventBoard = staffing+'?event='+gig.id;
  const board = (await call(L,'GET',eventBoard)).j;
  check((await call(L,'POST',staffing,{action:'create',event:gig.id,rev:board.rev,role:'door'})).status===200,'release: a real volunteer task is attached');
  await move(L, 'optie');
  const armed = '#inspB [data-a=state][data-to=optie][data-armed]';
  check(await L.ev(`return document.querySelector('${armed}')?.textContent.includes('taken wissen')`) && (await call(L,'GET',eventBoard)).j.jobs.length===1, 'release: the first click warns and preserves the task');
  await L.click(armed);
  await L.until(`return document.querySelector('.pday[data-day="${DAY}"] .pp[data-part=avond]')?.classList.contains('st-optie')`);
  check((await call(L,'GET',eventBoard)).status===404,'release: the old task is no longer available');
  await front(Kp);
  await move(L, 'voorstel');
  check(await L.until(`return document.querySelector('.pday[data-day="${DAY}"] .pp[data-part=avond]')?.classList.contains('st-voorstel')`), 'release: "Vrijgeven" makes it a voorstel again');
  check(await Kp.until(`const dl=document.querySelector('#inspB .plpart[data-part=avond] .plwho');return dl&&dl.querySelector('dt.a-geen').nextElementSibling.textContent.includes('Sanne')&&!document.querySelector('#inspB .plpart[data-part=avond] .plauto')`, 8000), 'release: De Kraaien no longer sees Sanne as busy', await who(Kp, 'geen'));

  // ---------- a rehearsal elsewhere → misschien ----------
  const reh = await call(L, 'POST', `/api/b/${W}/planner/events`, { day: '2027-03-16', part: 'avond', kind: 'repetitie', state: 'bevestigd' });
  check(reh.status === 201, 'De Wolven plans a rehearsal on 16 March', reh);
  await Kp.ev(`document.querySelector('.pday[data-day="2027-03-16"] .dn').click()`); // straight from the open 14 March
  check(await Kp.until(`return document.getElementById('inspT').textContent.includes('16')&&!!document.querySelector('#inspB .plpart')`), 'planner: another day opens straight from an open one (was blank)');
  check(await Kp.until(`const dl=document.querySelector('#inspB .plpart[data-part=avond] .plwho');return dl&&dl.querySelector('dt.a-misschien').nextElementSibling.textContent.includes('Bezet bij De Wolven')`, 8000), 'rehearsal in De Wolven: misschien in De Kraaien', await who(Kp, 'misschien'));
  if (SHOTS) await Kp.shot(`${SHOTS}/avail-kraaien.png`);
  check(await Kp.ev(`return !!document.querySelector('#inspB h4.plwhoh')&&document.querySelector('#inspB h4.plwhoh').textContent==='Wie komt er?'`), '"Wie komt er?" heads the answers');

  // ---------- Ruimte vragen from the band page ----------
  await Kp.ev(`document.querySelector('#inspB .plpart[data-part=avond] .plauto a').click()`);
  check(await Kp.until(`return /\\/scene\\/bands\\/${wolvenId}$/.test(location.pathname)&&document.getElementById('tCardName')?.textContent==='De Wolven'`, 8000), 'the link opens De Wolven\'s page', await Kp.ev(`return location.pathname`));
  check(await Kp.ev(`return document.querySelector('.tkcard').textContent.includes('speelt ook in De Wolven')`), 'band page: says why you see it (a shared member)');
  check(await Kp.ev(`return document.getElementById('tCardConnect').textContent.trim()==='Ruimte vragen'`), 'a band requests a shared space');
  await Kp.click('#tCardConnect');
  await Kp.until(`return !!document.querySelector('.tkask input')`);
  await Kp.type('.tkask input', 'Sanne speelt bij ons allebei');
  await Kp.ev(`document.querySelector('.tkask').requestSubmit()`);
  check(await Kp.until(`return document.querySelector('.tkcard')?.textContent.includes('Ruimte gevraagd')`), 'Ruimte vragen: one click (and a note), then "aangevraagd"');
  const req = (await call(L, 'GET', `/api/b/${W}/connections`)).j.find(c => c.incoming && c.from_name === 'De Kraaien');
  check(!!req, 'De Wolven got the request', req);
  await call(L, 'POST', `/api/b/${W}/connections/${req.id}`, { accept: true });
  await Kp.go(`/b/${K}/scene/bands/${wolvenId}`);
  check(await Kp.until(`return document.querySelector('.tkcard a[href^="/overleg/ruimte/"]')?.textContent.includes('gedeelde ruimte')`), 'accepted: the band page leads to the shared space');

  // ---------- Mijn agenda: the clash ----------
  const soon = new Date(); soon.setDate(soon.getDate() + 20);
  const d = iso(soon);
  await call(L, 'POST', `/api/b/${W}/planner/events`, { day: d, part: 'avond', kind: 'optreden', state: 'optie' });
  await call(Kp, 'POST', `/api/b/${K}/planner/events`, { day: d, part: 'avond', kind: 'repetitie' });
  await S.go(`/b/${K}/ik/agenda`);
  check(await S.until(`return document.querySelector('#ikAgenda h2')?.textContent==='Mijn agenda'`), 'Ik → Mijn agenda');
  if (SHOTS) { await sleep(500); await S.shot(`${SHOTS}/avail-agenda.png`) }
  const ag = await S.until(`const l=[...document.querySelectorAll('.agList li.clash')];return l.length===2&&l.map(li=>li.textContent.replace(/\\s+/g,' '))`);
  check(ag && ag.some(t => t.includes('optie') && t.includes('botst met De Kraaien') && t.includes('elders: misschien')) && ag.some(t => t.includes('botst met De Wolven')), 'Mijn agenda: the clash, states and what it does elsewhere', ag);
  // Grouped by week, with the clash counted in the week's heading; at 1440 the week as lanes per band.
  check(await S.until(`const h=[...document.querySelectorAll('#ikAgenda .agWeek h3')].map(x=>x.textContent);return h.length>=1&&h.some(x=>/botsen/.test(x))&&h.every(x=>/^(Deze week|Volgende week|Week van )/.test(x.trim()))`), 'Mijn agenda: grouped by week, the clash counted in its week', await S.ev(`return [...document.querySelectorAll('#ikAgenda .agWeek h3')].map(x=>x.textContent)`));
  await S.size(1440, 900);
  check(await S.until(`return getComputedStyle(document.querySelector('.agViews')).display!=='none'`), 'Mijn agenda 1440: a choice between list and week per band');
  await S.click('[data-agview=week]');
  check(await S.until(`const l=[...document.querySelectorAll('.aglanes')].find(x=>x.querySelectorAll('.aglchip.clash').length===2);return l&&[...l.querySelectorAll('[role=rowheader]')].map(x=>x.textContent).sort().join('|')==='De Kraaien|De Wolven'`), 'Mijn agenda 1440: the clash week as a lane per band, both marked');
  if (SHOTS) { await sleep(300); await S.shot(`${SHOTS}/u59-agenda-lanes-1440.png`) }
  await S.click('[data-agview=list]');
  if (SHOTS) { await sleep(300); await S.shot(`${SHOTS}/u59-agenda-list-1440.png`); await S.size(390, 844); await sleep(400); await S.shot(`${SHOTS}/u59-agenda-390.png`) }
  check(await S.ev(`return document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`), 'Mijn agenda: no sideways scroll');
  await S.size(1280, 800);

  // ---------- the planner: quiet cells, my answer by keyboard, role slots, remind, Meer ----------
  const quietDay = (() => { const x = new Date(soon); x.setDate(x.getDate() + 1); return iso(x) })();
  const weekOn = (() => { const x = new Date(soon); x.setDate(x.getDate() + 8); return iso(x) })();
  const cell = (day, part = 'avond') => `.pday[data-day="${day}"] .pp[data-part=${part}]`;
  await Kp.go(`/b/${K}/planner/${quietDay.slice(0, 7)}`);
  {
    check(await Kp.until(`const c=document.querySelector('${cell(quietDay)}');return c&&c.classList.contains('quiet')&&!c.querySelector('.cnt')&&!c.querySelector('.me').innerHTML`), 'planner: a part nobody answered is quiet (no 0/2, no empty circle)', await Kp.ev(`return document.querySelector('${cell(quietDay)}')?.outerHTML`));
    // G23: a stray click or key on a day part never changes an answer; it opens the day.
    await Kp.size(1280, 800); await sleep(300);
    const mineOn = async () => JSON.stringify((await call(Kp, 'GET', `/api/b/${K}/planner?from=${quietDay}&to=${quietDay}`)).j.availability);
    const was = await mineOn();
    await Kp.click(cell(quietDay));
    check(await Kp.until(`return document.querySelector('.pday.sel')?.dataset.day==='${quietDay}'&&!!document.querySelector('#inspB .plpart[data-part=avond] .plmine [data-ans=kan]')`), 'planner 1280: a click on a day part opens that day');
    await sleep(400);
    check(await mineOn() === was, 'planner 1280: a single click on a day part leaves my answer as it was', await mineOn());
    await Kp.ev(`document.querySelector('${cell(quietDay)}').focus()`);
    await press(Kp, ' ');
    await sleep(400);
    check(await mineOn() === was && await Kp.ev(`return document.querySelector('.pday.sel')?.dataset.day==='${quietDay}'`), 'planner 1280: space on a focused part opens the day, the answer stays');
    // The answer is an explicit choice in the day, with Ongedaan maken.
    await Kp.click('#inspB .plpart[data-part=avond] .plmine [data-ans=kan]');
    check(await Kp.until(`const c=document.querySelector('${cell(quietDay)}');return c&&c.dataset.mine==='kan'&&c.querySelector('.cnt')?.textContent.startsWith('1/')`), 'planner: Kan in the day saves kan, the count appears');
    const undo = await Kp.until(`const t=document.getElementById('toast');return !t.hidden&&[...t.querySelectorAll('button')].find(b=>/Ongedaan/.test(b.textContent))&&t.textContent`);
    check(undo, 'planner: the answer offers Ongedaan maken', await Kp.ev(`return document.getElementById('toast').textContent`));
    await Kp.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?.click()`);
    check(await Kp.until(`const c=document.querySelector('${cell(quietDay)}');return c&&c.dataset.mine===''`), 'planner: Ongedaan maken puts the empty answer back');
    // The cell turns back at once; the server's write follows: poll for it.
    let back = await mineOn();
    for (let i = 0; i < 20 && back !== was; i++) { await sleep(250); back = await mineOn() }
    check(back === was, 'planner: and the server has the old answer again', back);
    await Kp.ev(`document.querySelector('${cell(quietDay)}').focus()`);
    await press(Kp, 'ArrowDown');
    check(await Kp.until(`const t=document.querySelector('${cell(weekOn, 'middag')}');return !t||document.activeElement===t`), 'planner: arrow down from an avond goes to the next week\'s middag');
  }
  // ---------- G23: the week view, large targets, Ongedaan maken ----------
  {
    const monOf = d => { const x = new Date(d + 'T12:00'); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return iso(x) };
    const mon = monOf(quietDay), nextMon = (() => { const x = new Date(mon + 'T12:00'); x.setDate(x.getDate() + 7); return iso(x) })();
    const avail = async () => JSON.stringify((await call(Kp, 'GET', `/api/b/${K}/planner?from=${quietDay}&to=${quietDay}`)).j.availability);
    for (const [w, h] of [[1440, 900], [390, 844]]) {
      await Kp.size(w, h); await sleep(300);
      await Kp.go(`/b/${K}/planner/week/${quietDay}`);
      // S43 ("de planner zelf wat versimpelen obv wat al ingevuld is"): the open
      // and asked day parts come first with their three buttons; what is
      // answered is one quiet line with the answer and Wijzigen.
      const lay = await Kp.until(`const g=document.querySelector('#plGrid.plweekv');if(!g)return false;const todo=g.querySelector('.plwtodo'),quiet=g.querySelector('.plwq');const parts=[...g.querySelectorAll('.plwd [data-part]')];if(parts.length!==14)return false;const cw=document.documentElement.clientWidth;const btns=[...g.querySelectorAll('.plwtodo .plwans button')];const days=[...new Set(parts.map(p=>p.closest('[data-day]').dataset.day))].sort();
        return {days,tab:document.querySelector('#vPlan [data-agseg=week][aria-selected=true]')?.textContent,todo:todo?todo.querySelectorAll('[data-part]').length:0,first:(!!todo||!!g.querySelector('.plwnone'))&&(!todo||!quiet||!!(todo.compareDocumentPosition(quiet)&Node.DOCUMENT_POSITION_FOLLOWING)),
          openAll:[...g.querySelectorAll('.plwtodo [data-part]')].every(p=>p.querySelectorAll('.plwans button').length===3),quietOne:[...g.querySelectorAll('.plwq [data-part]')].every(p=>!p.querySelector('.plwans')&&(p.closest('.past')||p.classList.contains('own')||!!p.querySelector('[data-a=change]'))),
          btns:btns.length,tall:btns.every(b=>{const r=b.getBoundingClientRect();return r.height>=44&&r.width>=44&&r.right<=cw+1&&r.left>=-1}),wide:document.documentElement.scrollWidth<=cw+1,words:btns.slice(0,3).map(b=>b.textContent.trim())}`);
      check(lay && lay.days.length === 7 && lay.days[0] === mon && lay.tab === 'Week', `week ${w}: seven days from Monday ${mon} under the Week tab`, lay);
      check(lay && lay.first && lay.openAll && lay.quietOne, `week ${w}: open day parts first with three buttons each; answered ones one quiet line with Wijzigen`, lay);
      check(lay && lay.btns === lay.todo * 3 && lay.tall && lay.wide, `week ${w}: Kan, Misschien, Kan niet on each open day part, each at least 44 px, no sideways scroll`, lay);
      check(lay && (!lay.btns || lay.words.join('|') === 'Kan|Misschien|Kan niet'), `week ${w}: the buttons say their answer`, lay);
      // The last day of the list can be scrolled to and tapped.
      const last = await Kp.ev(`const b=[...document.querySelectorAll('#plGrid .plwdn')].pop();b.scrollIntoView({block:'end'});await new Promise(r=>setTimeout(r,150));const r=b.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return {hit:!!hit&&b.contains(hit),bottom:Math.round(r.bottom),vh:innerHeight}`);
      check(last.hit, `week ${w}: the last day is reachable and tappable`, last);
      // On a phone Meerdere dagen, Alles klopt nog and the bevestigd line sit behind the head's ⋯ (S43).
      const head = await Kp.ev(`for(let e=document.querySelector('#plGrid');e;e=e.parentElement)if(e.scrollTop)e.scrollTop=0;scrollTo(0,0);await new Promise(r=>setTimeout(r,150));const v=s=>{const e=document.querySelector(s);return !!e&&e.getClientRects().length>0&&getComputedStyle(e).visibility==='visible'};const d=document.querySelector('#plGrid .plwd');return {range:v('#plHead [data-a=range]'),confirm:v('#plHead [data-a=confirmAll]'),at:v('#plConfAt'),more:v('#plHead [data-a=headmore]'),share:v('#plHead [data-a=prik]'),firstDay:d?Math.round(d.getBoundingClientRect().top):-1}`);
      if (w === 390) check(!head.range && !head.confirm && !head.at && head.more && head.share && head.firstDay > 0 && head.firstDay <= 330, 'week 390: Meerdere dagen, Alles klopt nog and the bevestigd line behind ⋯; Delen stays; the first date starts near the top', head);
      else check(head.range && head.confirm && !head.more, 'week 1440: Meerdere dagen and Alles klopt nog in the head, no ⋯', head);
    }
    // The phone ⋯: both actions, with when the answers were last confirmed.
    await Kp.click('#plHead [data-a=headmore]');
    const hm = await Kp.until(`const m=document.querySelector('.pop.ctx');return m&&m.textContent`);
    check(hm && hm.includes('Meerdere dagen') && hm.includes('Alles klopt nog') && /bevestigd|nog nooit/i.test(hm), 'week 390: ⋯ holds Meerdere dagen and Alles klopt nog with the bevestigd line', hm);
    await Kp.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.querySelector('.pop.ctx')?.remove()`); await sleep(200);
    // Answer in the week, then Ongedaan maken (at 390, one hand).
    const was = await avail();
    const btn = `#plGrid .plwd[data-day="${quietDay}"] .plwp[data-part=avond] [data-ans=niet]`;
    await Kp.ev(`document.querySelector('${btn}').scrollIntoView({block:'center'})`);
    await Kp.click(btn);
    check(await Kp.until(`return document.querySelector('${btn}')?.getAttribute('aria-pressed')==='true'`), 'week: Kan niet is pressed');
    check(await Kp.ev(`return !!document.querySelector('${btn}')?.closest('.plwtodo')`), 'week: the answered part stays where it was (no jump while answering)');
    check(await Kp.until(`const p=await (await fetch('/api/b/${K}/planner?from=${quietDay}&to=${quietDay}')).json();return p.availability.some(a=>a.day==='${quietDay}'&&a.part==='avond'&&a.answer==='niet')`), 'week: the server has kan niet');
    const t = await Kp.until(`const t=document.getElementById('toast');return !t.hidden&&[...t.querySelectorAll('button')].some(b=>/Ongedaan/.test(b.textContent))&&t.textContent`);
    check(t && /avond/.test(t) && /kan niet/.test(t), 'week: the toast says the day, avond and kan niet, with Ongedaan maken', t);
    if (SHOTS) { await sleep(200); await Kp.shot(`${SHOTS}/g23-week-answer-390.png`) }
    await Kp.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?.click()`);
    check(await Kp.until(`return document.querySelector('${btn}')?.getAttribute('aria-pressed')==='false'`), 'week: Ongedaan maken releases the button');
    await sleep(600);
    check(await avail() === was, 'week: and the server has the old answer again', await avail());
    // The same button again clears it.
    await Kp.click(btn); await Kp.until(`return document.querySelector('${btn}')?.getAttribute('aria-pressed')==='true'`);
    await Kp.click(btn);
    check(await Kp.until(`return document.querySelector('${btn}')?.getAttribute('aria-pressed')==='false'&&!document.querySelector('#plGrid .plwd[data-day="${quietDay}"] .plwp[data-part=avond] .plwans .on')`), 'week: the pressed answer again clears it');
    // Answered, then the week opens again: one quiet line with the answer and Wijzigen.
    await Kp.click(btn); await Kp.until(`return document.querySelector('${btn}')?.getAttribute('aria-pressed')==='true'`);
    await sleep(400);
    await Kp.go(`/b/${K}/planner/week/${quietDay}`);
    const qline = `#plGrid .plwq .plwd[data-day="${quietDay}"] .plwp[data-part=avond]`;
    const q = await Kp.until(`const l=document.querySelector('${qline}');return l&&{text:l.textContent.replace(/\\s+/g,' ').trim(),change:!!l.querySelector('[data-a=change]'),btns:l.querySelectorAll('.plwans button').length,h:Math.round(l.getBoundingClientRect().height)}`);
    check(q && /Kan niet/.test(q.text) && q.change && q.btns === 0 && q.h <= 60, 'week: an answered part is one quiet line, Kan niet with Wijzigen, no buttons', q);
    await Kp.click(`${qline} [data-a=change]`);
    check(await Kp.until(`const l=document.querySelector('${qline}');return !!l&&l.querySelectorAll('.plwans button').length===3&&l.querySelector('[data-ans=niet]').getAttribute('aria-pressed')==='true'`), 'week: Wijzigen opens the three buttons in place, the answer pressed');
    await Kp.click(`${qline} [data-ans=niet]`);
    let cleared = await avail();
    for (let i = 0; i < 20 && cleared !== was; i++) { await sleep(250); cleared = await avail() }
    check(cleared === was, 'week: tapping the pressed answer there clears it', cleared);
    await Kp.go(`/b/${K}/planner/week/${quietDay}`);
    await Kp.until(`return !!document.querySelector('${btn}')`);
    // The date opens the day sheet.
    await Kp.click(`#plGrid .plwd[data-day="${quietDay}"] .plwdn`);
    check(await Kp.until(`return !!document.querySelector('#inspB .plpart[data-part=avond]')&&document.querySelector('#plGrid .plwd.sel')?.dataset.day==='${quietDay}'`), 'week: the date opens the day sheet', await Kp.ev(`return {insp:document.getElementById('insp')?.hidden,parts:[...document.querySelectorAll('#inspB .plpart')].map(p=>p.dataset.part),sel:[...document.querySelectorAll('#plGrid .plwd.sel')].map(x=>x.dataset.day),path:location.pathname}`));
    await Kp.ev(`document.getElementById('inspX').click()`);
    // Next week, and back to this week.
    await Kp.click('#plHead [data-a=next]');
    check(await Kp.until(`return document.querySelector('#plGrid .plwd')?.dataset.day==='${nextMon}'&&location.pathname.endsWith('/planner/week/${nextMon}')`), 'week: › shows the next week');
    // Filling in for a bandmate in the week (I21 path 3): what Sanne said in the chat, on an open afternoon.
    await Kp.size(390, 844); await sleep(200);
    await Kp.go(`/b/${K}/planner/week/${quietDay}`);
    await Kp.until(`return !!document.querySelector('#plGrid .plwfor select')`);
    const sanneId = await Kp.ev(`return +[...document.querySelectorAll('#plGrid .plwfor select option')].find(o=>o.textContent==='Sanne')?.value||0`);
    check(sanneId > 0, 'week: Invullen voor lists Sanne');
    await Kp.ev(`const s=document.querySelector('#plGrid .plwfor select');s.value='${sanneId}';s.dispatchEvent(new Event('change',{bubbles:true}))`);
    check(await Kp.until(`return document.querySelector('#plGrid .plwfor.on')?.textContent.includes('Je vult in voor Sanne')`), 'week: the strip says whose week it is');
    const mid = `#plGrid .plwd[data-day="${quietDay}"] .plwp[data-part=middag] [data-ans=kan]`;
    await Kp.ev(`document.querySelector('${mid}').scrollIntoView({block:'center'})`);
    await Kp.click(mid);
    const forSanne = await Kp.until(`const p=await (await fetch('/api/b/${K}/planner?from=${quietDay}&to=${quietDay}')).json();const a=p.availability.find(a=>a.member===${sanneId}&&a.part==='middag');return a&&a.answer==='kan'&&a.by>0&&a`);
    check(forSanne, 'week: Kan for Sanne is saved as said via Kees, on a day part without an appointment', forSanne);
    check(await Kp.until(`return document.querySelector('#plGrid .plwd[data-day="${quietDay}"] .plwp[data-part=middag] .plwvia')?.textContent.includes('via')`), 'week: the row shows via');
    check(await Kp.until(`const t=document.getElementById('toast');return !t.hidden&&/Sanne/.test(t.textContent)&&[...t.querySelectorAll('button')].some(b=>/Ongedaan/.test(b.textContent))`), 'week: the toast names Sanne, with Ongedaan maken');
    await Kp.ev(`[...document.querySelectorAll('#toast button')].find(b=>/Ongedaan/.test(b.textContent))?.click()`);
    check(await Kp.until(`const p=await (await fetch('/api/b/${K}/planner?from=${quietDay}&to=${quietDay}')).json();return !p.availability.some(a=>a.member===${sanneId}&&a.part==='middag')`), 'week: Ongedaan maken takes Sanne\'s answer back');
    if (SHOTS) { await Kp.click(mid); await sleep(500); await Kp.ev(`document.querySelector('#plGrid .plwfor').scrollIntoView({block:'start'})`); await sleep(200); await Kp.shot(`${SHOTS}/g23-week-forwho-390.png`); await call(Kp, 'PUT', `/api/b/${K}/planner/availability`, { day: quietDay, part: 'middag', answer: null, for: sanneId }) }
    await Kp.click('#plGrid .plwfor [data-a=forme]');
    check(await Kp.until(`return !document.querySelector('#plGrid .plwfor.on')&&!!document.querySelector('#plGrid .plwfor select')`), 'week: Klaar returns to my own week');
    if (SHOTS) {
      for (const [w, h] of [[390, 844], [1440, 900]]) for (const theme of ['light', 'dark']) {
        await Kp.size(w, h); await Kp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: theme }] });
        await Kp.go(`/b/${K}/planner/week/${quietDay}`); await Kp.until(`return document.querySelectorAll('#plGrid .plwd [data-part]').length===14`); await sleep(400);
        await Kp.shot(`${SHOTS}/g23-week-${w}-${theme}.png`);
        if (w === 390) { await Kp.ev(`[...document.querySelectorAll('#plGrid .plwd')].pop().scrollIntoView({block:'end'})`); await sleep(200); await Kp.shot(`${SHOTS}/g23-week-${w}-${theme}-end.png`); await Kp.ev(`scrollTo(0,0)`); await Kp.click('#plHead [data-a=headmore]'); await sleep(300); await Kp.shot(`${SHOTS}/s43-week-headmore-${w}-${theme}.png`); await Kp.ev(`document.querySelector('.pop.ctx')?.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}));document.querySelector('.pop.ctx')?.remove()`) }
        await Kp.go(`/b/${K}/planner/${quietDay.slice(0, 7)}`); await Kp.until(`return !!document.querySelector('${cell(quietDay)}')`); await sleep(300);
        await Kp.click(cell(quietDay)); await Kp.until(`return !!document.querySelector('#inspB .plpart')`); await sleep(300);
        await Kp.shot(`${SHOTS}/g23-maand-click-${w}-${theme}.png`);
      }
      await Kp.send('Emulation.setEmulatedMedia', { features: [] });
    }
    await Kp.size(1280, 800);
  }
  check((await call(Kp, 'PUT', `/api/b/${K}/planner/required`, { roles: ['drums'] })).status === 200, 'De Kraaien require drums');
  await Kp.go(`/b/${K}/planner/${d.slice(0, 7)}`);
  await openDay(Kp, d);
  const slot = await Kp.until(`const s=document.querySelector('#inspB .plpart[data-part=avond] .plev .plslots .plslot[data-role=drums]');return s&&{open:s.classList.contains('open'),find:!!s.querySelector('[data-a=findsub]'),label:s.getAttribute('aria-label')}`);
  check(slot && slot.open && slot.find, 'day panel: drums as a dashed slot on the rehearsal, with its own Invaller zoeken', slot);
  await Kp.click('#inspB .plslot[data-role=drums] [data-a=findsub]');
  check(await Kp.until(`return !!document.querySelector('#inspB [data-inval] form.ivform')`, 8000), 'the slot\'s Invaller zoeken opens the ask form on that event');
  check(await Kp.ev(`return ![...document.querySelectorAll('#inspB .plwho dd')].some(x=>x.textContent.trim()==='niemand')`), 'day panel: no empty "niemand" rows');
  const more = await Kp.ev(`const c=document.querySelector('#inspB .plpart[data-part=avond] .plev');const x=c.querySelector('.plextra');return {hidden:x.hidden,edit:!!x.querySelector('[data-a=edit]'),acts:c.querySelectorAll('.plactions>:not(.plmorebtn)').length,meer:!!c.querySelector('.plactions>.plmorebtn')}`);
  check(more.hidden && more.edit && more.meer && more.acts <= 3, 'event card: Bewerken and the rest under Meer; at most three actions and Meer in view', more);
  await Kp.click('#inspB .plpart[data-part=avond] .plev [data-a=more]');
  check(await Kp.until(`const x=document.querySelector('#inspB .plpart[data-part=avond] .plev .plextra');return !x.hidden&&x.querySelector('[data-a=edit]').offsetWidth>0`), 'Meer unfolds Bewerken');
  if (SHOTS) {
    await Kp.size(1440, 900); await sleep(400); await Kp.shot(`${SHOTS}/u59-planner-day-1440.png`);
    await Kp.size(390, 844); await sleep(400);
    await Kp.ev(`document.querySelector('#inspB .plpart[data-part=avond] .plev')?.scrollIntoView({block:'start'})`); await sleep(200);
    await Kp.shot(`${SHOTS}/u59-planner-day-390.png`);
    await Kp.go(`/b/${K}/planner/${d.slice(0, 7)}`); await sleep(400); await Kp.shot(`${SHOTS}/u59-planner-grid-390.png`);
    await Kp.size(1440, 900); await Kp.go(`/b/${K}/planner/${d.slice(0, 7)}`); await sleep(400); await Kp.shot(`${SHOTS}/u59-planner-grid-1440.png`);
    await Kp.size(1280, 800);
  }
  await call(Kp, 'PUT', `/api/b/${K}/planner/required`, { roles: [] });
  // A rehearsal Sanne has not answered for: her face in one row, with Herinner.
  check((await call(Kp, 'POST', `/api/b/${K}/planner/events`, { day: quietDay, part: 'avond', kind: 'repetitie' })).status === 201, 'De Kraaien plan a rehearsal the day after');
  await Kp.go(`/b/${K}/planner/${quietDay.slice(0, 7)}`);
  await openDay(Kp, quietDay);
  check(await Kp.until(`const dd=document.querySelector('#inspB .plpart[data-part=avond] .plwho dt.a-geen')?.nextElementSibling;return dd&&dd.querySelector('.plfaces')?.textContent.includes('Sanne')`), 'day panel: who has not answered as one face row', await who(Kp, 'geen'));
  // G23: the week says who has not answered on the rehearsal; a name fills in for them.
  await Kp.go(`/b/${K}/planner/week/${quietDay}`);
  const openLine = await Kp.until(`const l=document.querySelector('#plGrid .plwd[data-day="${quietDay}"] .plwp[data-part=avond] .plwopen');return l&&l.textContent`);
  check(openLine && openLine.includes('Nog geen antwoord') && openLine.includes('Sanne'), 'week: Nog geen antwoord: Sanne on the rehearsal', openLine);
  await Kp.click(`#plGrid .plwd[data-day="${quietDay}"] .plwp[data-part=avond] .plwopen [data-forwho]`);
  check(await Kp.until(`return document.querySelector('#plGrid .plwfor.on')?.textContent.includes('Sanne')`), 'week: the name switches to filling in for Sanne');
  await Kp.click('#plGrid .plwfor [data-a=forme]');
  await Kp.go(`/b/${K}/planner/${quietDay.slice(0, 7)}`);
  await openDay(Kp, quietDay);
  check(await Kp.until(`const w=document.querySelector('#inspB .plpart[data-part=avond] .plev .plwait');return w&&w.textContent.includes('1 heeft nog niet geantwoord')&&!!w.querySelector('[data-remind]')`), 'event card: "1 heeft nog niet geantwoord" with Herinner, beside the roles', await Kp.ev(`return document.querySelector('#inspB .plev .plwait')?.textContent`));

  // ---------- phone ----------
  await Kp.size(390, 844);
  await Kp.go(`/b/${K}/planner/2027-03`);
  await openDay(Kp, '2027-03-16');
  check(await Kp.until(`return !!document.querySelector('#inspB .plpart[data-part=avond] .plauto')`), 'phone: the automatic answer shows in the day panel');
  check(await Kp.ev(`const w=document.documentElement.clientWidth;return [...document.querySelectorAll('#inspB .plauto, #inspB .plev, #inspB .plmoves button')].every(e=>{const r=e.getBoundingClientRect();return r.right<=w+1&&r.left>=-1})`), 'phone: day panel fits the width');
  await L.size(390, 844);
  await L.go(`/b/${W}/planner/${MONTH}`);
  await openDay(L, DAY);
  await phoneDay(L, 390, 844);
  await phoneDay(L, 360, 780);
  if (SHOTS) { await L.size(390, 844); await sleep(300); await L.shot(`${SHOTS}/u87-day-390.png`); await L.size(1440, 900); await sleep(300); await L.shot(`${SHOTS}/u51-decide-1440.png`) }
  // 1440: Kom je? tops the day panel too (U99a); management stays inline, so
  // the bar has no ⋯ and Bevestigen stays on the decision.
  await L.size(1440, 900); await sleep(300);
  check(await L.ev(`const k=document.querySelector('#inspB .plkom');return !!k&&getComputedStyle(k).display!=='none'&&k.textContent.includes('Kom je?')&&k.querySelectorAll('[data-ans]').length===3&&getComputedStyle(k.querySelector('[data-a=manage]')).display==='none'&&!k.querySelector('.plkconf')?.offsetWidth&&document.querySelector('#inspB .pldecide [data-to=bevestigd]')?.offsetWidth>0`), '1440: Kom je? on top of the day panel; no ⋯, Bevestigen on the decision as before');
  await L.size(390, 844); await sleep(300);
  // From a reminder (the notice's link): the sheet opens on Kom je? for that appointment.
  const proposal = (await call(L, 'GET', `/api/planner?from=${DAY}&to=${DAY}`)).j.events.find(e => e.part === 'avond');
  await S.size(390, 844);
  await S.go(`/b/${W}/planner/${MONTH}?event=${proposal.id}&antwoord=avond`);
  check(await S.until(`const k=document.querySelector('#inspB .plkom[data-ev="${proposal.id}"]');return !!k&&document.activeElement===k&&k.textContent.includes('Kom je?')&&k.querySelector('[data-ans=misschien]').getBoundingClientRect().bottom<=innerHeight`), 'phone, from a notice: one tap lands on Kom je? for that gig, answer in view', await S.ev(`return document.activeElement?.outerHTML.slice(0,200)`));
  await S.click('#inspB .plkom [data-ans=misschien]');
  check(await S.until(`return (await (await fetch('/api/planner?from=${DAY}&to=${DAY}')).json()).availability.some(a=>a.part==='avond'&&a.answer==='misschien'&&a.member===${(await call(S, 'GET', '/api/me')).j.id})`), 'phone, from a notice: Misschien saved in the second tap');
  // Volgende (U99a): another day asks, so after an answer the bar offers it
  // (the nearest after this day: 15 March, before the rehearsal of the 16th);
  // one tap opens that day on its Kom je?, the next tap answers.
  const DAY2 = '2027-03-15';
  const ev2 = (await call(L, 'POST', `/api/b/${W}/planner/events`, { day: DAY2, part: 'avond', kind: 'repetitie', state: 'bevestigd' })).j;
  for (const [w, h] of [[390, 844], [1440, 900]]) {
    await S.size(w, h);
    await S.go(`/b/${W}/planner/${MONTH}?event=${proposal.id}`);
    const nx = await S.until(`const b=document.querySelector('#inspB .plkom [data-a=nextask]');return b&&b.offsetWidth>0&&b.textContent.trim()`);
    check(nx === 'Volgende: ma 15', `${w}: answered, "Volgende: ma 15" in the Kom je? bar`, nx);
    await S.click('#inspB .plkom [data-a=nextask]');
    check(await S.until(`const k=document.querySelector('#inspB .plkom[data-part=avond]');return !!k&&document.activeElement===k&&document.getElementById('inspT').textContent.includes('15')&&k.dataset.ev==='${ev2.id}'`), `${w}: Volgende opens 15 March on Kom je?`, await S.ev(`return document.activeElement?.outerHTML.slice(0,160)`));
    if (SHOTS && w === 1440) await S.shot(`${SHOTS}/u99a-day-1440.png`);
    if (w === 390) {
      await S.click('#inspB .plkom [data-ans=kan]');
      check(await S.until(`return (await (await fetch('/api/planner?from=${DAY2}&to=${DAY2}')).json()).availability.some(a=>a.answer==='kan'&&a.member===${(await call(S, 'GET', '/api/me')).j.id})`), `${w}: Kan on the next day in one more tap`);
      // Answer it away again so 1440 walks the same way.
      await S.click('#inspB .plkom [data-ans=kan]');
      await S.until(`return document.querySelector('#inspB .plkom [data-ans=kan]')?.getAttribute('aria-pressed')==='false'`);
    }
  }
  await S.size(390, 844);
  await Kp.go(`/b/${K}/scene/bands/${wolvenId}`);
  check(await Kp.until(`const h=document.getElementById('tCardName');return h&&h.getBoundingClientRect().width>0&&document.documentElement.scrollWidth<=document.documentElement.clientWidth+1`), 'phone: the band page fits');
  if (SHOTS) { await L.shot(`${SHOTS}/avail-states-phone.png`); await Kp.shot(`${SHOTS}/avail-card-phone.png`) }

  // Six Tuesdays across two months. The preview has no side effects.
  await L.size(390,844);
  await L.go(`/b/${W}/planner/2099-03`);
  const ownRange = async () => (await call(L, 'GET', '/api/planner?from=2099-03-01&to=2099-04-30')).j.availability || [];
  const pressRange = sel => L.click('.plrange ' + sel);
  // On a phone Meerdere dagen sits behind the head's ⋯ (S43).
  await L.click('#plHead [data-a=headmore]');
  await L.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(b=>b.textContent.includes('Meerdere dagen'))`);
  await L.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Meerdere dagen')).click()`);
  await pressRange('[data-weekday="2"]');
  await pressRange('[data-preview]');
  check(await L.until(`const d=document.querySelector('.plrange');return d?.querySelectorAll('li').length===6&&d.querySelector('li:last-child time').dateTime.startsWith('2099-04')&&d.scrollWidth<=d.clientWidth+1`), 'six Tuesdays fit the phone and include April');
  check(!(await ownRange()).length, 'preview alone changes nothing');
  await pressRange('[data-save]');
  check(await L.until(`return !!document.querySelector('.plrange [data-undo]')`), 'undo offered after saving');
  const filled = await ownRange();
  check(filled.length===6 && filled.every(a=>a.answer==='kan'&&a.part==='avond'&&new Date(a.day).getUTCDay()===2), 'six weeks of Tuesday evenings saved');
  await pressRange('[data-undo]');
  check(await L.until(`return !document.querySelector('.plrange')`) && !(await ownRange()).length, 'one undo restores the entire selection');

  // Drag over three dates in reverse order, then preview both day parts.
  await L.size(1440,900);
  await L.click('#plHead [data-a=headmore]');
  await L.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(b=>b.textContent.includes('Meerdere dagen'))`);
  await L.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(b=>b.textContent.includes('Meerdere dagen')).click()`);
  await pressRange('summary');
  const xy = day => L.ev(`const r=document.querySelector('.plrange [data-date="2099-03-${day}"]').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}`);
  const start = await xy(12), end = await xy(10);
  await L.send('Input.dispatchMouseEvent',{type:'mousePressed',...start,button:'left',buttons:1,clickCount:1});
  await L.send('Input.dispatchMouseEvent',{type:'mouseMoved',...end,button:'left',buttons:1});
  await L.send('Input.dispatchMouseEvent',{type:'mouseReleased',...end,button:'left',buttons:0,clickCount:1});
  await pressRange('[data-part=dag]');
  await pressRange('[data-answer=niet]');
  await pressRange('[data-preview]');
  check(await L.until(`const list=[...document.querySelectorAll('.plrange li')];return list.length===6 && list.every(x=>x.textContent.includes('Kan niet')) && list[0].querySelector('time').dateTime==='2099-03-10' && list[5].querySelector('time').dateTime==='2099-03-12'`), 'backwards drag includes both ends and both day parts');
  await pressRange('[data-back]');
  await pressRange('[data-close]');
  check(!(await ownRange()).length, 'back and cancel preserve the empty days');

  // ---------- E12 (UX §4ay): an answer heard in the group chat, filled in for a bandmate ----------
  // Lars read Sanne's "ik kan" in the band's chat and fills it in on the day sheet. Sanne sees who
  // did, in Kom je? and on Komend; her own tap makes it hers, and her own answer always wins.
  {
    const D = (() => { for (let k = 8; ; k++) { const x = new Date(); x.setDate(x.getDate() + k); if (iso(x) !== DAY) return iso(x) } })();
    const ev = (await call(L, 'POST', `/api/b/${W}/planner/events`, { day: D, part: 'avond', kind: 'repetitie', state: 'bevestigd', start: '20:00', place: 'Oefenhok' })).j;
    const sanne = (await call(L, 'GET', `/api/b/${W}/planner?from=${D}&to=${D}`)).j.members.find(m => m.name === 'Sanne').id;
    const sheet = `/b/${W}/planner/${D.slice(0, 7)}?event=${ev.id}`;
    const ask = async () => (await call(S, 'GET', `/api/b/${W}/planner/open?today=${iso(new Date())}`)).j.asks.some(a => a.day === D);
    check(await ask(), 'E12: before, the date still asks Sanne');
    // Never across bands: Kees is in De Kraaien only.
    const cross = [(await call(Kp, 'PUT', `/api/b/${W}/planner/availability`, { day: D, part: 'avond', answer: 'kan', for: sanne })).status,
      (await call(Kp, 'PUT', `/api/b/${K}/planner/availability`, { day: D, part: 'avond', answer: 'kan', for: sanne })).status];
    check(cross[0] >= 400 && cross[1] === 404, 'E12: another band cannot answer for Sanne, not through its own band either', cross);
    await front(L);
    await L.size(390, 844);
    await L.go(sheet);
    const target = `#inspB .plpart[data-part=avond] .plwho [data-for="${sanne}"]`;
    const t0 = await L.until(`const b=document.querySelector('${target}');if(!b)return false;b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {h:Math.round(r.height),label:b.getAttribute('aria-label')}`);
    check(t0 && t0.h >= 44 && t0.label === 'Invullen voor Sanne', 'E12 phone: Sanne under Nog geen antwoord is a 44 px target on the day sheet', t0);
    await L.click(target);
    await L.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(x=>x.textContent.trim()==='Kan')`);
    await L.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.trim()==='Kan').click()`);
    const viaL = await L.until(`const dd=document.querySelector('#inspB .plpart[data-part=avond] .plwho dt.a-kan')?.nextElementSibling;return dd?.querySelector('[data-for="${sanne}"] .plvia')?.textContent.trim()`);
    check(viaL === 'via Lars', 'E12 phone: Sanne now under Kan, marked via Lars', viaL);
    if (SHOTS) await L.shot(`${SHOTS}/e12-lars-390.png`);
    check(!(await ask()), 'E12: the date no longer asks Sanne (reminders and her badge stop)');
    // The date's page reads the same answers (I09: the day sheet is where Kom je? is answered).
    await L.go(`/b/${W}/afspraak/${ev.id}`);
    const page = await L.until(`const k=document.querySelector('#vAfspraak [data-b=kom] .plwho');return k&&{via:k.textContent.includes('via Lars'),target:!!k.querySelector('[data-for]')}`);
    check(page && page.via && !page.target, 'E12: the date\'s page shows "via Lars" and offers no second place to fill in', page);
    // Sanne opens the day: Kom je? shows Kan, who filled it in, and Klopt.
    await front(S);
    await S.size(390, 844);
    await S.go(sheet);
    const mine = await S.until(`const k=document.querySelector('#inspB .plkom');const v=k?.querySelector('.plkvia');return v&&{pressed:k.querySelector('[data-ans=kan]').getAttribute('aria-pressed'),text:v.textContent.replace(/\\s+/g,' ').trim(),ok:!!v.querySelector('[data-viaok]')}`);
    check(mine && mine.pressed === 'true' && mine.text.includes('Lars vulde dit voor je in.') && mine.ok, 'E12 phone: Sanne\'s Kom je? shows Kan, "Lars vulde dit voor je in." and Klopt', mine);
    if (SHOTS) await S.shot(`${SHOTS}/e12-sanne-390.png`);
    await S.go(`/b/${W}/agenda`);
    const row = await S.until(`return document.querySelector('#agList [data-gig="${ev.id}"] .agmine')?.textContent.replace(/\\s+/g,' ').trim()`);
    check(row?.includes('Jij: kan') && row.includes('via Lars'), 'E12: Komend says "Jij: kan · via Lars"', row);
    // Her bell (leader, 22 Dec 2026: the bell only, no push or mail): who, what, which day; it opens her Kom je?.
    const bellN = (await call(S, 'GET', '/api/notices')).j.filter(n => n.kind === 'invullen');
    check(bellN.length === 1 && bellN[0].by === 'Lars' && bellN[0].what === 'kan' && bellN[0].day === D && !bellN[0].alert, 'E12: one bell notice for Sanne, never a push', bellN);
    const larsN = (await call(L, 'GET', '/api/notices')).j.filter(n => n.kind === 'invullen');
    check(larsN.length === 0, 'E12: only Sanne hears of it', larsN);
    await S.until(`const b=document.getElementById('noticeBtn');return b&&!b.hidden`);
    await S.ev(`document.getElementById('noticeBtn').click()`);
    const bellItem = `[...document.querySelectorAll('.ntl li button')].find(b=>b.textContent.includes('Lars vulde voor je in: kan'))`;
    const bellText = await S.until(`return ${bellItem}?.textContent.replace(/\\s+/g,' ').trim()`);
    check(!!bellText, 'E12 phone: the bell says "Lars vulde voor je in: kan" with the day', bellText);
    if (SHOTS) await S.shot(`${SHOTS}/e12-bell-390.png`);
    await S.ev(`${bellItem}.click()`);
    check(await S.until(`return location.search.includes('event=${ev.id}')&&!!document.querySelector('#inspB .plkom .plkvia')`), 'E12: the bell notice opens her Kom je? on that day');
    await S.go(sheet);
    await S.until(`return !!document.querySelector('#inspB .plkom [data-viaok]')`);
    await S.click('#inspB .plkom [data-viaok]');
    check(await S.until(`return !document.querySelector('#inspB .plkvia')&&document.querySelector('#inspB .plkom [data-ans=kan]')?.getAttribute('aria-pressed')==='true'`), 'E12: Klopt makes it her own answer');
    // Klopt saves in the background (the button answers at once): wait for the server before the next step.
    check(await S.until(`return (await (await fetch('/api/notices')).json()).every(n=>n.kind!=='invullen')`, 8000), 'E12: once the answer is hers the bell notice is gone');
    const again = (await call(L, 'PUT', `/api/b/${W}/planner/availability`, { day: D, part: 'avond', answer: 'niet', for: sanne })).status;
    check(again === 409, 'E12: her own answer wins over a later via answer', again);
    await front(L);
    await L.size(1440, 900);
    await L.go(sheet);
    check(await L.until(`return !!document.querySelector('#inspB .plpart[data-part=avond] .plwho dt.a-kan')&&!document.querySelector('${target}')`), 'E12 1440: once Sanne answered herself her name is no target any more');
    // A standing weekly answer is a default, not her word for this date (leader, 22 Dec 2026): Lars may fill
    // over it for this date only; her own clear brings the weekly answer back.
    await call(S, 'PUT', `/api/b/${W}/planner/availability`, { day: D, part: 'avond', answer: null });
    await call(S, 'PUT', `/api/b/${W}/planner/availability`, { day: D, part: 'avond', weekly: true, answer: 'kan' });
    const sanneAt = async () => (await call(L, 'GET', `/api/b/${W}/planner?from=${D}&to=${D}`)).j.availability.find(a => a.member === sanne && a.part === 'avond' && !a.auto) || {};
    const w0 = await sanneAt();
    check(w0.answer === 'kan' && w0.weekly, 'E12: Sanne\'s weekly answer says kan for the date', w0);
    await L.go(sheet);
    check(await L.until(`return !!document.querySelector('${target}')`), 'E12 1440: under her weekly answer Sanne is a target');
    await L.click(target);
    await L.until(`return [...document.querySelectorAll('.pop.ctx [role=menuitem]')].some(x=>x.textContent.trim()==='Kan niet')`);
    await L.ev(`[...document.querySelectorAll('.pop.ctx [role=menuitem]')].find(x=>x.textContent.trim()==='Kan niet').click()`);
    const viaW = await L.until(`const dd=document.querySelector('#inspB .plpart[data-part=avond] .plwho dt.a-niet')?.nextElementSibling;return dd?.querySelector('[data-for="${sanne}"] .plvia')?.textContent.trim()`);
    check(viaW === 'via Lars', 'E12 1440: Lars fills "Kan niet" over her weekly answer, for this date', viaW);
    const w1 = await sanneAt();
    check(w1.answer === 'niet' && !w1.weekly && w1.by_name === 'Lars', 'E12: the date says niet via Lars', w1);
    check((await call(S, 'GET', '/api/notices')).j.some(n => n.kind === 'invullen' && n.what === 'niet'), 'E12: Sanne\'s bell says so');
    await call(S, 'PUT', `/api/b/${W}/planner/availability`, { day: D, part: 'avond', answer: null });
    const w2 = await sanneAt();
    check(w2.answer === 'kan' && w2.weekly && !w2.by, 'E12: her own undo brings the weekly answer back', w2);
    await call(S, 'PUT', `/api/b/${W}/planner/availability`, { day: D, part: 'avond', weekly: true, answer: null });
    await call(L, 'DELETE', `/api/b/${W}/planner/events/${ev.id}?rev=${ev.rev}`);
  }

  // Four weekly rehearsals. One dated exception stays outside the folded run.
  const dayAfter = n => { const x = new Date(); x.setDate(x.getDate() + n); return iso(x) };
  const n = dayAfter(65) < DAY || dayAfter(42) > '2027-03-16' ? 42 : 90;
  const first = dayAfter(n), last = dayAfter(n+21);
  const weekly = { day:first, part:'avond', weekly:true, answer:'kan' };
  await call(S, 'PUT', `/api/b/${W}/planner/availability`, weekly);
  await call(S, 'PUT', `/api/b/${W}/planner/availability`, {day:last, part:'avond', answer:'niet'});
  await front(L);
  await L.size(390,844);
  await L.go(`/b/${W}/planner/${first.slice(0,7)}`);
  await openDay(L, first);
  const evening = '#inspB .plpart[data-part=avond]';
  await L.click(evening+' .plweekly summary');
  await L.click(evening+' [data-weekly=kan]');
  check(await L.until(`return document.querySelector('${evening} .plweekly summary')?.textContent.includes('Kan')`), 'a standing answer for this evening in this band');
  await L.size(1440,900);
  await L.click(evening+' [data-a=plan]');
  await L.click('#plForm [name=repeat]');
  check(await L.until(`return [...document.querySelectorAll('#plForm .plpreview div span')].map(x=>x.textContent).join('|')==='2 van 2 kunnen|2 van 2 kunnen|2 van 2 kunnen|1 van 2 kunnen'`), 'preview counts defaults and a dated exception before saving');
  await L.click('#plForm [type=submit]');
  check(await L.until(`return !!document.querySelector('${evening} .plev')`), 'first occurrence on the day sheet');
  await L.go(`/b/${W}/agenda`);
  check(await L.until(`return document.querySelectorAll('#agList .agseries .agrow').length===3 && document.querySelector('#agList > .agrow time[datetime="${last}"]')?.closest('li').textContent.includes('Uitzondering')`), 'only the first three dates fold');
  await L.click('#agList .agseries summary');
  check(await L.until(`return document.querySelector('#agList .agseries .aganswer')?.offsetWidth>0`), 'each folded rehearsal can still be answered separately');
} catch (e) { finish(e) }
finish();
